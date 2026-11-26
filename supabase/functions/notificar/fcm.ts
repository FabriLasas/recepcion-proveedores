// Envío por Firebase Cloud Messaging HTTP v1.
// El token de acceso de Google se firma acá mismo (JWT RS256 con WebCrypto) a partir de la cuenta de
// servicio de Firebase, sin librerías: la Edge Function corre en Deno.
import type { Aviso } from '../_shared/mensajes.ts';

/** Lo que usamos del JSON de la cuenta de servicio de Firebase (secreto FCM_SERVICE_ACCOUNT). */
export interface CuentaServicio {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

const ALCANCE = 'https://www.googleapis.com/auth/firebase.messaging';
const URI_TOKEN = 'https://oauth2.googleapis.com/token';
const MARGEN_MS = 5 * 60 * 1000;

/** Tokens de acceso por cuenta, hasta 5 minutos antes de que venzan (la instancia se reusa entre avisos). */
const cache = new Map<string, { token: string; venceMs: number }>();

function base64url(bytes: Uint8Array): string {
  let binario = '';
  for (const b of bytes) binario += String.fromCharCode(b);
  return btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64urlTexto(texto: string): string {
  return base64url(new TextEncoder().encode(texto));
}

/** Clave privada PEM (PKCS#8, "-----BEGIN PRIVATE KEY-----") → CryptoKey para firmar RS256. */
async function importarClave(pem: string): Promise<CryptoKey> {
  const cuerpo = pem
    .replace(/\\n/g, '\n')
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const der = Uint8Array.from(atob(cuerpo), (c) => c.charCodeAt(0));
  return await crypto.subtle.importKey(
    'pkcs8',
    der,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

/** Token de acceso OAuth2 de Google para FCM, con cache hasta 5 minutos antes de vencer. */
export async function obtenerTokenAcceso(cuenta: CuentaServicio): Promise<string> {
  const guardado = cache.get(cuenta.client_email);
  if (guardado && Date.now() < guardado.venceMs - MARGEN_MS) return guardado.token;

  const aud = cuenta.token_uri ?? URI_TOKEN;
  const ahora = Math.floor(Date.now() / 1000);
  const encabezado = base64urlTexto(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const reclamos = base64urlTexto(
    JSON.stringify({ iss: cuenta.client_email, scope: ALCANCE, aud, iat: ahora, exp: ahora + 3600 }),
  );
  const aFirmar = `${encabezado}.${reclamos}`;
  const clave = await importarClave(cuenta.private_key);
  const firma = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', clave, new TextEncoder().encode(aFirmar)),
  );
  const jwt = `${aFirmar}.${base64url(firma)}`;

  const resp = await fetch(aud, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
  });
  if (!resp.ok) {
    throw new Error(`Google rechazó la cuenta de servicio (HTTP ${resp.status})`);
  }
  const { access_token, expires_in } = (await resp.json()) as { access_token: string; expires_in: number };
  cache.set(cuenta.client_email, { token: access_token, venceMs: Date.now() + expires_in * 1000 });
  return access_token;
}

/**
 * Manda el aviso a un dispositivo. `token_invalido` (solo con UNREGISTERED) → hay que borrar el token.
 * `cuenta` es la cuenta de servicio con la que se pide el token de acceso (cacheado).
 */
export async function enviar(
  token: string,
  aviso: Aviso,
  proyecto: string,
  cuenta: CuentaServicio,
): Promise<'ok' | 'token_invalido' | 'error'> {
  try {
    const acceso = await obtenerTokenAcceso(cuenta);
    const resp = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(proyecto)}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${acceso}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token,
          notification: aviso.cuerpo ? { title: aviso.titulo, body: aviso.cuerpo } : { title: aviso.titulo },
          android: {
            priority: aviso.prioridad === 'alta' ? 'HIGH' : 'NORMAL',
            notification: { channel_id: aviso.canal, tag: aviso.tag },
          },
          // `accion` solo en los avisos al receptor: con 'borrada' la app no abre la entrega (ya no está).
          data: aviso.accion ? { entrega_id: aviso.entrega_id, accion: aviso.accion } : { entrega_id: aviso.entrega_id },
        },
      }),
    });
    if (resp.ok) return 'ok';
    const texto = await resp.text();
    // Solo UNREGISTERED (el error de FCM v1 para un token dado de baja, venga con 404 o con otro código) borra
    // el token. Otro 404 (p. ej. el proyecto de Firebase mal escrito) es un error de configuración: no se
    // borran los teléfonos de todos por eso.
    if (texto.includes('UNREGISTERED')) return 'token_invalido';
    console.error(`FCM respondió HTTP ${resp.status}: ${texto.slice(0, 300)}`);
    return 'error';
  } catch (e) {
    console.error(`FCM falló: ${e instanceof Error ? e.message : String(e)}`);
    return 'error';
  }
}

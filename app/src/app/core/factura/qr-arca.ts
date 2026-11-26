import type { DatosQr } from './tipos';

// Lee el QR de una factura electrónica de ARCA (ex AFIP):
// una URL con el parámetro `p` = base64 (o base64url) de un JSON.

function decodificarBase64(b64: string): string | null {
  try {
    const estandar = b64.replace(/ /g, '+').replace(/-/g, '+').replace(/_/g, '/');
    const relleno = estandar + '='.repeat((4 - (estandar.length % 4)) % 4);
    const binario = atob(relleno);
    const bytes = Uint8Array.from(binario, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

const esNumero = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function leerQrArca(contenido: string): DatosQr | null {
  let p: string | null;
  try {
    p = new URL(contenido.trim()).searchParams.get('p');
  } catch {
    return null;
  }
  if (!p) return null;

  const texto = decodificarBase64(p);
  if (texto === null) return null;

  let datos: unknown;
  try {
    datos = JSON.parse(texto);
  } catch {
    return null;
  }
  if (typeof datos !== 'object' || datos === null) return null;

  const { cuit, ptoVta, tipoCmp, nroCmp, fecha, importe } = datos as Record<string, unknown>;
  const cuitTexto = typeof cuit === 'number' || typeof cuit === 'string' ? String(cuit) : '';
  if (!/^\d{11}$/.test(cuitTexto)) return null;
  if (!esNumero(ptoVta) || !esNumero(tipoCmp) || !esNumero(nroCmp) || !esNumero(importe)) {
    return null;
  }
  if (typeof fecha !== 'string') return null;

  return { cuit: cuitTexto, ptoVta, tipoCmp, nroCmp, fecha, importe };
}

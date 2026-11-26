// Edge Function `notificar`. La llaman los triggers de 004 (pg_net) con
// { evento } y el header x-aviso-secreto. Se despliega sin verify_jwt: la protege ese secreto,
// que vive en Supabase Vault y se valida con la función SQL verificar_secreto_avisos.
//
// 1. arma el texto (armarAviso), que dice a quién va (`destino`); 2. si va al admin, inserta una fila
// en `avisos` por cada admin activo (la campanita: queda aunque el push no llegue); 3. manda FCM a los
// dispositivos de los usuarios activos de ese rol y borra los tokens inválidos. Los avisos al receptor
// (cambios del admin en las entregas, 010) son solo la notificación.
// Secretos que carga el usuario: FCM_SERVICE_ACCOUNT (JSON de la cuenta de servicio) y
// FCM_PROYECTO (id del proyecto de Firebase). Sin ellos, los avisos se guardan igual y no hay push.
import { createClient } from '@supabase/supabase-js';
import { armarAviso, type Evento } from '../_shared/mensajes.ts';
import { enviar, type CuentaServicio } from './fcm.ts';

function respuesta(status: number, cuerpo: Record<string, unknown>): Response {
  return new Response(JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json' } });
}

function leerCuenta(): CuentaServicio | null {
  const crudo = Deno.env.get('FCM_SERVICE_ACCOUNT');
  if (!crudo) return null;
  try {
    const cuenta = JSON.parse(crudo) as CuentaServicio;
    return cuenta.client_email && cuenta.private_key ? cuenta : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return respuesta(405, { error: 'metodo' });

  const secreto = req.headers.get('x-aviso-secreto');
  if (!secreto) return respuesta(401, { error: 'sin_secreto' });

  const url = Deno.env.get('SUPABASE_URL');
  const claveServicio = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !claveServicio) return respuesta(500, { error: 'sin_configuracion' });
  const db = createClient(url, claveServicio, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: secretoOk, error: errSecreto } = await db.rpc('verificar_secreto_avisos', { p: secreto });
  if (errSecreto) {
    console.error(`verificar_secreto_avisos: ${errSecreto.message}`);
    return respuesta(500, { error: 'verificacion' });
  }
  if (secretoOk !== true) return respuesta(401, { error: 'secreto_invalido' });

  let evento: Evento;
  try {
    evento = ((await req.json()) as { evento: Evento }).evento;
  } catch {
    return respuesta(400, { error: 'json' });
  }
  if (!evento || typeof evento !== 'object' || !evento.tipo || !evento.entrega_id) {
    return respuesta(400, { error: 'evento' });
  }

  const aviso = armarAviso(evento);
  if (!aviso) return respuesta(200, { avisos: 0, push: 'nada_que_avisar' });

  const { data: destinatarios, error: errUsuarios } = await db
    .from('usuarios')
    .select('id')
    .eq('rol', aviso.destino)
    .eq('activo', true);
  if (errUsuarios) {
    console.error(`usuarios: ${errUsuarios.message}`);
    return respuesta(500, { error: 'usuarios' });
  }
  const ids = (destinatarios ?? []).map((a: { id: string }) => a.id);
  if (ids.length === 0) return respuesta(200, { avisos: 0, push: `sin_${aviso.destino}` });

  // La campanita es solo del admin.
  const filasAvisos = aviso.destino === 'admin' ? ids.length : 0;
  if (filasAvisos > 0) {
    const { error: errAvisos } = await db.from('avisos').insert(
      ids.map((usuario_id: string) => ({
        usuario_id,
        entrega_id: aviso.entrega_id,
        titulo: aviso.titulo,
        cuerpo: aviso.cuerpo,
        prioridad: aviso.prioridad,
      })),
    );
    if (errAvisos) {
      console.error(`avisos: ${errAvisos.message}`);
      return respuesta(500, { error: 'avisos' });
    }
  }

  const cuenta = leerCuenta();
  const proyecto = Deno.env.get('FCM_PROYECTO');
  if (!cuenta || !proyecto) {
    console.warn('FCM sin configurar (faltan FCM_SERVICE_ACCOUNT / FCM_PROYECTO): aviso guardado sin push');
    return respuesta(200, { avisos: filasAvisos, push: 'sin_configurar' });
  }

  const { data: dispositivos, error: errDisp } = await db
    .from('dispositivos')
    .select('token_fcm')
    .in('usuario_id', ids);
  if (errDisp) {
    console.error(`dispositivos: ${errDisp.message}`);
    return respuesta(200, { avisos: filasAvisos, push: 'error' });
  }

  const tokens = (dispositivos ?? []).map((d: { token_fcm: string }) => d.token_fcm);
  const resultados = await Promise.all(tokens.map((t: string) => enviar(t, aviso, proyecto, cuenta)));
  const invalidos = tokens.filter((_: string, i: number) => resultados[i] === 'token_invalido');
  if (invalidos.length > 0) {
    const { error } = await db.from('dispositivos').delete().in('token_fcm', invalidos);
    if (error) console.error(`borrar tokens inválidos: ${error.message}`);
  }

  return respuesta(200, {
    avisos: filasAvisos,
    push: {
      ok: resultados.filter((r) => r === 'ok').length,
      token_invalido: invalidos.length,
      error: resultados.filter((r) => r === 'error').length,
    },
  });
});

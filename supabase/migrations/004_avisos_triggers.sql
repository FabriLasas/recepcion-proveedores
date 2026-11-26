-- 004: avisos al admin. Triggers que, con pg_net, llaman a la Edge Function `notificar`
-- con un Evento (supabase/functions/_shared/mensajes.ts). No corre en PGlite (pg_net y Vault).
--
-- Secretos en Supabase Vault (nada en el repo ni en los secretos de la función):
--   avisos_secreto  se genera acá; va en el header x-aviso-secreto y `notificar` lo valida con
--                   verificar_secreto_avisos() (solo service_role).
--   notificar_url   <url del proyecto>/functions/v1/notificar; se carga a mano una vez en Vault. Mientras falte, los avisos no salen (warning en el log).
-- Un aviso que falla nunca bloquea la marca, el problema o el cierre: los errores van como warning.
-- pg_net manda el pedido recién cuando la transacción confirma (si se deshace, no hay aviso).

create extension if not exists pg_net with schema extensions;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'avisos_secreto') then
    perform vault.create_secret(
      gen_random_uuid()::text,
      'avisos_secreto',
      'Secreto compartido entre los triggers de avisos (004) y la Edge Function notificar'
    );
  end if;
end;
$$;

-- ---------------------------------------------------------------- Secreto
-- La llama `notificar` con la clave de servicio para validar el header x-aviso-secreto.
create or replace function verificar_secreto_avisos(p text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select s.decrypted_secret = p from vault.decrypted_secrets s where s.name = 'avisos_secreto' limit 1),
    false
  ) and p is not null
$$;

-- ---------------------------------------------------------------- Envío
create or replace function avisar(evento jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_url text;
  v_secreto text;
begin
  select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'notificar_url' limit 1;
  select s.decrypted_secret into v_secreto from vault.decrypted_secrets s where s.name = 'avisos_secreto' limit 1;
  if v_url is null or v_secreto is null then
    raise warning 'avisos: falta notificar_url o avisos_secreto en Vault; aviso no enviado';
    return;
  end if;
  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('evento', evento),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-aviso-secreto', v_secreto),
    timeout_milliseconds := 10000
  );
exception when others then
  raise warning 'avisos: no se pudo encolar el aviso: %', sqlerrm;
end;
$$;

-- ---------------------------------------------------------------- Renglón marcado
-- Avisa cada marca nueva o cambiada (otro estado, otro problema u otra cantidad); deshacer
-- (pendiente) no avisa. Una marca repetida por la cola (mismo id_cliente) no hace update → no avisa.
create or replace function avisar_item() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform avisar(jsonb_build_object(
    'tipo', 'item',
    'proveedor', pr.nombre,
    'producto', p.nombre,
    'unidad', p.unidad,
    'cantidad_pedida', new.cantidad_pedida,
    'estado', new.estado,
    'tipo_problema', new.tipo_problema,
    'cantidad_recibida', new.cantidad_recibida,
    'item_id', new.id,
    'entrega_id', new.entrega_id
  ))
  from entregas e
    join proveedores pr on pr.id = e.proveedor_id
    join productos p on p.id = new.producto_id
  where e.id = new.entrega_id;
  return null;
exception when others then
  raise warning 'avisos (renglón %): %', new.id, sqlerrm;
  return null;
end;
$$;

create or replace trigger avisar_item
  after update of estado on entrega_items
  for each row
  when (
    new.estado <> 'pendiente'
    and (
      old.estado is distinct from new.estado
      or old.tipo_problema is distinct from new.tipo_problema
      or old.cantidad_recibida is distinct from new.cantidad_recibida
    )
  )
  execute function avisar_item();

-- ---------------------------------------------------------------- Problema general
create or replace function avisar_problema() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform avisar(jsonb_build_object(
    'tipo', 'problema_general',
    'proveedor', pr.nombre,
    'tipo_problema', new.tipo,
    'comentario', new.comentario,
    'entrega_id', new.entrega_id
  ))
  from entregas e join proveedores pr on pr.id = e.proveedor_id
  where e.id = new.entrega_id;
  return null;
exception when others then
  raise warning 'avisos (problema %): %', new.id, sqlerrm;
  return null;
end;
$$;

create or replace trigger avisar_problema
  after insert on problemas_entrega
  for each row
  execute function avisar_problema();

-- ---------------------------------------------------------------- Cierre
-- diferencias = las de cada factura leída (comparacion.diferencias, contarDiferencias de la app)
--             + cada problema general + 1 por factura sin lectura.
create or replace function avisar_cierre() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_diferencias int;
begin
  select
    coalesce((
      select sum(case when jsonb_typeof(f.comparacion -> 'diferencias') = 'number'
                      then (f.comparacion ->> 'diferencias')::numeric::int else 0 end)
      from facturas f where f.entrega_id = new.id and f.estado_lectura = 'leida'
    ), 0)
    + (select count(*) from problemas_entrega pe where pe.entrega_id = new.id)
    + (select count(*) from facturas f where f.entrega_id = new.id and f.estado_lectura = 'sin_lectura')
  into v_diferencias;

  perform avisar(jsonb_build_object(
    'tipo', 'cierre',
    'proveedor', pr.nombre,
    'estado', new.estado,
    'diferencias', v_diferencias,
    'entrega_id', new.id
  ))
  from proveedores pr
  where pr.id = new.proveedor_id;
  return null;
exception when others then
  raise warning 'avisos (cierre %): %', new.id, sqlerrm;
  return null;
end;
$$;

create or replace trigger avisar_cierre
  after update of estado on entregas
  for each row
  when (new.estado in ('cerrada_ok', 'cerrada_con_diferencias') and old.estado is distinct from new.estado)
  execute function avisar_cierre();

-- ---------------------------------------------------------------- Permisos de ejecución
-- Nadie las llama desde la app. verificar_secreto_avisos solo con la clave de servicio (notificar).
-- (Postgres no exige EXECUTE para disparar un trigger.)
revoke execute on function
  verificar_secreto_avisos(text),
  avisar(jsonb),
  avisar_item(),
  avisar_problema(),
  avisar_cierre()
from public, anon, authenticated;
grant execute on function verificar_secreto_avisos(text) to service_role;

-- 008: después de reabrir una entrega, tampoco cuentan los problemas generales de antes;
-- la factura repetida también compara el tipo de comprobante; las horas de factura, problema y
-- reapertura salen del reloj real (clock_timestamp()), no del comienzo de la transacción.
--
-- (a) Vigente = creada/creado DESPUÉS de la última reapertura: facturas.creada_en (como en 007) y ahora
--     también problemas_entrega.creado_en >= coalesce(entregas.reabierta_en, '-infinity').
--     Se redefinen cerrar_entrega (incluido el atajo de "no vino": solo un "no vino" vigente cierra sin
--     más) y avisar_cierre (la cuenta de diferencias del aviso). Mismas firmas, search_path y permisos.
-- (b) factura_ya_usada gana p_tipo_cmp (default null = no compara el tipo): una nota de crédito con el
--     mismo número que una factura no es "la misma factura". La llamada de 4 argumentos sigue andando.
-- (c) facturas.creada_en, problemas_entrega.creado_en y reabrir_entrega usan clock_timestamp().

-- ---------------------------------------------------------------- (c) Horas del reloj real
alter table facturas alter column creada_en set default clock_timestamp();
alter table problemas_entrega alter column creado_en set default clock_timestamp();

-- ---------------------------------------------------------------- (a) Cierre
-- Con un "no vino" vigente: cerrada_con_diferencias sin más (única excepción al doble chequeo).
-- Si no: ningún renglón pendiente y al menos una factura vigente. cerrada_ok solo si todos los renglones
-- están ok, no hay problemas generales vigentes, ninguna factura vigente quedó sin_lectura y ninguna
-- vigente tiene diferencias.
-- Cerrar una entrega ya cerrada la devuelve sin cambios (la cola puede reintentar).
-- p_cerrado_en es la hora del cierre en el teléfono: un cierre hecho antes de la última reapertura
-- (p. ej. un reintento de la cola que llega después de que el admin reabrió) → entrega_cerrada,
-- así no deshace la reapertura.
create or replace function cerrar_entrega(
  p_entrega uuid,
  p_comentario text default null,
  p_cerrado_en timestamptz default now()
) returns entregas
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_entrega entregas;
  v_estado estado_entrega;
  v_desde timestamptz;
begin
  if rol_actual() is null then
    raise exception using errcode = '42501', message = 'sin_permiso';
  end if;

  select * into v_entrega from entregas where id = p_entrega for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'dato_invalido';
  end if;
  if v_entrega.reabierta_en is not null and least(p_cerrado_en, now()) < v_entrega.reabierta_en then
    raise exception using errcode = 'P0001', message = 'entrega_cerrada';
  end if;
  if v_entrega.estado in ('cerrada_ok', 'cerrada_con_diferencias') then
    return v_entrega;
  end if;

  v_desde := coalesce(v_entrega.reabierta_en, '-infinity'::timestamptz);

  if exists (
    select 1 from problemas_entrega
    where entrega_id = p_entrega and tipo = 'no_vino' and creado_en >= v_desde
  ) then
    v_estado := 'cerrada_con_diferencias';
  else
    if exists (select 1 from entrega_items where entrega_id = p_entrega and estado = 'pendiente') then
      raise exception using errcode = 'P0001', message = 'faltan_items';
    end if;
    if not exists (select 1 from facturas where entrega_id = p_entrega and creada_en >= v_desde) then
      raise exception using errcode = 'P0001', message = 'sin_factura';
    end if;
    if not exists (select 1 from entrega_items where entrega_id = p_entrega and estado <> 'ok')
      and not exists (select 1 from problemas_entrega where entrega_id = p_entrega and creado_en >= v_desde)
      and not exists (
        select 1 from facturas
        where entrega_id = p_entrega
          and creada_en >= v_desde
          and (estado_lectura = 'sin_lectura' or (comparacion ->> 'hay_diferencias') is distinct from 'false')
      ) then
      v_estado := 'cerrada_ok';
    else
      v_estado := 'cerrada_con_diferencias';
    end if;
  end if;

  update entregas set
    estado = v_estado,
    comentario_cierre = p_comentario,
    cerrada_por = auth.uid(),
    cerrada_en = now()
  where id = p_entrega
  returning * into v_entrega;
  return v_entrega;
end;
$$;

revoke execute on function cerrar_entrega(uuid, text, timestamptz) from public, anon;
grant execute on function cerrar_entrega(uuid, text, timestamptz) to authenticated;

-- ---------------------------------------------------------------- (a) Aviso de cierre (trigger de 004)
-- diferencias = las de cada factura leída vigente (comparacion.diferencias, contarDiferencias de la app)
--             + cada problema general vigente + 1 por factura vigente sin lectura.
-- (Necesita `avisar` de 004: en PGlite, donde 004 no corre, solo se crea; se verifica en el proyecto real.)
create or replace function avisar_cierre() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_diferencias int;
  v_desde timestamptz := coalesce(new.reabierta_en, '-infinity'::timestamptz);
begin
  select
    coalesce((
      select sum(case when jsonb_typeof(f.comparacion -> 'diferencias') = 'number'
                      then (f.comparacion ->> 'diferencias')::numeric::int else 0 end)
      from facturas f
      where f.entrega_id = new.id and f.estado_lectura = 'leida' and f.creada_en >= v_desde
    ), 0)
    + (select count(*) from problemas_entrega pe where pe.entrega_id = new.id and pe.creado_en >= v_desde)
    + (select count(*) from facturas f where f.entrega_id = new.id and f.estado_lectura = 'sin_lectura' and f.creada_en >= v_desde)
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

revoke execute on function avisar_cierre() from public, anon, authenticated;

-- ---------------------------------------------------------------- (c) Reapertura (solo admin)
-- Vuelve a en_recepcion y anota la hora (del reloj real): las marcas de la cola anteriores a esa hora
-- se rechazan, y desde ahí solo cuentan las facturas y los problemas nuevos.
-- Si la entrega no está cerrada, la devuelve sin cambios.
create or replace function reabrir_entrega(p_entrega uuid) returns entregas
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_entrega entregas;
begin
  if not es_admin() then
    raise exception using errcode = 'P0001', message = 'solo_admin';
  end if;

  select * into v_entrega from entregas where id = p_entrega for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'dato_invalido';
  end if;
  if v_entrega.estado not in ('cerrada_ok', 'cerrada_con_diferencias') then
    return v_entrega;
  end if;

  update entregas set
    estado = 'en_recepcion',
    reabierta_en = clock_timestamp(),
    cerrada_por = null,
    cerrada_en = null
  where id = p_entrega
  returning * into v_entrega;
  return v_entrega;
end;
$$;

revoke execute on function reabrir_entrega(uuid) from public, anon;
grant execute on function reabrir_entrega(uuid) to authenticated;

-- ---------------------------------------------------------------- (b) Factura repetida
-- Fecha de otra entrega que ya tiene una factura con el mismo CUIT, punto de venta, número y (si se pasa)
-- tipo de comprobante, según el QR de ARCA; o null. Es solo una advertencia: la factura se puede guardar
-- igual. Se borra la versión de 4 argumentos: con ella al lado, una llamada de 4 sería ambigua.
drop function if exists factura_ya_usada(text, int, int, uuid);

create function factura_ya_usada(
  p_cuit text,
  p_pto_vta int,
  p_nro int,
  p_entrega uuid,
  p_tipo_cmp int default null
) returns date
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if rol_actual() is null then
    raise exception using errcode = '42501', message = 'sin_permiso';
  end if;

  return (
    select e.fecha
    from facturas f join entregas e on e.id = f.entrega_id
    where f.qr ->> 'cuit' = p_cuit
      and f.qr ->> 'ptoVta' = p_pto_vta::text
      and f.qr ->> 'nroCmp' = p_nro::text
      and (p_tipo_cmp is null or f.qr ->> 'tipoCmp' = p_tipo_cmp::text)
      and f.entrega_id is distinct from p_entrega
    order by e.fecha desc
    limit 1
  );
end;
$$;

revoke execute on function factura_ya_usada(text, int, int, uuid, int) from public, anon;
grant execute on function factura_ya_usada(text, int, int, uuid, int) to authenticated;

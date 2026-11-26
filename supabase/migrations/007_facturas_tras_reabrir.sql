-- 007: después de reabrir una entrega solo cuentan las facturas cargadas DESPUÉS de la reapertura.
-- Antes, una factura vieja (sin lectura o con diferencias) dejaba para siempre la entrega
-- "con diferencias" y alcanzaba para cerrar sin cargar la factura nueva.
--
-- Vigente = facturas.creada_en >= coalesce(entregas.reabierta_en, '-infinity').
-- Se redefinen cerrar_entrega (003) y avisar_cierre (004) con ese filtro; mismas firmas, search_path y
-- permisos.

-- ---------------------------------------------------------------- Cierre
-- Con "no vino": cerrada_con_diferencias sin más (única excepción al doble chequeo).
-- Si no: ningún renglón pendiente y al menos una factura vigente. cerrada_ok solo si todos los renglones
-- están ok, no hay problemas generales, ninguna factura vigente quedó sin_lectura y ninguna vigente tiene
-- diferencias.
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

  if exists (select 1 from problemas_entrega where entrega_id = p_entrega and tipo = 'no_vino') then
    v_estado := 'cerrada_con_diferencias';
  else
    if exists (select 1 from entrega_items where entrega_id = p_entrega and estado = 'pendiente') then
      raise exception using errcode = 'P0001', message = 'faltan_items';
    end if;
    if not exists (select 1 from facturas where entrega_id = p_entrega and creada_en >= v_desde) then
      raise exception using errcode = 'P0001', message = 'sin_factura';
    end if;
    if not exists (select 1 from entrega_items where entrega_id = p_entrega and estado <> 'ok')
      and not exists (select 1 from problemas_entrega where entrega_id = p_entrega)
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

-- ---------------------------------------------------------------- Aviso de cierre (trigger de 004)
-- diferencias = las de cada factura leída vigente (comparacion.diferencias, contarDiferencias de la app)
--             + cada problema general + 1 por factura vigente sin lectura.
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
    + (select count(*) from problemas_entrega pe where pe.entrega_id = new.id)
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

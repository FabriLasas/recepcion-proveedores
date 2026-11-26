-- 003: funciones que cambian estados. La app no hace update directo de
-- entregas ni de renglones: todo pasa por acá.
-- Todas son security definer (escriben aunque RLS no deje al receptor) y validan ellas mismas.
-- Errores: errcode P0001 con el código en el mensaje: entrega_cerrada, faltan_items, sin_factura,
-- solo_admin, dato_invalido. Un usuario sin rol (inactivo o sin fila en usuarios) → 42501 sin_permiso.
-- id_cliente (generado en el teléfono) hace idempotente cada envío de la cola offline: si ya se
-- aplicó, se devuelve la fila tal como está, aunque la entrega se haya cerrado después.

-- ---------------------------------------------------------------- Marcar un renglón
-- pendiente (deshacer) limpia todo; problema exige tipo y cantidad recibida, salvo faltante, que la
-- deja en 0; otro exige comentario.
-- p_marcado_en es la hora de la marca en el teléfono: una marca más vieja que la vigente no la pisa,
-- y una anterior a la última reapertura se hizo con la entrega cerrada → entrega_cerrada.
create function marcar_item(
  p_item uuid,
  p_estado estado_item,
  p_tipo tipo_problema_item default null,
  p_cantidad numeric default null,
  p_comentario text default null,
  p_foto text default null,
  p_id_cliente uuid default null,
  p_marcado_en timestamptz default now()
) returns entrega_items
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_item entrega_items;
  v_entrega entregas;
  -- Hora del teléfono, nunca en el futuro (un reloj adelantado no puede bloquear marcas siguientes).
  v_cuando timestamptz := least(p_marcado_en, now());
  v_tipo tipo_problema_item;
  v_cantidad numeric;
  v_comentario text := nullif(btrim(p_comentario), '');
  v_foto text := p_foto;
begin
  if rol_actual() is null then
    raise exception using errcode = '42501', message = 'sin_permiso';
  end if;

  -- Reintento de la cola: esta marca ya se aplicó.
  if p_id_cliente is not null then
    select * into v_item from entrega_items where id_cliente = p_id_cliente;
    if found then
      return v_item;
    end if;
  end if;

  if p_estado is null then
    raise exception using errcode = 'P0001', message = 'dato_invalido';
  end if;
  select e.* into v_entrega
    from entregas e join entrega_items i on i.entrega_id = e.id
    where i.id = p_item
    for update of e;
  if not found then
    raise exception using errcode = 'P0001', message = 'dato_invalido';
  end if;
  select * into v_item from entrega_items where id = p_item for update;

  if v_entrega.estado in ('cerrada_ok', 'cerrada_con_diferencias') or v_cuando < v_entrega.reabierta_en then
    raise exception using errcode = 'P0001', message = 'entrega_cerrada';
  end if;
  if v_cuando < v_item.marcado_en then
    return v_item;
  end if;

  case p_estado
    when 'pendiente' then
      v_tipo := null;
      v_cantidad := null;
      v_comentario := null;
      v_foto := null;
    when 'ok' then
      v_tipo := null;
      v_cantidad := null;
    when 'problema' then
      if p_tipo is null
        or (p_tipo <> 'faltante' and p_cantidad is null)
        or (p_tipo = 'otro' and v_comentario is null)
        or p_cantidad < 0 then
        raise exception using errcode = 'P0001', message = 'dato_invalido';
      end if;
      v_tipo := p_tipo;
      v_cantidad := case when p_tipo = 'faltante' then 0 else p_cantidad end;
  end case;

  update entrega_items set
    estado = p_estado,
    tipo_problema = v_tipo,
    cantidad_recibida = v_cantidad,
    comentario = v_comentario,
    foto_path = v_foto,
    marcado_por = auth.uid(),
    marcado_en = v_cuando,
    id_cliente = p_id_cliente
  where id = p_item
  returning * into v_item;

  -- El primer renglón marcado empieza la recepción.
  if p_estado <> 'pendiente' and v_entrega.estado = 'programada' then
    update entregas set estado = 'en_recepcion' where id = v_entrega.id;
  end if;
  return v_item;
end;
$$;

-- ---------------------------------------------------------------- Problema general de la entrega
create function reportar_problema(
  p_entrega uuid,
  p_tipo tipo_problema_entrega,
  p_comentario text,
  p_id_cliente uuid
) returns problemas_entrega
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_problema problemas_entrega;
  v_entrega entregas;
begin
  if rol_actual() is null then
    raise exception using errcode = '42501', message = 'sin_permiso';
  end if;

  if p_id_cliente is not null then
    select * into v_problema from problemas_entrega where id_cliente = p_id_cliente;
    if found then
      return v_problema;
    end if;
  end if;

  -- "Otro" exige comentario.
  if p_tipo is null or (p_tipo = 'otro' and nullif(btrim(p_comentario), '') is null) then
    raise exception using errcode = 'P0001', message = 'dato_invalido';
  end if;
  select * into v_entrega from entregas where id = p_entrega for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'dato_invalido';
  end if;
  -- Otra vez, ya con la entrega bloqueada: un reintento simultáneo pudo insertarlo mientras esperábamos.
  if p_id_cliente is not null then
    select * into v_problema from problemas_entrega where id_cliente = p_id_cliente;
    if found then
      return v_problema;
    end if;
  end if;
  if v_entrega.estado in ('cerrada_ok', 'cerrada_con_diferencias') then
    raise exception using errcode = 'P0001', message = 'entrega_cerrada';
  end if;

  insert into problemas_entrega (entrega_id, tipo, comentario, creado_por, id_cliente)
  values (p_entrega, p_tipo, nullif(btrim(p_comentario), ''), auth.uid(), p_id_cliente)
  returning * into v_problema;

  if v_entrega.estado = 'programada' then
    update entregas set estado = 'en_recepcion' where id = p_entrega;
  end if;
  return v_problema;
end;
$$;

-- ---------------------------------------------------------------- Factura escaneada
-- p_comparacion se guarda tal cual: es la Comparacion de la app más el entero `diferencias`
-- (contarDiferencias), que usa el trigger de avisos (004).
create function registrar_factura(
  p_entrega uuid,
  p_id_cliente uuid,
  p_paginas text[],
  p_estado estado_lectura,
  p_qr jsonb,
  p_texto_ocr text,
  p_emparejado jsonb,
  p_comparacion jsonb
) returns facturas
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_factura facturas;
  v_entrega entregas;
begin
  if rol_actual() is null then
    raise exception using errcode = '42501', message = 'sin_permiso';
  end if;

  if p_id_cliente is not null then
    select * into v_factura from facturas where id_cliente = p_id_cliente;
    if found then
      return v_factura;
    end if;
  end if;

  if p_estado is null then
    raise exception using errcode = 'P0001', message = 'dato_invalido';
  end if;
  select * into v_entrega from entregas where id = p_entrega for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'dato_invalido';
  end if;
  -- Otra vez, ya con la entrega bloqueada: un reintento simultáneo pudo insertarla mientras esperábamos.
  if p_id_cliente is not null then
    select * into v_factura from facturas where id_cliente = p_id_cliente;
    if found then
      return v_factura;
    end if;
  end if;
  if v_entrega.estado in ('cerrada_ok', 'cerrada_con_diferencias') then
    raise exception using errcode = 'P0001', message = 'entrega_cerrada';
  end if;

  insert into facturas (entrega_id, paginas, estado_lectura, qr, texto_ocr, emparejado, comparacion, id_cliente)
  values (p_entrega, coalesce(p_paginas, '{}'), p_estado, p_qr, p_texto_ocr, p_emparejado, p_comparacion, p_id_cliente)
  returning * into v_factura;

  if v_entrega.estado = 'programada' then
    update entregas set estado = 'en_recepcion' where id = p_entrega;
  end if;
  return v_factura;
end;
$$;

-- ---------------------------------------------------------------- Cierre
-- Con "no vino": cerrada_con_diferencias sin más (única excepción al doble chequeo).
-- Si no: ningún renglón pendiente y al menos una factura. cerrada_ok solo si todos los renglones
-- están ok, no hay problemas generales, ninguna factura quedó sin_lectura y ninguna tiene diferencias.
-- Cerrar una entrega ya cerrada la devuelve sin cambios (la cola puede reintentar).
-- p_cerrado_en es la hora del cierre en el teléfono: un cierre hecho antes de la última reapertura
-- (p. ej. un reintento de la cola que llega después de que el admin reabrió) → entrega_cerrada,
-- así no deshace la reapertura.
create function cerrar_entrega(
  p_entrega uuid,
  p_comentario text default null,
  p_cerrado_en timestamptz default now()
) returns entregas
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_entrega entregas;
  v_estado estado_entrega;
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

  if exists (select 1 from problemas_entrega where entrega_id = p_entrega and tipo = 'no_vino') then
    v_estado := 'cerrada_con_diferencias';
  else
    if exists (select 1 from entrega_items where entrega_id = p_entrega and estado = 'pendiente') then
      raise exception using errcode = 'P0001', message = 'faltan_items';
    end if;
    if not exists (select 1 from facturas where entrega_id = p_entrega) then
      raise exception using errcode = 'P0001', message = 'sin_factura';
    end if;
    if not exists (select 1 from entrega_items where entrega_id = p_entrega and estado <> 'ok')
      and not exists (select 1 from problemas_entrega where entrega_id = p_entrega)
      and not exists (
        select 1 from facturas
        where entrega_id = p_entrega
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

-- ---------------------------------------------------------------- Reapertura (solo admin)
-- Vuelve a en_recepcion y anota la hora: las marcas de la cola anteriores a esa hora se rechazan.
-- Si la entrega no está cerrada, la devuelve sin cambios.
create function reabrir_entrega(p_entrega uuid) returns entregas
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
    reabierta_en = now(),
    cerrada_por = null,
    cerrada_en = null
  where id = p_entrega
  returning * into v_entrega;
  return v_entrega;
end;
$$;

-- ---------------------------------------------------------------- Factura repetida
-- Fecha de otra entrega que ya tiene una factura con el mismo CUIT, punto de venta y número
-- (según el QR de ARCA), o null. Es solo una advertencia: la factura se puede guardar igual.
create function factura_ya_usada(p_cuit text, p_pto_vta int, p_nro int, p_entrega uuid) returns date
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
      and f.entrega_id is distinct from p_entrega
    order by e.fecha desc
    limit 1
  );
end;
$$;

-- ---------------------------------------------------------------- Permisos de ejecución
-- Por defecto Postgres deja ejecutar a todos (y Supabase también a anon): solo usuarios logueados.
revoke execute on function
  marcar_item(uuid, estado_item, tipo_problema_item, numeric, text, text, uuid, timestamptz),
  reportar_problema(uuid, tipo_problema_entrega, text, uuid),
  registrar_factura(uuid, uuid, text[], estado_lectura, jsonb, text, jsonb, jsonb),
  cerrar_entrega(uuid, text, timestamptz),
  reabrir_entrega(uuid),
  factura_ya_usada(text, int, int, uuid)
from public, anon;
grant execute on function
  marcar_item(uuid, estado_item, tipo_problema_item, numeric, text, text, uuid, timestamptz),
  reportar_problema(uuid, tipo_problema_entrega, text, uuid),
  registrar_factura(uuid, uuid, text[], estado_lectura, jsonb, text, jsonb, jsonb),
  cerrar_entrega(uuid, text, timestamptz),
  reabrir_entrega(uuid),
  factura_ya_usada(text, int, int, uuid)
to authenticated;

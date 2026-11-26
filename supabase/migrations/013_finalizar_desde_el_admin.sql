-- 013: el admin puede finalizar una entrega por su cuenta (una emergencia: el receptor no la pudo cerrar,
-- se quedó sin batería, la mercadería se recibió de palabra...). Queda marcada como finalizada por el admin
-- para que el historial lo diga.

alter table entregas add column finalizada_por_admin boolean not null default false;

-- ---------------------------------------------------------------- Finalizar (solo admin)
-- No pide nada: ni renglones marcados ni factura. Los renglones pendientes quedan pendientes (nadie los
-- controló). Queda cerrada_ok solo si todos los renglones están ok y no hay nada vigente para revisar
-- (problemas generales, facturas sin lectura o con diferencias); si no, cerrada_con_diferencias.
-- Una entrega ya cerrada se devuelve sin cambios. p_motivo va al comentario del cierre.
create function finalizar_entrega(p_entrega uuid, p_motivo text default null) returns entregas
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_entrega entregas;
  v_estado estado_entrega;
  v_desde timestamptz;
begin
  if not es_admin() then
    raise exception using errcode = 'P0001', message = 'solo_admin';
  end if;

  select * into v_entrega from entregas where id = p_entrega for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'dato_invalido';
  end if;
  if v_entrega.estado in ('cerrada_ok', 'cerrada_con_diferencias') then
    return v_entrega;
  end if;

  v_desde := coalesce(v_entrega.reabierta_en, '-infinity'::timestamptz);
  if exists (select 1 from entrega_items where entrega_id = p_entrega)
    and not exists (select 1 from entrega_items where entrega_id = p_entrega and estado <> 'ok')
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

  update entregas set
    estado = v_estado,
    comentario_cierre = nullif(btrim(coalesce(p_motivo, '')), ''),
    cerrada_por = auth.uid(),
    cerrada_en = now(),
    finalizada_por_admin = true
  where id = p_entrega
  returning * into v_entrega;
  return v_entrega;
end;
$$;

revoke execute on function finalizar_entrega(uuid, text) from public, anon;
grant execute on function finalizar_entrega(uuid, text) to authenticated;

-- ---------------------------------------------------------------- Reabrir (008) limpia la marca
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
    cerrada_en = null,
    finalizada_por_admin = false
  where id = p_entrega
  returning * into v_entrega;
  return v_entrega;
end;
$$;

-- ---------------------------------------------------------------- Aviso de cierre (008): no al que la finalizó
-- Si la finalizó el admin, no tiene sentido avisarle a él mismo. (Al receptor le avisa la app con
-- avisar_receptor('finalizada').)
create or replace function avisar_cierre() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_diferencias int;
  v_desde timestamptz := coalesce(new.reabierta_en, '-infinity'::timestamptz);
begin
  if new.finalizada_por_admin then
    return null;
  end if;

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

-- ---------------------------------------------------------------- avisar_receptor (012) + 'finalizada'
create or replace function avisar_receptor(
  p_accion text,
  p_entrega uuid,
  -- Solo para 'borrada' (la entrega ya no está para buscarlos):
  p_proveedor uuid default null,
  p_fecha date default null
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_proveedor text;
  v_fecha date;
  v_productos int := 0;
  v_nota text;
begin
  if not es_admin() then
    raise exception 'Solo el administrador avisa cambios de entregas' using errcode = '42501';
  end if;
  if p_accion not in ('nueva', 'editada', 'borrada', 'reabierta', 'nota', 'finalizada') then
    raise exception 'Acción desconocida: %', p_accion using errcode = '22023';
  end if;

  if p_accion = 'borrada' then
    select nombre into v_proveedor from proveedores where id = p_proveedor;
    v_fecha := p_fecha;
  else
    select pr.nombre, e.fecha, (select count(*) from entrega_items i where i.entrega_id = e.id), e.nota
      into v_proveedor, v_fecha, v_productos, v_nota
      from entregas e join proveedores pr on pr.id = e.proveedor_id
      where e.id = p_entrega;
  end if;
  if v_proveedor is null or v_fecha is null then
    return; -- no hay nada que contar (entrega o proveedor que ya no están)
  end if;
  if p_accion = 'nota' and coalesce(btrim(v_nota), '') = '' then
    return; -- se borró la anotación: no hay nada que avisar
  end if;

  perform avisar(jsonb_build_object(
    'tipo', 'entrega_admin',
    'accion', p_accion,
    'proveedor', v_proveedor,
    'fecha', v_fecha,
    'productos', v_productos,
    'nota', v_nota,
    -- "Hoy" en Argentina, para que el texto diga "hoy" / "mañana" y suene si es para hoy.
    'hoy', (now() at time zone 'America/Argentina/Buenos_Aires')::date,
    'entrega_id', p_entrega
  ));
end;
$$;

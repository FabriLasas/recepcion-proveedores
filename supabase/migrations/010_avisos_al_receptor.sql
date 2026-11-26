-- 010: avisos al receptor cuando el admin carga, edita, borra o reabre una entrega (por si en el día
-- aparece una entrega nueva o cambia una que ya estaba). La llama la app del admin después de guardar,
-- y manda el evento por el mismo camino que los avisos al admin (avisar() de 004 → Edge Function
-- `notificar`), que lo despacha a los teléfonos del receptor. No deja fila en `avisos` (la campanita es
-- del admin).
--
-- Es una función aparte (y no un trigger) porque crear o editar una entrega son varios pedidos seguidos
-- (la entrega y después sus renglones): un trigger avisaría antes de que estén los productos, y varias
-- veces por un mismo guardado.

create function avisar_receptor(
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
begin
  if not es_admin() then
    raise exception 'Solo el administrador avisa cambios de entregas' using errcode = '42501';
  end if;
  if p_accion not in ('nueva', 'editada', 'borrada', 'reabierta') then
    raise exception 'Acción desconocida: %', p_accion using errcode = '22023';
  end if;

  if p_accion = 'borrada' then
    select nombre into v_proveedor from proveedores where id = p_proveedor;
    v_fecha := p_fecha;
  else
    select pr.nombre, e.fecha, (select count(*) from entrega_items i where i.entrega_id = e.id)
      into v_proveedor, v_fecha, v_productos
      from entregas e join proveedores pr on pr.id = e.proveedor_id
      where e.id = p_entrega;
  end if;
  if v_proveedor is null or v_fecha is null then
    return; -- no hay nada que contar (entrega o proveedor que ya no están)
  end if;

  perform avisar(jsonb_build_object(
    'tipo', 'entrega_admin',
    'accion', p_accion,
    'proveedor', v_proveedor,
    'fecha', v_fecha,
    'productos', v_productos,
    -- "Hoy" en Argentina, para que el texto diga "hoy" / "mañana" y suene si es para hoy.
    'hoy', (now() at time zone 'America/Argentina/Buenos_Aires')::date,
    'entrega_id', p_entrega
  ));
end;
$$;

revoke execute on function avisar_receptor(text, uuid, uuid, date) from public, anon;
grant execute on function avisar_receptor(text, uuid, uuid, date) to authenticated;

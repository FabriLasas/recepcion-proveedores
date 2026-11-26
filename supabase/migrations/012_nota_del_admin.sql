-- 012: anotación del admin en cada entrega ("viene con 2 cajas de más", "revisar vencimientos"). La escribe
-- al cargarla o después, desde el detalle (también con la entrega cerrada, como registro). El receptor la
-- lee arriba de la recepción (receptor_lee de 002 ya le deja leer la columna).
alter table entregas add column nota text check (nota is null or char_length(nota) <= 1000);

-- avisar_receptor (010) suma la acción 'nota': cuando el admin cambia la anotación de una entrega que
-- todavía no se cerró, al receptor le llega el texto en la notificación.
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
  if p_accion not in ('nueva', 'editada', 'borrada', 'reabierta', 'nota') then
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

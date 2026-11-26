-- 002: permisos (RLS) de Recepción de Proveedores.
-- admin: todo. receptor: lee el catálogo y las entregas hasta mañana; crea alias; sube archivos.
-- Los cambios de estado (marcar, reportar, factura, cerrar, reabrir) van solo por las funciones de 003.

-- ---------------------------------------------------------------- Privilegios de tabla
-- Supabase da estos privilegios de fábrica a `authenticated`; los ponemos explícitos para que la
-- base de pruebas (PGlite) se comporte igual. Quien restringe es RLS, no los grants.
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
-- Lo mismo para las tablas de migraciones posteriores (004, 005, ...), como hace Supabase.
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;

-- ---------------------------------------------------------------- Quién soy
-- security definer: leen `usuarios` sin pasar por su RLS (si no, las policies de usuarios se llaman a sí mismas).
-- Un usuario inactivo o sin fila en `usuarios` no tiene rol: no ve ni puede nada.

create function rol_actual() returns rol_usuario
language sql stable security definer set search_path = public, pg_temp as $$
  select rol from usuarios where id = auth.uid() and activo
$$;

create function es_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(rol_actual() = 'admin', false)
$$;

revoke execute on function rol_actual(), es_admin() from public, anon;
grant execute on function rol_actual(), es_admin() to authenticated;

-- ---------------------------------------------------------------- RLS
alter table usuarios enable row level security;
alter table dispositivos enable row level security;
alter table proveedores enable row level security;
alter table productos enable row level security;
alter table alias_productos enable row level security;
alter table entregas enable row level security;
alter table entrega_items enable row level security;
alter table problemas_entrega enable row level security;
alter table facturas enable row level security;
alter table avisos enable row level security;

-- admin: todo, en todas las tablas. `(select ...)` para que se evalúe una vez por consulta y no por fila.
create policy admin_todo on usuarios for all to authenticated
  using ((select es_admin())) with check ((select es_admin()));
create policy admin_todo on dispositivos for all to authenticated
  using ((select es_admin())) with check ((select es_admin()));
create policy admin_todo on proveedores for all to authenticated
  using ((select es_admin())) with check ((select es_admin()));
create policy admin_todo on productos for all to authenticated
  using ((select es_admin())) with check ((select es_admin()));
create policy admin_todo on alias_productos for all to authenticated
  using ((select es_admin())) with check ((select es_admin()));
create policy admin_todo on entregas for all to authenticated
  using ((select es_admin())) with check ((select es_admin()));
create policy admin_todo on entrega_items for all to authenticated
  using ((select es_admin())) with check ((select es_admin()));
create policy admin_todo on problemas_entrega for all to authenticated
  using ((select es_admin())) with check ((select es_admin()));
create policy admin_todo on facturas for all to authenticated
  using ((select es_admin())) with check ((select es_admin()));
create policy admin_todo on avisos for all to authenticated
  using ((select es_admin())) with check ((select es_admin()));

-- Cada usuario lee su propia fila (la app la usa para saber nombre y rol).
create policy usuario_lee_su_fila on usuarios for select to authenticated
  using (id = (select auth.uid()) and activo);

-- receptor: lee el catálogo.
create policy receptor_lee on proveedores for select to authenticated
  using ((select rol_actual()) = 'receptor');
create policy receptor_lee on productos for select to authenticated
  using ((select rol_actual()) = 'receptor');

-- receptor: lee y crea alias (al emparejar a mano), sin update ni delete.
create policy receptor_lee on alias_productos for select to authenticated
  using ((select rol_actual()) = 'receptor');
create policy receptor_crea on alias_productos for insert to authenticated
  with check ((select rol_actual()) = 'receptor');

-- receptor: entregas con fecha hasta mañana, y sus renglones, problemas y facturas. Solo lectura:
-- escribe vía las funciones de 003.
create policy receptor_lee on entregas for select to authenticated
  using ((select rol_actual()) = 'receptor' and fecha <= current_date + 1);
create policy receptor_lee on entrega_items for select to authenticated
  using (
    (select rol_actual()) = 'receptor'
    and exists (select 1 from entregas e where e.id = entrega_items.entrega_id and e.fecha <= current_date + 1)
  );
create policy receptor_lee on problemas_entrega for select to authenticated
  using (
    (select rol_actual()) = 'receptor'
    and exists (select 1 from entregas e where e.id = problemas_entrega.entrega_id and e.fecha <= current_date + 1)
  );
create policy receptor_lee on facturas for select to authenticated
  using (
    (select rol_actual()) = 'receptor'
    and exists (select 1 from entregas e where e.id = facturas.entrega_id and e.fecha <= current_date + 1)
  );

-- ---------------------------------------------------------------- Storage
-- Buckets privados (lectura con URLs firmadas). Path de cada archivo: <entrega_id>/<archivo>.
insert into storage.buckets (id, name, public) values
  ('facturas', 'facturas', false),
  ('problemas', 'problemas', false)
on conflict (id) do nothing;

-- admin: todo en los dos buckets.
create policy recepcion_admin_todo on storage.objects for all to authenticated
  using (bucket_id in ('facturas', 'problemas') and (select public.es_admin()))
  with check (bucket_id in ('facturas', 'problemas') and (select public.es_admin()));

-- receptor: sube (insert) y lee, sin update ni delete, en la carpeta de una entrega que puede ver.
create policy recepcion_receptor_sube on storage.objects for insert to authenticated
  with check (
    bucket_id in ('facturas', 'problemas')
    and (select public.rol_actual()) = 'receptor'
    and array_length(storage.foldername(name), 1) = 1
    and exists (
      select 1 from public.entregas e
      where e.id::text = (storage.foldername(name))[1] and e.fecha <= current_date + 1
    )
  );
create policy recepcion_receptor_lee on storage.objects for select to authenticated
  using (
    bucket_id in ('facturas', 'problemas')
    and (select public.rol_actual()) = 'receptor'
    and exists (
      select 1 from public.entregas e
      where e.id::text = (storage.foldername(name))[1] and e.fecha <= current_date + 1
    )
  );

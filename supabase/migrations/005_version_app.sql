-- 005: última versión de la app publicada (para avisar que hay que actualizar).
-- Fila única: id siempre es 1.
create table version_app (
  id int primary key default 1 check (id = 1),
  ultima_version text not null check (ultima_version ~ '^\d+\.\d+\.\d+$'),
  obligatoria boolean not null default false,
  notas text
);

insert into version_app (ultima_version) values ('1.0.0');

-- Permisos: todos los usuarios con rol la leen; solo el admin la cambia (los grants vienen de 002).
alter table version_app enable row level security;
create policy admin_todo on version_app for all to authenticated
  using ((select es_admin())) with check ((select es_admin()));
create policy usuario_lee on version_app for select to authenticated
  using ((select rol_actual()) is not null);

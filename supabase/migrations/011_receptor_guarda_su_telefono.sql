-- 011: el receptor guarda el token de su teléfono para recibir los avisos de 010.
-- En 002 `dispositivos` era solo del admin: el upsert de la app (push.service) se rechazaba sin avisar.
-- Cada usuario ve, crea, cambia y borra solo sus filas (el borrado es el de cerrar sesión).
create policy propio on dispositivos for all to authenticated
  using (usuario_id = (select auth.uid()) and (select rol_actual()) is not null)
  with check (usuario_id = (select auth.uid()) and (select rol_actual()) is not null);

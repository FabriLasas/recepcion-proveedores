-- 006: bucket público `apk` con el instalador firmado de la app.
-- Link fijo: <proyecto>/storage/v1/object/public/apk/<archivo>. Lo sube el admin desde el panel
-- de Supabase; no hay policies sobre storage.objects para este bucket (nadie lo lista ni lo escribe
-- desde la app; la descarga pública no necesita policy).
insert into storage.buckets (id, name, public) values ('apk', 'apk', true)
on conflict (id) do nothing;

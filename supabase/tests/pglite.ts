// Base de pruebas: PGlite (Postgres en memoria) con los stubs de lo que Supabase
// trae de fábrica (roles, auth.users, auth.uid(), realtime, storage) y las
// migraciones de supabase/migrations aplicadas en orden.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const CARPETA_MIGRACIONES = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'migrations');

const STUBS_SUPABASE = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  create publication supabase_realtime;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated;
  grant select, insert, update, delete on storage.objects to anon, authenticated;
  create function storage.foldername(name text) returns text[] language sql immutable as $$
    select string_to_array(regexp_replace(name, '/[^/]*$', ''), '/')
  $$;
  grant execute on function storage.foldername(text) to anon, authenticated;
`;

/** Migraciones a aplicar, en orden. La 004 (pg_net + triggers de notificación) no corre en PGlite. */
function archivosDeMigracion(): string[] {
  return readdirSync(CARPETA_MIGRACIONES)
    .filter((f) => f.endsWith('.sql') && !f.startsWith('004_'))
    .sort();
}

/** PGlite nuevo, con los stubs de Supabase y las migraciones aplicadas (salvo 004_*). */
export async function crearBase(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(STUBS_SUPABASE);
  for (const archivo of archivosDeMigracion()) {
    await db.exec(readFileSync(join(CARPETA_MIGRACIONES, archivo), 'utf8'));
  }
  return db;
}

/**
 * Corre `fn` con la sesión de un usuario logueado (rol `authenticated` y `auth.uid()` = id).
 * Al terminar, haya fallado o no, vuelve al rol dueño y limpia el usuario.
 */
export async function comoUsuario<T>(db: PGlite, id: string, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${id}', false);`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  }
}

/** Crea una cuenta en auth.users y su fila en public.usuarios con el rol dado; devuelve el id. */
export async function crearUsuario(db: PGlite, rol: 'admin' | 'receptor'): Promise<string> {
  const id = randomUUID();
  await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${rol}-${id.slice(0, 8)}@prueba.local`]);
  await db.query(`insert into public.usuarios (id, nombre, rol) values ($1, $2, $3)`, [id, `${rol} ${id.slice(0, 8)}`, rol]);
  return id;
}

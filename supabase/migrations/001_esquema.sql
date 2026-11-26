-- 001: esquema inicial de Recepción de Proveedores.
-- Los permisos (RLS) y las funciones que cambian estados van en migraciones aparte.

-- ---------------------------------------------------------------- Tipos
create type rol_usuario as enum ('admin', 'receptor');
create type estado_entrega as enum ('programada', 'en_recepcion', 'cerrada_ok', 'cerrada_con_diferencias');
create type estado_item as enum ('pendiente', 'ok', 'problema');
create type tipo_problema_item as enum ('faltante', 'cantidad_distinta', 'mal_estado', 'producto_equivocado', 'otro');
create type tipo_problema_entrega as enum ('no_vino', 'fuera_horario', 'otro');
create type unidad as enum ('kg', 'g', 'unidad', 'caja', 'bulto', 'litro', 'docena');
create type estado_lectura as enum ('leida', 'sin_lectura');

-- ---------------------------------------------------------------- Personas y dispositivos
create table usuarios (
  id uuid primary key references auth.users (id) on delete restrict,
  nombre text not null,
  rol rol_usuario not null,
  activo boolean not null default true
);

create table dispositivos (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references usuarios (id) on delete restrict,
  token_fcm text not null unique,
  actualizado_en timestamptz not null default now()
);

-- ---------------------------------------------------------------- Catálogo
create table proveedores (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  cuit text check (cuit ~ '^\d{11}$'),
  telefono text,
  nota text,
  activo boolean not null default true
);

create table productos (
  id uuid primary key default gen_random_uuid(),
  proveedor_id uuid not null references proveedores (id) on delete restrict,
  nombre text not null,
  unidad unidad not null,
  activo boolean not null default true
);

-- Cómo aparece escrito un producto en la factura de cada proveedor (texto ya normalizado).
create table alias_productos (
  id uuid primary key default gen_random_uuid(),
  proveedor_id uuid not null references proveedores (id) on delete restrict,
  producto_id uuid not null references productos (id) on delete restrict,
  texto text not null,
  creado_en timestamptz not null default now(),
  unique (proveedor_id, texto)
);

-- ---------------------------------------------------------------- Entregas
create table entregas (
  id uuid primary key default gen_random_uuid(),
  proveedor_id uuid not null references proveedores (id) on delete restrict,
  fecha date not null,
  estado estado_entrega not null default 'programada',
  comentario_cierre text,
  creada_por uuid not null references usuarios (id) on delete restrict,
  cerrada_por uuid references usuarios (id) on delete restrict,
  cerrada_en timestamptz,
  reabierta_en timestamptz,
  creada_en timestamptz not null default now()
);

create table entrega_items (
  id uuid primary key default gen_random_uuid(),
  entrega_id uuid not null references entregas (id) on delete cascade,
  producto_id uuid not null references productos (id) on delete restrict,
  cantidad_pedida numeric(12, 3) not null,
  estado estado_item not null default 'pendiente',
  tipo_problema tipo_problema_item,
  cantidad_recibida numeric(12, 3),
  comentario text,
  foto_path text,
  marcado_por uuid references usuarios (id) on delete restrict,
  marcado_en timestamptz,
  id_cliente uuid unique -- generado en el teléfono: hace idempotente el envío de la cola
);

create table problemas_entrega (
  id uuid primary key default gen_random_uuid(),
  entrega_id uuid not null references entregas (id) on delete restrict,
  tipo tipo_problema_entrega not null,
  comentario text,
  creado_por uuid not null references usuarios (id) on delete restrict,
  creado_en timestamptz not null default now(),
  id_cliente uuid unique
);

create table facturas (
  id uuid primary key default gen_random_uuid(),
  entrega_id uuid not null references entregas (id) on delete restrict,
  paginas text[] not null default '{}', -- paths en Storage, una por página escaneada
  estado_lectura estado_lectura not null default 'sin_lectura',
  qr jsonb,
  texto_ocr text,
  emparejado jsonb,
  comparacion jsonb, -- incluye la cuenta de diferencias
  id_cliente uuid unique,
  creada_en timestamptz not null default now()
);

-- ---------------------------------------------------------------- Avisos
create table avisos (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references usuarios (id) on delete restrict,
  entrega_id uuid references entregas (id) on delete restrict,
  titulo text not null,
  cuerpo text not null default '',
  prioridad text not null default 'normal' check (prioridad in ('normal', 'alta')),
  leido boolean not null default false,
  creado_en timestamptz not null default now()
);

-- ---------------------------------------------------------------- Índices
create index entregas_fecha_idx on entregas (fecha);
create index entrega_items_entrega_idx on entrega_items (entrega_id);
create index avisos_usuario_creado_idx on avisos (usuario_id, creado_en desc);
-- Para detectar la misma factura cargada dos veces (clave de la factura según el QR de ARCA).
create index facturas_qr_idx on facturas ((qr ->> 'cuit'), (qr ->> 'ptoVta'), (qr ->> 'nroCmp'));

-- ---------------------------------------------------------------- Realtime
alter publication supabase_realtime add table entregas, entrega_items, problemas_entrega, facturas, avisos;

-- 009: proveedores que siempre llegan con remito (nunca factura), como Lácteos del Valle y Panadería Sol.
-- Con la marca, el cierre no exige que el papel escaneado diga "factura"/"remito" ni traiga el QR de ARCA:
-- se compara igual renglón por renglón.

alter table public.proveedores
  add column if not exists llega_con_remito boolean not null default false;

comment on column public.proveedores.llega_con_remito is
  'Siempre manda remito (sin factura ni QR): el cierre no pide que el papel parezca una factura.';

-- =============================================================================
-- HU-109 — Recuperación de carrito abandonado
-- =============================================================================
-- Foto del carrito cuando el comprador ya dio su correo en el checkout. Si pasa
-- el umbral sin comprar, se le envía UN recordatorio con un enlace de
-- recuperación (token opaco). Al comprar se marca recuperado; desde el correo
-- puede darse de baja. Aditiva e idempotente. Plano de TIENDA.
-- =============================================================================

create table if not exists public.abandoned_carts (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null,
  email             text not null,
  customer_name     text,
  items             jsonb not null default '[]'::jsonb,
  subtotal          numeric(14,2) not null default 0,
  currency          text not null default 'COP',
  locale            text,
  token             text not null unique,
  status            text not null default 'open',
  last_activity_at  timestamptz not null default now(),
  reminded_at       timestamptz,
  recovered_at      timestamptz,
  recovered_order   text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint abandoned_carts_status_chk check (status in ('open','reminded','recovered','opted_out','expired'))
);

-- Un solo carrito "vivo" por correo y tienda.
create unique index if not exists abandoned_carts_live_uk
  on public.abandoned_carts (tenant_id, lower(email)) where status in ('open','reminded');
-- Barrido de recordatorios.
create index if not exists abandoned_carts_due_idx
  on public.abandoned_carts (tenant_id, status, last_activity_at);

-- RLS: datos personales → sin acceso anónimo; solo panel/máquina (is_admin) de SU tenant.
alter table public.abandoned_carts enable row level security;
drop policy if exists abandoned_carts_admin_all on public.abandoned_carts;
create policy abandoned_carts_admin_all on public.abandoned_carts
  for all to authenticated
  using      (tenant_id = (auth.jwt()->>'tenant_id')::uuid and coalesce((auth.jwt()->>'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt()->>'tenant_id')::uuid and coalesce((auth.jwt()->>'is_admin')::boolean, false));

-- Configuración por tienda (apagado por defecto).
alter table public.store_config add column if not exists abandoned_cart_enabled boolean not null default false;
alter table public.store_config add column if not exists abandoned_cart_delay_hours integer not null default 4;
do $$ begin
  alter table public.store_config add constraint store_config_abandoned_delay_chk check (abandoned_cart_delay_hours between 1 and 72);
exception when duplicate_object then null; end $$;

comment on table public.abandoned_carts is 'HU-109: carritos con correo conocido para el recordatorio de compra.';

-- Rollback:
--   drop table if exists public.abandoned_carts;
--   alter table public.store_config drop column if exists abandoned_cart_enabled, drop column if exists abandoned_cart_delay_hours;

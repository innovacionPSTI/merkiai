-- ============================================================================
-- e17/114 · E25 · HU-486 · Configuración del punto de venta por tienda (antes
-- fija en el código). Una fila por tenant; sin fila rigen los valores por defecto.
-- Aditiva e idempotente. Requiere e17/110.
-- ============================================================================
create table if not exists public.pos_settings (
  tenant_id                 uuid        primary key,
  max_discount_pct          numeric(5,2) not null default 10 check (max_discount_pct between 0 and 100),
  lock_after_minutes        int          not null default 5  check (lock_after_minutes between 1 and 240),
  max_pin_attempts          int          not null default 5  check (max_pin_attempts between 3 and 20),
  customer_retention_months int          not null default 12 check (customer_retention_months between 1 and 60),
  receipt_header            text,
  receipt_footer            text         not null default 'Gracias por tu compra',
  tip_percents              int[]        not null default '{0,5,10}',
  alert_offline_minutes     int          not null default 120 check (alert_offline_minutes between 10 and 2880),
  alert_session_hours       int          not null default 16  check (alert_session_hours between 1 and 72),
  updated_at                timestamptz  not null default now()
);

alter table public.pos_settings enable row level security;
drop policy if exists pos_settings_admin_all on public.pos_settings;
create policy pos_settings_admin_all on public.pos_settings for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

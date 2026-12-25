-- ============================================================================
-- e17/137 · E8/E29 · HU-527 · Preferencias de comunicación por cliente.
--   Historial **solo de inserción** del consentimiento por canal (boletín,
--   WhatsApp, SMS): quién (correo), qué (concedido/retirado), por dónde
--   (checkout, cuenta, sitio, enlace de baja, panel, proveedor) y cuándo.
--   El estado vigente es el último registro por (correo, canal).
-- Aditiva e idempotente. Independiente de otras migraciones.
-- ============================================================================
create table if not exists public.customer_consents (
  id          bigserial    primary key,
  tenant_id   uuid         not null,
  email       text         not null check (email = lower(email) and position('@' in email) > 1 and length(email) <= 320),
  channel     text         not null check (channel in ('newsletter', 'whatsapp', 'sms')),
  granted     boolean      not null,
  source      text         not null check (source in ('checkout', 'cuenta', 'sitio', 'baja', 'panel', 'proveedor', 'importacion')),
  created_at  timestamptz  not null default now()
);

create index if not exists customer_consents_tenant_email_idx
  on public.customer_consents (tenant_id, email, channel, created_at desc);

alter table public.customer_consents enable row level security;
drop policy if exists customer_consents_admin_all on public.customer_consents;
create policy customer_consents_admin_all on public.customer_consents for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

comment on table public.customer_consents is 'HU-527 · historial de consentimiento de comunicación por cliente y canal (solo inserción; el vigente es el último).';

-- Rollback:
--   drop table if exists public.customer_consents;

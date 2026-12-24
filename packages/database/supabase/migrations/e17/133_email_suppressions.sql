-- ============================================================================
-- e17/133 · E8 · HU-161 (cierre) · Lista de supresión de correo por tienda.
--   Rebotes duros y quejas (webhook del proveedor o rechazo permanente SMTP) y
--   altas manuales del admin. No se envía ningún correo a una dirección suprimida.
-- Aditiva e idempotente. Independiente de otras migraciones.
-- ============================================================================
create table if not exists public.email_suppressions (
  id          bigserial    primary key,
  tenant_id   uuid         not null,
  email       text         not null check (email = lower(email) and position('@' in email) > 1 and length(email) <= 320),
  reason      text         not null check (reason in ('bounce', 'complaint', 'manual')),
  source      text         not null default 'manual' check (source in ('webhook', 'smtp', 'manual')),
  detail      text,
  created_at  timestamptz  not null default now(),
  unique (tenant_id, email)
);

alter table public.email_suppressions enable row level security;
drop policy if exists email_suppressions_admin_all on public.email_suppressions;
create policy email_suppressions_admin_all on public.email_suppressions for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

comment on table public.email_suppressions is 'HU-161 · direcciones a las que la tienda no envía correo (rebote duro, queja o manual).';

-- Rollback:
--   drop table if exists public.email_suppressions;

-- ============================================================================
-- e17/130 · E25 · HU-522 / HU-523 · Asesor obligatorio y metas por sede.
--   · pos_settings.require_salesperson: la caja no cobra sin elegir asesor
--     (las ventas que lleguen sin él desde una caja desactualizada se aceptan y
--     se marcan `no_salesperson` para corregirlas en el panel).
--   · pos_location_goals: meta mensual de ventas netas por sede ('YYYY-MM').
-- Aditiva e idempotente. Requiere e17/114 (pos_settings) y e17/123 (pos_goals).
-- ============================================================================
alter table public.pos_settings add column if not exists require_salesperson boolean not null default false;

create table if not exists public.pos_location_goals (
  id           bigserial     primary key,
  tenant_id    uuid          not null,
  location_id  bigint        not null,
  period       text          not null check (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  target       numeric(14,2) not null check (target > 0),
  created_at   timestamptz   not null default now(),
  updated_at   timestamptz   not null default now(),
  unique (tenant_id, location_id, period)
);
create index if not exists pos_location_goals_tenant_period_idx on public.pos_location_goals (tenant_id, period);

alter table public.pos_location_goals enable row level security;
drop policy if exists pos_location_goals_admin_all on public.pos_location_goals;
create policy pos_location_goals_admin_all on public.pos_location_goals for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

comment on table public.pos_location_goals is 'HU-523 · meta mensual de ventas netas de la caja por sede.';

-- Rollback:
--   drop table if exists public.pos_location_goals;
--   alter table public.pos_settings drop column if exists require_salesperson;

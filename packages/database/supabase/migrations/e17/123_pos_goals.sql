-- ============================================================================
-- e17/123 · E25 · HU-512 · Metas y comisiones por asesor.
--   Una meta por asesor (pos_operators) y mes ('YYYY-MM'): monto objetivo de
--   ventas netas, % de comisión sobre lo vendido y % adicional al cumplir la meta.
--   El avance se calcula de las ventas atribuidas (orders.salesperson_id).
-- Aditiva e idempotente. Requiere e17/111 (orders.salesperson_id).
-- ============================================================================
create table if not exists public.pos_goals (
  id              bigserial    primary key,
  tenant_id       uuid         not null,
  operator_id     bigint       not null references public.pos_operators(id) on delete cascade,
  period          text         not null check (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  target          numeric(14,2) not null check (target >= 0),
  commission_pct  numeric(5,2) not null default 0 check (commission_pct between 0 and 100),
  bonus_pct       numeric(5,2) not null default 0 check (bonus_pct between 0 and 100),
  created_at      timestamptz  not null default now(),
  updated_at      timestamptz  not null default now(),
  unique (tenant_id, operator_id, period)
);

create index if not exists pos_goals_tenant_period_idx on public.pos_goals (tenant_id, period);

alter table public.pos_goals enable row level security;
drop policy if exists pos_goals_admin_all on public.pos_goals;
create policy pos_goals_admin_all on public.pos_goals for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

-- =============================================================================
-- E16 · HU-145 — Riesgo de fraude/anomalía por pedido (señal para revisión humana).
-- =============================================================================
-- * Un registro por pedido: puntaje 0–100, nivel y señales disparadas (sin datos
--   personales: solo reglas y conteos). Nunca cancela ni bloquea pedidos.
-- * `review_status`: pending → legit | hold (decisión del operador, auditada).
-- * Solo el panel (claim is_admin). Se borra con el pedido.
-- Idempotente. Aplicar en el proyecto Supabase del PLANO DE TIENDA.
-- =============================================================================

create table if not exists public.order_risk (
  tenant_id      uuid        not null,
  order_id       bigint      not null references public.orders(id) on delete cascade,
  score          integer     not null default 0 check (score between 0 and 100),
  level          text        not null default 'low' check (level in ('low', 'medium', 'high')),
  signals        jsonb       not null default '[]'::jsonb,
  review_status  text        not null default 'none' check (review_status in ('none', 'pending', 'legit', 'hold')),
  reviewed_by    text,
  reviewed_at    timestamptz,
  computed_at    timestamptz not null default now(),
  primary key (tenant_id, order_id)
);
create index if not exists order_risk_tenant_level_idx on public.order_risk (tenant_id, level, review_status);

alter table public.order_risk enable row level security;
drop policy if exists order_risk_admin_all on public.order_risk;
create policy order_risk_admin_all on public.order_risk for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

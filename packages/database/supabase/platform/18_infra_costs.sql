-- =============================================================================
-- Plataforma · HU-200 AC-7 — Costo mensual por destino de datos dedicado
-- =============================================================================
-- · tenant_infra_config.monthly_cost_cents / cost_currency: lo que cuesta al mes la
--   BD (o instancia) dedicada de la tienda. La consola lo compara con el precio
--   del plan para ver el margen por destino.
-- Aditiva e idempotente. Aplicar en el Supabase de PLATAFORMA (después de la 10).
-- =============================================================================

alter table public.tenant_infra_config add column if not exists monthly_cost_cents bigint;
alter table public.tenant_infra_config add column if not exists cost_currency text not null default 'USD';
do $$ begin
  alter table public.tenant_infra_config add constraint tenant_infra_config_cost_chk
    check ((monthly_cost_cents is null or monthly_cost_cents >= 0) and cost_currency ~ '^[A-Z]{3}$');
exception when duplicate_object then null; end $$;

comment on column public.tenant_infra_config.monthly_cost_cents is 'HU-200 AC-7: costo mensual del destino dedicado, en centavos de cost_currency.';

-- Rollback:
--   alter table public.tenant_infra_config drop constraint if exists tenant_infra_config_cost_chk,
--     drop column if exists cost_currency, drop column if exists monthly_cost_cents;

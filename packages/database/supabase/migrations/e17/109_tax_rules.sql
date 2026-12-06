-- =============================================================================
-- E6 · HU-149 — Impuestos por clase de producto y región.
-- =============================================================================
-- * tax_classes: clases de impuesto de la tienda (p. ej. «General 19 %»,
--   «Reducido 5 %», «Excluido»). Una puede ser la clase por defecto.
-- * products.tax_class_id: clase del producto (NULL = la por defecto).
-- * tax_rules: tarifa por clase y destino (país y, opcional, región/departamento),
--   con nombre del impuesto (IVA, INC, VAT…). Gana la regla más específica.
-- * orders.tax_breakdown: desglose del impuesto calculado en el checkout.
-- Sin reglas configuradas, el checkout sigue usando la tarifa del mercado (HU-467):
-- cero regresión. Si un pedido usa reglas, cada línea guarda su `tax_rate` en
-- `items`, que es lo que toma la factura electrónica (HU-166).
-- Idempotente. Aplicar en el PLANO DE TIENDA.
-- =============================================================================

create table if not exists public.tax_classes (
  id          bigserial   primary key,
  tenant_id   uuid        not null,
  name        text        not null,
  is_default  boolean     not null default false,
  created_at  timestamptz not null default now(),
  unique (tenant_id, name)
);
create unique index if not exists tax_classes_one_default on public.tax_classes (tenant_id) where is_default;

create table if not exists public.tax_rules (
  id            bigserial     primary key,
  tenant_id     uuid          not null,
  tax_class_id  bigint        not null references public.tax_classes (id) on delete cascade,
  country       text,
  region        text,
  rate          numeric(6, 3) not null check (rate >= 0 and rate <= 100),
  tax_name      text          not null default 'IVA',
  created_at    timestamptz   not null default now(),
  check (region is null or country is not null)
);
create index if not exists tax_rules_tenant_idx on public.tax_rules (tenant_id, tax_class_id);
create unique index if not exists tax_rules_scope_uniq on public.tax_rules (tenant_id, tax_class_id, coalesce(country, ''), coalesce(region, ''));

alter table public.products add column if not exists tax_class_id bigint references public.tax_classes (id) on delete set null;
alter table public.orders add column if not exists tax_breakdown jsonb;
comment on column public.orders.tax_breakdown is 'HU-149: [{ name, rate, base, tax }] por impuesto y tarifa.';

alter table public.tax_classes enable row level security;
alter table public.tax_rules   enable row level security;
do $$ declare t text; begin
  foreach t in array array['tax_classes', 'tax_rules'] loop
    execute format('drop policy if exists %1$s_admin_all on public.%1$s', t);
    execute format($p$create policy %1$s_admin_all on public.%1$s for all to authenticated
      using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
      with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))$p$, t);
    -- Las reglas son públicas dentro de la tienda (el checkout las usa para calcular).
    execute format('drop policy if exists %1$s_tenant_read on public.%1$s', t);
    execute format($p$create policy %1$s_tenant_read on public.%1$s for select to authenticated
      using (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid)$p$, t);
  end loop;
end $$;

-- Rollback (staging):
--   alter table public.products drop column if exists tax_class_id;
--   alter table public.orders drop column if exists tax_breakdown;
--   drop table if exists public.tax_rules, public.tax_classes;

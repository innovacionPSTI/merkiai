-- ============================================================================
-- e17/124 · E25 · HU-511 · Seriales, lotes y vencimientos.
--   - product_variants.tracking: none | serial | lot.
--   - stock_lots: lotes recibidos por sede con su vencimiento.
--   - stock_serials: cada serial con su estado (in_stock | sold | returned).
--   - order_item_traces: qué serial o lote salió en cada pedido (garantías y
--     trazabilidad; se consulta por código).
-- Aditiva e idempotente. Requiere e17/110 (POS) y e17/76 (locations).
-- ============================================================================

alter table public.product_variants add column if not exists tracking text not null default 'none';
do $$ begin
  alter table public.product_variants add constraint product_variants_tracking_chk check (tracking in ('none', 'serial', 'lot'));
exception when duplicate_object then null; end $$;

create table if not exists public.stock_lots (
  id           bigserial    primary key,
  tenant_id    uuid         not null,
  variant_id   bigint       not null references public.product_variants(id) on delete cascade,
  lot_code     text         not null check (char_length(lot_code) between 1 and 60),
  expires_on   date,
  location_id  bigint       references public.locations(id) on delete set null,
  received_qty numeric(14,3) not null default 0,
  created_at   timestamptz  not null default now(),
  updated_at   timestamptz  not null default now()
);
create unique index if not exists stock_lots_tenant_variant_lot_loc_uk on public.stock_lots (tenant_id, variant_id, lot_code, coalesce(location_id, 0));
create index if not exists stock_lots_tenant_expires_idx on public.stock_lots (tenant_id, expires_on) where expires_on is not null;

create table if not exists public.stock_serials (
  id           bigserial    primary key,
  tenant_id    uuid         not null,
  variant_id   bigint       not null references public.product_variants(id) on delete cascade,
  serial       text         not null check (char_length(serial) between 1 and 80),
  status       text         not null default 'in_stock' check (status in ('in_stock', 'sold', 'returned')),
  location_id  bigint       references public.locations(id) on delete set null,
  order_id     bigint       references public.orders(id) on delete set null,
  sold_at      timestamptz,
  created_at   timestamptz  not null default now(),
  updated_at   timestamptz  not null default now(),
  unique (tenant_id, variant_id, serial)
);
create index if not exists stock_serials_tenant_serial_idx on public.stock_serials (tenant_id, serial);

create table if not exists public.order_item_traces (
  id          bigserial    primary key,
  tenant_id   uuid         not null,
  order_id    bigint       not null references public.orders(id) on delete cascade,
  variant_id  bigint       not null,
  kind        text         not null check (kind in ('serial', 'lot')),
  code        text         not null check (char_length(code) between 1 and 80),
  expires_on  date,
  qty         numeric(14,3) not null default 1,
  created_at  timestamptz  not null default now(),
  unique (tenant_id, order_id, variant_id, kind, code)
);
create index if not exists order_item_traces_tenant_code_idx on public.order_item_traces (tenant_id, code);

do $$
declare t text;
begin
  foreach t in array array['stock_lots', 'stock_serials', 'order_item_traces'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format($p$create policy %I on public.%I for all to authenticated
      using (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
      with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))$p$, t || '_admin_all', t);
  end loop;
end $$;

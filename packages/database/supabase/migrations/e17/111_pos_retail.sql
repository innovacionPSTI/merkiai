-- ============================================================================
-- e17/111 · E25 retail (HU-480 cambio en un solo paso, HU-483 asesor de la venta)
-- Aditiva e idempotente. Requiere e17/110.
-- ============================================================================

-- HU-480 · el crédito de un cambio se registra como medio de pago de la venta nueva.
alter table public.pos_tenders drop constraint if exists pos_tenders_method_check;
alter table public.pos_tenders add constraint pos_tenders_method_check
  check (method in ('cash', 'card_terminal', 'transfer', 'other', 'exchange_credit'));

-- HU-480 · la venta nueva de un cambio apunta al pedido original.
alter table public.orders add column if not exists exchange_of bigint references public.orders(id) on delete set null;

-- HU-483 · asesor que atendió la venta (puede ser distinto del cajero).
alter table public.orders add column if not exists salesperson_id bigint references public.pos_operators(id) on delete set null;
create index if not exists orders_tenant_salesperson_idx on public.orders (tenant_id, salesperson_id) where salesperson_id is not null;

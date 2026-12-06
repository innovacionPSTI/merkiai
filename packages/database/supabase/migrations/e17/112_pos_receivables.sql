-- ============================================================================
-- e17/112 · HU-457 · Cartera en el punto de venta: venta a crédito, abonos y
-- apartados desde la caja. Aditiva e idempotente. Requiere e17/76 y e17/111.
-- ============================================================================

-- La parte «a crédito» de una venta POS se registra como medio de pago.
alter table public.pos_tenders drop constraint if exists pos_tenders_method_check;
alter table public.pos_tenders add constraint pos_tenders_method_check
  check (method in ('cash', 'card_terminal', 'transfer', 'other', 'exchange_credit', 'credit'));

-- Abonos y anticipos recibidos en caja por medios distintos al efectivo también
-- entran al arqueo: el movimiento de caja lleva su medio.
alter table public.cash_movements add column if not exists method text not null default 'cash';
alter table public.cash_movements drop constraint if exists cash_movements_method_check;
alter table public.cash_movements add constraint cash_movements_method_check
  check (method in ('cash', 'card_terminal', 'transfer', 'other'));

-- Idempotencia: el documento de cartera creado desde la caja lleva el UUID del evento.
alter table public.receivable_documents add column if not exists client_ref uuid;
create unique index if not exists receivable_documents_client_ref_uniq
  on public.receivable_documents (tenant_id, client_ref) where client_ref is not null;
-- Y apunta a la venta POS que lo originó (venta a crédito).
alter table public.receivable_documents add column if not exists order_id bigint references public.orders(id) on delete set null;

-- ============================================================================
-- e17/113 · E25 · Saldo a favor y tarjetas de regalo como medio de pago en la
-- caja (HU-485). El canje es en línea y atómico (RPC redeem_store_value con
-- clave de intento); la venta guarda la clave en la referencia del medio.
-- Aditiva e idempotente. Requiere e17/52 y e17/112.
-- ============================================================================
alter table public.pos_tenders drop constraint if exists pos_tenders_method_check;
alter table public.pos_tenders add constraint pos_tenders_method_check
  check (method in ('cash', 'card_terminal', 'transfer', 'other', 'exchange_credit', 'credit', 'gift_card', 'store_credit'));

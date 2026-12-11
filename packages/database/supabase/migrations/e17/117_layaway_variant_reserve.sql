-- ============================================================================
-- e17/117 · E25/E27 · HU-496 apartados de productos sin inventario por sede.
-- La línea del apartado cuyo producto no está enlazado a un ítem de inventario
-- reserva sobre el stock de la variante; esta marca hace la reserva y su
-- liberación idempotentes (se reclaman con update … where variant_reserved = …).
-- Aditiva e idempotente. Requiere e17/76.
-- ============================================================================
alter table public.receivable_lines add column if not exists variant_reserved boolean not null default false;

-- Rollback: alter table public.receivable_lines drop column if exists variant_reserved;

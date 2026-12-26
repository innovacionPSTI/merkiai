-- ============================================================================
-- e17/138 · E6 · HU-108 · Stripe como medio de pago de los pedidos.
--   orders.payment_method admite 'stripe' (pasarela internacional). Las
--   credenciales van en integration_instances (kind 'payment', provider 'stripe').
-- Aditiva e idempotente. Después de la e17/74 (último cambio del check).
-- ============================================================================
alter table public.orders drop constraint if exists orders_payment_method_check;
alter table public.orders
  add constraint orders_payment_method_check
  check (payment_method in ('wompi', 'mercadopago', 'tucompra', 'bold', 'payzen', 'stripe', 'manual'));

-- Rollback (solo si no hay pedidos con Stripe):
--   alter table public.orders drop constraint if exists orders_payment_method_check;
--   alter table public.orders add constraint orders_payment_method_check
--     check (payment_method in ('wompi', 'mercadopago', 'tucompra', 'bold', 'payzen', 'manual'));

-- ============================================================================
-- e17/139 · E6 · HU-108 · PayPal como medio de pago de los pedidos.
--   orders.payment_method admite 'paypal'. Credenciales en integration_instances
--   (kind 'payment', provider 'paypal').
-- Aditiva e idempotente. Después de la e17/138.
-- ============================================================================
alter table public.orders drop constraint if exists orders_payment_method_check;
alter table public.orders
  add constraint orders_payment_method_check
  check (payment_method in ('wompi', 'mercadopago', 'tucompra', 'bold', 'payzen', 'stripe', 'paypal', 'manual'));

-- Rollback (solo si no hay pedidos con PayPal):
--   alter table public.orders drop constraint if exists orders_payment_method_check;
--   alter table public.orders add constraint orders_payment_method_check
--     check (payment_method in ('wompi', 'mercadopago', 'tucompra', 'bold', 'payzen', 'stripe', 'manual'));

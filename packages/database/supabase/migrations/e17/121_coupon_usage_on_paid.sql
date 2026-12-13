-- ============================================================================
-- e17/121 · HU-499 (cierre) · uso de cupones de la tienda en línea.
--   Los pedidos web con `coupon_code` suman un uso al cupón cuando el pago queda
--   aprobado (cualquier pasarela, conciliación o pago con saldo). Solo en la
--   transición a 'approved', así un reintento del webhook no cuenta dos veces.
--   El POS ya cuenta el uso al sincronizar la venta (e17/120), por eso se omite.
-- Aditiva e idempotente. Requiere e17/110 (orders.channel).
-- ============================================================================

create or replace function public.trg_orders_coupon_usage()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.coupon_code is null or new.channel = 'pos' then return new; end if;
  if new.payment_status = 'approved' and (tg_op = 'INSERT' or old.payment_status is distinct from 'approved') then
    update public.coupons
       set used_count = used_count + 1
     where tenant_id = new.tenant_id and lower(code) = lower(new.coupon_code);
  end if;
  return new;
end $$;

drop trigger if exists orders_coupon_usage on public.orders;
create trigger orders_coupon_usage after insert or update of payment_status on public.orders
  for each row execute function public.trg_orders_coupon_usage();

-- Rollback (staging):
--   drop trigger if exists orders_coupon_usage on public.orders;
--   drop function if exists public.trg_orders_coupon_usage();

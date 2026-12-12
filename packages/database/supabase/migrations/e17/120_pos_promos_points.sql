-- ============================================================================
-- e17/120 · E25 · HU-499 / HU-500 · promociones, cupones y puntos en la caja.
--   · increment_coupon_usage(coupon_code): suma un uso al cupón del tenant del
--     llamador (atómico). La caja lo llama una vez por venta con cupón.
--   · orders.discount_detail: desglose del descuento (promociones y cupón) para
--     el recibo y los reportes; nulo en pedidos anteriores.
--   · trg_orders_loyalty: las ventas del POS registran sus puntos desde el
--     servidor de la caja (sin propina ni lo pagado con saldo o tarjeta de regalo);
--     el reverso total descuenta lo que ya revirtieron devoluciones parciales.
-- Aditiva e idempotente. Requiere e17/106 (fidelización) y e17/110 (POS).
-- ============================================================================

create or replace function public.increment_coupon_usage(coupon_code text)
returns void
language sql
security invoker
set search_path = public
as $$
  update public.coupons
     set used_count = used_count + 1
   where tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
     and lower(code) = lower(coupon_code);
$$;

grant execute on function public.increment_coupon_usage(text) to authenticated, service_role;

alter table public.orders add column if not exists discount_detail jsonb;
comment on column public.orders.discount_detail is
  'HU-499 · desglose del descuento: {"promotions":[{promotion_id,name,amount}],"coupon":{code,amount},"manual":n}. El total está en orders.discount.';

create or replace function public.trg_orders_loyalty()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  prog     public.loyalty_programs;
  base     numeric;
  pts      integer;
  earned   integer;
  partial  integer;
begin
  if new.customer_id is null then return new; end if;

  -- Reverso: cancelación o reembolso de un pedido que ya sumó puntos.
  if tg_op = 'UPDATE' and (
       (new.status = 'cancelled' and old.status is distinct from 'cancelled')
    or (new.payment_status = 'refunded' and old.payment_status is distinct from 'refunded')
  ) then
    select delta into earned from public.loyalty_ledger
     where tenant_id = new.tenant_id and order_id = new.id and reason = 'earn';
    if found and earned > 0 then
      -- HU-500 · lo ya revertido por devoluciones parciales (ajustes del pedido).
      select coalesce(-sum(delta), 0) into partial from public.loyalty_ledger
       where tenant_id = new.tenant_id and order_id = new.id and reason = 'adjust' and delta < 0;
      if earned - partial > 0 then
        insert into public.loyalty_ledger (tenant_id, customer_id, delta, reason, order_id, note)
        values (new.tenant_id, new.customer_id, -(earned - partial), 'reversal', new.id, 'Pedido ' || coalesce(new.order_number, new.id::text))
        on conflict (tenant_id, order_id, reason) where reason in ('earn', 'reversal') do nothing;
      end if;
    end if;
    return new;
  end if;

  -- HU-500 · el POS registra sus puntos al sincronizar la venta.
  if new.channel = 'pos' then return new; end if;

  -- Acumulación: el pago queda aprobado (y el pedido no está cancelado).
  if new.payment_status = 'approved'
     and (tg_op = 'INSERT' or old.payment_status is distinct from 'approved')
     and new.status is distinct from 'cancelled' then
    select * into prog from public.loyalty_programs where tenant_id = new.tenant_id and enabled;
    if not found then return new; end if;
    base := greatest(0, coalesce(new.total, 0) - coalesce(new.shipping_cost, 0)) / coalesce(nullif(new.fx_rate, 0), 1);
    pts := floor(base / prog.spend_per_point);
    if pts > 0 then
      insert into public.loyalty_ledger (tenant_id, customer_id, delta, reason, order_id, note)
      values (new.tenant_id, new.customer_id, pts, 'earn', new.id, 'Pedido ' || coalesce(new.order_number, new.id::text))
      on conflict (tenant_id, order_id, reason) where reason in ('earn', 'reversal') do nothing;
    end if;
  end if;
  return new;
end $$;

-- Rollback (staging):
--   drop function if exists public.increment_coupon_usage(text);
--   alter table public.orders drop column if exists discount_detail;
--   volver a ejecutar e17/106 para restaurar trg_orders_loyalty.

-- =============================================================================
-- E12 · HU-167 — Programa de fidelización (puntos).
-- =============================================================================
-- * loyalty_programs: reglas por tienda (gastar X para ganar 1 punto, valor del
--   punto al canjear, mínimo para canjear). Apagado por defecto.
-- * loyalty_ledger: libro de puntos append-only por cliente (+ganados, −canjeados,
--   −reversos, ±ajustes). El saldo es la suma.
-- * Acumulación en la BASE (trigger en orders): al quedar el pago aprobado se
--   ganan puntos sobre lo pagado sin envío (en moneda base); al cancelar o
--   reembolsar se revierten. Idempotente por (pedido, motivo).
-- * Canje: RPC atómica que convierte puntos en SALDO A FAVOR (store_credit_ledger),
--   que el checkout ya aplica server-side con su canje atómico (HU-148/298).
-- Idempotente. Aplicar en el proyecto Supabase del PLANO DE TIENDA.
-- =============================================================================

create table if not exists public.loyalty_programs (
  tenant_id          uuid        primary key,
  enabled            boolean     not null default false,
  spend_per_point    integer     not null default 1000 check (spend_per_point > 0),
  point_value        integer     not null default 10   check (point_value > 0),
  min_redeem_points  integer     not null default 100  check (min_redeem_points > 0),
  updated_at         timestamptz not null default now()
);

create table if not exists public.loyalty_ledger (
  id              bigserial   primary key,
  tenant_id       uuid        not null,
  customer_id     uuid        not null references public.customers (id) on delete cascade,
  delta           integer     not null check (delta <> 0),
  reason          text        not null check (reason in ('earn', 'reversal', 'redeem', 'adjust')),
  order_id        bigint,
  note            text,
  idempotency_key text,
  created_by      text,
  created_at      timestamptz not null default now()
);
create index if not exists loyalty_ledger_customer_idx on public.loyalty_ledger (tenant_id, customer_id, created_at);
create unique index if not exists loyalty_ledger_order_reason_uniq
  on public.loyalty_ledger (tenant_id, order_id, reason) where reason in ('earn', 'reversal');
create unique index if not exists loyalty_ledger_idem_uniq
  on public.loyalty_ledger (tenant_id, idempotency_key) where idempotency_key is not null;

alter table public.loyalty_programs enable row level security;
alter table public.loyalty_ledger   enable row level security;

drop policy if exists loyalty_programs_admin_all on public.loyalty_programs;
create policy loyalty_programs_admin_all on public.loyalty_programs for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

-- Las reglas son públicas dentro de la tienda (el sitio muestra «ganas 1 punto por cada…»).
drop policy if exists loyalty_programs_tenant_read on public.loyalty_programs;
create policy loyalty_programs_tenant_read on public.loyalty_programs for select to authenticated
  using (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

drop policy if exists loyalty_ledger_admin_all on public.loyalty_ledger;
create policy loyalty_ledger_admin_all on public.loyalty_ledger for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

-- El cliente ve SOLO sus movimientos (misma regla que store_credit_own_read).
drop policy if exists loyalty_ledger_own_read on public.loyalty_ledger;
create policy loyalty_ledger_own_read on public.loyalty_ledger for select to authenticated
  using (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    and customer_id in (
      select id from public.customers
      where tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and stack_id = (auth.jwt() ->> 'sub')
    )
  );

-- ── Acumulación y reverso automáticos ───────────────────────────────────────

create or replace function public.trg_orders_loyalty()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  prog   public.loyalty_programs;
  base   numeric;
  pts    integer;
  earned integer;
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
      insert into public.loyalty_ledger (tenant_id, customer_id, delta, reason, order_id, note)
      values (new.tenant_id, new.customer_id, -earned, 'reversal', new.id, 'Pedido ' || coalesce(new.order_number, new.id::text))
      on conflict (tenant_id, order_id, reason) where reason in ('earn', 'reversal') do nothing;
    end if;
    return new;
  end if;

  -- Acumulación: el pago queda aprobado (y el pedido no está cancelado).
  if new.payment_status = 'approved'
     and (tg_op = 'INSERT' or old.payment_status is distinct from 'approved')
     and new.status is distinct from 'cancelled' then
    select * into prog from public.loyalty_programs where tenant_id = new.tenant_id and enabled;
    if not found then return new; end if;
    -- Lo pagado (el total ya descuenta gift card y saldo a favor) sin envío, en moneda base.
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

drop trigger if exists orders_loyalty on public.orders;
create trigger orders_loyalty after insert or update of payment_status, status on public.orders
  for each row execute function public.trg_orders_loyalty();

-- ── Canje: puntos → saldo a favor (atómico e idempotente) ───────────────────

create or replace function public.redeem_loyalty_points(
  p_tenant          uuid,
  p_customer        uuid,
  p_points          integer,
  p_idempotency_key text
) returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  prog    public.loyalty_programs;
  bal     integer;
  credit  integer;
  prev    public.loyalty_ledger;
begin
  -- El llamador debe ser de ESA tienda y ser el propio cliente o la máquina/panel.
  if p_tenant is distinct from (auth.jwt() ->> 'tenant_id')::uuid then
    raise exception 'tenant inválido' using errcode = '42501';
  end if;
  if not coalesce((auth.jwt() ->> 'is_admin')::boolean, false) and not exists (
    select 1 from public.customers where id = p_customer and tenant_id = p_tenant and stack_id = (auth.jwt() ->> 'sub')
  ) then
    raise exception 'cliente inválido' using errcode = '42501';
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) < 8 or length(p_idempotency_key) > 100 then
    return json_build_object('ok', false, 'reason', 'idempotency');
  end if;

  -- Serializa los canjes del mismo cliente.
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':' || p_customer::text, 0));

  select * into prev from public.loyalty_ledger where tenant_id = p_tenant and idempotency_key = p_idempotency_key;
  if found then
    return json_build_object('ok', true, 'points', -prev.delta, 'credit', (select coalesce(max(delta), 0) from public.store_credit_ledger
      where tenant_id = p_tenant and customer_id = p_customer and reason = 'loyalty:' || p_idempotency_key), 'duplicate', true);
  end if;

  select * into prog from public.loyalty_programs where tenant_id = p_tenant and enabled;
  if not found then return json_build_object('ok', false, 'reason', 'disabled'); end if;
  if p_points is null or p_points < prog.min_redeem_points then
    return json_build_object('ok', false, 'reason', 'min', 'min', prog.min_redeem_points);
  end if;
  select coalesce(sum(delta), 0) into bal from public.loyalty_ledger where tenant_id = p_tenant and customer_id = p_customer;
  if p_points > bal then return json_build_object('ok', false, 'reason', 'balance', 'balance', bal); end if;

  credit := p_points * prog.point_value;
  insert into public.loyalty_ledger (tenant_id, customer_id, delta, reason, idempotency_key, note)
  values (p_tenant, p_customer, -p_points, 'redeem', p_idempotency_key, 'Canje a saldo a favor');
  insert into public.store_credit_ledger (tenant_id, customer_id, delta, reason)
  values (p_tenant, p_customer, credit, 'loyalty:' || p_idempotency_key);
  return json_build_object('ok', true, 'points', p_points, 'credit', credit, 'balance', bal - p_points);
end $$;

grant execute on function public.redeem_loyalty_points(uuid, uuid, integer, text) to authenticated, service_role;

-- Rollback (staging):
--   drop trigger if exists orders_loyalty on public.orders;
--   drop function if exists public.trg_orders_loyalty(), public.redeem_loyalty_points(uuid, uuid, integer, text);
--   drop table if exists public.loyalty_ledger, public.loyalty_programs;

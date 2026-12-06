-- =============================================================================
-- E6 · HU-107b — Reembolsos (pasarela, saldo a favor o manual) + nota crédito.
-- =============================================================================
-- * order_refunds: cada reembolso de un pedido (total o parcial), opcionalmente
--   ligado a una devolución (HU-107a), con método, estado y referencia externa.
-- * orders.refunded_amount: lo reembolsado con éxito. Si alcanza el total, el
--   pedido pasa a payment_status 'refunded' (eso dispara el reverso de puntos,
--   HU-167, si la migración 106 está aplicada).
-- * register_refund: RPC atómica que bloquea el pedido, valida que no se
--   reembolse más de lo pagado (contando los pendientes) y crea el registro
--   (idempotente por clave). El saldo a favor se abona en la misma transacción.
-- * complete_refund: cierra un reembolso (éxito/falla) y actualiza el pedido.
-- * Si la tienda factura electrónicamente y el pedido tiene factura emitida,
--   un reembolso exitoso encola la NOTA CRÉDITO (fiscal_documents, HU-166).
-- Idempotente. Aplicar en el PLANO DE TIENDA después de e17/107.
-- =============================================================================

alter table public.orders add column if not exists refunded_amount numeric(14, 2) not null default 0;
alter table public.fiscal_documents add column if not exists amount numeric(14, 2);
comment on column public.fiscal_documents.amount is 'HU-107b: monto de la nota crédito (NULL = documento por el total del pedido).';

create table if not exists public.order_refunds (
  id               bigserial     primary key,
  tenant_id        uuid          not null,
  order_id         integer       not null references public.orders (id) on delete cascade,
  return_id        integer       references public.order_returns (id) on delete set null,
  amount           numeric(14, 2) not null check (amount > 0),
  currency         text          not null default 'COP',
  method           text          not null check (method in ('gateway', 'store_credit', 'manual')),
  status           text          not null default 'pending' check (status in ('pending', 'succeeded', 'failed')),
  provider         text,
  provider_ref     text,
  reason           text,
  note             text,
  error            text,
  idempotency_key  text          not null,
  created_by       text,
  created_at       timestamptz   not null default now(),
  processed_at     timestamptz,
  unique (tenant_id, idempotency_key)
);
create index if not exists order_refunds_order_idx on public.order_refunds (tenant_id, order_id, created_at desc);

alter table public.order_refunds enable row level security;
drop policy if exists order_refunds_admin_all on public.order_refunds;
create policy order_refunds_admin_all on public.order_refunds for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

-- ── Nota crédito al completarse un reembolso ─────────────────────────────────

create or replace function public.enqueue_credit_note(p_tenant uuid, p_order integer, p_amount numeric, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare inv bigint;
begin
  if not exists (select 1 from public.fiscal_settings where tenant_id = p_tenant and enabled) then return; end if;
  select id into inv from public.fiscal_documents
   where tenant_id = p_tenant and order_id = p_order and doc_type in ('invoice', 'pos_ticket') and status = 'issued'
   order by id desc limit 1;
  if inv is null then return; end if;
  insert into public.fiscal_documents (tenant_id, order_id, doc_type, related_document_id, amount, reason)
  values (p_tenant, p_order, 'credit_note', inv, p_amount, left(coalesce(p_reason, 'Devolución'), 200));
end $$;

-- ── Registrar (atómico, sin pasarse de lo pagado) ────────────────────────────

create or replace function public.register_refund(
  p_tenant uuid, p_order integer, p_amount numeric, p_method text, p_idempotency_key text,
  p_return integer default null, p_reason text default null, p_note text default null, p_actor text default null
) returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  o        public.orders;
  prev     public.order_refunds;
  reserved numeric;
  rid      bigint;
begin
  if p_tenant is distinct from (auth.jwt() ->> 'tenant_id')::uuid or not coalesce((auth.jwt() ->> 'is_admin')::boolean, false) then
    raise exception 'no autorizado' using errcode = '42501';
  end if;
  select * into prev from public.order_refunds where tenant_id = p_tenant and idempotency_key = p_idempotency_key;
  if found then return json_build_object('ok', true, 'id', prev.id, 'status', prev.status, 'duplicate', true); end if;

  select * into o from public.orders where id = p_order and tenant_id = p_tenant for update;
  if not found then return json_build_object('ok', false, 'reason', 'not_found'); end if;
  if o.payment_status not in ('approved', 'refunded') then return json_build_object('ok', false, 'reason', 'not_paid'); end if;
  if p_method not in ('gateway', 'store_credit', 'manual') then return json_build_object('ok', false, 'reason', 'method'); end if;
  if p_method = 'store_credit' and o.customer_id is null then return json_build_object('ok', false, 'reason', 'no_customer'); end if;
  -- El saldo a favor vive en la moneda base (HU-467): no se abona un pedido cobrado en otra moneda.
  if p_method = 'store_credit' and o.fx_rate is not null then return json_build_object('ok', false, 'reason', 'currency'); end if;

  select coalesce(sum(amount), 0) into reserved from public.order_refunds
   where tenant_id = p_tenant and order_id = p_order and status in ('pending', 'succeeded');
  if p_amount <= 0 or p_amount > coalesce(o.total, 0) - reserved then
    return json_build_object('ok', false, 'reason', 'amount', 'available', greatest(0, coalesce(o.total, 0) - reserved));
  end if;

  insert into public.order_refunds (tenant_id, order_id, return_id, amount, currency, method, reason, note, idempotency_key, created_by)
  values (p_tenant, p_order, p_return, p_amount, coalesce(to_jsonb(o) ->> 'currency', 'COP'), p_method, left(p_reason, 200), left(p_note, 500), p_idempotency_key, p_actor)
  returning id into rid;

  -- Saldo a favor: se abona y se cierra en la misma transacción.
  if p_method = 'store_credit' then
    insert into public.store_credit_ledger (tenant_id, customer_id, delta, reason, order_id)
    values (p_tenant, o.customer_id, round(p_amount)::int, 'refund', p_order);
    perform public.complete_refund(p_tenant, rid, 'succeeded', null, null);
    return json_build_object('ok', true, 'id', rid, 'status', 'succeeded');
  end if;
  return json_build_object('ok', true, 'id', rid, 'status', 'pending');
end $$;

-- ── Cerrar un reembolso ──────────────────────────────────────────────────────

create or replace function public.complete_refund(p_tenant uuid, p_refund bigint, p_status text, p_provider_ref text, p_error text, p_provider text default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  r     public.order_refunds;
  total numeric;
  done  numeric;
begin
  if p_tenant is distinct from (auth.jwt() ->> 'tenant_id')::uuid or not coalesce((auth.jwt() ->> 'is_admin')::boolean, false) then
    raise exception 'no autorizado' using errcode = '42501';
  end if;
  if p_status not in ('succeeded', 'failed') then return json_build_object('ok', false, 'reason', 'status'); end if;
  select * into r from public.order_refunds where id = p_refund and tenant_id = p_tenant for update;
  if not found then return json_build_object('ok', false, 'reason', 'not_found'); end if;
  if r.status <> 'pending' then return json_build_object('ok', true, 'status', r.status, 'duplicate', true); end if;

  update public.order_refunds
     set status = p_status, provider_ref = coalesce(p_provider_ref, provider_ref), provider = coalesce(p_provider, provider),
         error = left(p_error, 500), processed_at = now()
   where id = r.id;

  if p_status = 'succeeded' then
    select coalesce(o.total, 0) into total from public.orders o where o.id = r.order_id for update;
    select coalesce(sum(amount), 0) into done from public.order_refunds where tenant_id = p_tenant and order_id = r.order_id and status = 'succeeded';
    update public.orders
       set refunded_amount = done,
           payment_status = case when done >= total then 'refunded' else payment_status end
     where id = r.order_id and tenant_id = p_tenant;
    perform public.enqueue_credit_note(p_tenant, r.order_id, r.amount, coalesce(r.reason, 'Devolución'));
  end if;
  return json_build_object('ok', true, 'status', p_status);
end $$;

grant execute on function public.register_refund(uuid, integer, numeric, text, text, integer, text, text, text) to authenticated, service_role;
grant execute on function public.complete_refund(uuid, bigint, text, text, text, text) to authenticated, service_role;

-- Rollback (staging):
--   drop function if exists public.register_refund(uuid, integer, numeric, text, text, integer, text, text, text),
--     public.complete_refund(uuid, bigint, text, text, text, text), public.enqueue_credit_note(uuid, integer, numeric, text);
--   drop table if exists public.order_refunds;
--   alter table public.orders drop column if exists refunded_amount;
--   alter table public.fiscal_documents drop column if exists amount;

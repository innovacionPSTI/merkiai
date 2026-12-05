-- =============================================================================
-- E2 · HU-165 — Webhooks salientes + API pública de lectura.
-- =============================================================================
-- * webhook_endpoints: destinos por tienda (https), eventos suscritos y secreto de
--   firma CIFRADO por la app (secret-box, HU-184).
-- * webhook_deliveries: bandeja de salida (outbox) con reintentos y registro.
-- * Los eventos los genera la BASE con triggers (cubre checkout, pasarelas,
--   panel e importaciones por igual): order.created, order.paid,
--   order.status_changed, shipment.created, product.updated.
-- * api_keys: llaves de la API pública (solo se guarda el hash SHA-256 y un
--   prefijo visible); alcance por recurso; revocables.
-- Idempotente. Aplicar en el proyecto Supabase del PLANO DE TIENDA.
-- =============================================================================

create table if not exists public.webhook_endpoints (
  id          bigserial   primary key,
  tenant_id   uuid        not null,
  url         text        not null check (url ~ '^https://'),
  description text,
  events      text[]      not null default '{}',
  secret      jsonb       not null,
  api_version text        not null default '2026-12',
  active      boolean     not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists webhook_endpoints_tenant_idx on public.webhook_endpoints (tenant_id, active);

create table if not exists public.webhook_deliveries (
  id               bigserial   primary key,
  tenant_id        uuid        not null,
  endpoint_id      bigint      not null references public.webhook_endpoints(id) on delete cascade,
  event            text        not null,
  event_id         uuid        not null default gen_random_uuid(),
  payload          jsonb       not null,
  status           text        not null default 'pending' check (status in ('pending', 'delivered', 'failed', 'dead')),
  attempts         integer     not null default 0,
  next_attempt_at  timestamptz not null default now(),
  last_status      integer,
  last_error       text,
  created_at       timestamptz not null default now(),
  delivered_at     timestamptz,
  unique (endpoint_id, event_id)
);
create index if not exists webhook_deliveries_tenant_due_idx on public.webhook_deliveries (tenant_id, status, next_attempt_at);

create table if not exists public.api_keys (
  id           bigserial   primary key,
  tenant_id    uuid        not null,
  name         text        not null,
  prefix       text        not null,
  key_hash     text        not null unique,
  scopes       text[]      not null default '{}',
  created_by   text,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);
create index if not exists api_keys_tenant_idx on public.api_keys (tenant_id, revoked_at);

alter table public.webhook_endpoints  enable row level security;
alter table public.webhook_deliveries enable row level security;
alter table public.api_keys           enable row level security;
do $$ declare t text; begin
  foreach t in array array['webhook_endpoints', 'webhook_deliveries', 'api_keys'] loop
    execute format('drop policy if exists %1$s_admin_all on public.%1$s', t);
    execute format($p$create policy %1$s_admin_all on public.%1$s for all to authenticated
      using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
      with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))$p$, t);
  end loop;
end $$;

-- ── Generación de eventos (outbox) ───────────────────────────────────────────

create or replace function public.enqueue_webhook_event(p_tenant uuid, p_event text, p_object jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.webhook_deliveries (tenant_id, endpoint_id, event, payload)
  select e.tenant_id, e.id, p_event,
         jsonb_build_object('type', p_event, 'api_version', e.api_version, 'created_at', now(), 'data', jsonb_build_object('object', p_object))
  from public.webhook_endpoints e
  where e.tenant_id = p_tenant and e.active and p_event = any(e.events);
end $$;

create or replace function public.webhook_order_object(o public.orders)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'status', o.status, 'payment_status', o.payment_status,
    'payment_method', o.payment_method, 'currency', to_jsonb(o) -> 'currency', 'subtotal', o.subtotal,
    'shipping_cost', o.shipping_cost, 'discount', o.discount, 'total', o.total, 'items', o.items,
    'customer', jsonb_build_object('name', o.customer_name, 'email', o.customer_email, 'phone', o.customer_phone),
    'shipping_address', o.shipping_addr, 'tracking_number', o.tracking_number, 'carrier_name', o.carrier_name,
    'created_at', o.created_at, 'updated_at', o.updated_at)
$$;

create or replace function public.trg_orders_webhooks()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare obj jsonb := public.webhook_order_object(new);
begin
  if not exists (select 1 from public.webhook_endpoints where tenant_id = new.tenant_id and active) then
    return new;
  end if;
  if tg_op = 'INSERT' then
    perform public.enqueue_webhook_event(new.tenant_id, 'order.created', obj);
    if new.payment_status = 'approved' then perform public.enqueue_webhook_event(new.tenant_id, 'order.paid', obj); end if;
  else
    if new.payment_status = 'approved' and old.payment_status is distinct from 'approved' then
      perform public.enqueue_webhook_event(new.tenant_id, 'order.paid', obj);
    end if;
    if new.status is distinct from old.status then
      perform public.enqueue_webhook_event(new.tenant_id, 'order.status_changed', obj || jsonb_build_object('previous_status', old.status));
    end if;
    if new.tracking_number is not null and old.tracking_number is distinct from new.tracking_number then
      perform public.enqueue_webhook_event(new.tenant_id, 'shipment.created', obj);
    end if;
  end if;
  return new;
end $$;

drop trigger if exists orders_webhooks on public.orders;
create trigger orders_webhooks after insert or update on public.orders
  for each row execute function public.trg_orders_webhooks();

create or replace function public.trg_products_webhooks()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.webhook_endpoints where tenant_id = new.tenant_id and active) then
    return new;
  end if;
  perform public.enqueue_webhook_event(new.tenant_id, 'product.updated', jsonb_build_object(
    'id', new.id, 'name', new.name, 'slug', new.slug, 'active', new.active, 'category_id', new.category_id,
    'min_price', to_jsonb(new) -> 'min_price', 'max_price', to_jsonb(new) -> 'max_price', 'updated_at', to_jsonb(new) -> 'updated_at',
    'operation', lower(tg_op)));
  return new;
end $$;

drop trigger if exists products_webhooks on public.products;
create trigger products_webhooks after insert or update on public.products
  for each row execute function public.trg_products_webhooks();

-- Retención: entregas de más de 30 días se borran en el barrido diario (HU-185).

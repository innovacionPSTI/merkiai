-- ============================================================================
-- e17/127 · E2 · HU-196 · Eventos de dominio con outbox.
--   domain_events: bandeja de salida interna. Los triggers la llenan EN LA MISMA
--     transacción que el cambio (si el cambio se revierte, el evento también).
--   domain_event_deliveries: una fila por (evento, consumidor) → idempotencia y
--     reintentos por consumidor.
--   claim_domain_events(): toma eventos pendientes con FOR UPDATE SKIP LOCKED y
--     un «lease» para que dos despachadores no procesen el mismo evento.
--   Eventos iniciales: order.created, order.paid, order.status_changed,
--     order.refunded (pedidos) y product.updated (productos). `correlation_id`
--     toma `app.correlation_id` si la sesión lo fijó (HU-199).
-- Aditiva e idempotente.
-- ============================================================================

create table if not exists public.domain_events (
  id              bigserial    primary key,
  tenant_id       uuid         not null,
  type            text         not null check (type ~ '^[a-z_]+\.[a-z_]+$'),
  aggregate_type  text         not null,
  aggregate_id    text         not null,
  payload         jsonb        not null default '{}'::jsonb,
  correlation_id  text,
  status          text         not null default 'pending' check (status in ('pending', 'processing', 'done', 'dead')),
  attempts        int          not null default 0,
  next_attempt_at timestamptz  not null default now(),
  locked_until    timestamptz,
  last_error      text,
  created_at      timestamptz  not null default now(),
  processed_at    timestamptz
);
create index if not exists domain_events_tenant_due_idx on public.domain_events (tenant_id, status, next_attempt_at);
create index if not exists domain_events_tenant_aggregate_idx on public.domain_events (tenant_id, aggregate_type, aggregate_id);

create table if not exists public.domain_event_deliveries (
  tenant_id    uuid         not null,
  event_id     bigint       not null references public.domain_events(id) on delete cascade,
  consumer     text         not null,
  status       text         not null check (status in ('done', 'failed')),
  attempts     int          not null default 1,
  last_error   text,
  updated_at   timestamptz  not null default now(),
  primary key (event_id, consumer)
);
create index if not exists domain_event_deliveries_tenant_idx on public.domain_event_deliveries (tenant_id, status);

do $$
declare t text;
begin
  foreach t in array array['domain_events', 'domain_event_deliveries'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format($p$create policy %I on public.%I for all to authenticated
      using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
      with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))$p$, t || '_admin_all', t);
  end loop;
end $$;

-- Inserción interna (la usan los triggers): sin verificación, el trigger ya corre
-- sobre una fila que la RLS dejó escribir.
create or replace function public.domain_event_insert(p_tenant uuid, p_type text, p_aggregate_type text, p_aggregate_id text, p_payload jsonb)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.domain_events (tenant_id, type, aggregate_type, aggregate_id, payload, correlation_id)
  values (p_tenant, p_type, p_aggregate_type, p_aggregate_id, coalesce(p_payload, '{}'::jsonb), nullif(current_setting('app.correlation_id', true), ''));
$$;

-- Publicación desde la app: una sesión de tienda solo publica eventos de su tienda.
create or replace function public.publish_domain_event(p_tenant uuid, p_type text, p_aggregate_type text, p_aggregate_id text, p_payload jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_claim text := auth.jwt() ->> 'tenant_id';
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' and (v_claim is null or v_claim <> p_tenant::text) then
    raise exception 'domain event for another tenant';
  end if;
  perform public.domain_event_insert(p_tenant, p_type, p_aggregate_type, p_aggregate_id, p_payload);
end $$;

create or replace function public.trg_orders_domain_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare base jsonb := jsonb_build_object('order_id', new.id, 'order_number', new.order_number, 'channel', coalesce(new.channel, 'web'), 'status', new.status, 'payment_status', new.payment_status, 'total', new.total);
begin
  if tg_op = 'INSERT' then
    perform public.domain_event_insert(new.tenant_id, 'order.created', 'order', new.order_number, base);
    if new.payment_status = 'approved' then perform public.domain_event_insert(new.tenant_id, 'order.paid', 'order', new.order_number, base); end if;
  else
    if new.payment_status = 'approved' and old.payment_status is distinct from 'approved' then
      perform public.domain_event_insert(new.tenant_id, 'order.paid', 'order', new.order_number, base);
    end if;
    if new.payment_status = 'refunded' and old.payment_status is distinct from 'refunded' then
      perform public.domain_event_insert(new.tenant_id, 'order.refunded', 'order', new.order_number, base);
    end if;
    if new.status is distinct from old.status then
      perform public.domain_event_insert(new.tenant_id, 'order.status_changed', 'order', new.order_number, base || jsonb_build_object('previous_status', old.status));
    end if;
  end if;
  return new;
end $$;

drop trigger if exists orders_domain_events on public.orders;
create trigger orders_domain_events after insert or update on public.orders
  for each row execute function public.trg_orders_domain_events();

create or replace function public.trg_products_domain_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' or new.name is distinct from old.name or new.description is distinct from old.description
     or new.active is distinct from old.active or new.category_id is distinct from old.category_id then
    perform public.domain_event_insert(new.tenant_id, 'product.updated', 'product', new.id::text,
      jsonb_build_object('product_id', new.id, 'active', new.active, 'created', tg_op = 'INSERT'));
  end if;
  return new;
end $$;

drop trigger if exists products_domain_events on public.products;
create trigger products_domain_events after insert or update on public.products
  for each row execute function public.trg_products_domain_events();

-- Toma hasta p_limit eventos vencidos de una tienda y los marca «processing» con un lease.
-- Corre con los permisos de quien llama: la RLS limita a su propia tienda.
create or replace function public.claim_domain_events(p_tenant uuid, p_limit int default 50, p_lease_seconds int default 120)
returns setof public.domain_events
language sql
security invoker
set search_path = public
as $$
  update public.domain_events e
     set status = 'processing', locked_until = now() + make_interval(secs => p_lease_seconds)
   where e.id in (
     select id from public.domain_events
      where tenant_id = p_tenant
        and ((status = 'pending' and next_attempt_at <= now()) or (status = 'processing' and locked_until < now()))
      order by id
      limit greatest(1, least(p_limit, 500))
      for update skip locked
   )
  returning e.*;
$$;

-- Tiendas con eventos vencidos (para el barrido de la consola).
create or replace function public.tenants_with_due_domain_events(p_limit int default 200)
returns table (tenant_id uuid)
language sql
security definer
set search_path = public
as $$
  select distinct tenant_id from public.domain_events
   where (status = 'pending' and next_attempt_at <= now()) or (status = 'processing' and locked_until < now())
   limit p_limit;
$$;

revoke all on function public.claim_domain_events(uuid, int, int) from public, anon;
grant execute on function public.claim_domain_events(uuid, int, int) to authenticated, service_role;
revoke all on function public.tenants_with_due_domain_events(int) from public, anon, authenticated;
revoke all on function public.publish_domain_event(uuid, text, text, text, jsonb) from public, anon;
revoke all on function public.domain_event_insert(uuid, text, text, text, jsonb) from public, anon, authenticated;

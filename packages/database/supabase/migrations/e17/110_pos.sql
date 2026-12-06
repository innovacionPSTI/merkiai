-- =============================================================================
-- E25 · HU-420…429 — Punto de venta (POS) offline-first (ADR-015).
-- =============================================================================
-- * Las ventas del POS son PEDIDOS (`orders.channel = 'pos'`) con su sede, caja,
--   sesión de caja, cajero y `client_ref` (UUID del dispositivo, único).
-- * pos_devices: cajas emparejadas (hash de la credencial, prefijo de
--   numeración, clave de datos cifrada, periféricos, último contacto).
-- * pos_pairing_codes: códigos de un solo uso y corta vida (solo el hash).
-- * pos_operators: cajeros y supervisores con PIN derivado (PBKDF2).
-- * cash_sessions / cash_movements: caja (apertura, cierre, arqueo, caja menor).
-- * pos_tenders: medios de pago de cada venta (venta mixta).
-- * pos_sync_events: bandeja de entrada idempotente de la sincronización.
-- * pos_tables / pos_kitchen_tickets: servicio en sala y comandas (KDS).
-- * customers: autorización de tratamiento de datos y documento (HU-429).
-- * Factura: en el POS, bajo el tope en UVT y sin pedir factura → tiquete POS.
-- Idempotente. Aplicar en el PLANO DE TIENDA después de e17/109.
-- =============================================================================

-- ── Pedidos ──────────────────────────────────────────────────────────────────
alter table public.orders add column if not exists channel text not null default 'web';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'orders_channel_check') then
    alter table public.orders add constraint orders_channel_check check (channel in ('web', 'pos'));
  end if;
end $$;
alter table public.orders add column if not exists pos_device_id bigint;
alter table public.orders add column if not exists cash_session_id bigint;
alter table public.orders add column if not exists pos_operator_id bigint;
alter table public.orders add column if not exists client_ref uuid;
alter table public.orders add column if not exists pos_ticket text;
alter table public.orders add column if not exists tip_amount numeric(14, 2) not null default 0;
alter table public.orders add column if not exists table_label text;
alter table public.orders add column if not exists pos_flags text[] not null default '{}';
create unique index if not exists orders_client_ref_uniq on public.orders (tenant_id, client_ref) where client_ref is not null;
create index if not exists orders_tenant_channel_idx on public.orders (tenant_id, channel, created_at desc);

-- ── Clientes (HU-429) ────────────────────────────────────────────────────────
alter table public.customers add column if not exists data_consent_at timestamptz;
alter table public.customers add column if not exists document_type text;
alter table public.customers add column if not exists document_number text;
create index if not exists customers_tenant_document_idx on public.customers (tenant_id, document_number) where document_number is not null;

-- ── Cajas ────────────────────────────────────────────────────────────────────
create table if not exists public.pos_devices (
  id                bigserial   primary key,
  tenant_id         uuid        not null,
  location_id       bigint      not null,
  name              text        not null,
  prefix            text        not null,
  token_hash        text        unique,
  status            text        not null default 'pending' check (status in ('pending', 'active', 'revoked', 'blocked')),
  data_key          jsonb       not null default '{}',
  peripherals       jsonb       not null default '{}',
  contract_version  integer,
  app_version       text,
  pending_events    integer     not null default 0,
  last_seen_at      timestamptz,
  paired_at         timestamptz,
  revoked_at        timestamptz,
  created_at        timestamptz not null default now(),
  unique (tenant_id, prefix)
);
create index if not exists pos_devices_tenant_idx on public.pos_devices (tenant_id, status);

create table if not exists public.pos_pairing_codes (
  id          bigserial   primary key,
  tenant_id   uuid        not null,
  device_id   bigint      not null references public.pos_devices (id) on delete cascade,
  code_hash   text        not null unique,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists pos_pairing_tenant_idx on public.pos_pairing_codes (tenant_id, device_id);

create table if not exists public.pos_operators (
  id            bigserial   primary key,
  tenant_id     uuid        not null,
  name          text        not null,
  role          text        not null default 'cashier' check (role in ('cashier', 'supervisor')),
  pin_salt      text        not null,
  pin_hash      text        not null,
  pin_iterations integer    not null default 120000,
  location_ids  bigint[],
  active        boolean     not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists pos_operators_tenant_idx on public.pos_operators (tenant_id, active);

-- ── Caja (HU-420) ────────────────────────────────────────────────────────────
create table if not exists public.cash_sessions (
  id                  bigserial     primary key,
  tenant_id           uuid          not null,
  device_id           bigint        not null references public.pos_devices (id),
  location_id         bigint,
  client_ref          uuid          not null,
  opened_by           bigint,
  closed_by           bigint,
  opening_float       numeric(14, 2) not null default 0,
  opened_at           timestamptz   not null,
  closed_at           timestamptz,
  expected            jsonb,
  counted             jsonb,
  difference          numeric(14, 2),
  note                text,
  status              text          not null default 'open' check (status in ('open', 'closed')),
  unique (tenant_id, client_ref)
);
create index if not exists cash_sessions_tenant_idx on public.cash_sessions (tenant_id, device_id, status);

create table if not exists public.cash_movements (
  id           bigserial     primary key,
  tenant_id    uuid          not null,
  session_id   bigint        not null references public.cash_sessions (id) on delete cascade,
  client_ref   uuid          not null,
  kind         text          not null check (kind in ('in', 'out')),
  amount       numeric(14, 2) not null check (amount > 0),
  reason       text          not null,
  operator_id  bigint,
  created_at   timestamptz   not null,
  unique (tenant_id, client_ref)
);
create index if not exists cash_movements_tenant_idx on public.cash_movements (tenant_id, session_id);

create table if not exists public.pos_tenders (
  id          bigserial     primary key,
  tenant_id   uuid          not null,
  order_id    integer       not null references public.orders (id) on delete cascade,
  method      text          not null check (method in ('cash', 'card_terminal', 'transfer', 'other')),
  amount      numeric(14, 2) not null check (amount >= 0),
  change      numeric(14, 2) not null default 0,
  reference   text,
  created_at  timestamptz   not null default now()
);
create index if not exists pos_tenders_tenant_idx on public.pos_tenders (tenant_id, order_id);

-- ── Sincronización (HU-421) ──────────────────────────────────────────────────
create table if not exists public.pos_sync_events (
  id           bigserial   primary key,
  tenant_id    uuid        not null,
  device_id    bigint      not null,
  event_id     uuid        not null,
  type         text        not null,
  status       text        not null check (status in ('applied', 'rejected')),
  result       jsonb,
  occurred_at  timestamptz,
  received_at  timestamptz not null default now(),
  unique (tenant_id, event_id)
);
create index if not exists pos_sync_events_tenant_idx on public.pos_sync_events (tenant_id, device_id, received_at desc);

-- ── Sala y cocina (HU-424) ───────────────────────────────────────────────────
create table if not exists public.pos_tables (
  id           bigserial   primary key,
  tenant_id    uuid        not null,
  location_id  bigint      not null,
  label        text        not null,
  seats        integer     not null default 4 check (seats > 0),
  active       boolean     not null default true,
  created_at   timestamptz not null default now(),
  unique (tenant_id, location_id, label)
);

create table if not exists public.pos_kitchen_tickets (
  id           bigserial   primary key,
  tenant_id    uuid        not null,
  location_id  bigint      not null,
  device_id    bigint,
  client_ref   uuid        not null,
  table_label  text,
  items        jsonb       not null,
  note         text,
  status       text        not null default 'new' check (status in ('new', 'preparing', 'ready', 'served')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (tenant_id, client_ref)
);
create index if not exists pos_kitchen_tenant_idx on public.pos_kitchen_tickets (tenant_id, location_id, status, created_at);

-- ── RLS ──────────────────────────────────────────────────────────────────────
do $$ declare t text; begin
  foreach t in array array['pos_devices', 'pos_pairing_codes', 'pos_operators', 'cash_sessions', 'cash_movements', 'pos_tenders', 'pos_sync_events', 'pos_tables', 'pos_kitchen_tickets'] loop
    execute format('alter table public.%1$s enable row level security', t);
    execute format('drop policy if exists %1$s_admin_all on public.%1$s', t);
    execute format($p$create policy %1$s_admin_all on public.%1$s for all to authenticated
      using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
      with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))$p$, t);
  end loop;
end $$;

-- ── Factura: tiquete POS en mostrador bajo el tope (ADR-015 §2.9, HU-166) ─────
create or replace function public.trg_orders_einvoicing()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  fs       public.fiscal_settings;
  doc_type text := 'invoice';
begin
  if new.payment_status = 'approved'
     and (tg_op = 'INSERT' or old.payment_status is distinct from 'approved')
     and new.status is distinct from 'cancelled' then
    select * into fs from public.fiscal_settings where tenant_id = new.tenant_id and enabled and auto_emit;
    if not found then return new; end if;
    if new.channel = 'pos'
       and coalesce((new.billing ->> 'wants_invoice')::boolean, false) = false
       and fs.uvt_value is not null
       and coalesce(new.total, 0) <= fs.pos_max_uvt * fs.uvt_value then
      doc_type := 'pos_ticket';
    end if;
    insert into public.fiscal_documents (tenant_id, order_id, doc_type)
    values (new.tenant_id, new.id, doc_type)
    on conflict (tenant_id, order_id, doc_type) where doc_type <> 'credit_note' and status <> 'voided' do nothing;
  end if;
  return new;
end $$;

-- Rollback (staging):
--   drop table if exists public.pos_kitchen_tickets, public.pos_tables, public.pos_sync_events, public.pos_tenders,
--     public.cash_movements, public.cash_sessions, public.pos_operators, public.pos_pairing_codes, public.pos_devices;
--   alter table public.orders drop column if exists channel, drop column if exists pos_device_id, drop column if exists cash_session_id,
--     drop column if exists pos_operator_id, drop column if exists client_ref, drop column if exists pos_ticket,
--     drop column if exists tip_amount, drop column if exists table_label, drop column if exists pos_flags;
--   alter table public.customers drop column if exists data_consent_at, drop column if exists document_type, drop column if exists document_number;

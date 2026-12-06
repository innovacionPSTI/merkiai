-- =============================================================================
-- E6 · HU-166 (F1) — Facturación electrónica: costuras agnósticas al proveedor.
-- =============================================================================
-- Merkiai no habla con la autoridad fiscal: arma un DOCUMENTO CANÓNICO y lo entrega
-- a un proveedor tecnológico conectado como integración (`integration_instances`,
-- kind 'invoicing', ADR-004). Esta migración deja todo lo que no depende del
-- proveedor:
-- * fiscal_settings: datos fiscales del emisor y reglas (por tienda, apagado).
-- * fiscal_numbering_ranges: resoluciones de numeración (prefijo, rango, vigencia)
--   por tipo de documento; la clave técnica va cifrada por la app (secret-box).
-- * fiscal_documents: un documento por pedido y tipo (factura, tiquete POS, nota
--   crédito) con estado, intentos, respuesta saneada del proveedor y CUFE/CUDE.
-- * orders.billing: datos fiscales del comprador capturados en el checkout.
-- * Trigger: al aprobarse el pago, si la tienda tiene la facturación activa, se
--   ENCOLA el documento (pendiente); un trabajador lo numera y lo emite.
-- * RPC allocate_fiscal_number: consecutivo atómico dentro del rango vigente.
-- Idempotente. Aplicar en el proyecto Supabase del PLANO DE TIENDA.
-- =============================================================================

alter table public.integration_instances drop constraint if exists integration_instances_kind_check;
alter table public.integration_instances add constraint integration_instances_kind_check
  check (kind in ('payment', 'shipping', 'email', 'marketing', 'invoicing'));

alter table public.orders add column if not exists billing jsonb;
comment on column public.orders.billing is 'HU-166: datos fiscales del comprador { wants_invoice, doc_type, doc_number, name, email, phone, address, city }';

create table if not exists public.fiscal_settings (
  tenant_id              uuid          primary key,
  enabled                boolean       not null default false,
  auto_emit              boolean       not null default true,
  legal_name             text,
  tax_id                 text,
  tax_id_dv              text,
  tax_regime             text,
  tax_responsibilities   text[]        not null default '{}',
  address                text,
  city                   text,
  city_code              text,
  email                  text,
  phone                  text,
  default_tax_rate       numeric(5, 2) not null default 19 check (default_tax_rate >= 0 and default_tax_rate <= 100),
  prices_include_tax     boolean       not null default true,
  uvt_value              integer,
  pos_max_uvt            numeric(6, 2) not null default 5,
  updated_at             timestamptz   not null default now()
);

create table if not exists public.fiscal_numbering_ranges (
  id                 bigserial   primary key,
  tenant_id          uuid        not null,
  doc_type           text        not null check (doc_type in ('invoice', 'pos_ticket', 'credit_note')),
  prefix             text        not null default '',
  resolution_number  text,
  range_from         bigint      not null check (range_from > 0),
  range_to           bigint      not null,
  next_number        bigint      not null,
  valid_from         date,
  valid_to           date,
  secrets            jsonb       not null default '{}',
  active             boolean     not null default true,
  created_at         timestamptz not null default now(),
  check (range_to >= range_from),
  check (next_number >= range_from)
);
create index if not exists fiscal_ranges_tenant_idx on public.fiscal_numbering_ranges (tenant_id, doc_type, active);

create table if not exists public.fiscal_documents (
  id                  bigserial   primary key,
  tenant_id           uuid        not null,
  order_id            bigint,
  doc_type            text        not null check (doc_type in ('invoice', 'pos_ticket', 'credit_note')),
  range_id            bigint      references public.fiscal_numbering_ranges(id),
  prefix              text,
  number              bigint,
  full_number         text,
  status              text        not null default 'pending' check (status in ('pending', 'issued', 'rejected', 'error', 'voided')),
  provider            text,
  provider_ref        text,
  cufe                text,
  pdf_url             text,
  qr_data             text,
  payload             jsonb,
  response            jsonb,
  related_document_id bigint      references public.fiscal_documents(id),
  reason              text,
  attempts            integer     not null default 0,
  next_attempt_at     timestamptz not null default now(),
  last_error          text,
  created_at          timestamptz not null default now(),
  issued_at           timestamptz
);
create index if not exists fiscal_documents_tenant_due_idx on public.fiscal_documents (tenant_id, status, next_attempt_at);
create index if not exists fiscal_documents_order_idx on public.fiscal_documents (tenant_id, order_id);
create unique index if not exists fiscal_documents_order_type_uniq
  on public.fiscal_documents (tenant_id, order_id, doc_type) where doc_type <> 'credit_note' and status <> 'voided';
create unique index if not exists fiscal_documents_number_uniq
  on public.fiscal_documents (tenant_id, prefix, number) where number is not null;

alter table public.fiscal_settings         enable row level security;
alter table public.fiscal_numbering_ranges enable row level security;
alter table public.fiscal_documents        enable row level security;
do $$ declare t text; begin
  foreach t in array array['fiscal_settings', 'fiscal_numbering_ranges', 'fiscal_documents'] loop
    execute format('drop policy if exists %1$s_admin_all on public.%1$s', t);
    execute format($p$create policy %1$s_admin_all on public.%1$s for all to authenticated
      using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
      with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))$p$, t);
  end loop;
end $$;

-- ── Encolar al aprobarse el pago ─────────────────────────────────────────────

create or replace function public.trg_orders_einvoicing()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.payment_status = 'approved'
     and (tg_op = 'INSERT' or old.payment_status is distinct from 'approved')
     and new.status is distinct from 'cancelled'
     and exists (select 1 from public.fiscal_settings where tenant_id = new.tenant_id and enabled and auto_emit) then
    insert into public.fiscal_documents (tenant_id, order_id, doc_type)
    values (new.tenant_id, new.id, 'invoice')
    on conflict (tenant_id, order_id, doc_type) where doc_type <> 'credit_note' and status <> 'voided' do nothing;
  end if;
  return new;
end $$;

drop trigger if exists orders_einvoicing on public.orders;
create trigger orders_einvoicing after insert or update of payment_status on public.orders
  for each row execute function public.trg_orders_einvoicing();

-- ── Consecutivo atómico ──────────────────────────────────────────────────────

create or replace function public.allocate_fiscal_number(p_tenant uuid, p_doc_type text, p_today date default current_date)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare r public.fiscal_numbering_ranges;
begin
  if p_tenant is distinct from (auth.jwt() ->> 'tenant_id')::uuid or not coalesce((auth.jwt() ->> 'is_admin')::boolean, false) then
    raise exception 'no autorizado' using errcode = '42501';
  end if;
  select * into r from public.fiscal_numbering_ranges
   where tenant_id = p_tenant and doc_type = p_doc_type and active
     and next_number <= range_to
     and (valid_from is null or valid_from <= p_today)
     and (valid_to is null or valid_to >= p_today)
   order by id
   limit 1
   for update;
  if not found then return json_build_object('ok', false, 'reason', 'no_range'); end if;
  update public.fiscal_numbering_ranges set next_number = next_number + 1 where id = r.id;
  return json_build_object('ok', true, 'range_id', r.id, 'prefix', r.prefix, 'number', r.next_number,
    'remaining', r.range_to - r.next_number, 'resolution_number', r.resolution_number);
end $$;

grant execute on function public.allocate_fiscal_number(uuid, text, date) to authenticated, service_role;

-- Rollback (staging):
--   drop trigger if exists orders_einvoicing on public.orders;
--   drop function if exists public.trg_orders_einvoicing(), public.allocate_fiscal_number(uuid, text, date);
--   drop table if exists public.fiscal_documents, public.fiscal_numbering_ranges, public.fiscal_settings;
--   alter table public.orders drop column if exists billing;

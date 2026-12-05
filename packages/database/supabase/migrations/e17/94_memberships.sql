-- =============================================================================
-- E20 · HU-310/311/312/313 — Membresías, matrículas y cobros recurrentes
-- =============================================================================
-- · membership_plans: qué se vende (programa/membresía), monto, periodicidad,
--   número de cuotas (null = indefinida), prueba gratis, política de cancelación,
--   reintentos y modo de cobro:
--     'link'         → Merkiai programa cada cuota y la cobra por enlace con la
--                      pasarela activa (cualquiera; redirección, SAQ A).
--     'subscription' → la pasarela cobra sola (Mercado Pago preapproval; redirección).
-- · memberships: inscripción del cliente con su estado y vigencia (el estado lo
--   mueven los eventos de cobro; edición manual solo como acción auditada).
-- · membership_charges: cada cuota (ciclo) con su estado, intentos y enlace de pago.
-- · membership_events: historial + deduplicación de eventos del proveedor.
-- Aditiva e idempotente. Plano de TIENDA.
-- =============================================================================

create table if not exists public.membership_plans (
  id              bigint generated always as identity primary key,
  tenant_id       uuid          not null,
  slug            text          not null,
  name            text          not null,
  description     text,
  amount          numeric(14,2) not null check (amount > 0),
  currency        text          not null default 'COP',
  interval_unit   text          not null default 'month' check (interval_unit in ('week','month','year')),
  interval_count  int           not null default 1 check (interval_count between 1 and 24),
  installments    int           check (installments is null or installments between 1 and 120),
  trial_days      int           not null default 0 check (trial_days between 0 and 365),
  collection      text          not null default 'link' check (collection in ('link','subscription')),
  max_retries     int           not null default 3 check (max_retries between 0 and 10),
  grace_days      int           not null default 5 check (grace_days between 0 and 60),
  self_cancel     text          not null default 'end_of_period' check (self_cancel in ('end_of_period','immediate','none')),
  active          boolean       not null default true,
  created_at      timestamptz   not null default now(),
  updated_at      timestamptz   not null default now(),
  constraint membership_plans_slug_uq unique (tenant_id, slug)
);

create table if not exists public.memberships (
  id                    bigint generated always as identity primary key,
  tenant_id             uuid        not null,
  plan_id               bigint      not null references public.membership_plans(id) on delete restrict,
  customer_id           uuid,
  customer_email        text        not null,
  customer_name         text,
  status                text        not null default 'pending'
                        check (status in ('pending','trialing','active','past_due','suspended','ended')),
  collection            text        not null default 'link' check (collection in ('link','subscription')),
  started_at            timestamptz,
  current_period_start  timestamptz,
  current_period_end    timestamptz,
  cycles_paid           int         not null default 0,
  cancel_at_period_end  boolean     not null default false,
  ended_at              timestamptz,
  provider              text,
  provider_ref          text,       -- id de la suscripción en la pasarela (modo subscription)
  idempotency_key       text,
  utm                   jsonb       not null default '{}'::jsonb,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint memberships_idem_uq unique (tenant_id, idempotency_key)
);
create index if not exists memberships_tenant_status_idx on public.memberships (tenant_id, status);
create index if not exists memberships_email_idx on public.memberships (tenant_id, lower(customer_email));
create index if not exists memberships_provider_ref_idx on public.memberships (tenant_id, provider_ref) where provider_ref is not null;

create table if not exists public.membership_charges (
  id              bigint generated always as identity primary key,
  tenant_id       uuid          not null,
  membership_id   bigint        not null references public.memberships(id) on delete cascade,
  cycle           int           not null check (cycle >= 1),
  amount          numeric(14,2) not null check (amount >= 0),
  currency        text          not null default 'COP',
  status          text          not null default 'pending' check (status in ('pending','paid','failed','canceled')),
  due_at          timestamptz   not null,
  paid_at         timestamptz,
  attempts        int           not null default 0,
  next_attempt_at timestamptz,
  last_notified_at timestamptz,
  provider        text,
  provider_ref    text,         -- id de la transacción
  created_at      timestamptz   not null default now(),
  updated_at      timestamptz   not null default now(),
  constraint membership_charges_cycle_uq unique (membership_id, cycle)
);
create index if not exists membership_charges_due_idx on public.membership_charges (tenant_id, status, due_at);

create table if not exists public.membership_events (
  id               bigint generated always as identity primary key,
  tenant_id        uuid        not null,
  membership_id    bigint      not null references public.memberships(id) on delete cascade,
  type             text        not null,
  from_status      text,
  to_status        text,
  data             jsonb       not null default '{}'::jsonb,
  provider_event_id text,
  actor_email      text,
  created_at       timestamptz not null default now()
);
create index if not exists membership_events_m_idx on public.membership_events (membership_id, created_at);
create unique index if not exists membership_events_dedupe_uq on public.membership_events (tenant_id, provider_event_id) where provider_event_id is not null;

do $$
declare t text;
begin
  foreach t in array array['membership_plans','memberships','membership_charges','membership_events']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using (tenant_id = (auth.jwt() ->> ''tenant_id'')::uuid and coalesce((auth.jwt() ->> ''is_admin'')::boolean, false)) with check (tenant_id = (auth.jwt() ->> ''tenant_id'')::uuid and coalesce((auth.jwt() ->> ''is_admin'')::boolean, false))',
      t || '_admin_all', t);
  end loop;
end $$;

-- Rollback:
--   drop table if exists public.membership_events, public.membership_charges, public.memberships, public.membership_plans;

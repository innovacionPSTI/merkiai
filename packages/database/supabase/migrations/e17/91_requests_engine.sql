-- =============================================================================
-- E21 · HU-322 — Motor de trámites / solicitudes configurable
-- =============================================================================
-- · request_types: cada trámite define sus estados, transiciones válidas, campos
--   del formulario público (incluye archivos) y en qué estados se avisa.
-- · requests: instancia (número público + token de seguimiento para el solicitante).
-- · request_events: historial de estados y comentarios (visibles o internos).
-- · request_attachments: soportes (CV, certificados…) guardados en la BD (privados,
--   solo lectura del panel; máx. 5 MB c/u), nunca en un bucket público.
-- Aditiva e idempotente. Plano de TIENDA.
-- =============================================================================

create table if not exists public.request_types (
  id             bigint generated always as identity primary key,
  tenant_id      uuid        not null,
  key            text        not null,
  name           text        not null,
  description    text,
  states         jsonb       not null default '[]'::jsonb,   -- [{ key, label, terminal, notify }]
  transitions    jsonb       not null default '{}'::jsonb,   -- { from: [to, ...] }
  initial_state  text        not null default 'pendiente',
  fields         jsonb       not null default '[]'::jsonb,   -- [{ id, label, type, required, help, options }]
  certificate_state text,                                    -- HU-323: estado que emite certificado
  active         boolean     not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint request_types_key_uq unique (tenant_id, key)
);

create table if not exists public.requests (
  id              bigint generated always as identity primary key,
  tenant_id       uuid        not null,
  type_id         bigint      not null references public.request_types(id) on delete restrict,
  number          text        not null,
  status          text        not null,
  applicant_name  text,
  applicant_email text,
  customer_id     uuid,
  data            jsonb       not null default '[]'::jsonb,  -- [{ label, value }]
  access_token    text        not null,
  utm             jsonb       not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint requests_number_uq unique (tenant_id, number)
);
create index if not exists requests_tenant_status_idx on public.requests (tenant_id, status, created_at desc);
create index if not exists requests_type_idx on public.requests (type_id);

create table if not exists public.request_events (
  id            bigint generated always as identity primary key,
  tenant_id     uuid        not null,
  request_id    bigint      not null references public.requests(id) on delete cascade,
  from_status   text,
  to_status     text,
  comment       text,
  visible       boolean     not null default true,
  actor_email   text,
  created_at    timestamptz not null default now()
);
create index if not exists request_events_req_idx on public.request_events (request_id, created_at);

create table if not exists public.request_attachments (
  id            bigint generated always as identity primary key,
  tenant_id     uuid        not null,
  request_id    bigint      not null references public.requests(id) on delete cascade,
  field_label   text,
  file_name     text        not null,
  content_type  text        not null,
  size_bytes    int         not null,
  content       bytea       not null,
  uploaded_by   text        not null default 'applicant',
  created_at    timestamptz not null default now(),
  constraint request_attachments_size_chk check (size_bytes > 0 and size_bytes <= 5242880)
);
create index if not exists request_attachments_req_idx on public.request_attachments (request_id);

do $$
declare t text;
begin
  foreach t in array array['request_types','requests','request_events','request_attachments']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using (tenant_id = (auth.jwt() ->> ''tenant_id'')::uuid and coalesce((auth.jwt() ->> ''is_admin'')::boolean, false)) with check (tenant_id = (auth.jwt() ->> ''tenant_id'')::uuid and coalesce((auth.jwt() ->> ''is_admin'')::boolean, false))',
      t || '_admin_all', t);
  end loop;
end $$;

-- Rollback:
--   drop table if exists public.request_attachments, public.request_events, public.requests, public.request_types;

-- ============================================================================
-- e17/119 · E23 · HU-341 · sub-portales dentro de un sitio (ADR-012).
--   · subportals: ámbito con prefijo de ruta propio (`/<slug>/…`), un nivel,
--     tema parcial (acento/logo) y modo de publicación (directa o con aprobación).
--   · subportal_editors: correos de los editores de cada sub-portal (el editor es
--     un usuario del panel con rol de gestor; solo toca su ámbito).
--   · pages / nav_items: `subportal_key` (nulo = portal raíz → cero regresión);
--     pages.review_requested_* para la aprobación de publicación.
--   · page_view_daily: visitas agregadas por día, sub-portal y ruta (sin datos
--     personales ni cookies) + RPC `page_view_hit`.
-- Aditiva e idempotente. Requiere e17/06 (RLS de contenido).
-- ============================================================================

create table if not exists public.subportals (
  id            bigint generated always as identity primary key,
  tenant_id     uuid        not null,
  key           text        not null check (key ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  label         text        not null check (char_length(label) between 2 and 80),
  slug          text        not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  publish_mode  text        not null default 'direct' check (publish_mode in ('direct', 'approval')),
  style         jsonb       not null default '{}'::jsonb,
  enabled       boolean     not null default true,
  created_at    timestamptz not null default now(),
  unique (tenant_id, key),
  unique (tenant_id, slug)
);
create index if not exists subportals_tenant_idx on public.subportals (tenant_id);

create table if not exists public.subportal_editors (
  tenant_id      uuid        not null,
  subportal_key  text        not null,
  email          text        not null check (email = lower(email) and position('@' in email) > 1),
  created_at     timestamptz not null default now(),
  primary key (tenant_id, subportal_key, email),
  foreign key (tenant_id, subportal_key) references public.subportals (tenant_id, key) on delete cascade on update cascade
);
create index if not exists subportal_editors_email_idx on public.subportal_editors (tenant_id, email);

alter table public.pages add column if not exists subportal_key text;
alter table public.pages add column if not exists review_requested_at timestamptz;
alter table public.pages add column if not exists review_requested_by text;
create index if not exists pages_subportal_idx on public.pages (tenant_id, subportal_key);
alter table public.nav_items add column if not exists subportal_key text;
create index if not exists nav_items_subportal_idx on public.nav_items (tenant_id, subportal_key);

create table if not exists public.page_view_daily (
  tenant_id      uuid    not null,
  day            date    not null,
  subportal_key  text    not null default '',
  path           text    not null check (char_length(path) <= 300),
  views          integer not null default 0,
  primary key (tenant_id, day, subportal_key, path)
);
create index if not exists page_view_daily_tenant_idx on public.page_view_daily (tenant_id, day desc);

-- RLS -------------------------------------------------------------------------
alter table public.subportals enable row level security;
alter table public.subportal_editors enable row level security;
alter table public.page_view_daily enable row level security;

-- El sitio (anon/authenticated con el tenant del host) lee los sub-portales activos.
drop policy if exists subportals_tenant_read on public.subportals;
create policy subportals_tenant_read on public.subportals for select to anon, authenticated
  using (enabled = true and tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

drop policy if exists subportals_admin_all on public.subportals;
create policy subportals_admin_all on public.subportals for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

drop policy if exists subportal_editors_admin_all on public.subportal_editors;
create policy subportal_editors_admin_all on public.subportal_editors for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

drop policy if exists page_view_daily_admin_all on public.page_view_daily;
create policy page_view_daily_admin_all on public.page_view_daily for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

-- Suma una visita al contador del día (tenant del JWT; sin datos personales).
create or replace function public.page_view_hit(p_path text, p_subportal text)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.page_view_daily (tenant_id, day, subportal_key, path, views)
  values ((auth.jwt() ->> 'tenant_id')::uuid, (now() at time zone 'America/Bogota')::date, coalesce(p_subportal, ''), left(coalesce(p_path, '/'), 300), 1)
  on conflict (tenant_id, day, subportal_key, path) do update set views = public.page_view_daily.views + 1
$$;

-- Rollback:
--   drop function if exists public.page_view_hit(text, text);
--   drop table if exists public.page_view_daily;
--   alter table public.nav_items drop column if exists subportal_key;
--   alter table public.pages drop column if exists review_requested_by, drop column if exists review_requested_at, drop column if exists subportal_key;
--   drop table if exists public.subportal_editors; drop table if exists public.subportals;

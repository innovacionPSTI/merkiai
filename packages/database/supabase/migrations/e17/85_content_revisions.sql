-- =============================================================================
-- HU-127 — Historial de versiones y restauración de páginas del CMS
-- =============================================================================
-- Cada cambio guardado en una página (sus datos, secciones e ítems) deja una
-- foto completa. Restaurar crea una revisión nueva (no se pierde historial).
-- Aditiva e idempotente. Plano de TIENDA.
-- =============================================================================

create table if not exists public.content_revisions (
  id            bigint generated always as identity primary key,
  tenant_id     uuid not null,
  page_key      text not null,
  snapshot      jsonb not null,
  summary       text,
  reason        text not null default 'edit',
  author_email  text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint content_revisions_reason_chk check (reason in ('edit','publish','restore','before_restore','import'))
);

create index if not exists content_revisions_page_idx
  on public.content_revisions (tenant_id, page_key, created_at desc);

alter table public.content_revisions enable row level security;
drop policy if exists content_revisions_admin_all on public.content_revisions;
create policy content_revisions_admin_all on public.content_revisions
  for all to authenticated
  using      (tenant_id = (auth.jwt()->>'tenant_id')::uuid and coalesce((auth.jwt()->>'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt()->>'tenant_id')::uuid and coalesce((auth.jwt()->>'is_admin')::boolean, false));

comment on table public.content_revisions is 'HU-127: fotos de páginas del CMS (página + secciones + ítems) para ver historial y restaurar.';

-- Rollback: drop table if exists public.content_revisions;

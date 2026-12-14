-- =============================================================================
-- Plataforma · HU-516 — Dominios en Cloudflare for SaaS por comercio (piloto)
-- =============================================================================
-- · tenants.hosting_provider: proveedor de dominios del comercio. NULL = el global
--   (`HOSTING_PROVIDER`). Permite migrar un GRUPO PILOTO a Cloudflare sin mover a
--   todos (y volver atrás poniendo NULL).
-- · tenant_custom_domains: con qué proveedor quedó enlazado cada dominio y cuándo
--   se enlazó y quedó activo (TLS listo) → indicador «tiempo de activación».
-- Aditiva e idempotente. Aplicar en el Supabase de PLATAFORMA (después de la 07).
-- =============================================================================

alter table public.tenants add column if not exists hosting_provider text;
do $$ begin
  alter table public.tenants add constraint tenants_hosting_provider_chk check (hosting_provider is null or hosting_provider in ('cloudflare', 'vercel'));
exception when duplicate_object then null; end $$;

alter table public.tenant_custom_domains add column if not exists hosting_provider text;
alter table public.tenant_custom_domains add column if not exists hosting_linked_at timestamptz;
alter table public.tenant_custom_domains add column if not exists hosting_active_at timestamptz;

comment on column public.tenants.hosting_provider is 'HU-516: proveedor de dominios del comercio (null = global HOSTING_PROVIDER).';
comment on column public.tenant_custom_domains.hosting_active_at is 'HU-516: primera vez que el proveedor reportó el dominio activo (TLS listo).';

-- Rollback:
--   alter table public.tenant_custom_domains drop column if exists hosting_active_at, drop column if exists hosting_linked_at, drop column if exists hosting_provider;
--   alter table public.tenants drop constraint if exists tenants_hosting_provider_chk, drop column if exists hosting_provider;

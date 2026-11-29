-- =============================================================================
-- E23 · HU-343 — Zonas autenticadas (intranet) en páginas del sitio
-- =============================================================================
-- pages.access:
--   'public'        → todos (comportamiento actual, default)
--   'authenticated' → solo visitantes con sesión (cuenta de cliente)
--   'members'       → solo clientes con una membresía activa o en prueba (E20)
-- Las páginas no públicas no aparecen en el sitemap ni en el buscador del sitio.
-- Aditiva e idempotente. Plano de TIENDA.
-- =============================================================================

alter table public.pages add column if not exists access text not null default 'public';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'pages_access_check') then
    alter table public.pages add constraint pages_access_check check (access in ('public','authenticated','members'));
  end if;
end $$;

comment on column public.pages.access is 'HU-343: public | authenticated | members (membresía activa, E20)';

-- Rollback:
--   alter table public.pages drop constraint if exists pages_access_check;
--   alter table public.pages drop column if exists access;

-- ============================================================================
-- e17/134 · E8 · HU-163 · Baja del newsletter y sincronización con plataformas.
--   * unsubscribe_token: enlace personal de baja en cada boletín (sin login).
--   * unsubscribed_at / unsubscribe_source: cuándo y por dónde se dio de baja
--     (sitio, plataforma externa o panel) — trazabilidad del consentimiento.
-- Aditiva e idempotente.
-- ============================================================================
alter table public.newsletter_subscribers add column if not exists unsubscribe_token uuid not null default gen_random_uuid();
alter table public.newsletter_subscribers add column if not exists unsubscribed_at timestamptz;
alter table public.newsletter_subscribers add column if not exists unsubscribe_source text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'newsletter_subscribers_unsubscribe_source_check') then
    alter table public.newsletter_subscribers add constraint newsletter_subscribers_unsubscribe_source_check
      check (unsubscribe_source is null or unsubscribe_source in ('site', 'provider', 'admin'));
  end if;
end $$;
create unique index if not exists newsletter_subscribers_unsubscribe_token_idx on public.newsletter_subscribers (unsubscribe_token);

-- Rollback:
--   drop index if exists public.newsletter_subscribers_unsubscribe_token_idx;
--   alter table public.newsletter_subscribers drop constraint if exists newsletter_subscribers_unsubscribe_source_check,
--     drop column if exists unsubscribe_source, drop column if exists unsubscribed_at, drop column if exists unsubscribe_token;

-- E3 · HU-378 — Publicación programada de páginas.
--
-- Ventana opcional de visibilidad por página: publish_at (desde) y unpublish_at
-- (hasta, exclusivo). La página se ve si enabled = true y now() cae dentro de la
-- ventana. La app evalúa la ventana al leer (páginas dinámicas), sin cron.
-- Idempotente; columnas nulas = sin ventana (comportamiento actual).

alter table public.pages add column if not exists publish_at   timestamptz;
alter table public.pages add column if not exists unpublish_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'pages_schedule_order_chk') then
    alter table public.pages add constraint pages_schedule_order_chk
      check (publish_at is null or unpublish_at is null or unpublish_at > publish_at);
  end if;
end $$;

-- Rollback:
--   alter table public.pages drop constraint if exists pages_schedule_order_chk;
--   alter table public.pages drop column if exists unpublish_at;
--   alter table public.pages drop column if exists publish_at;

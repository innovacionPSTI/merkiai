-- ============================================================================
-- e17/135 · E3 · HU-122a (cierre) · Variantes de disposición por tienda.
--   `layout_variants` = { [superficie]: variante } elegido en el Constructor →
--   Ajustes de sitio. Manda sobre la plantilla; lo no declarado sigue a la
--   plantilla y luego al valor por defecto. Solo presentación.
-- Aditiva e idempotente.
-- ============================================================================
alter table public.store_config add column if not exists layout_variants jsonb not null default '{}'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'store_config_layout_variants_object') then
    alter table public.store_config add constraint store_config_layout_variants_object check (jsonb_typeof(layout_variants) = 'object');
  end if;
end $$;

-- Rollback:
--   alter table public.store_config drop constraint if exists store_config_layout_variants_object, drop column if exists layout_variants;

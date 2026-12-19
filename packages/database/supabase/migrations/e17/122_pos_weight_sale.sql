-- ============================================================================
-- e17/122 · HU-510 · venta por peso o granel en la caja.
--   - product_variants.sold_by_weight: el precio es por unidad de peso y la
--     cantidad vendida es el peso (3 decimales).
--   - product_variants.weight_unit: kg | g | lb.
--   - product_variants.scale_plu: código del producto en las etiquetas de la
--     báscula (único por tienda).
--   - pos_settings.scale_barcode: formato de las etiquetas EAN-13 con peso o
--     precio embebido ({ enabled, prefix, pluDigits, value, weightDecimals }).
--   El stock general (entero) de una venta por peso se descuenta redondeado
--   hacia arriba desde la aplicación; el libro por sede lleva el peso exacto.
-- Aditiva e idempotente. Requiere e17/114 (pos_settings).
-- ============================================================================

alter table public.product_variants add column if not exists sold_by_weight boolean not null default false;
alter table public.product_variants add column if not exists weight_unit text not null default 'kg';
alter table public.product_variants add column if not exists scale_plu text;

do $$ begin
  alter table public.product_variants add constraint product_variants_weight_unit_chk check (weight_unit in ('kg', 'g', 'lb'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.product_variants add constraint product_variants_scale_plu_chk check (scale_plu is null or scale_plu ~ '^[0-9]{1,6}$');
exception when duplicate_object then null; end $$;

create unique index if not exists product_variants_tenant_scale_plu_uk
  on public.product_variants (tenant_id, scale_plu) where scale_plu is not null;

alter table public.pos_settings add column if not exists scale_barcode jsonb;

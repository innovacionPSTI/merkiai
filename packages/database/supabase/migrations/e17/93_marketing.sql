-- =============================================================================
-- E22 · HU-330/331/332 — Píxeles, atribución de campañas y email-marketing
-- =============================================================================
-- · store_config.tracking: IDs de GA4, Meta Pixel, Microsoft Clarity y LinkedIn
--   (se cargan en la tienda SOLO con consentimiento, HU-152).
-- · orders.utm: campaña de origen (primer toque) de cada pedido.
-- · integration_instances admite kind 'marketing' (Brevo u otro proveedor).
-- Aditiva e idempotente. Plano de TIENDA.
-- =============================================================================

alter table public.store_config add column if not exists tracking jsonb not null default '{}'::jsonb;
alter table public.orders add column if not exists utm jsonb not null default '{}'::jsonb;
create index if not exists orders_utm_campaign_idx on public.orders ((utm ->> 'utm_campaign')) where utm <> '{}'::jsonb;

alter table public.integration_instances drop constraint if exists integration_instances_kind_check;
alter table public.integration_instances add constraint integration_instances_kind_check
  check (kind in ('payment','shipping','email','marketing'));

comment on column public.store_config.tracking is 'HU-330: { ga4_id, meta_pixel_id, clarity_id, linkedin_partner_id }';
comment on column public.orders.utm is 'HU-331: atribución de campaña (primer toque) { utm_source, utm_medium, utm_campaign, … }';

-- Rollback:
--   alter table public.store_config drop column if exists tracking;
--   alter table public.orders drop column if exists utm;
--   (y restaurar el CHECK de kind sin 'marketing')

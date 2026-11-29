-- =============================================================================
-- E19 · HU-296 — Campañas VIP recurrentes + plantillas de campaña
-- =============================================================================
-- Recurrencia: una campaña puede repetirse cada semana/mes/año (opcionalmente
-- hasta una fecha). Las ocurrencias se materializan como campañas reales de la
-- misma serie (`series_id` = id de la primera) con su ventana desplazada, así
-- el acceso anticipado, los avisos y los reportes funcionan igual por ocurrencia.
-- Plantillas: guardan segmento, oferta, cupo, duración y alcance para crear
-- campañas nuevas a partir de ellas.
-- Aditiva e idempotente. Plano de TIENDA.
-- =============================================================================

alter table public.vip_campaigns add column if not exists series_id bigint;
alter table public.vip_campaigns add column if not exists recurrence text not null default 'none';
alter table public.vip_campaigns add column if not exists recurrence_until timestamptz;
alter table public.vip_campaigns add column if not exists occurrence_index int not null default 0;
do $$ begin
  alter table public.vip_campaigns add constraint vip_campaigns_recurrence_chk check (recurrence in ('none','weekly','monthly','yearly'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.vip_campaigns add constraint vip_campaigns_series_fk
    foreign key (series_id) references public.vip_campaigns(id) on delete set null; -- borrar la primera no borra las demás
exception when duplicate_object then null; end $$;
create unique index if not exists vip_campaigns_series_occurrence_uidx
  on public.vip_campaigns (series_id, occurrence_index) where series_id is not null;

create table if not exists public.vip_campaign_templates (
  id          bigserial    primary key,
  tenant_id   uuid         not null,
  name        text         not null,
  payload     jsonb        not null default '{}'::jsonb, -- { segment_id, offer_percent, quota, duration_minutes, product_ids, category_ids, recurrence }
  created_at  timestamptz  not null default now(),
  updated_at  timestamptz  not null default now()
);
create index if not exists vip_campaign_templates_tenant_idx on public.vip_campaign_templates (tenant_id, name);

alter table public.vip_campaign_templates enable row level security;
drop policy if exists vip_campaign_templates_admin_all on public.vip_campaign_templates;
create policy vip_campaign_templates_admin_all on public.vip_campaign_templates for all to authenticated
  using (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

comment on column public.vip_campaigns.series_id is 'HU-296: id de la primera campaña de la serie recurrente.';
comment on column public.vip_campaigns.recurrence is 'HU-296: none | weekly | monthly | yearly.';

-- Rollback:
--   drop table if exists public.vip_campaign_templates;
--   alter table public.vip_campaigns drop column if exists series_id, drop column if exists recurrence,
--     drop column if exists recurrence_until, drop column if exists occurrence_index;

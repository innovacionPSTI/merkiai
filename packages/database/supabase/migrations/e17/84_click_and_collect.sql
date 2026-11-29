-- =============================================================================
-- HU-110 / HU-181 — Retiro en tienda (click & collect) con stock por ubicación
-- =============================================================================
-- Las ubicaciones marcadas `allows_pickup` aparecen como puntos de retiro en el
-- checkout (sin costo de envío). El pedido guarda el método y la ubicación; la
-- salida de inventario del ledger se registra en ESA ubicación (fulfillment).
-- Aditiva e idempotente: sin activar nada, todo sigue como envío a domicilio.
-- Plano de TIENDA.
-- =============================================================================

alter table public.locations add column if not exists allows_pickup boolean not null default false;
alter table public.locations add column if not exists pickup_instructions text;
alter table public.locations add column if not exists pickup_hours text;

alter table public.orders add column if not exists fulfillment_method text not null default 'shipping';
alter table public.orders add column if not exists pickup_location_id bigint;
do $$ begin
  alter table public.orders add constraint orders_fulfillment_method_chk check (fulfillment_method in ('shipping','pickup'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.orders add constraint orders_pickup_location_fk
    foreign key (pickup_location_id) references public.locations(id) on delete set null;
exception when duplicate_object then null; end $$;

alter table public.store_config add column if not exists pickup_enabled boolean not null default false;

comment on column public.locations.allows_pickup is 'HU-110: la ubicación es punto de retiro en el checkout.';
comment on column public.orders.fulfillment_method is 'HU-110: shipping (domicilio) | pickup (retiro en tienda).';
comment on column public.orders.pickup_location_id is 'HU-181: ubicación de retiro = ubicación de fulfillment del ledger.';

-- Rollback:
--   alter table public.orders drop column if exists pickup_location_id, drop column if exists fulfillment_method;
--   alter table public.locations drop column if exists allows_pickup, drop column if exists pickup_instructions, drop column if exists pickup_hours;
--   alter table public.store_config drop column if exists pickup_enabled;

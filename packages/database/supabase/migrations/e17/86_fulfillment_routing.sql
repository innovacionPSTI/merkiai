-- =============================================================================
-- HU-179 — Ruteo de fulfillment (sede de origen del despacho)
-- =============================================================================
-- Cada pedido a domicilio queda asignado a una sede que lo despacha: la salida
-- de inventario del ledger se registra allí y su dirección es el origen de la
-- guía. Modo `default` (hoy): siempre la sede predeterminada. Modo `auto`: la
-- sede que tenga todo el pedido, prefiriendo la misma ciudad/departamento del
-- cliente. El operador puede reasignar a mano mientras no haya guía.
-- Aditiva e idempotente. Plano de TIENDA.
-- =============================================================================

alter table public.locations add column if not exists ships_orders boolean not null default true;
alter table public.locations add column if not exists postal_code text;
alter table public.locations add column if not exists phone text;

alter table public.orders add column if not exists fulfillment_location_id bigint;
alter table public.orders add column if not exists fulfillment_routing text;
do $$ begin
  alter table public.orders add constraint orders_fulfillment_routing_chk
    check (fulfillment_routing is null or fulfillment_routing in ('default','auto','manual','pickup','uncovered'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.orders add constraint orders_fulfillment_location_fk
    foreign key (fulfillment_location_id) references public.locations(id) on delete set null;
exception when duplicate_object then null; end $$;
create index if not exists orders_fulfillment_uncovered_idx on public.orders (tenant_id) where fulfillment_routing = 'uncovered';

alter table public.store_config add column if not exists fulfillment_routing_mode text not null default 'default';
do $$ begin
  alter table public.store_config add constraint store_config_fulfillment_routing_mode_chk check (fulfillment_routing_mode in ('default','auto'));
exception when duplicate_object then null; end $$;

comment on column public.locations.ships_orders is 'HU-179: la sede puede despachar pedidos a domicilio.';
comment on column public.orders.fulfillment_location_id is 'HU-179: sede que despacha (salida del ledger y origen de la guía).';
comment on column public.orders.fulfillment_routing is 'HU-179: default | auto | manual | pickup | uncovered (ninguna sede tenía todo el pedido).';
comment on column public.store_config.fulfillment_routing_mode is 'HU-179: default (sede predeterminada) | auto (disponibilidad + cercanía).';

-- Rollback:
--   alter table public.orders drop column if exists fulfillment_location_id, drop column if exists fulfillment_routing;
--   alter table public.locations drop column if exists ships_orders, drop column if exists postal_code, drop column if exists phone;
--   alter table public.store_config drop column if exists fulfillment_routing_mode;

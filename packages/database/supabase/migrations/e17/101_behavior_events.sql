-- =============================================================================
-- E16 · HU-136 — Eventos de comportamiento de la tienda (dato base de HU-140/141/142).
-- =============================================================================
-- * Solo con consentimiento de ANALÍTICA del visitante (lo verifica el servidor).
-- * Datos mínimos: tipo de evento, producto/categoría, búsqueda normalizada (sin
--   datos personales), sesión anónima (id aleatorio de cookie) y, si inició
--   sesión, el id interno del cliente. Sin IP, sin user-agent, sin correo.
-- * Los eventos anónimos se asocian al cliente al iniciar sesión (AC-3).
-- * Escritura y lectura solo del servidor/panel (claim is_admin). Retención: barrido
--   diario (HU-185 AC-3), 365 días; se borran al suprimir los datos del cliente (HU-151).
-- Idempotente. Aplicar en el proyecto Supabase del PLANO DE TIENDA.
-- =============================================================================

create table if not exists public.behavior_events (
  id           bigint generated always as identity primary key,
  tenant_id    uuid        not null,
  session_id   text        not null,
  customer_id  uuid,
  event        text        not null,
  product_id   bigint,
  category_id  bigint,
  query        text,
  quantity     integer,
  value        numeric,
  ref          text,
  created_at   timestamptz not null default now(),
  constraint behavior_events_event_chk check (event in ('view', 'search', 'add_to_cart', 'purchase')),
  constraint behavior_events_query_len check (query is null or char_length(query) <= 120)
);

create index if not exists behavior_events_tenant_time_idx     on public.behavior_events (tenant_id, created_at desc);
create index if not exists behavior_events_tenant_session_idx  on public.behavior_events (tenant_id, session_id);
create index if not exists behavior_events_tenant_customer_idx on public.behavior_events (tenant_id, customer_id) where customer_id is not null;
-- Compra registrada una sola vez por pedido y producto.
create unique index if not exists behavior_events_purchase_uq
  on public.behavior_events (tenant_id, ref, product_id) where event = 'purchase';

alter table public.behavior_events enable row level security;
drop policy if exists behavior_events_admin_all on public.behavior_events;
create policy behavior_events_admin_all on public.behavior_events for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

-- Rollback: drop table if exists public.behavior_events;

-- ============================================================================
-- e17/131 · E25 · HU-524 · Supervisores de sede en el panel.
--   Un usuario del panel sin permisos de administración (p. ej. Vendedor) puede
--   asignar metas, metas de sede y corregir el asesor de ventas SOLO de las sedes
--   que se le asignen aquí. Lo gestiona un Admin en Punto de venta → Metas y comisiones.
-- Aditiva e idempotente. Requiere e17/123 (pos_goals) y e17/130 (pos_location_goals).
-- ============================================================================
create table if not exists public.pos_panel_supervisors (
  id            bigserial    primary key,
  tenant_id     uuid         not null,
  email         text         not null check (email = lower(email) and position('@' in email) > 1),
  location_ids  bigint[]     not null check (cardinality(location_ids) between 1 and 200),
  created_at    timestamptz  not null default now(),
  updated_at    timestamptz  not null default now(),
  unique (tenant_id, email)
);

alter table public.pos_panel_supervisors enable row level security;
drop policy if exists pos_panel_supervisors_admin_all on public.pos_panel_supervisors;
create policy pos_panel_supervisors_admin_all on public.pos_panel_supervisors for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

comment on table public.pos_panel_supervisors is 'HU-524 · usuarios del panel que gestionan metas y asesores de ciertas sedes.';

-- Rollback:
--   drop table if exists public.pos_panel_supervisors;

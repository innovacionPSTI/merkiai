-- =============================================================================
-- E15 · HU-155 — Core Web Vitals reales (RUM) por página
-- =============================================================================
-- Muestras de LCP / INP / CLS (y FCP / TTFB) enviadas por el navegador del
-- comprador. Sin datos personales: ruta normalizada (sin ids/slugs), métrica,
-- valor, clasificación y tipo de dispositivo. Retención corta (30 días; la poda
-- la hace la app). Escritura vía cliente de máquina; lectura desde el panel.
-- Aditiva e idempotente. Plano de TIENDA.
-- =============================================================================

create table if not exists public.web_vitals (
  id          bigint generated always as identity primary key,
  tenant_id   uuid        not null,
  route       text        not null,
  metric      text        not null,
  value       numeric     not null,
  rating      text        not null,
  device      text        not null default 'desktop',
  created_at  timestamptz not null default now(),
  constraint web_vitals_metric_chk check (metric in ('LCP','INP','CLS','FCP','TTFB')),
  constraint web_vitals_rating_chk check (rating in ('good','needs-improvement','poor')),
  constraint web_vitals_device_chk check (device in ('mobile','desktop'))
);
create index if not exists web_vitals_tenant_time_idx on public.web_vitals (tenant_id, created_at desc);

alter table public.web_vitals enable row level security;
drop policy if exists web_vitals_admin_all on public.web_vitals;
create policy web_vitals_admin_all on public.web_vitals for all to authenticated
  using (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

-- Rollback: drop table if exists public.web_vitals;

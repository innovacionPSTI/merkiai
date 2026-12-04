-- =============================================================================
-- E16 · HU-477 — Trazabilidad, abuso y control de la IA por tienda.
-- =============================================================================
-- * `ai_events`: una fila por interacción con un modelo (tarea, modelo, resultado,
--   tokens, latencia, señales de los guardrails). SIN texto de entrada ni salida y
--   sin datos personales: el actor se guarda como huella (hash), no como correo.
-- * Lectura y escritura solo del panel de la tienda (claim is_admin). Retención:
--   barrido diario (HU-185 AC-3), 180 días.
-- * `store_config.ai_enabled`: interruptor de la tienda (AC-4). Por defecto true.
-- Idempotente. Aplicar en el proyecto Supabase del PLANO DE TIENDA.
-- =============================================================================

create table if not exists public.ai_events (
  id                bigserial   primary key,
  tenant_id         uuid        not null,
  task              text        not null,
  model             text,
  outcome           text        not null,
  latency_ms        integer     not null default 0,
  input_tokens      integer     not null default 0,
  output_tokens     integer     not null default 0,
  injection_score   integer     not null default 0,
  injection_signals text[]      not null default '{}',
  actor_hash        text,
  created_at        timestamptz not null default now()
);

create index if not exists ai_events_tenant_created_idx on public.ai_events (tenant_id, created_at desc);
create index if not exists ai_events_tenant_actor_idx   on public.ai_events (tenant_id, actor_hash, created_at desc);

alter table public.ai_events enable row level security;

drop policy if exists ai_events_admin_read on public.ai_events;
create policy ai_events_admin_read on public.ai_events for select to authenticated
  using (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

drop policy if exists ai_events_admin_insert on public.ai_events;
create policy ai_events_admin_insert on public.ai_events for insert to authenticated
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

-- Interruptor de IA de la tienda (HU-477 AC-4).
alter table public.store_config add column if not exists ai_enabled boolean not null default true;

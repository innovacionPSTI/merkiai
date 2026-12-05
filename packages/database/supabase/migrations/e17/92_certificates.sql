-- =============================================================================
-- E21 · HU-323 — Certificados digitales (PDF + verificación pública)
-- =============================================================================
-- · certificates: cada certificado emitido con código público (para /verificar),
--   huella SHA-256 del contenido (detecta alteración) y revocación auditada.
-- · request_types.certificate_template: título/texto/firmante del certificado.
-- Aditiva e idempotente. Plano de TIENDA.
-- =============================================================================

alter table public.request_types add column if not exists certificate_template jsonb not null default '{}'::jsonb;

create table if not exists public.certificates (
  id              bigint generated always as identity primary key,
  tenant_id       uuid        not null,
  code            text        not null,
  content_hash    text        not null,
  request_id      bigint      references public.requests(id) on delete set null,
  holder_name     text        not null,
  holder_document text,
  title           text        not null,
  body            text,
  signer_name     text,
  signer_role     text,
  issued_at       timestamptz not null default now(),
  issued_by       text,
  revoked_at      timestamptz,
  revoked_reason  text,
  constraint certificates_code_uq unique (code)
);
create index if not exists certificates_tenant_idx on public.certificates (tenant_id, issued_at desc);
create index if not exists certificates_request_idx on public.certificates (request_id);

alter table public.certificates enable row level security;
drop policy if exists certificates_admin_all on public.certificates;
create policy certificates_admin_all on public.certificates for all to authenticated
  using (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

-- Rollback:
--   drop table if exists public.certificates;
--   alter table public.request_types drop column if exists certificate_template;

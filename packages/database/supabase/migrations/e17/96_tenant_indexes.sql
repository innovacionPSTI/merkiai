-- E26 · HU-445 AC-2 — Índices que empiezan por tenant_id (celda compartida).
--
-- Resultado de `node scripts/check-tenant-indexes.mjs`: de las tablas con
-- tenant_id, solo customer_segments se lista por tenant sin un índice que empiece
-- por tenant_id. El resto de faltantes son tablas hijas que se consultan por la
-- llave del padre (bundle_id, price_list_id, request_id, document_id, campaign_id),
-- cuyo id es único global; quedan justificadas en scripts/tenant-indexes-baseline.json.
--
-- Idempotente. En tablas grandes de producción, aplicar fuera de hora pico.

create index if not exists customer_segments_tenant_idx
  on public.customer_segments (tenant_id, created_at desc);

-- Rollback: drop index if exists public.customer_segments_tenant_idx;

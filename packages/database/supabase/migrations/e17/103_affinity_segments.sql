-- =============================================================================
-- E16 · HU-141 — Segmentos por afinidad (clustering) sobre los segmentos de E19.
-- =============================================================================
-- * Nuevo tipo 'cluster' en customer_segments: lo propone el agrupamiento de
--   afinidad y el comerciante lo nombra y guarda.
-- * `traits`: rasgos agregados del segmento (categorías preferidas, pedidos y
--   gasto promedio, recencia mediana). Nunca datos de clientes individuales.
-- Idempotente. Aplicar en el proyecto Supabase del PLANO DE TIENDA.
-- =============================================================================

alter table public.customer_segments drop constraint if exists customer_segments_type_chk;
alter table public.customer_segments add constraint customer_segments_type_chk check (type in ('manual', 'rules', 'cluster'));
alter table public.customer_segments add column if not exists traits jsonb not null default '{}'::jsonb;

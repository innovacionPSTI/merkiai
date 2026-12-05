-- =============================================================================
-- E16 · HU-138a — Asistente de compra (solo lectura): interruptor por tienda.
-- =============================================================================
-- Apagado por defecto: la tienda lo activa en Configuración → Inteligencia
-- artificial. Solo funciona si además `ai_enabled` (e17/100) está activo.
-- Idempotente. Aplicar en el proyecto Supabase del PLANO DE TIENDA.
-- =============================================================================

alter table public.store_config add column if not exists assistant_enabled boolean not null default false;

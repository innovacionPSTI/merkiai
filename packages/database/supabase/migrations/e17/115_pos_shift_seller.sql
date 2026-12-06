-- ============================================================================
-- e17/115 · E25 · HU-489 conteo a ciegas y cierre con supervisor (configurables)
-- y HU-490 asesores sin acceso a la caja. Aditiva e idempotente. Requiere e17/114.
-- ============================================================================
alter table public.pos_settings add column if not exists blind_count boolean not null default false;
alter table public.pos_settings add column if not exists close_requires_supervisor boolean not null default false;

-- Asesor: aparece como «quién atendió» en la venta, pero no entra a la caja (sin PIN).
alter table public.pos_operators drop constraint if exists pos_operators_role_check;
alter table public.pos_operators add constraint pos_operators_role_check check (role in ('cashier', 'supervisor', 'seller'));
alter table public.pos_operators alter column pin_salt drop not null;
alter table public.pos_operators alter column pin_hash drop not null;
alter table public.pos_operators drop constraint if exists pos_operators_pin_check;
alter table public.pos_operators add constraint pos_operators_pin_check check (role = 'seller' or (pin_salt is not null and pin_hash is not null));

-- Quién autorizó el cierre (si la tienda lo exige).
alter table public.cash_sessions add column if not exists close_supervisor_id bigint;

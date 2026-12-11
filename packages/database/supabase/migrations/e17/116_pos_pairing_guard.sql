-- ============================================================================
-- e17/116 · E25 · HU-494 endurecer el emparejamiento de cajas.
-- Aprobación opcional del dueño: una caja recién emparejada queda «pendiente de
-- aprobación» y no recibe catálogo ni vende hasta que se aprueba en el panel.
-- Aditiva e idempotente. Requiere e17/110 y e17/114.
-- ============================================================================
alter table public.pos_settings add column if not exists approve_new_devices boolean not null default false;

alter table public.pos_devices drop constraint if exists pos_devices_status_check;
alter table public.pos_devices add constraint pos_devices_status_check
  check (status in ('pending', 'awaiting_approval', 'active', 'revoked', 'blocked'));

-- Rollback:
--   update public.pos_devices set status = 'active' where status = 'awaiting_approval';
--   alter table public.pos_devices drop constraint if exists pos_devices_status_check;
--   alter table public.pos_devices add constraint pos_devices_status_check check (status in ('pending', 'active', 'revoked', 'blocked'));
--   alter table public.pos_settings drop column if exists approve_new_devices;

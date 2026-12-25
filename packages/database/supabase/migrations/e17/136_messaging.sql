-- ============================================================================
-- e17/136 · E8 · HU-153 · Notificaciones por WhatsApp / SMS.
--   * integration_instances.kind admite 'messaging' (WhatsApp Cloud API, Twilio SMS).
--   * orders.messaging_opt_in: el comprador aceptó en el checkout recibir avisos
--     de su pedido por WhatsApp/SMS (sin esa marca no se le escribe).
-- Aditiva e idempotente. Requiere e17/107 (último cambio del check de kind).
-- ============================================================================
alter table public.integration_instances drop constraint if exists integration_instances_kind_check;
alter table public.integration_instances add constraint integration_instances_kind_check
  check (kind in ('payment', 'shipping', 'email', 'marketing', 'invoicing', 'messaging'));

alter table public.orders add column if not exists messaging_opt_in boolean not null default false;
comment on column public.orders.messaging_opt_in is 'HU-153: el comprador autorizó avisos del pedido por WhatsApp/SMS.';

-- Rollback:
--   alter table public.orders drop column if exists messaging_opt_in;
--   alter table public.integration_instances drop constraint if exists integration_instances_kind_check;
--   alter table public.integration_instances add constraint integration_instances_kind_check
--     check (kind in ('payment', 'shipping', 'email', 'marketing', 'invoicing'));

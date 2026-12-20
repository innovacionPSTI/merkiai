-- ============================================================================
-- e17/125 · E25 · HU-505 · Cobro con QR en la caja.
--   pos_settings.qr_payment: { enabled, label, payload, instructions }
--   `payload` es el contenido del QR que el comercio ya usa para cobrar
--   (llave Bre-B, enlace de pago o el texto del QR de su banco/billetera).
--   La caja lo muestra con el monto y el cajero confirma con la referencia.
-- Aditiva e idempotente. Requiere e17/114 (pos_settings).
-- ============================================================================
alter table public.pos_settings add column if not exists qr_payment jsonb;

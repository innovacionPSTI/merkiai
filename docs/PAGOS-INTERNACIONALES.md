# Pagos internacionales: Stripe y PayPal (HU-108)

Estado: **implementado (v398 Stripe, v399 PayPal); pruebas con sandbox pendientes.**
Las dos pasarelas siguen el mismo modelo que Wompi, Mercado Pago, Bold y PayZen:
una sola pasarela activa por tienda (Configuración → Pagos), credenciales cifradas
en `integration_instances`, y el pago siempre ocurre en la página de la pasarela
(redirección → PCI **SAQ A**).

## Criterios de seguridad aplicados

| # | Criterio | Stripe | PayPal |
|---|----------|--------|--------|
| 1 | La pasarela y el monto los decide el servidor (el cliente no elige método ni precio) | ✅ checkout deriva la pasarela activa y el total | ✅ ídem |
| 2 | Autenticidad de las notificaciones | Firma `Stripe-Signature` HMAC-SHA256 con `whsec_…`, comparación en tiempo constante, tolerancia 5 min | Verificación con la API de PayPal (`verify-webhook-signature`) con el `webhook_id`; certificado solo de `*.paypal.com` |
| 3 | Fail-closed | Sin secreto del webhook → 401/503 | Sin `webhook_id`, sin cabeceras o certificado ajeno → 401; `verifyWebhook` síncrono siempre rechaza |
| 4 | Estado y monto desde fuente autenticada | Evento firmado | Respuesta de captura/consulta autenticada; la URL de retorno solo ubica la orden |
| 5 | Referencia cruzada | `client_reference_id` | `custom_id` debe coincidir con el pedido de la URL (si no, no se liquida) y el pedido debe tener `payment_method = paypal` |
| 6 | Anti-subpago | Lo pagado < total → queda pendiente | ídem |
| 7 | Idempotencia | `Idempotency-Key` al crear sesión y reembolsar; dedupe por id de evento; un pedido aprobado no se revierte | `PayPal-Request-Id` al crear, capturar y reembolsar; dedupe por id de evento; ídem |
| 8 | Validación de entradas | Ids de pago `pi_…` en reembolsos | Ids de orden/captura con patrón estricto; referencia `[A-Za-z0-9_-]{1,64}`; cuerpo del webhook ≤ 256 KB |
| 9 | Abuso | — | Ruta de retorno limitada por IP (20/min, bloqueo 5 min) |
| 10 | Secretos | Nunca en el repo ni en la UI (se enmascaran); sin SDK, solo `fetch` | ídem; token OAuth en memoria con vencimiento |
| 11 | Monedas | Solo las soportadas (checkout rechaza las demás); monedas sin decimales convertidas | PayPal no opera COP: solo USD, EUR, MXN, BRL, CAD, GBP |
| 12 | Trazabilidad | Pedido guarda `payment_id`; logs sin datos de tarjeta | Pedido guarda el id de captura (reembolsos) |

## Configuración por tienda

**Stripe** — Configuración → Pagos → Stripe: llave secreta (`sk_…`/`rk_…`) y
secreto del webhook. En Stripe → Desarrolladores → Webhooks:
`https://<dominio>/api/webhooks/stripe` con `checkout.session.completed`,
`checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`,
`checkout.session.expired`.

**PayPal** — developer.paypal.com → Apps & Credentials → app REST: Client ID,
Secret, entorno (`sandbox` o `live`). En la app → Webhooks:
`https://<dominio>/api/webhooks/paypal` con `CHECKOUT.ORDER.APPROVED`,
`PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.DENIED`, `PAYMENT.CAPTURE.DECLINED`,
`PAYMENT.CAPTURE.REVERSED`, `PAYMENT.CAPTURE.REFUNDED`; copiar su **Webhook ID**.
El comprador vuelve a `/api/payments/paypal/return`, que captura en el servidor.

Migraciones: `e17/138_stripe_payment_method`, `e17/139_paypal_payment_method`.

## Plan de pruebas (pendiente, con sandbox)

1. «Verificar» en Configuración → Pagos con llaves válidas e inválidas.
2. Pago aprobado (Stripe `4242 4242 4242 4242`; PayPal cuenta personal sandbox) →
   pedido aprobado, stock descontado, correo de confirmación.
3. Pago rechazado (Stripe `4000 0000 0000 0002`; PayPal tarjeta rechazada) → no aprueba.
4. Cerrar el navegador tras aprobar en PayPal → el webhook `CHECKOUT.ORDER.APPROVED` captura y aprueba.
5. Reenviar el mismo evento desde el dashboard → idempotente.
6. Webhook con firma alterada → 401.
7. Pedido en COP con PayPal activo → el checkout lo rechaza por moneda.
8. Reembolso parcial y total desde el pedido.
9. Medio asíncrono en Stripe → pendiente y luego aprobado por `async_payment_succeeded`.

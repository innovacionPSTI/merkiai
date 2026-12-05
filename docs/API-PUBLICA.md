# API pública y webhooks de Merkiai (HU-165)

Versión de eventos: **`2026-12`** (campo `api_version` en cada aviso). Los cambios incompatibles crearán una versión nueva; la anterior se mantiene mientras haya endpoints suscritos a ella.

Todo se configura en el panel de la tienda: **Configuración → Integraciones y API** (roles con acceso completo).

## 1. Webhooks salientes

### Eventos

| Evento | Cuándo |
|---|---|
| `order.created` | Se crea un pedido (checkout, cotización convertida o panel) |
| `order.paid` | El pago del pedido queda aprobado |
| `order.status_changed` | Cambia el estado del pedido; incluye `previous_status` |
| `shipment.created` | Se asigna o cambia la guía (`tracking_number`) |
| `product.updated` | Se crea o modifica un producto |
| `ping` | Prueba manual desde el panel |

Los eventos los genera la base de datos (triggers), así que salen igual sin importar el canal que originó el cambio.

### Formato

`POST` a tu URL (solo `https`, puertos 443 u 8443) con `content-type: application/json`:

```json
{
  "type": "order.paid",
  "api_version": "2026-12",
  "created_at": "2026-12-05T15:04:05Z",
  "data": { "object": { "id": 123, "order_number": "MK-000123", "status": "processing", "total": 120000, "customer": { "name": "…", "email": "…" } } }
}
```

Cabeceras:

- `Merkiai-Event`: tipo de evento.
- `Merkiai-Delivery`: identificador único del evento. **Úsalo para descartar duplicados** (un reintento conserva el mismo id).
- `Merkiai-Signature`: `t=<unix>,v1=<hmac>`.

### Verificar la firma

`v1 = HMAC-SHA256(secreto, "<t>.<cuerpo crudo>")` en hexadecimal. Rechaza el aviso si la firma no coincide o si `t` tiene más de 5 minutos de diferencia con tu reloj.

```js
import { createHmac, timingSafeEqual } from 'node:crypto'

export function verify(secret, rawBody, header) {
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=')))
  const t = Number(parts.t)
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex')
  return expected.length === parts.v1?.length && timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1))
}
```

Calcula la firma sobre el **cuerpo crudo**, antes de parsear el JSON.

### Entrega y reintentos

- Responde `2xx` en menos de 10 segundos; procesa en segundo plano si tardas más.
- Si falla, se reintenta a los 1 min, 5 min, 30 min, 2 h y 12 h; después queda como `dead`. Desde el panel se puede reenviar.
- No se siguen redirecciones. Las URL que resuelvan a direcciones privadas o internas se rechazan.
- El orden de llegada no está garantizado: usa `updated_at` del objeto para quedarte con la versión más reciente.
- El registro de entregas se conserva 30 días.

### Secreto

Se muestra **una sola vez** al crear el webhook o al rotarlo. Al rotarlo, el anterior deja de valer de inmediato.

## 2. API de lectura

Base: `https://<dominio-del-panel>/api/v1`. Autenticación: `Authorization: Bearer mk_…`.

| Método y ruta | Permiso | Parámetros |
|---|---|---|
| `GET /orders` | `orders:read` | `limit` (1–100, def. 50), `before` (cursor), `since` (ISO, por `updated_at`), `status` |
| `GET /orders/{order_number}` | `orders:read` | — |
| `GET /products` | `products:read` | `limit`, `before`, `since` |
| `GET /products/{id}` | `products:read` | — |

Las listas devuelven `{ "data": [...], "next_cursor": 123 | null }`; pasa `next_cursor` como `before` para la siguiente página.

Errores: `{ "error": { "code": "...", "message": "..." } }` con `401 unauthorized`, `403 forbidden` (falta el permiso), `404 not_found`, `429 rate_limited` (más de 120 peticiones por minuto por llave) y `500 server_error`.

Las llaves se muestran una sola vez; Merkiai guarda solo su huella (SHA-256). Revocar una llave la invalida de inmediato.

## 3. Operación

- Migración: `e17/105_integrations.sql` (plano de tienda).
- Cron: la consola llama `/api/internal/webhooks/sweep` cada 5 minutos (`apps/console/vercel.json`; requiere Vercel Pro). Al crear un webhook o reenviar una entrega, el panel también despacha de inmediato.
- Auditoría: `integrations.webhook_*` y `integrations.api_key_*`.

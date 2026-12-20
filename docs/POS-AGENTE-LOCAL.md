# Agente local de la caja (periféricos) — protocolo

La caja (PWA) no habla directamente con impresoras térmicas, cajones ni datáfonos: lo hace un
**agente local** que corre en el mismo equipo (o en la red local) y escucha en `http://localhost`.
Cada caja configura la dirección del agente en **Punto de venta → Cajas → Periféricos**. Solo se
aceptan direcciones `localhost` / `127.0.0.1` (ver `normalizePeripherals`).

El agente es el único componente específico de cada marca: para integrar un datáfono nuevo se
implementa (o se instala) un agente que cumpla este protocolo; la caja no cambia.

## Impresora y cajón (HU-421)

`POST <agentUrl>` con el cuerpo binario ESC/POS que arma la caja (`escposReceipt`); el cajón usa el
comando de apertura estándar (`ESCPOS_OPEN_DRAWER`). Respuesta `2xx` = enviado.

## Datáfono integrado (HU-506)

Todas las llamadas son `POST <agentUrl>` con `Content-Type: application/json`.

### Cobrar

```json
{ "action": "charge", "amount": 45000, "currency": "COP", "reference": "uuid-del-intento", "ticket": "C01-000123" }
```

- `amount` en unidades de la moneda (COP sin decimales).
- `reference` identifica el intento y es **idempotente**: si llega dos veces, el agente debe
  responder con el estado del mismo cobro, nunca cobrar dos veces.

### Respuestas

| Estado | Cuerpo | La caja… |
|---|---|---|
| Aprobado | `{ "status": "approved", "authCode": "123456", "last4": "4242", "brand": "Visa", "receipt": "texto opcional" }` | agrega el pago «Tarjeta (datáfono)» con la referencia `Visa *4242 Aut 123456` |
| Rechazado | `{ "status": "declined", "message": "Fondos insuficientes" }` | muestra el mensaje; el cajero puede reintentar u otro medio |
| En curso | `{ "status": "pending" }` | consulta el estado cada 2 s hasta 120 s |
| Error | `{ "status": "error", "message": "…" }` | muestra el mensaje |

### Consultar y cancelar

```json
{ "action": "status", "reference": "uuid-del-intento" }
{ "action": "cancel", "reference": "uuid-del-intento" }
```

La caja envía `cancel` si el cajero cancela mientras espera.

### Seguridad (PCI)

- La caja **nunca** recibe ni guarda el número de tarjeta: `last4` solo se acepta si son
  exactamente 4 dígitos (`parseTerminalResponse`); cualquier otro valor se descarta.
- La captura de la tarjeta ocurre en el datáfono certificado; el agente solo devuelve el
  resultado. Esto mantiene el alcance descrito en `docs/PCI-SAQ-A.md`.
- Sin agente configurado, el cajero sigue cobrando en el datáfono y digita la aprobación.

### Probar sin datáfono

`node scripts/pos-terminal-mock.mjs` levanta un agente de prueba en `http://localhost:9100/terminal`
que aprueba los montos pares, rechaza los impares y deja «en curso» 4 s los mayores a 1.000.000.

## Cobro con QR (HU-505)

No usa el agente. El comercio pega en **Punto de venta → Configuración → Cobro con QR** el
contenido del QR con el que ya recibe pagos (llave Bre-B, enlace de pago o el texto del QR de su
banco o billetera). La caja lo dibuja (generador propio `qrSvg`, sin dependencias) junto con el
monto, también en la pantalla del cliente, y el cajero confirma con la referencia del pago; queda
como «Transferencia» en el arqueo con la referencia `QR <nombre> · <ref>`.

La **confirmación automática** (QR dinámico con el monto y aviso del pago) requiere un proveedor
(banco o agregador con API Bre-B o la API de la billetera): se conectará como un adaptador más,
sin cambiar la caja, cuando se elija el proveedor.

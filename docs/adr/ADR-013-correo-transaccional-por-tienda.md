# ADR-013 · Correo transaccional por tienda: proveedores, SMTP propio, dominio y respaldo de trial

> **Estado:** Aceptado (dic-2026). **HU:** HU-175 (E17). **Reemplaza** el diseño previo de HU-175 basado en una cuenta de correo de la plataforma (v325, nunca desplegado).
> **Relacionado:** ADR-004 (instancias de integración y registry), HU-161/278 (proveedor de correo por tienda), HU-184 (cifrado de credenciales), HU-162 (reintentos), HU-364 (variables de entorno).

## 1. Contexto

Cada tienda es dueña de su correo: configura **su propia cuenta** en Configuración → Emails. Hoy hay dos realidades que el modelo debe cubrir:

1. Proveedores con **API** (Resend hoy; Amazon SES, Postmark, SendGrid, Mailgun mañana).
2. Tiendas con **servidor SMTP propio** en su infraestructura (Postfix, Mailcow, Exchange) o que usan un proveedor **por SMTP**.

Problemas que había:

- El envío estaba **amarrado a Resend** en tres lugares (storefront, newsletter, paquete compartido).
- El **newsletter** leía solo la configuración legada y enviaba a 50 destinatarios en el mismo «Para»: cada suscriptor veía los correos de los demás.
- Nada comprobaba que el **dominio del remitente** estuviera autenticado: una configuración mal hecha fallaba en silencio o caía en spam.
- Una tienda nueva no envía correos (ni la confirmación de pedido) hasta que configura su cuenta.

## 2. Decisión

### 2.1 Cada tienda trae su proveedor (BYO), detrás de una sola interfaz

- `EmailProvider.send(payload)` es la única forma de enviar. `getEmailProvider({ provider, apiKey, credentials })` elige la implementación según la **instancia activa** de la tienda.
- Proveedores hoy: **`resend`** (API) y **`smtp`** (genérico). El SMTP cubre servidores propios y cualquier proveedor con interfaz SMTP, así que SES, Brevo, SendGrid, Postmark o Mailgun funcionan desde ya sin código nuevo.
- Agregar un proveedor por API = una entrada en el registry (`EMAIL_PROVIDERS`: campos del formulario y claves requeridas) + una clase `XxxProvider` + un caso en `getEmailProvider`. La UI y la resolución no cambian.
- `resolveEmailConfig` devuelve las **credenciales completas** de la instancia (no solo una API key), y todos los envíos (storefront, panel, crons, newsletter) pasan por el proveedor resuelto.

### 2.2 SMTP: cliente propio, cifrado obligatorio

- Cliente mínimo sin dependencias sobre `node:net`/`node:tls`: EHLO → **STARTTLS obligatorio** (587) o **TLS implícito** (465) → AUTH PLAIN/LOGIN → MAIL/RCPT/DATA.
- Si el servidor no ofrece STARTTLS, **falla** (no degrada a texto plano). Sin cifrado solo se permite contra `localhost`.
- Encabezados codificados (RFC 2047) y sin saltos de línea: no hay inyección de cabeceras.
- «Verificar» en el panel hace conexión + TLS + autenticación **sin enviar**.
- Credenciales cifradas en reposo como el resto de integraciones (HU-184).

### 2.3 Verificación del dominio remitente

`EmailDomainVerifier.check(domain)` con dos estrategias:

| Estrategia | Cuándo | Qué hace |
|---|---|---|
| `provider_api` | El proveedor expone API de dominios (Resend) | Busca el dominio **en la cuenta de la tienda**, pide verificación, devuelve estado y registros; si no existe, ofrece crearlo con la llave de la tienda |
| `dns` | SMTP propio y proveedores sin API de dominios | Consulta el DNS público: **SPF** (uno solo; opcionalmente que incluya el mecanismo esperado), **DKIM** con el selector que indica la tienda, **DMARC** recomendado |

Estados: `verified`, `pending`, `failed`, `missing`, `unknown`. **`unknown` nunca bloquea** (llave «solo envío», DNS caído, falta el selector DKIM): no dejamos a una tienda sin correo por una limitación nuestra.

**Regla de activación:** una configuración de correo **no se activa** si su dominio está `pending`, `failed` o `missing`; la respuesta trae los registros DNS a crear. El resultado se guarda en `settings.domain_check` de la instancia (sin secretos). Sin migraciones.

### 2.4 Respaldo de la plataforma: solo trial, solo transaccional

- Si la tienda **no tiene correo configurado** y la consola la reporta en **`trialing`**, los correos **transaccionales** (pedido, pago, envío, cuenta) salen con `PLATFORM_EMAIL_FROM` usando `PLATFORM_EMAIL_API_KEY`.
- La llave debe ser **solo de envío** (Resend «Sending access»): aunque se filtrara desde el storefront, no permite administrar la cuenta.
- **Nunca** para newsletters, campañas VIP ni recordatorios de carrito (`purpose: 'marketing'`): la reputación de la plataforma no se arriesga con marketing ajeno.
- La política la registra cada app (`setPlatformEmailFallbackPolicy`) con una consulta cacheada (5 min) al control plane. **Fail-closed:** si la consola no responde, no hay respaldo.
- Al terminar el trial, la tienda debe tener su propio correo; si no, deja de enviar (como antes de este ADR).

## 3. Alternativas descartadas

- **Cuenta de correo de la plataforma para todas las tiendas** (diseño v325): reputación compartida, límite de dominios del plan, llave con permisos totales en web/admin. Contradice que cada tienda sea dueña de su correo.
- **Librería SMTP externa (nodemailer):** más completa, pero agrega dependencia a un paquete que se empaqueta en funciones serverless; el subconjunto que usamos (HTML, un destinatario por envío, STARTTLS/TLS, AUTH) es pequeño y está cubierto por pruebas, incluida una contra un servidor TCP real.
- **Bloquear siempre que no se pueda verificar:** dejaría sin correo a tiendas con llaves restringidas o DNS lento.

## 4. Consecuencias

- **Positivas:** cualquier proveedor por SMTP funciona hoy; servidores propios soportados; errores de dominio visibles antes de activar; el newsletter respeta la privacidad y usa el proveedor real; las tiendas en trial no pierden las confirmaciones de pedido.
- **A vigilar:** los envíos SMTP abren una conexión por correo (suficiente para transaccional; para newsletters grandes conviene un proveedor por API o una cola — futura HU de envíos masivos); el chequeo DNS depende del selector DKIM que indique la tienda.
- **Siguientes pasos:** adaptadores por API para SES/Postmark cuando una tienda lo pida (con su verificador `provider_api`); webhooks de rebotes/quejas por proveedor para suspender envíos dañinos.

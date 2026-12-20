# Detalle · Vertical Servicios/Educación — E20, E21, E22 + Portal Institucional E23

> **Origen.** Análisis de referencia de las propuestas FUNIAJC (CMS WordPress vs. Next.js a medida). La Propuesta B *es* la arquitectura de Merkiai; el vertical "servicios/educación" se cubre **añadiendo módulos gated por plan**, sin cambiar el concepto. Hotmart y canales externos cerrados quedan **fuera** por decisión de negocio.
>
> **Principios transversales (aplican a todas las HU de este archivo):**
> - **Esencia Merkiai:** módulos *opt-in por plan* (entitlements, HU-173/239), proveedores *swappables* (mismo patrón pagos/envíos/email/billing), montados sobre el **Constructor + motor CMS** (`page_sections`/`section_items`, schema-driven) y **multi-tenant con RLS**.
> - **Guarded / no romper la tienda viva:** toda lógica de dinero/estado corre solo si la tienda tiene el módulo configurado; el checkout de **pago único** actual (vps-coffee) queda intacto.
> - **Server-authoritative:** montos, estados y transiciones se recomputan/validan en el servidor; los webhooks son la fuente de verdad del ciclo de vida.
> - **Aislamiento dedicado (servidor/BD propia):** **no es épica nueva** — es **HU-200** (E17, niveles de aislamiento por plan vía `db_ref` + connection factory, costura ya preparada en HU-156 AC-7). Este vertical es un *consumidor* de ese nivel de aislamiento, no lo reimplementa.

---

## Épica E20 — Servicios y cobros recurrentes

> Correr y **cobrar servicios de forma recurrente** (matrículas, cuotas, membresías) desde el storefront del tenant, con **su** pasarela. **Distinto del billing SaaS de E17** (ese cobra Merkiai→tenant; esto cobra tenant→su cliente final).

### HU-310 — Abstracción de cobro recurrente (`RecurringCharge`) sobre los proveedores de pago · E20

> Como plataforma, quiero una costura de **cobro recurrente/tokenización** sobre los proveedores de pago existentes (mismo patrón swappable), para habilitar matrículas/cuotas sin acoplar el código a una pasarela.

**Estimación:** L (8 puntos) · **Módulo:** extensión de la abstracción de pagos (`integration_instances`/registry) con capacidad `recurring`; interfaz `createRecurringToken`/`chargeToken`/`scheduleCharge`/`cancelRecurring` + `verifyWebhook` · **Estado:** ✅ Hecha (v321).

> **Implementación (v321):** `providers/payment/recurring.ts`. Decisión SAQ A: **no se tokeniza en Merkiai** (los widgets de tokenización embebidos romperían SAQ A en el storefront); dos capacidades por **redirección**: `subscription` (la pasarela guarda la tarjeta y cobra sola — **Mercado Pago preapproval**, `MercadoPagoSubscriptions.create/get/cancel`) y `link` (Merkiai programa cada cuota y la cobra por enlace con la pasarela activa: Wompi, Bold, PayZen, Mercado Pago). `recurringCapabilities(provider)` y `effectiveCollection(plan, provider)` (si el plan pide automático y la pasarela no lo soporta, cae a enlace; Tu Compra = sin cobro en línea). Sin módulo configurado nada cambia en el checkout de pago único (AC-4).

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Capacidad declarada | Cada proveedor declara si soporta recurrencia/tokenización (Wompi, Mercado Pago sí; Tu Compra/Bold según API); el registry lo expone |
| AC-2 | Interfaz swappable | `RecurringProvider` con tokenización, cobro por token, programación y cancelación; factory con proveedor activo por tenant |
| AC-3 | Sin PCI en servidor | La tokenización ocurre en el proveedor (SAQ A); Merkiai nunca almacena PAN/CVV |
| AC-4 | Guarded | Sin módulo recurrente configurado, el checkout actual (pago único) no cambia |

### HU-311 — Membresía/inscripción mínima (anclaje del cobro) · E20

> Como operador, quiero una entidad **membresía/inscripción** con estado, para saber quién está matriculado/activo y gatear/reportar — anclaje de los cobros recurrentes (**Opción 2** del análisis).

**Estimación:** M (5 puntos) · **Módulo:** tablas `memberships` (`tenant_id`, `customer_id`, `item_ref`, `status`, `started_at`, `current_period_end`, `provider_ref`) + RLS; capa de datos + ciclo de estado puro y testeable · **Estado:** ✅ Hecha (v321).

> **Implementación (v321):** migración **e17/94** (`membership_plans`, `memberships`, `membership_charges`, `membership_events` con dedupe por evento del proveedor; RLS admin-only). `queries/memberships.ts`: máquina de estados pura `transitionMembership` (pending → trialing/active → past_due → suspended → ended), `nextPeriod` (pagar antes extiende desde el fin; pagar tarde arranca hoy), cuotas fijas (`installments`) o indefinidas, `membershipCounts`. Las acciones del panel (suspender, reactivar, cancelar, registrar pago manual) son **eventos auditados**, nunca edición libre (AC-2). AC-3: `createMembership` es la costura para un futuro tipo de producto «plan».

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Entidad mínima | `membership` liga `customer ↔ item/programa` con `status` (`active/past_due/suspended/ended`) y vigencia; `tenant_id` + RLS |
| AC-2 | Ciclo gobernado por pago | El estado lo mueven los eventos de cobro (HU-313), no edición manual libre (salvo acción administrativa auditada) |
| AC-3 | Costura a futuro | Diseñada para que un **tipo de producto "plan"** (futuro, Opción 3) la cree automáticamente, sin reescritura |
| AC-4 | Reportable | Consultas "activos / morosos / dados de baja" por tenant |

### HU-312 — Planes de pago / matrícula en el checkout (server-side, guarded) · E20

> Como comprador, quiero inscribirme y pagar una matrícula (única con cuotas, o recurrente), para acceder al servicio/programa.

**Estimación:** L (8 puntos) · **Módulo:** flujo de checkout que crea `membership` + token recurrente + primer cobro; recomputa montos server-side · **Estado:** ✅ Hecha (v321).

> **Implementación (v321):** storefront `/membresias` (planes activos) y `/membresias/<plan>` con `EnrollForm` → `POST /api/memberships/enroll` (gated `membresias`, rate-limit, autorización de datos, atribución `mk_utm`, opt-in de marketing). Monto/periodicidad salen del plan en BD. Suscripción → checkout de Mercado Pago; enlace → cuota 1 y redirección a la pasarela activa; con prueba gratis por enlace queda «en prueba». **Idempotencia** por `idempotency_key` del intento (único por tenant). La inscripción vive en un flujo propio: el carrito/checkout de productos no cambia (AC-3).

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Alta de matrícula | Checkout crea la membresía (`active`/`trialing`), tokeniza y hace el **primer cobro** con la pasarela del tenant |
| AC-2 | Montos autoritativos | Precio/periodicidad se leen de la BD (no del cliente); misma filosofía del checkout actual |
| AC-3 | Guarded | Solo aplica a ítems marcados como recurrentes; el resto del checkout no cambia |
| AC-4 | Idempotencia | Reintento del mismo intento no duplica membresía ni cobro (patrón HU-298) |

### HU-313 — Webhooks de recurrencia → estado de membresía + reintentos (dunning) · E20

> Como plataforma, quiero que los eventos del proveedor gobiernen el estado de la membresía y gestionen reintentos de cobro, para reflejar la realidad de pago sin intervención manual.

**Estimación:** L (8 puntos) · **Módulo:** webhooks de recurrencia por proveedor → transición de `membership.status`; cobros programados + reintentos con backoff; `email_log` + auditoría · **Estado:** ✅ Hecha (v321).

> **Implementación (v321):** referencias `MEM-<cuota>-<ts>` (enlace) y `MEMS-<membresía>` (suscripción) enganchadas en los webhooks firmados existentes (Wompi, Mercado Pago, Bold, PayZen) → `handleMembershipWebhook` (idempotente por transacción, rechaza montos menores a la cuota; 500 para reintento). Mercado Pago `subscription_preapproval` sincroniza autorizada/pausada/cancelada. Cobranza diaria `POST /api/internal/memberships/sweep` (admin, disparada por el cron diario de la consola junto con cartera): `planBillingActions` (puro) crea la cuota 3 días antes con su enlace firmado (`/membresias/pagar`), pasa a mora al vencer, recuerda cada `ceil(gracia/reintentos)` días, suspende al agotar reintentos o gracia y termina las canceladas al vencer. Correos (`membershipEmail`: bienvenida, recibo, cuota, mora, recordatorio, suspensión, fin, cancelación) registrados en `email_log`.

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Pago exitoso | `active`; registra el cobro y notifica (reutiliza plantillas de correo HU-160 + `email_log` HU-162) |
| AC-2 | Impago | `past_due` → reintentos; tras N fallos `suspended`; avisos al cliente |
| AC-3 | Cancelación | Fin de ciclo o cancelación → `ended`; sin más cobros |
| AC-4 | Firma + idempotencia | Webhook firmado y deduplicado por evento (patrón de webhooks de pago existente) |

### HU-314 — Portal del cliente: gestión de su matrícula · E20

> Como cliente, quiero ver y gestionar mi matrícula/membresía (estado, próximas cuotas, método de pago, cancelar según política), desde Mi Cuenta.

**Estimación:** M (5 puntos) · **Módulo:** sección en `/account` + endpoints scoped por sesión/tenant · **Estado:** ✅ Hecha (v321).

> **Implementación (v321):** «Mis membresías» en Mi cuenta (`MembershipsPanel`): estado, vigencia, cuota pendiente con botón de pago (enlace firmado), historial de pagos y cancelación según la política del plan (`self_cancel`: al fin del periodo / inmediata / solo la tienda). `GET/POST /api/account/memberships` solo sobre las membresías del correo de la sesión (AC-3). Método de pago: en modo enlace se elige en cada cuota; en suscripción se gestiona en la cuenta de Mercado Pago (cancelar aquí la cancela allá primero).

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Visibilidad | El cliente ve su estado, historial de cobros y próximo cargo |
| AC-2 | Autogestión | Puede actualizar método de pago y cancelar según la política del tenant (configurable) |
| AC-3 | Scoping | Solo ve lo suyo (RLS/propiedad por sesión), nunca de otros |

### HU-315 — Preset + plan "Servicios/Educación" · E20

> Como operador, quiero un preset y un plan que activen el vertical de servicios, para aprovisionar este tipo de tienda sin trabajo manual.

**Estimación:** S (3 puntos) · **Módulo:** preset de nicho (HU-233/235) + entitlements del plan (HU-173/239) que encienden E20/E21/E22 · **Estado:** ✅ Hecha (v321).

> **Implementación (v321):** migración de plataforma **16_vertical_servicios.sql**: plan `servicios` (membresías, trámites, certificados, marketing, Constructor, estructura de sitio; precio 0 para que el operador lo fije en la consola) y preset `servicios-educacion` (home: portada → /membresias, «Cómo funciona», formulario de contacto con casilla de novedades; páginas Programas y Contacto; navegación a Inscripciones). Idempotente, no pisa ediciones de la consola. Admin: **Ventas → Membresías** (inscritos por estado, planes, detalle con cuotas e historial).

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Preset | Secciones/página de arranque orientadas a servicios/educación (servicios, programas, landing, contacto) |
| AC-2 | Plan | Entitlements que activan cobros recurrentes, formularios/trámites y marketing según el plan contratado |

---

## Épica E21 — Formularios, trámites y certificados

> Captura de demanda (formularios/leads/landing) y **gestión de trámites** con emisión de **certificados**. El motor de trámites **generaliza HU-107a (RMA de devoluciones)**, que ya es un flujo *solicitud → revisión → estados → notificación*.

### HU-320 — Form builder como bloque del Constructor · E21

> Como comerciante, quiero construir formularios configurables (campos, validación, obligatoriedad) como un bloque más del Constructor, para capturar información sin pedir desarrollo.

**Estimación:** L (8 puntos) · **Módulo:** tipo de bloque "formulario" schema-driven (sobre `page_sections`/`section_items`) + definición de campos + render en storefront + envío server-side · **Estado:** ✅ Hecho (v317) — bloque `form` en `blocks/schema.ts` (campos = ítems `form_field`: texto, correo, teléfono, texto largo, número, lista, casilla, fecha; obligatorio, ayuda, ejemplo, opciones); nace con Nombre/Correo/Teléfono/Mensaje; viaja en plantillas/presets/paquetes como cualquier bloque (AC-1/2). Envío `POST /api/forms`: validación en servidor contra la definición publicada (`validateSubmission`), autorización de datos obligatoria, honeypot + tiempo mínimo + rate-limit por IP (AC-3); `form_submissions` con RLS por tenant (AC-4). Archivo adjunto: pendiente (requiere storage público con antivirus). 

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Builder-first | El formulario es un bloque del Constructor (no un componente a medida); viaja en los paquetes de Plantilla/Preset |
| AC-2 | Campos configurables | Texto, email, teléfono, select, checkbox, archivo (opcional), con validación y requeridos |
| AC-3 | Envío seguro | Validación server-side, anti-spam/rate-limit (patrón HU-300), consentimiento (HU-152) |
| AC-4 | Multi-tenant | Definición y envíos scoped por `tenant_id` + RLS |

### HU-321 — Captura y bandeja de leads · E21

> Como equipo de marketing/admisiones, quiero ver y exportar los envíos de formularios (leads) y recibir notificación, para gestionarlos.

**Estimación:** M (5 puntos) · **Módulo:** tabla `leads` + bandeja en admin (listado/filtros/export CSV) + notificación (correo) · **Estado:** ✅ Hecho (v317) — `form_submissions` (origen página/bloque + UTM), admin **Ventas → Formularios**: bandeja nuevos/archivados/todos, filtro por formulario, detalle, marcar leído/archivar, responder por correo, export CSV seguro (auditado); aviso por correo al `notify_email` del bloque o al correo de la tienda (best-effort). 

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Almacén | Cada envío queda como `lead` con origen (formulario/landing) y metadatos de campaña (UTM, enlaza con HU-331) |
| AC-2 | Bandeja admin | Listado paginado, filtros, detalle y export CSV; gated por permiso |
| AC-3 | Notificación | Aviso al equipo (reutiliza infra de correo); best-effort |

### HU-322 — Motor de trámites/solicitudes configurable (generaliza HU-107a) · E21

> Como operador, quiero un motor genérico de solicitudes con estados, adjuntos, revisión y notificaciones, para resolver certificación por experiencia y cualquier otro trámite sin construir cada flujo a medida.

**Estimación:** XL (13 puntos) · **Módulo:** `request_types` (definición de flujo + estados) + `requests` (instancias, adjuntos en storage, historial de estado) + panel de revisión + notificaciones por estado + auditoría. **Refactor:** la devolución (HU-107a) pasa a ser una instancia de este motor · **Estado:** ✅ Hecho (v319) — migración `e17/91`: `request_types` (estados con final/aviso, transiciones, campos del formulario incl. archivo, estado de certificado), `requests` (número público + token de seguimiento), `request_events` (historial visible/interno), `request_attachments` (adjuntos privados en BD, PDF/JPG/PNG/WEBP/DOCX, 4 MB por envío — límite de Vercel). Capa `queries/requests.ts` (normalización y transiciones puras, plantillas *Certificación por experiencia* y *Solicitud general/PQRS*). AC-1 estados/transiciones editables en el panel; AC-2 formulario público `/solicitudes/<clave>` con adjuntos, autorización de datos y anti-spam + seguimiento sin cuenta `/solicitudes/seguimiento`; AC-3 panel **Ventas → Trámites** (bandeja, detalle, soportes, cambio de estado con comentario visible/interno, aviso por correo, auditoría). AC-4 (RMA como tipo de trámite): **no migrado** — las devoluciones (HU-107a) siguen en su flujo propio; generalizarlas queda como refactor aparte para no tocar pedidos/stock. 

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Flujo configurable | Estados definibles por tipo de trámite (ej. `pendiente/en revisión/aprobado/rechazado`) con transiciones válidas |
| AC-2 | Solicitud pública | Formulario de solicitud con **adjuntos** (CV, soportes) a storage; scoping por tenant |
| AC-3 | Panel de revisión | El equipo cambia estado con comentarios; cada cambio **notifica** al solicitante y queda **auditado** (HU-146) |
| AC-4 | Generalización | HU-107a (RMA) se modela como un `request_type`, sin perder su comportamiento actual |

### HU-323 — Certificados digitales (PDF + verificación pública) · E21

> Como operador, quiero emitir certificados en PDF con datos dinámicos y una URL pública de verificación, para entregar y autenticar constancias.

**Estimación:** L (8 puntos) · **Módulo:** plantilla de certificado + generación PDF server-side con datos del solicitante/membresía + `certificates` (id público, hash) + página de verificación · **Estado:** ✅ Hecho (v319) — migración `e17/92` (`certificates` con código público + huella SHA-256 del contenido + revocación; `request_types.certificate_template`). AC-1 se emite solo al llegar el trámite a su estado de certificado (título/texto con `{nombre}`, `{documento}`, `{tramite}`, `{fecha}` y firmante) o a mano; PDF A4 generado en el servidor sin dependencias (`lib/certificate-pdf.ts`); el titular lo descarga desde su seguimiento. AC-2 verificación pública `/verificar/<código>` (válido/revocado/alterado, documento enmascarado, sin indexar). AC-3 listado en Trámites → Certificados con PDF y revocación con motivo (auditado). 

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Emisión | Al aprobar un trámite (o completar un programa), se genera el **PDF** con datos dinámicos |
| AC-2 | Verificación | URL pública `/<verify>/<id>` confirma autenticidad (id + hash); no expone PII innecesaria |
| AC-3 | Historial | Certificados emitidos listados en el panel; revocables (auditado) |

### HU-324 — Landing pages / lead magnet · E21

> Como marketing, quiero landing pages duplicables con formulario de captura y Open Graph, para campañas de lead magnet.

**Estimación:** S (3 puntos) · **Módulo:** tipo de página "landing" en el Constructor + bloque de formulario (HU-320) + OG configurable; duplicable vía paquete de página (HU-255) · **Estado:** ✅ Hecho (v317) — la página tipo «Landing» nace con hero + tarjetas + **formulario**; duplicable (HU-255); imagen Open Graph por página (`pages.og_image_url`, en el panel de la página del Constructor) + `twitter:card`; atribución UTM en cada envío. 

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Duplicable | Landing como página del Constructor, clonable desde el panel |
| AC-2 | Captura | Incluye bloque de formulario → lead (HU-320/321) con atribución de campaña (HU-331) |
| AC-3 | Compartible | Open Graph/metadatos configurables por landing |

---

## Épica E22 — Marketing & Analytics (transversal)

> Infraestructura de marketing **propia y swappable**. Conecta campañas con landing pages/formularios e inscripciones. **Sin canales externos cerrados (Hotmart excluido).**

### HU-330 — Gestor de píxeles/tracking + consentimiento · E22

> Como marketing, quiero configurar píxeles y analítica (GA4, Meta Pixel, Microsoft Clarity, LinkedIn) desde el panel, respetando el consentimiento, para medir sin pedir desarrollo.

**Estimación:** M (5 puntos) · **Módulo:** config por tenant (`store_config`/instancias) de IDs de tracking + inyección condicionada a **consentimiento** (HU-152) + eventos estándar (PageView, Lead, InitiateCheckout, Purchase) · **Estado:** ✅ Hecha (v320).

> **Implementación (v320):** `store_config.tracking` (e17/93) validado por formato con `sanitizeTracking` (evita inyección en el script). Admin **Configuración → Marketing** (`TrackingForm`, `PATCH /api/admin/marketing/tracking`, auditado). Storefront `TrackingScripts`: GA4 y Clarity con permiso de *Analítica*, Meta Pixel y LinkedIn Insight con permiso de *Marketing* (HU-152); al revocar se desactiva GA4 y se anulan `fbq`/`lintrk`. Scripts creados por el bundle con nonce → permitidos por `strict-dynamic`; CSP `connect-src`/`img-src` con los destinos de los píxeles (ninguno de pasarela: guardarraíl SAQ A intacto). `lib/track.ts`: **Lead** (bloque de formulario y trámites), **InitiateCheckout** (confirmar checkout) y **Purchase** (confirmación, una sola vez cuando el pago queda aprobado; el monto viaja en la sesión del navegador, no por API pública). Sin datos personales en los eventos.

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Config sin código | IDs de GA4/Meta/Clarity/LinkedIn desde el panel, por tenant |
| AC-2 | Consentimiento | No se cargan scripts sin consentimiento (HU-152); privacidad por defecto |
| AC-3 | Eventos | Eventos de conversión emitidos en checkout y formularios |

### HU-331 — Atribución UTM/campaña ligada a leads e inscripciones · E22

> Como marketing, quiero saber de qué campaña vino cada lead/inscripción, para medir ROI.

**Estimación:** M (5 puntos) · **Módulo:** captura de UTM/origen (cookie/sesión) + persistencia en `lead`/`membership`/`order` + reporte · **Estado:** ✅ Hecha (v320) — la inscripción (HU-311) reutilizará la misma cookie.

> **Implementación (v320):** módulo puro `@merkiai/database/attribution` (`utmFromSearch` con gclid/fbclid, `parseUtmCookie`, `resolveAttribution`). `AttributionCapture` guarda el **primer toque** en la cookie `mk_utm` (90 días) solo con permiso de *Analítica* (si el permiso llega después, usa la URL de aterrizaje recordada). El servidor lo copia a `orders.utm` (e17/93, best-effort tras crear el pedido), `form_submissions.utm` y `requests.utm` (UTM explícita de la URL tiene prioridad). Reporte **Ventas → Campañas** (`/marketing`, gated `marketing`): pedidos pagados, ingresos en moneda base (no mezcla monedas), leads y solicitudes por fuente/medio/campaña, periodos 7/30/90/365 y CSV con neutralización de fórmulas.

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Captura | UTM/origen capturado en el primer toque y conservado hasta la conversión |
| AC-2 | Enganche | El origen queda en el lead (HU-321), la inscripción (HU-311) y el pedido |
| AC-3 | Reporte | Conversiones por campaña/fuente en el panel |

### HU-332 — Nurturing / email-marketing swappable (generaliza HU-163) · E22

> Como marketing, quiero conectar un proveedor de email-marketing (Brevo y similares) y disparar secuencias por evento de lead, para nutrir prospectos.

**Estimación:** M (5 puntos) · **Módulo:** **generaliza `NewsletterProvider` (HU-163)** a un `MarketingProvider` swappable (crear contacto, tags por comportamiento, disparar secuencia); config por tenant · **Estado:** ✅ Hecha (v320) — AC-2: la secuencia se dispara en Brevo por lista/automatización.

> **Implementación (v320):** kind `marketing` en `integration_instances` (e17/93) + registry (`MARKETING_PROVIDERS`: Brevo con API key cifrada y listas por evento). Interfaz `MarketingProvider.upsertContact` + `BrevoProvider` (POST /v3/contacts, `updateEnabled`, listas). `syncMarketingContact` best-effort, **solo con autorización explícita**: casilla opcional «Quiero recibir novedades» del bloque de formulario (ajuste `marketing_opt_in`) → lista de leads; casilla en trámites (si hay proveedor activo) → lista de solicitudes; suscripción al newsletter → lista de suscriptores. Atributo `MERKIAI_EVENT`/`MERKIAI_SOURCE` para segmentar automatizaciones. Instancias en **Configuración → Marketing** (mismo patrón que correo). Otros proveedores (Mailchimp, ConvertKit) = una clase nueva.

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Swappable | Interfaz de proveedor (Brevo, ConvertKit, Mailchimp…) con proveedor activo por tenant; sin acoplar el código |
| AC-2 | Eventos → secuencias | Un lead nuevo/evento dispara la secuencia configurada (bienvenida, seguimiento, recordatorio) |
| AC-3 | Sin canal cerrado | No incluye marketplaces externos cerrados (Hotmart queda fuera) |

---

## Épica E23 — Portal Institucional (tipo UdeA) · horizonte, largo plazo

> **CMS de portal a gran escala**, no una tienda con páginas. Se construye sobre el núcleo (Constructor + multi-tenant + plantillas) **sin reescribir**, y se aborda **después** del vertical servicios. Las HU son de **dimensionamiento** (se detallarán al priorizar la épica).

### HU-340 — Tipos de contenido de portal · E23 *(horizonte)*

> Noticias/eventos, dependencias/facultades, directorios de personas, normativa/documentos como tipos de contenido de primera clase, editables desde el panel.

**Estado:** ✅ Hecho (v360) — tipos de portal, calendario, filtros para el visitante, vigencia de normativa e importación CSV. **Nota:** se apoya en el motor CMS schema-driven.

> **Dimensionamiento (v322):** el motor existe — **Colecciones** (HU-353: tipos con campos tipados, relaciones, registros publicados en `/<colección>/<registro>`, plantilla por tipo HU-354, listado dinámico, límites por plan). **Hecho:** `PORTAL_COLLECTION_TEMPLATES` (Noticias, Eventos, Dependencias, Directorio de personas, Normativa y documentos) con sus campos y relaciones (noticia/persona → dependencia); en **Contenido → Colecciones** aparecen como «Plantillas de portal» de un clic. **v360:** ✅ calendario mensual de eventos (presentación «Calendario mensual» del listado, eventos de varios días), ✅ filtros para el visitante por campo (select, relación por título, texto, sí/no; con conteo), ✅ vigencia de normativa (estado vigente/modificada/derogada, vigente desde/hasta, «modificada o derogada por»), ✅ importación masiva por CSV en Colecciones → Registros (encabezados por etiqueta o clave, «;» o «,», fechas DD/MM/AAAA, relaciones por nombre, errores por línea, límite del plan). **Pendiente:** versionado histórico de cada norma (hoy se registra el estado y quién la modifica, no el historial de textos).

### HU-341 — Multiportal / sub-portales + navegación jerárquica profunda · E23 *(horizonte)*

> Varios sub-portales bajo un mismo dominio (p. ej. facultades), con navegación jerárquica de varios niveles y herencia de plantilla/tema.

**Estado:** ✅ Hecho (v361) — ADR-012 aceptado (ruta, un nivel, publicación directa o con aprobación por sub-portal, analítica por sub-portal, función y límite parametrizables en planes). Migración e17/119.

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Crear | En Contenido → Sub-portales el administrador crea un sub-portal con nombre y dirección (`/ingenieria`); se valida contra rutas del sistema, idiomas, colecciones y páginas; respeta `max_subportales` del plan y crea la portada en borrador y regiones propias vacías |
| AC-2 | Sitio | `/<sub>` y `/<sub>/<página>` muestran el menú, encabezado/pie (si tienen bloques), color y logo del sub-portal, con enlace al portal principal; lo no definido se hereda |
| AC-3 | Editores | Un gestor asignado por correo solo ve y edita las páginas, bloques y menú de su sub-portal (Constructor, Navegación y API) |
| AC-4 | Publicación | Por sub-portal: directa (el editor publica) o con aprobación (el editor envía a aprobación y el administrador aprueba/rechaza; no se edita en vivo una página publicada) |
| AC-5 | Analítica | Visitas por sub-portal y páginas más vistas (7/30/90 días), sin datos personales; el editor ve solo las de su sub-portal |

> **Dimensionamiento (v322):** ya existen navegación jerárquica con profundidad por plan (`max_niveles_nav`, HU-367), estilo por página (HU-253) y multi-dominio por tienda (HU-279). **Falta** el concepto de *sub-portal*: un ámbito por prefijo de ruta (`/facultad-x/…`) con su propia navegación, región de encabezado/pie y tema heredado del portal raíz, y permisos de edición por sub-portal (editor de facultad). Toca el enrutamiento del storefront, el resolver de chrome (StoreShell), roles del panel y el sitemap → se decide en un ADR (prefijo de ruta vs. subdominio por sub-portal, herencia de tema, alcance de roles) antes de implementar. Estimación: L-XL.

### HU-342 — Buscador y agregadores de contenido + portada dinámica · E23 *(horizonte)*

> Buscador del portal, listados/agregadores (últimas noticias, próximos eventos) y portada compuesta por módulos dinámicos.

**Estado:** ✅ Hecho (v372).

> **v372 · texto completo:** migración `e17/128_fulltext_search`: columnas `search_tsv` generadas (diccionario español, sin tildes, pesos título > extracto > cuerpo) con índice GIN en entradas del blog, registros de colecciones y productos; RPC `search_fulltext` (consulta saneada: solo letras/números, prefijo, máx. 8 términos) que respeta RLS. `searchSite` la usa para entradas, registros y productos («cancion» encuentra «Canción», «zapatos» encuentra «zapato», «caf» encuentra «Cafetera») y vuelve a la búsqueda por coincidencia si la migración no está. Páginas y bloques siguen igual.

> **Implementación (v322):** **buscador del sitio** `/buscar?q=` (`searchSite`): páginas públicas, entradas del blog, registros publicados de colecciones y productos activos; puntaje por título/cuerpo, extracto en texto plano, deduplicado; consulta saneada (sin comodines ni filtros inyectables); las páginas privadas (HU-343) y las regiones nunca aparecen. Agregadores y portada dinámica ya existen: bloque de listado dinámico de colecciones (HU-353/359) y Constructor con filas/columnas. **v323 (HU-377):** ya busca dentro de los bloques del Constructor y el listado dinámico tiene «Solo próximos» y orden por fecha. Índice de texto completo: hecho en v372.

### HU-343 — Zonas autenticadas (intranet) + accesibilidad AA + multi-idioma · E23 *(horizonte)*

> Secciones privadas (intranet), **accesibilidad AA** (exigencia del sector público/educativo) y **multi-idioma** apoyándose en E2·i18n (HU-114).

**Estado:** ✅ Hecho (v360) — intranet por sesión, membresía o grupos, archivos privados; AA e idiomas cubiertos por E28/HU-154.

> **Implementación (v322):** migración **e17/95** `pages.access` (`public` | `authenticated` | `members`). En el Constructor, «Quién puede verla» por página. El storefront exige sesión o **membresía activa/en prueba (E20)**, muestra un aviso con «Iniciar sesión» (vuelve a la página) o «Ver membresías», marca `noindex` y excluye esas páginas del buscador. **Accesibilidad AA**: HU-154/248 (axe en E2E + lint a11y). **Multi-idioma**: E28 (HU-460…468). **v360:** ✅ grupos de intranet por correo (Contenido → Intranet) y páginas limitadas a grupos («Solo ciertos grupos»; sin grupos, nadie la ve); ✅ archivos privados en un bucket privado, servidos por `/archivos/<id>` con URL firmada de 60 s tras validar sesión, membresía o grupo (404 idéntico si no existe o no hay acceso), e17/118.

---

## Dependencias y orden sugerido (olas)

1. **Ola A (enablers del vertical):** HU-310 (recurrente) → HU-311 (membresía) → HU-312 (checkout) → HU-313 (webhooks/dunning). En paralelo: HU-320 (form builder) → HU-321 (leads).
2. **Ola B (trámites + marketing):** HU-322 (motor de trámites, incl. refactor de HU-107a) → HU-323 (certificados); HU-330/331/332 (marketing/analytics); HU-324 (landing); HU-314 (portal cliente); HU-315 (preset+plan).
3. **Complemento plataforma:** **HU-200** (aislamiento dedicado, E17) cuando un cliente requiera servidor/BD propia.
4. **Horizonte:** **E23** (Portal Institucional) tras consolidar el vertical servicios.

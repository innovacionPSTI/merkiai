# E29 · Experiencia del panel por intención del comerciante

> **Contexto (v389).** El panel se reorganizó por intención (Ventas · Clientes · Marketing · Catálogo · Inventario · Sitio web · Configuración · Sistema), Segmentos quedó en una sola pantalla y «WhatsApp y SMS» y «Disposición del sitio» pasaron a ser funciones del plan. Esta épica completa ese enfoque: que el comerciante encuentre rápido lo que busca, entienda qué incluye su plan y le hable a sus clientes con un consentimiento único.
>
> **Fuera de esta épica (ya existen):** aislamiento de datos por plan **HU-200** (E17) y pasarela internacional Stripe/PayPal **HU-108** (E6, sujeta a confirmación).

| HU | Título | Épica | Prioridad | Estado |
|----|--------|-------|-----------|--------|
| HU-527 | Preferencias de comunicación por cliente | E8 / E29 | Alta | ✅ Hecho (v390) |
| HU-528 | Inicio por grupo del menú (resumen + accesos) | E29 | Media | ✅ Hecho (v392) |
| HU-529 | Funciones del plan visibles con «Disponible en …» | E29 / E17 | Media | ✅ Hecho (v391) |
| HU-530 | Buscador de comandos (Ctrl+K) | E29 | Media | ✅ Hecho (v391) |
| HU-531 | «Configura tu tienda» por intención | E29 | Media | ✅ Hecho (v392) |
| HU-532 | Estados vacíos y botones uniformes | E29 | Baja | ✅ Hecho (v393) |

---

### HU-527 — Preferencias de comunicación por cliente · E8 / E29

> Como comprador, quiero decidir en un solo lugar qué me envía la tienda (boletín, promociones, avisos por WhatsApp/SMS); y como comerciante, quiero ver y demostrar ese consentimiento.

**Estado:** ✅ Hecho (v390) · migración `e17/137_customer_consents`

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Registro único | ✅ Tabla `customer_consents` **solo de inserción** por tienda: correo, canal (`newsletter`, `whatsapp`, `sms`), concedido o retirado, origen (`checkout`, `cuenta`, `baja`, `panel`, `proveedor`, `importacion`) y fecha. El estado vigente es el último registro por canal |
| AC-2 | Mi cuenta → Comunicaciones | ✅ Mi cuenta → Configuración → «Comunicaciones». El comprador ve y cambia cada canal; los canales que la tienda no usa no aparecen (sin WhatsApp/SMS conectado o apagado por plan → no se muestra) |
| AC-3 | Sincronía con el boletín | ✅ Activar o retirar «Boletín» suscribe o da de baja en `newsletter_subscribers` (y en el proveedor externo por el flujo existente); una baja por enlace, webhook o panel queda en el historial |
| AC-4 | WhatsApp/SMS | ✅ La casilla del checkout registra el consentimiento; si el cliente lo retiró en su cuenta, no se le escribe aunque un pedido viejo tenga la marca |
| AC-5 | Panel | ✅ Ficha del cliente → «Comunicaciones»: estado por canal + historial (fecha, origen). Solo lectura: el comerciante no puede «conceder» por el cliente |
| AC-6 | Datos personales (HU-151) | ✅ El historial entra en la exportación de datos del cliente y se borra con la cuenta |
| AC-7 | Sin migración | ✅ Sin la 137 todo funciona como antes (la pantalla avisa; los envíos fallan abiertos al comportamiento actual) |

### HU-528 — Inicio por grupo del menú · E29

**Estado:** ✅ Hecho (v392) · sin migración · `/inicio/{ventas|clientes|marketing|inventario}` + «Resumen» al inicio de cada grupo del menú

> Como comerciante, al abrir Ventas, Clientes, Marketing o Inventario quiero ver primero cómo voy y a dónde ir.

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Página de grupo | ✅ `/inicio/ventas`, `/inicio/clientes`, `/inicio/marketing`, `/inicio/inventario` con 3–4 indicadores y accesos |
| AC-2 | Indicadores | ✅ Ventas: pedidos de hoy, por despachar, ventas pagadas del mes por moneda, cartera vencida (con la función Cartera). Clientes: total, nuevos del mes, recurrentes (2+ pedidos pagados), segmentos. Marketing: suscriptores, cupones vigentes, promociones activas, campañas VIP en curso. Inventario: bajo mínimo, agotadas, compras abiertas. Un indicador que falla no se muestra. |
| AC-3 | Permisos | ✅ Solo se muestran indicadores y accesos de secciones que el rol y el plan permiten |

### HU-529 — Funciones del plan visibles · E29 / E17

**Estado:** ✅ Hecho (v391) · sin migración · consola `GET /api/internal/plans`

> Como comerciante, quiero saber qué funciones existen aunque mi plan no las incluya y cómo obtenerlas.

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Mi plan | ✅ Sección «Más funciones» en Mi plan Merkiai con la lista de funciones del catálogo no incluidas y el plan más barato que las trae |
| AC-2 | Página bloqueada | ✅ Toda página de una función apagada muestra el mismo aviso (qué hace, «Disponible en el plan X», botón a Mi plan) en lugar de 404 |
| AC-3 | APIs | ✅ Los 403 por plan devuelven `code: 'feature'` y `key` (ya existe) para que la UI muestre el mismo aviso |

### HU-530 — Buscador de comandos (Ctrl+K) · E29

**Estado:** ✅ Hecho (v391) · sin migración

> Como comerciante, quiero escribir «cupón» o «MK-1234» y llegar sin recorrer el menú.

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Atajo | ✅ Ctrl/Cmd+K y un botón de búsqueda en la barra superior abren el buscador; accesible por teclado y lector de pantalla |
| AC-2 | Navegación | ✅ Busca en las opciones del menú visibles para el usuario (mismo filtro de rol y plan), con el grupo como contexto |
| AC-3 | Registros | ✅ Número de pedido exacto → abre el pedido; correo → abre el cliente; nombre → productos (máx. 5 por tipo) |
| AC-4 | Acciones rápidas | ✅ «Nuevo producto», «Nueva entrada del blog», «Ver pedidos» (según secciones del usuario) |

### HU-531 — «Configura tu tienda» por intención · E29

**Estado:** ✅ Hecho (v392) · sin migración · «Tu tienda, paso a paso» arriba de Configura tu tienda

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Tres caminos | ✅ Vender en línea (primer producto, pagos, envíos, impuestos), Comunicar (correo, WhatsApp/SMS, píxeles y email-marketing) y Presencia (logo, dominio, términos y privacidad) |
| AC-2 | Avance | ✅ Cada paso se marca solo cuando el dato existe (instancia activa, dominio verificado…) y muestra el porcentaje por camino |
| AC-3 | Plan | ✅ Pasos de funciones no incluidas en el plan no aparecen |

### HU-532 — Estados vacíos y botones uniformes · E29

**Estado:** ✅ Hecho (v393) · `EmptyList` y `buttonClass` en `@merkiai/ui`; estados vacíos en 30+ listados; guard `check-ui-consistency` (ratchet) en CI

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Componente | ✅ `EmptyList` en `@merkiai/ui` (icono, para qué sirve, acción principal) usado en todos los listados del panel |
| AC-2 | Botones | ✅ `buttonClass` (primario, secundario, peligro, enlace) para botones y enlaces; guard `node scripts/check-ui-consistency.mjs` en CI que no deja crecer la deuda por archivo (línea base v395: 20 botones —pestañas y filtros con estado activo— y 8 estados vacíos; 101 botones migrados a `buttonClass` en v395). Primario, secundario, peligro y enlace con las mismas clases en panel y consola; guard que avise de botones con estilos sueltos |

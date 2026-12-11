# ADR-015 · Punto de venta (POS) offline-first en `pos.merkiai.com`

> **Estado:** Aceptado e implementado (dic-2026, v351) — rama `feature/pos`, migración e17/110, `apps/pos`. Ver §7 para las decisiones de implementación. **v2:** cobro por caja y por sede, periféricos agnósticos (impresoras, cajones, lectores) y clientes en la caja con custodia (§2.10, §2.12, §2.13a).
> **HU:** E25 (HU-420…429; HU-428 emparejamiento y cajeros, HU-429 clientes con custodia). **Relacionado:** `backlog/11-detalle-pos-operaciones.md` (§3, §5, §8, §11), ADR-001 (RLS multi-tenant), ADR-002 (entitlements y presets), ADR-004 (instancias de integración), ADR-005 §4 (componentes con estado), E18 (multiubicación y ledger por sede), HU-107a (devoluciones), HU-165 (llaves con hash), HU-166 (facturación electrónica), HU-186 (PCI SAQ A).

## 1. Contexto

El backlog ya fijó **qué** hace el POS: vender sin conexión y sincronizar al volver, con eventos idempotentes, numeración sin colisión, conciliación de stock por excepción y periféricos detrás de una interfaz abstracta. Falta decidir **cómo se construye y despliega**:

- ¿Proyecto aparte o parte del monorepo? ¿Con qué dominio?
- ¿Cómo se autentica una caja que debe operar sin red?
- ¿Dónde viven las ventas y cómo entran al ledger, los reportes y las integraciones?
- ¿Qué pasa con pagos, factura electrónica y periféricos cuando no hay conexión?

Lo que ya existe y el POS debe reutilizar: ledger `stock_movements` con idempotencia por `op_key` y movimiento atómico por sede (e17/64, 87), ubicaciones (HU-176), listas de precio por canal/ubicación (HU-407), modificadores (HU-406), devoluciones (HU-107a), clientes, gift cards y saldo a favor (HU-148/298), webhooks salientes (HU-165), entitlements y presets (ADR-002) y la conexión por tenant con RLS (ADR-001, HU-438).

## 2. Decisión

### 2.1 Una app más del monorepo, desplegada aparte

- Nueva app **`apps/pos`** en el monorepo, con su **propio proyecto de Vercel** y dominio **`pos.merkiai.com`** (igual que `web`, `admin` y `console`).
- Reutiliza `@merkiai/database`, `tenancy`, `i18n` y `ui`. **No** se crea un repositorio aparte: duplicaría la capa de datos y se desalinearía en cada migración.
- El subdominio propio aísla el **service worker**, las **cookies** y la **CSP**, y permite desplegar el POS con su propio calendario (nunca en mitad de una jornada, §2.11).
- **Un solo host para todas las tiendas.** El tenant, la sede y la caja salen del **dispositivo emparejado** (§2.3), no del dominio. Sin subdominios por tienda ni dominios propios para el POS.

### 2.2 Cliente: PWA offline-first

- La interfaz de venta es una **aplicación cliente** (React) instalable como **PWA**. Todo lo de la venta funciona sin red; el servidor solo se usa para emparejar, sincronizar y descargar actualizaciones.
- **Almacenamiento local en IndexedDB:**
  - Réplica de lectura: catálogo vendible de la sede, precios efectivos, modificadores, medios de pago, cajeros (con PIN derivado, §2.3) y **clientes de la sede, cifrados** (§2.13a).
  - **Cola persistente** de eventos pendientes (ventas, devoluciones, aperturas/cierres de caja, movimientos de caja menor).
- La réplica se descarga como **instantánea versionada** (`catalog_version`) y se actualiza por diferencias al sincronizar.
- Next.js se mantiene para coherencia del monorepo (rutas de API, CSP, despliegue), pero la pantalla de venta **no** depende de render en servidor ni de llamadas al servidor.

### 2.3 Identidad: dispositivo emparejado + PIN del cajero

- **Emparejamiento desde el admin.** El dueño crea una caja (tienda + sede + nombre) y obtiene un **código de un solo uso** de corta vida. El dispositivo lo canjea y recibe una **credencial de dispositivo** (`pos_<…>`): la plataforma guarda solo su **hash** (mismo patrón que las llaves de HU-165). Es **revocable** desde el admin.
- **Sin Stack Auth en la caja.** El dispositivo no inicia sesión como persona. Las llamadas del POS al servidor se autentican con la credencial del dispositivo, y el servidor usa el **cliente de máquina con RLS del tenant** (`getMachineDb`), acotado a esa tienda.
- **Cajeros con PIN.** Los cajeros se gestionan en el admin, con rol `cajero` o `supervisor`. Al dispositivo baja una **derivación lenta del PIN** (PBKDF2 con sal por cajero), nunca el PIN, para validar **sin conexión**. Se bloquea tras N intentos fallidos.
- **Autorización de supervisor** para descuentos sobre un umbral, anulaciones, devoluciones y apertura del cajón sin venta. Funciona sin conexión con el PIN del supervisor y queda registrada en el evento.
- **Revocación = borrado.** Si el servidor rechaza la credencial, el cliente borra la réplica y la cola **ya sincronizada**. Si quedan eventos pendientes, los conserva cifrados y exige un supervisor para exportarlos (nunca se pierden ventas).

### 2.4 Modelo de datos: las ventas del POS son pedidos

- Una venta POS es un **pedido normal** en `orders`, con:
  - `channel` (nuevo; `web` por defecto, `pos`);
  - `fulfillment_location_id` = sede (ya existe);
  - `pos_device_id`, `cash_session_id`, `operator_id`;
  - `client_ref` (UUID generado en el dispositivo; único por tenant).
- Así heredan **sin trabajo extra**: reportes y patrones de compra, webhooks (`order.created`/`order.paid`), devoluciones, riesgo, fidelización y la futura factura electrónica.
- **Tablas nuevas:**
  - `pos_devices`: caja, sede, hash de la credencial, prefijo de numeración, versión de contrato, último contacto, estado.
  - `pos_pairing_codes`: un solo uso, con vencimiento.
  - `pos_operators`: cajero, rol y derivación del PIN.
  - `cash_sessions`: apertura/cierre, fondo, conteo, diferencia.
  - `cash_movements`: entradas/salidas de caja menor.
  - `pos_tenders`: medios de pago por venta, con venta mixta.
  - `pos_sync_batches`: bandeja de entrada para auditoría y reintentos.
- Todas con `tenant_id`, RLS `admin_all` e índice por tenant (guard `check-tenant-indexes`).

### 2.5 Contrato de sincronización

- **Un endpoint por lotes:** `POST /api/pos/sync` (en `apps/pos`), con cabecera de versión de contrato `Merkiai-POS-Contract: 1`. El servidor acepta la versión actual y la anterior.
- **Subida.** Lote ordenado de eventos `{ event_id (UUID), type, occurred_at, payload, catalog_version, operator_id, supervisor_id? }`. Por cada evento, el servidor:
  1. **Deduplica** por `(tenant, event_id)`: si ya se aplicó, devuelve el mismo resultado.
  2. Aplica en **una transacción** (RPC): pedido + líneas + tenders + movimientos del ledger con `op_key = pos:<event_id>:<línea>` (la idempotencia de extremo a extremo que pide el backlog §5) + caja.
  3. Responde `applied | duplicate | rejected(motivo)` por evento.
- **Bajada.** En la misma respuesta: diferencias de catálogo y precios desde `catalog_version`, disponible de la sede, cajeros y la configuración de la caja.
- **Tamaño acotado:** lotes de hasta N eventos y tiempo de respuesta bajo los límites de una función serverless. Si el volumen crece, la ingesta pasa a cola + trabajador en contenedor, según ADR-005 §4, **sin cambiar el contrato**.
- Los efectos derivados (correo de recibo, webhooks, fidelización) salen por los mecanismos existentes, fuera de la transacción de sincronización.

### 2.6 Numeración sin colisión

- Cada dispositivo recibe al emparejarse un **prefijo único** (p. ej. `C03`). El consecutivo visible es `C03-000123` y lo asigna el dispositivo.
- El identificador canónico es `client_ref`; el número visible es solo para el cliente final y el arqueo.
- Si aplica numeración fiscal (§2.9), se asignan **sub-rangos de la resolución por caja**. Pedir un nuevo sub-rango requiere conexión y se hace antes de agotarlo (alerta al 80 %).

### 2.7 Stock, precios y conflictos

- **Sin conexión se vende contra la réplica local.** Al sincronizar, el servidor aplica los movimientos aunque el disponible real quede negativo y **marca la sobreventa** para gestión por excepción (alerta de HU-426). El stock es eventual-consistente entre sedes y fuerte por operación en el servidor (backlog §3.1).
- **El precio del dispositivo no se cree a ciegas.** Cada venta lleva su `catalog_version`. El servidor la valida contra el precio vigente en esa versión (más modificadores y listas de precio). Una diferencia sin autorización de supervisor se acepta, porque la venta ya ocurrió, pero se marca `price_mismatch` y alerta. Esto protege contra un dispositivo manipulado sin bloquear la operación.
- Las promociones y cupones que requieren validación en línea solo se aplican con conexión; sin ella se ofrece únicamente lo que la réplica puede calcular.

### 2.8 Pagos

- **Fase 1:** efectivo, **datáfono externo** (el POS solo registra «Tarjeta (datáfono)» y la referencia opcional), transferencia y «por cobrar» (cartera, E27). Los datos de tarjeta nunca pasan por la plataforma, así que la evidencia **PCI SAQ A** (HU-186) sigue vigente.
- **Requieren conexión** (se comunica en la interfaz, no se oculta): links o QR de pasarela, gift cards y saldo a favor (canje atómico de HU-298) y puntos.
- **Terminales integrados** (cobro desde el POS hacia el datáfono): decisión posterior, por proveedor, como nueva categoría de `integration_instances` (ADR-004). Antes de adoptarlos hay que revisar su efecto sobre el alcance PCI.

### 2.9 Factura electrónica (riesgo a validar)

- En Colombia, la venta presencial normalmente exige un **documento electrónico** emitido por un proveedor tecnológico, con **contingencia** cuando no hay conexión. Por eso **HU-166 es dependencia del POS** para clientes colombianos.
- **Diseño:**
  - La emisión es un **efecto posterior a la sincronización**, vía `integration_instances`; el POS no habla con la DIAN.
  - Sin conexión, la caja imprime un **comprobante provisional** con el número de su sub-rango (§2.6) y la emisión se completa al sincronizar.
  - Si una venta queda mucho tiempo sin sincronizar, se alerta.
- **Pendiente:** confirmar con un contador o con el proveedor tecnológico el tipo de documento, los plazos de contingencia y el manejo de rangos antes de comprometer fechas.

### 2.10 Periféricos

- **Agnóstico por diseño.** Tres familias de periféricos: **impresoras** (recibo y comanda), **cajones monederos** y **lectores de código de barras**; más adelante, pantallas de cocina y de cliente. El dominio pide acciones (`imprimirRecibo`, `imprimirComanda`, `abrirCajon`, `onCodigoLeido`, `mostrarEnPantalla`) y nunca conoce marcas, modelos ni protocolos.
- **Registro de adaptadores.** Cada forma de hablar con el hardware es un **adaptador** con el mismo contrato, registrado como los proveedores de ADR-004: se declara qué familias cubre, qué parámetros pide (ancho de papel, puerto, código de apertura del cajón) y cómo se prueba. Integrar un equipo nuevo = agregar un adaptador, sin tocar la venta. No hay lista de hardware certificado al arrancar: los modelos se van integrando según la demanda de los clientes.
- **Configuración por caja.** En el admin, cada caja elige su adaptador por familia y lo prueba («imprimir prueba», «abrir cajón», «leer un código»). La caja recuerda la configuración y funciona sin conexión.
- **Adaptadores iniciales** (los que no dependen de un fabricante): impresión del navegador (recibo en ventana de impresión), **lector como teclado** (HID, la mayoría de lectores), cámara del dispositivo como lector de respaldo, y un **agente local** genérico (servicio pequeño en el equipo de la caja) para impresoras de recibos con comandos ESC/POS y cajones conectados a la impresora.
- **Envoltorio nativo** (Tauri en escritorio, Capacitor en tablet) solo si un equipo no se puede manejar desde el navegador o el agente; implementa el mismo contrato.
- **Degradación:** sin periférico disponible la venta sigue (recibo diferido o digital, apertura manual del cajón con registro), avisando en la pantalla.

### 2.11 Actualizaciones y versiones

- El service worker **no** cambia la versión durante una sesión de caja abierta: la actualización se aplica al **cerrar caja** o con confirmación del supervisor.
- El servidor rechaza versiones de contrato demasiado viejas con un motivo claro («actualiza la caja»), nunca descartando eventos.
- Los despliegues del POS se programan **fuera del horario de operación** de los clientes.

### 2.12 Plan y entitlements

- **Features:** `pos` (venta, caja, devoluciones), `pos_dinein` (sala), `barcodes`, `cash_management`.
- **Cobro por caja y por sede.** Dos límites del plan: `max_pos_locations` (sedes con POS activo) y `max_pos_devices` (cajas emparejadas, en total). El precio combina un valor por sede y uno por caja; los valores se definen en el editor de planes de la consola (HU-239), no en código.
- **Cumplimiento del límite:** se valida al **activar una sede** para POS y al **emparejar** una caja; nunca bloquea una caja ya emparejada en plena operación. Si el plan baja, las cajas sobrantes quedan marcadas y no pueden volver a abrir caja hasta que se desempareje alguna o se amplíe el plan.
- Sin la feature `pos` no se pueden emparejar cajas.
- **Prerrequisitos de datos:** al menos una sede (E18) y ledger activo (E24). El preset «Punto de venta» (HU-427) los siembra.

### 2.13 Seguridad y privacidad

- **Datos en el dispositivo:** mínimos y sin datos de tarjeta. Los clientes siguen las reglas de custodia de §2.13a. Borrado por revocación (§2.3).
- **Credencial del dispositivo:** rotación desde el admin, último contacto visible y límite de peticiones por dispositivo (mismo mecanismo que la API pública).
- **Auditoría (HU-146):** emparejamiento, revocación, alta/baja de cajeros, autorizaciones de supervisor, aperturas de cajón sin venta, arqueos con diferencia y `price_mismatch`.
- **Cero service-role** en `apps/pos`: todo por cliente de máquina con RLS (guard `check-db-clients`).

### 2.13a Clientes en la caja: custodia de datos personales

La caja **sí guarda clientes** para vender y facturar sin conexión. Por ser datos personales, la custodia es obligatoria y verificable:

- **Qué se guarda (minimización):**
  - Solo clientes con **autorización de tratamiento de datos** vigente.
  - Solo los de la **sede** de la caja: con compra en los últimos N meses, más los creados en esa caja.
  - Solo los campos necesarios para vender y facturar: nombre, tipo y número de documento, correo o teléfono, y saldo de puntos o saldo a favor **solo para mostrar** (el canje sigue requiriendo conexión, §2.8).
  - Nunca direcciones completas, historial de pedidos, notas internas ni datos de pago.
- **Cifrado en reposo:**
  - Cada registro se cifra (AES-GCM) con una **clave de datos de la caja** que entrega el servidor al emparejar.
  - Esa clave se guarda **cifrada con un secreto del dispositivo no exportable** (WebCrypto) y solo se abre en memoria al iniciar la sesión de un cajero con su PIN (ver §7.1: se descartó envolverla por cajero).
  - Sin una sesión de cajero abierta, los datos **no se pueden descifrar**. Copiar la base local a otro equipo no sirve: falta el secreto del dispositivo.
- **Uso en la caja:**
  - Búsqueda por documento o teléfono **exactos** mediante un índice ciego (HMAC). La búsqueda por nombre solo funciona con la sesión abierta, en memoria.
  - Datos **enmascarados** en pantalla (documento y contacto parciales) salvo cuando se necesitan para facturar.
  - **Sin exportación ni listados completos** en la interfaz.
- **Al cerrar la sesión** (manual, por inactividad o al cerrar caja), la clave descifrada se descarta de memoria.
- **Alta sin conexión:**
  1. El cliente nuevo queda cifrado en la cola junto con la constancia de su autorización.
  2. Al sincronizar, el servidor lo deduplica por documento o correo contra la base de la tienda.
- **Ciclo de vida:**
  - Purga automática local por antigüedad.
  - **Borrado remoto** al revocar la caja (§2.3).
  - Si un cliente pide la supresión de sus datos (HU-151), la siguiente sincronización lo elimina de **todas** las cajas.
  - Rotación de la clave de datos al re-emparejar, y cuando la tienda lo pida.
- **Trazabilidad:** cada consulta de un cliente queda como evento (cajero, caja, fecha) y se sincroniza a la auditoría (HU-146). Se alerta sobre volúmenes de consulta anómalos.
- **Equipo recomendado:** caja en un perfil de navegador dedicado o modo quiosco, con bloqueo de pantalla del sistema operativo. Se documenta en la guía de puesta en marcha.

### 2.14 Observabilidad y alertas (HU-426)

- Por caja: último contacto, eventos pendientes reportados por el cliente, versión de contrato y de app.
- **Alertas:** cola sin drenar sobre el umbral, caja sin cerrar, descuadre, sobreventa, `price_mismatch`, sub-rango fiscal al 80 % y dispositivo revocado con eventos pendientes.

## 3. Alternativas descartadas

| Alternativa | Por qué no |
|---|---|
| Repositorio/proyecto de código separado | Duplica la capa de datos, el ledger y los contratos; se desalinea en cada migración |
| POS como ruta del admin (`admin…/pos`) | Comparte service worker, cookies y CSP con el panel; obliga a desplegar el POS con el admin y a usar login de persona en la caja |
| Subdominio por tienda (`tienda.pos…`) | Certificados y DNS por tenant sin beneficio: el tenant ya viene del dispositivo |
| App nativa desde el inicio | Más costo de distribución y actualización; la PWA cubre la fase 1 y la interfaz de dispositivo permite pasar a nativo sin reescribir |
| Tabla `pos_sales` paralela a `orders` | Rompe reportes, webhooks, devoluciones, fidelización y facturación, que ya están sobre `orders` |
| Login Stack Auth en cada caja | No funciona sin red y es lento para cambiar de cajero |
| Sincronización con réplica bidireccional genérica (CRDT, motores de sync de terceros) | Excesiva para un modelo de eventos de escritura y lectura de catálogo; agrega un proveedor crítico |

## 4. Consecuencias

- **Positivas:** se reutiliza casi todo el núcleo (ledger, sedes, precios, devoluciones, integraciones). La venta presencial aparece en los mismos reportes e integraciones que la online. El paso a nativo o a ingesta en contenedor no cambia el contrato.
- **Costos:**
  - La parte difícil está en la cola persistente, la deduplicación, la numeración y la conciliación, no en la interfaz.
  - Se agrega un proyecto de Vercel y un dominio a operar.
  - La factura electrónica condiciona la salida en Colombia.
- **Migraciones nuevas:** `orders.channel` + columnas POS, las tablas de §2.4, la configuración de periféricos por caja y la constancia de autorización de datos por cliente. Todas aditivas: sin la feature, el comercio online no cambia.
- **Variables de entorno de `apps/pos`:** las de conexión a Supabase y firma de JWT de máquina (`SUPABASE_JWT_PRIVATE_KEY`/`SUPABASE_JWT_KID`), control plane para tenants dedicados y Sentry. No usa llaves de Stack Auth. Se documentan en la matriz y en la guía de ambientes al implementar.

## 5. Plan por fases

| Fase | Alcance | HU |
|---|---|---|
| 0 | Este ADR aprobado; decisiones de §6 cerradas | — |
| 1 | `apps/pos` + emparejamiento + cajeros/PIN + contrato de sync v1 + réplica de catálogo + clientes cifrados | HU-428, HU-421, HU-429 |
| 2 | Caja (apertura, cierre, arqueo, caja menor) + venta rápida + tenders + numeración | HU-420, HU-422 |
| 3 | Devoluciones en punto + periféricos: contrato, registro y adaptadores iniciales (navegador, lector como teclado, cámara, agente local) | HU-423, HU-425 |
| 4 | Tableros y alertas + preset y plan | HU-426, HU-427 |
| 5 | Factura electrónica sobre `integration_instances` (Colombia) | HU-166 |
| 6 | Servicio en sala (mesas, comandas/KDS, propinas, división) | HU-424 |

Cada fase llega a producción detrás de su feature y con su prueba E2E. La de sincronización incluye **corte de red simulado**, reenvío del mismo lote y dos cajas vendiendo el mismo ítem sin conexión.

## 6. Preguntas abiertas

1. **Fiscal:** tipo de documento de la venta presencial, contingencia y manejo de rangos por caja (§2.9). Se deja la costura agnóstica (HU-166 F1): la venta bajo el tope UVT queda como documento equivalente POS (`pos_ticket`); el proveedor tecnológico se integra después.

**Cerradas (v3):** umbrales por defecto en §7.2.

**Cerradas (v2):** los clientes se guardan en la caja con custodia (§2.13a); los periféricos son agnósticos y se integran por adaptadores según la demanda, sin lista certificada (§2.10); el POS se cobra **por caja y por sede** (§2.12).

## 7. Implementación (v351)

### 7.1 Desviación: clave de datos por dispositivo, acceso por sesión de cajero

§2.13a proponía envolver la clave de datos **por cajero** (derivada del PIN). Se implementó así:

- La clave de datos se guarda cifrada con el **secreto del dispositivo** (AES-GCM no exportable, en IndexedDB).
- Solo se abre en memoria cuando un cajero **verifica su PIN** (PBKDF2-SHA256, mismo derivado que el servidor) y se descarta al bloquear, por inactividad o al cerrar caja.

**Por qué:** envolverla por cajero obliga a re-envolver la clave cada vez que el admin crea un cajero o cambia un PIN, y el equipo sin conexión no tiene la clave en claro para hacerlo. Un PIN de 4–6 dígitos tampoco aporta entropía real frente a quien ya tiene el equipo: la defensa efectiva es el secreto no exportable más el bloqueo por intentos. Copiar la base a otro equipo sigue sin servir.

**Riesgo aceptado:** quien controle el navegador desbloqueado de la caja con un cajero en sesión puede leer clientes, igual que con el diseño original. Mitigación: bloqueo por inactividad, modo quiosco y auditoría de consultas (`customer_lookup`).

### 7.2 Valores por defecto (configurables en la réplica)

| Parámetro | Valor |
|---|---|
| Descuento máximo sin supervisor | 10 % (y todo precio por debajo del de lista) |
| Bloqueo por inactividad | 5 min |
| Intentos de PIN | 5, luego espera creciente (1, 2, 4… hasta 15 min) |
| Retención local de clientes | 12 meses |
| Lote de sincronización | 50 en el cliente (máx. 200 en el servidor) |
| Sincronización / refresco de réplica | cada 30 s / cada 5 min |
| Alertas | cola sin sincronizar > 120 min · caja abierta > 16 h |
| Salidas de efectivo, devoluciones, apertura de cajón sin venta | siempre con supervisor |

### 7.3 Piezas

- **Datos:** migración `e17/110_pos.sql` (columnas `channel`/`client_ref`/`pos_ticket`… en `orders`; tablas `pos_devices`, `pos_pairing_codes`, `pos_operators`, `cash_sessions`, `cash_movements`, `pos_tenders`, `pos_sync_events`, `pos_tables`, `pos_kitchen_tickets`, todas con RLS por tenant).
- **Dominio puro:** `@merkiai/database/pos` (totales, validación, numeración, arqueo, alertas, recibo y ESC/POS, búsqueda, división).
- **Servidor:** `queries/pos.ts` — emparejar, autenticar, réplica, `processPosEvents` idempotente por `event_id`.
- **Panel:** Punto de venta → Tablero, Cajas (código de emparejamiento, periféricos, desemparejar, revocar), Cajeros, Arqueos, Mesas.
- **Caja (`apps/pos`):** PWA con cola cifrada, venta, caja, devoluciones, clientes, sala y `/kds`.
- **Periféricos:** impresión del navegador o agente local (ESC/POS por HTTP en `localhost`), cajón por agente, lector como teclado o cámara (`BarcodeDetector`).
- **Pendiente fuera de alcance:** contingencia fiscal con proveedor (HU-166 F2). (El canje de saldo/tarjetas quedó en v355 y la interfaz en inglés en v358.)

### 7.12 Emparejamiento endurecido, cajeros y apartados (v360 · HU-494…496)

`POST /api/pos/pair` aplica dos límites con **falla cerrada**: por IP (10 / 10 min, bloqueo 30 min) y por tienda desde cualquier IP (`pos.pair.tenant`, 30 / 15 min, bloqueo 15 min); al bloquearse registra `pos.pairing_locked` en Auditoría y el tablero lo alerta. Cualquier rechazo responde un único mensaje genérico; el motivo va al log. Con `pos_settings.approve_new_devices` la caja emparejada queda en `awaiting_approval`: `authenticatePosDevice` responde `403 awaiting_approval` (sin datos), la caja muestra una pantalla de espera que consulta sola, y el panel la aprueba (`pos.device_approve`). Cajeros: rol y sedes editables (asesor sin PIN; la réplica ya filtra por `location_ids`). Apartados sin inventario por sede: la línea libre con variante reserva sobre `product_variants.stock`, reclamando `receivable_lines.variant_reserved` para que reservar y liberar sean idempotentes.

### 7.11 Desemparejar (v359 · HU-493)

Estado `pending` («Sin emparejar») reutilizado: la caja conserva nombre, sede, prefijo y periféricos. La credencial del equipo **no se borra** al desemparejar: `authenticatePosDevice` la reconoce y responde `403 unpaired`, con lo que el equipo borra sus datos igual que con `revoked` (la cola, si la hubiera, se conserva para exportar). Al re-emparejar se emite una credencial nueva. Desde el equipo (`POST /api/pos/device/unpair`) se exige supervisor activo, caja cerrada y cola vacía; desde el panel, turno abierto o pendientes requieren `force`. Solo se emiten códigos para cajas no activas. La réplica trae `ticketSeq` (mayor consecutivo de la caja en `orders.pos_ticket`) para que la numeración continúe en el equipo nuevo.

### 7.10 Idioma de la caja (v358 · HU-492)

Frases con clave = texto en español (`tx()` en `apps/pos`), diccionario `packages/i18n/src/phrases/pos.en.ts` con prioridad dentro de la caja (`POS_PHRASES`) y respaldo en el del panel. Idioma: el elegido en el equipo (IndexedDB) o el `default_locale` del mercado que trae la réplica. Los recibos usan el idioma de la caja.

### 7.9 Turnos, asesores y modificadores (v357 · HU-489…491)

- Conteo a ciegas y cierre con supervisor son opciones de `pos_settings`; el cambio de turno es cierre + apertura en la caja (dos eventos ya existentes) y bloqueo.
- Rol `seller` sin PIN (restricción: PIN obligatorio para los demás roles); la caja lo excluye del inicio de sesión.
- La réplica lleva `modifierGroups` por producto; la línea de venta lleva `modifiers[{id, name, priceDelta}]`. El servidor contrasta el ajuste y descuenta el inventario de la opción con `op_key = pos-mod:<evento>:<línea>:<opción>` (cantidad en unidad base del ítem).

### 7.8 Administración (v356 · HU-486…488)

Los valores de §7.2 dejan de estar fijos: viven en `pos_settings` (una fila por tenant; sin fila rigen los valores por defecto) y se editan en el panel. La réplica los lleva a cada caja. Reporte del POS por día × medio de pago (`pos_tenders`, efectivo neto de cambio) con CSV, filtros de canal en Pedidos y Reportes, y detalle de cada arqueo.

### 7.7 Saldo a favor y tarjetas de regalo (v355 · HU-485)

Confirma §2.8: el canje **requiere conexión**. La caja consulta (`/api/pos/value`) y canjea (`/api/pos/value/redeem`) con una clave UUID propia → RPC `redeem_store_value` con `idempotency_key = pos:<clave>`. El medio de pago (`store_credit` / `gift_card`) lleva esa clave en `reference`; el servidor la contrasta con `store_value_redemptions` al sincronizar la venta. Si el cobro se cancela, el evento `value_void` devuelve solo lo realmente aplicado (`refund_store_value`).

### 7.6 PWA (v354)

- **Almacenamiento persistente:** al arrancar la caja pide `navigator.storage.persist()`; Ajustes muestra el estado y el uso, y la barra avisa «Datos sin protección» si el navegador no lo concede (riesgo: que borre la cola de ventas por falta de espacio).
- **Instalación completa:** el service worker guarda al instalar el HTML de `/` y `/kds` y **todos** los archivos `/_next/static` que referencian; la app le reporta además los que cargó bajo demanda. Los archivos con hash se sirven primero desde caché.
- **Actualización controlada (§2.11):** la versión va en la URL de registro (`/sw.js?v=APP_VERSION`); la nueva queda en espera, la barra muestra «Actualización lista» y se activa **al cerrar caja** o con «Actualizar ahora» en Ajustes sin caja abierta. Busca versiones nuevas cada 30 min.
- **Instalación:** íconos PNG 192/512, maskable y `apple-touch-icon`; botón «Instalar app» (Chrome/Edge) e indicación para iPhone/iPad.

### 7.5 Cartera en la caja (v353 · HU-457, ADR-010)

- **Venta a crédito:** medio `credit` en la venta; el servidor crea un documento de cartera `credit_sale` con **una línea libre** por el monto a crédito (el inventario ya lo descontó la venta) enlazado al pedido (`receivable_documents.order_id`). Idempotencia por `client_ref` = eventId.
- **Cupo:** la caja lo verifica con la réplica (cupo y deuda del cliente) y pide supervisor si se supera; el servidor **no rechaza** una venta ya ocurrida: la registra con `allow_over_limit` y marca el pedido `credit_limit`.
- **Abonos y anticipos:** eventos `receivable_payment` y `layaway`; el dinero entra a `cash_movements` con su medio (`method`), así el arqueo los espera en efectivo, datáfono o transferencia. `credit` y `exchange_credit` no cuentan en el arqueo.
- **Apartado:** documento `layaway` con reserva en el libro para variantes con inventario por sede; las demás quedan como línea libre (sin reserva). Se entrega al quedar pagado (flujo de E27).

### 7.4 Retail (v352 · HU-480…484)

- **Cambio en un solo paso:** evento `exchange` = venta nueva (el crédito entra como medio `exchange_credit`, que no cuenta en el arqueo) + devolución aprobada sobre el tiquete original con reposición solo de las unidades devueltas + reembolsos con llave idempotente (crédito aplicado y saldo). El crédito prorratea el descuento global de la venta original y el servidor lo recalcula; devolver dinero exige supervisor. `orders.exchange_of` enlaza la venta nueva con la original.
- **Matriz de variantes:** el catálogo de la réplica trae `options` (atributos de la variante) y el disponible **de la sede** para variantes con inventario por sede (E18).
- **Otras sedes:** consulta en línea (`/api/pos/stock`); sin conexión se informa.
- **Asesor:** `orders.salesperson_id` (personal de la sede); el tablero agrega por asesor.
- **Recibo de regalo:** sin precios ni medios de pago.

# ADR-015 · Punto de venta (POS) offline-first en `pos.merkiai.com`

> **Estado:** Propuesto (dic-2026) — para revisión; E25 sigue en pausa hasta su aprobación.
> **HU:** E25 (HU-420…427). **Relacionado:** `backlog/11-detalle-pos-operaciones.md` (§3, §5, §8, §11), ADR-001 (RLS multi-tenant), ADR-002 (entitlements y presets), ADR-004 (instancias de integración), ADR-005 §4 (componentes con estado), E18 (multiubicación y ledger por sede), HU-107a (devoluciones), HU-165 (llaves con hash), HU-166 (facturación electrónica), HU-186 (PCI SAQ A).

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
  - Réplica de lectura: catálogo vendible de la sede, precios efectivos, modificadores, medios de pago, cajeros (con PIN derivado, §2.3) y, si el plan lo incluye, un subconjunto mínimo de clientes.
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

- **Interfaz de dispositivo abstracta** (HU-425): `imprimirRecibo`, `imprimirComanda`, `abrirCajon`, `leerCodigo`, `mostrarEnPantalla`. El dominio nunca conoce marcas.
- **Fase 1:** impresión del navegador, escáner como teclado (HID), y **agente de impresión local** opcional (servicio pequeño en el equipo de la caja) para ESC/POS y cajón.
- **Fase 2, solo si un cliente lo exige:** envoltorio nativo (Tauri en escritorio, Capacitor en tablet) que implementa la misma interfaz. La lógica de venta no cambia.

### 2.11 Actualizaciones y versiones

- El service worker **no** cambia la versión durante una sesión de caja abierta: la actualización se aplica al **cerrar caja** o con confirmación del supervisor.
- El servidor rechaza versiones de contrato demasiado viejas con un motivo claro («actualiza la caja»), nunca descartando eventos.
- Los despliegues del POS se programan **fuera del horario de operación** de los clientes.

### 2.12 Plan y entitlements

- **Features:** `pos` (venta, caja, devoluciones), `pos_dinein` (sala), `barcodes`, `cash_management`, y el límite `max_pos_devices` por plan. Sin la feature no se pueden emparejar cajas.
- **Prerrequisitos de datos:** al menos una sede (E18) y ledger activo (E24). El preset «Punto de venta» (HU-427) los siembra.

### 2.13 Seguridad y privacidad

- **Datos en el dispositivo:** mínimos. Sin datos de tarjeta. Clientes solo con nombre, documento y contacto si el plan los incluye. Borrado por revocación (§2.3).
- **Credencial del dispositivo:** rotación desde el admin, último contacto visible y límite de peticiones por dispositivo (mismo mecanismo que la API pública).
- **Auditoría (HU-146):** emparejamiento, revocación, alta/baja de cajeros, autorizaciones de supervisor, aperturas de cajón sin venta, arqueos con diferencia y `price_mismatch`.
- **Cero service-role** en `apps/pos`: todo por cliente de máquina con RLS (guard `check-db-clients`).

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
- **Migraciones nuevas:** `orders.channel` + columnas POS, y las tablas de §2.4. Todas aditivas: sin la feature, el comercio online no cambia.
- **Variables de entorno de `apps/pos`:** las de conexión a Supabase y firma de JWT de máquina (`SUPABASE_JWT_PRIVATE_KEY`/`SUPABASE_JWT_KID`), control plane para tenants dedicados y Sentry. No usa llaves de Stack Auth. Se documentan en la matriz y en la guía de ambientes al implementar.

## 5. Plan por fases

| Fase | Alcance | HU |
|---|---|---|
| 0 | Este ADR aprobado; decisiones de §6 cerradas | — |
| 1 | `apps/pos` + emparejamiento + cajeros/PIN + contrato de sync v1 + réplica de catálogo | HU-421 (base) |
| 2 | Caja (apertura, cierre, arqueo, caja menor) + venta rápida + tenders + numeración | HU-420, HU-422 |
| 3 | Devoluciones en punto + periféricos fase 1 (navegador, HID, agente local) | HU-423, HU-425 |
| 4 | Tableros y alertas + preset y plan | HU-426, HU-427 |
| 5 | Factura electrónica sobre `integration_instances` (Colombia) | HU-166 |
| 6 | Servicio en sala (mesas, comandas/KDS, propinas, división) | HU-424 |

Cada fase llega a producción detrás de su feature y con su prueba E2E. La de sincronización incluye **corte de red simulado**, reenvío del mismo lote y dos cajas vendiendo el mismo ítem sin conexión.

## 6. Preguntas abiertas

1. **Fiscal:** tipo de documento de la venta presencial, contingencia y manejo de rangos por caja (§2.9).
2. **Clientes sin conexión:** ¿se replican (y cuántos, con qué campos) o la venta presencial es anónima salvo con conexión?
3. **Umbrales:** tamaño de lote, tiempo máximo sin sincronizar antes de alertar e intentos de PIN.
4. **Hardware de referencia:** impresoras y cajones a certificar para el agente local de la fase 1.
5. **Precio comercial:** ¿por caja (`max_pos_devices`) o por sede?

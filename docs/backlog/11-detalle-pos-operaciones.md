# Detalle · POS y Operaciones (núcleo de inventario, producción y punto de venta)

> **Épicas:** **E24 · Operaciones e inventario** (HU-400…410) y **E25 · Punto de venta (POS)** (HU-420…429). **E25 ✅ en código (v351, ADR-015 aceptado):** `apps/pos` + migración e17/110; retail HU-480…484 (v352, e17/111).
> **Arquitectura y despliegue del POS:** ver **ADR-015** (`docs/adr/ADR-015-pos-offline-first.md`, propuesto): app `apps/pos` en `pos.merkiai.com`, PWA offline-first, dispositivo emparejado + PIN, ventas como `orders` con `channel='pos'`.
> **Secciones 0–9:** planteamiento y arquitectura (marco conceptual). **Secciones 10–11:** catálogo formal de HU con criterios de aceptación.
> **Reconciliación con E18:** la fundación del inventario (`stock_item` + UoM + libro de movimientos, E24 · HU-400/401) **precede** a la multiubicación (E18), que se reexpresa como **proyección del ledger** (ver `07-detalle-e18-y-pci.md`, encabezado de E18).
> **Naturaleza:** capa de **operaciones opt-in por plan** sobre el núcleo actual
> (multi-tenant + RLS + entitlements + presets/blueprints + Constructor + motor
> CMS + catálogo/variantes + pedidos + pagos/envíos/correo por `integration_instances`).
> **No** introduce un ERP ni un vertical obligatorio: añade **primitivas genéricas**
> (ítem de inventario, unidad de medida, libro de movimientos, receta/BOM, orden
> de producción, compra, caja) de las que cualquier caso de uso es una *instancia
> de datos*, nunca código especial.

---

## 0. Principios rectores (no negociables)

1. **Nada hardcodeado por vertical ni por cliente.** El comportamiento se decide
   por **datos de configuración + entitlements**, no por ramas de código con
   nombres de negocio. Un "restaurante", una "cafetería-manufactura" o una
   "tienda de ropa" son combinaciones de *features activas + presets*, no tipos
   del dominio.
2. **Un solo modelo, revelado por plan.** Un catálogo, un **libro de movimientos**,
   una orden. El vertical se logra con entitlements + preset + un puñado de
   *toggles* (política de consumo del BOM, modificadores, mesas), nunca con
   tablas paralelas por nicho.
3. **El movimiento es la verdad del stock.** La factura, el pedido o la orden de
   producción son **referencias opcionales** sobre un movimiento, no su causa
   obligatoria. Esto resuelve el caso "salidas que no pasan por factura".
4. **Frontera anti-ERP.** La plataforma es fuente de verdad del **stock y el costo
   operativo**. Lo **fiscal** (factura) y lo **contable** (asiento) viven en
   sistemas externos y se resuelven por **integración** (el patrón
   `integration_instances` + registro de proveedores ya existente), nunca como
   módulos financieros propios.
5. **Opt-in y cero regresión.** Cada módulo es una feature gateada; sin ella, el
   comportamiento actual (solo-tienda) queda idéntico.

---

## 1. La escalera de capacidades (empaque por plan)

El producto no se vende por "vertical", se vende por **peldaños de capacidad**
que se activan con bundles de entitlements. Un mismo tenant puede ocupar varios
peldaños a la vez sobre el mismo catálogo e inventario.

| Peldaño | Alcance | Features (abstractas) |
|---|---|---|
| **0 · Presencia** | Sitio/landing sin transacción | `page_builder`, `blueprint` acotado, páginas limitadas |
| **1 · Vitrina** | Catálogo sin checkout (consulta/cotización) | catálogo + `quotes` |
| **2 · Comercio electrónico** | Venta en línea | checkout, pagos, envíos, pedidos, inventario simple, cupones/promos |
| **3 · Operación / Punto de venta** | Venta presencial | `pos`, `cash_management`, `price_lists`, `barcodes`, `multi_location`, `procurement` |
| **3R · Servicio en sala** | Consumo en local | `pos_dinein` (comandas/KDS, mesas, propinas, división), `modifiers` |
| **3M · Transformación** | Producción con materia prima | `bom_production`, `costing` (mermas/rendimiento) |
| **4 · Institucional / Servicios** | Portal + cobros recurrentes | E20/E21/E23 (ya definidas) |

> El peldaño es **acumulativo y combinable**: "servicio en sala + transformación"
> es un local que elabora y empaca lo que también vende en mostrador y en línea,
> con el mismo inventario.

---

## 2. Primitivas genéricas (los módulos nuevos)

### 2.1 Ítem de inventario + unidad de medida (UoM)

- **`stock_item`** unificado: sujeto de todo el inventario, con **unidad de medida**
  y **clase** (p. ej. `materia_prima`, `insumo`, `terminado`, `servicio`). No todo
  ítem es vendible.
- **Cantidades decimales + UoM + conversiones** (una unidad base por ítem + factores
  de conversión). Es un **cambio fundacional**: el stock actual asume entero por
  variante; sin decimales/UoM se arrastra deuda estructural.
- La **variante de producto vendible** pasa a ser **una clase** de `stock_item`
  (`terminado`), de modo que catálogo e inventario comparten sujeto sin casos
  especiales.

### 2.2 Libro de movimientos (ledger)

- **`stock_movement`**: una fila por entrada/salida, **tipificada** (compra,
  consumo de producción, salida de producción, venta, merma, ajuste, traslado,
  muestra/obsequio, devolución), con cantidad, UoM, **ubicación**, motivo y
  **referencia opcional** (pedido, orden de producción, compra, cliente, factura
  externa).
- Es **la espina dorsal**: reemplaza el "descuento implícito al vender" por un
  registro de primera clase, auditable y reversible. El stock disponible es una
  **proyección** del ledger (materializada para lecturas rápidas).
- **Idempotencia y atomicidad** por operación (hereda el patrón de los RPC de
  stock actuales): reintentos no duplican movimientos.

### 2.3 Receta / Lista de materiales (BOM) con **política de consumo**

La unificación clave entre "elaboración al momento" y "producción a inventario":

- **`bom`**: ítem de salida ← componentes (cualquier `stock_item`, incl. empaques
  e insumos) con cantidades por UoM; soporta **múltiples niveles**.
- **Política de consumo** (`consumption_policy`), un único toggle:
  - `al_vender` → el producto **no stockea**; al venderse se descuentan sus
    componentes (elaboración bajo demanda).
  - `al_producir` → una **orden de producción** descuenta componentes y **crea
    stock** del terminado; la venta descuenta el terminado (producción a inventario).
- Los **combos/bundles existentes** son el caso `al_vender` de un BOM de un nivel:
  reutilizar ese motor, no reescribirlo.
- **Mermas/rendimiento y costeo** solo aplican a `al_producir`, así que no cargan
  al caso de elaboración simple.

### 2.4 Modificadores / opciones

- **`modifier_group`** sobre un producto: opciones que ajustan precio y **pueden
  consumir inventario** (una opción puede descontar su propio componente).
- Primitiva transversal: sirve a servicio en sala (adiciones), a comercio
  electrónico (personalización) y a retail (ninguno). No es "de restaurante".

### 2.5 Compras / aprovisionamiento

- **`supplier`**, **`purchase_order`**, **`purchase_receipt`**: recepción que
  **incrementa stock** y **alimenta el costo** (ver 2.6). Habilita "cantidades
  mínimas → sugerir compra".
- Deliberadamente **sin cuentas por pagar contables**: a lo sumo un **saldo
  operativo por proveedor** (informativo), lo demás es integración.

### 2.6 Costeo

- **Costo por ítem** por **promedio ponderado** (o FIFO, configurable) derivado de
  las recepciones; **roll-up por BOM** → costo del terminado y por presentación.
- Pensado como **motor puro** (funciones testeables) sobre el ledger; el costo es
  un atributo del movimiento, no un módulo contable.

### 2.7 Listas de precio

- **`price_list`** por **canal / ubicación / segmento de cliente**; el precio
  efectivo se resuelve por contexto (en línea, mostrador, mayorista…). Generaliza
  el precio único + precio de campaña ya existentes.

### 2.8 Cotizaciones y "apartado" (reserva con pago parcial)

- **Cotización** = pedido en estado borrador convertible a orden (reusa el modelo
  de orden).
- **Apartado / reserva** = pagos parciales que **reservan stock** sin completar la
  venta (reusa el motor de pagos y el ledger con un movimiento de reserva).

### 2.9 Caja (gestión operativa, no tesorería)

- **`cash_session`** (apertura/cierre) por **ubicación + operador**, con
  **medios de pago locales** ("tenders": efectivo, mixto, etc., distintos de las
  pasarelas en línea) y **gasto de caja menor** como anotación operativa.
- **No** es contabilidad ni conciliación bancaria: esos quedan **fuera** (§7).

---

## 3. Punto de venta (POS) — **offline-first con sincronización**

Decisión arquitectónica adoptada: el POS debe **seguir vendiendo sin conexión** y
**sincronizar** cuando la recupere. Esto condiciona el diseño de todo el módulo.

### 3.1 Modelo de sincronización

- **Fuente de verdad local durante la venta.** El POS opera sobre una **réplica
  local** del catálogo, precios, modificadores y clientes (lectura), y **escribe
  eventos locales** (ventas, aperturas/cierres, movimientos) a una **cola
  persistente** en el dispositivo.
- **Sincronización por eventos idempotentes.** Cada operación lleva un
  **identificador único generado en el cliente** (idempotency key); el servidor
  **deduplica** y aplica en orden. Reconecta → drena la cola → confirma.
- **Numeración sin colisión offline.** Los consecutivos visibles se asignan con
  **rangos/prefijos por dispositivo o sesión de caja** para no chocar al
  sincronizar; el identificador canónico es el del cliente, no el consecutivo.
- **Resolución de conflictos declarativa.** El stock es el punto sensible: en
  offline se permite vender contra la **réplica local** y la **verdad se concilia
  al sincronizar** (el servidor aplica los movimientos en orden de llegada y marca
  **sobreventa** cuando el disponible real quedó por debajo, para gestión por
  excepción). El inventario es **eventual-consistente entre sedes**, fuertemente
  consistente **por operación** en el servidor.
- **Límites de lo offline.** Cobros con pasarela en línea, verificación de factura
  externa y disponibilidad entre-sedes **requieren conexión**; sin ella, la venta
  se registra con el **tender local** (efectivo/por cobrar) y se posterga la parte
  en línea. Esto se comunica en la UI, no se oculta.

### 3.2 Superficie POS (toda sobre el catálogo/ledger existentes)

- Venta rápida, búsqueda rápida, lectura de **código de barras/SKU**.
- **Tenders** y venta con medios mixtos; **devoluciones en punto** (reusa el motor
  de devoluciones existente).
- **Atribución a operador/vendedor** por venta (base para comisión/reporte).
- **Servicio en sala** (feature aparte): **mesas**, **comandas** (impresa y en
  pantalla/KDS), **adiciones/modificadores**, **división de cuenta**, **propinas**,
  **resumen de consumo** por mesa.

### 3.3 Periféricos (capa de dispositivo, abstracta)

- **Impresión de recibo/comanda, cajón monedero, escáner, pantalla de cocina** se
  modelan tras una **interfaz de dispositivo** (contrato), con implementaciones
  intercambiables (agente de impresión local / API web del navegador). **Ninguna
  marca** en el dominio: el POS pide "imprimir comanda", el adaptador decide cómo.

---

## 4. Multiubicación (maduración de la épica ya definida)

La épica de **inventario multi-ubicación y fulfillment** (ubicaciones, stock por
`(ítem, ubicación)`, traslados, ruteo de despacho, retiro en punto, migración del
stock único) es **prerequisito del POS**. Ajustes de maduración:

- La **ubicación es dimensión del ledger**: todo movimiento ocurre en una sede.
- **Caja y venta POS** se atan a una sede (resuelve "pedidos por sede").
- **La producción ocurre en una ubicación** (consume y crea stock allí).
- **Listas de precio por ubicación** se apoyan en la misma dimensión.
- **Traslados** = dos movimientos (salida origen / entrada destino), atómicos.
- La **migración stock único → por ubicación** se ejecuta **antes** de que el POS
  dependa de stock por sede, con ubicación por defecto + backfill y cutover por
  fases (retrocompatibilidad verificada), para no romper el comercio en línea.

---

## 5. Ajustes recomendados de arquitectura / servicios

- **Dominio "Operaciones" con contratos y eventos.** Aislar inventario/producción/
  POS como **bounded context** con **eventos de dominio** (`StockMoved`,
  `ProductionCompleted`, `SaleRegistered`, `PurchaseReceived`) y **outbox**
  transaccional. Esto es consistente con la preparación "bounded contexts + outbox"
  ya anotada en el roadmap de arquitectura y es lo que permite que reportes,
  alertas, costeo e integraciones **consuman eventos** en vez de acoplarse a las
  escrituras.
- **Proyecciones/lecturas separadas de la escritura.** El ledger es el libro de
  escritura; el **disponible por `(ítem, ubicación)`**, el **costo vigente** y los
  **agregados de venta** son **proyecciones materializadas** (tablas de lectura)
  actualizadas por los eventos. Evita recalcular sobre el ledger en cada consulta.
- **Idempotencia de extremo a extremo.** La clave de idempotencia del cliente POS
  viaja hasta el movimiento del ledger: un mismo evento sincronizado dos veces no
  duplica stock ni venta.
- **Motores puros, efectos en el borde.** Costeo, explosión de BOM, resolución de
  precio efectivo y conciliación de conflictos de sync como **funciones puras**
  testeables; la persistencia y la cola, en el borde.
- **Integraciones sobre el patrón existente.** Facturación electrónica y
  exportación contable entran como **nuevas categorías de `integration_instances`
  + proveedores en el registro**, con el mismo contrato de "verificar credenciales /
  ejecutar / webhook". **Dirección por defecto:** la plataforma **empuja** ventas
  elegibles a facturación y **exporta** movimientos/costos al contable; no lee ni
  reconstruye el libro externo.
- **Gating transversal.** Cada primitiva es una feature del catálogo de
  entitlements; cada preset/blueprint de arranque enciende el subconjunto que
  corresponde al plan, sin tocar código.
- **Seguridad y auditoría.** Toda operación sensible (apertura/cierre de caja,
  ajuste de inventario, anulación, devolución) se instrumenta en el **registro de
  auditoría** existente; el POS respeta **RLS por tenant** y el scoping por
  ubicación.

---

## 6. Reportes, tableros y alertas (todos sobre el ledger + proyecciones)

### 6.1 Reportes (consulta/export)

- **Existencias** por clase e ítem y por **ubicación** (materia prima, insumos,
  terminados).
- **Compras** (ingresos, cantidades, costo por proveedor).
- **Producción** (consumos, obtenidos, **merma/rendimiento**).
- **Ventas y salidas** por canal (en línea / mostrador / sala) y por operador.
- **Costo** por ítem y por presentación; **margen** por producto/venta.
- **Kardex / trazabilidad** por ítem: histórico de movimientos con su motivo.
- **Caja**: arqueo por sesión (esperado vs. contado), por tender, por operador.
- **Ítems bajo mínimo** y **sugerencia de compra**.

> Todos **exportables** y con el mismo filtrado por ubicación/periodo; se apoyan en
> las proyecciones, no en recálculo sobre el ledger.

### 6.2 Tableros (dashboards)

- **Operación del día:** ventas por canal, tickets, ticket promedio, ventas por
  operador, estado de cajas abiertas.
- **Inventario:** disponible por ubicación, rotación, ítems bajo mínimo, valor del
  inventario a costo.
- **Producción:** órdenes del periodo, rendimiento promedio, merma acumulada,
  costo unitario por presentación.
- **Multi-sede:** comparativo entre ubicaciones (ventas, stock, traslados
  pendientes).
- Cada tablero es una **vista configurable** (encaja con el tipo *dashboard* del
  Constructor y con el catálogo de bloques dinámicos), no una pantalla fija por
  vertical.

### 6.3 Alertas (sobre eventos de dominio)

- **Stock bajo mínimo** por `(ítem, ubicación)` (generaliza el umbral existente).
- **Quiebre / sobreventa** detectada al sincronizar una venta offline.
- **Merma fuera de rango** respecto al rendimiento esperado del BOM.
- **Descuadre de caja** en el cierre (diferencia esperado vs. contado sobre umbral).
- **Traslado pendiente de recepción** / compra por recibir.
- **Falla de sincronización** de un dispositivo POS (cola sin drenar > umbral).
- **Fallo de integración** (factura/contable no confirmada) para gestión por
  excepción.
- Entregadas por los **canales existentes** (correo/panel; WhatsApp cuando el plan
  lo incluya), con el mismo patrón idempotente de notificaciones.

---

## 7. Fuera de alcance (resuelto por integración, no por módulo)

- **Contabilidad general**, cuentas bancarias, **conciliación bancaria**, cuentas
  por pagar/cobrar **contables** (plan de cuentas, asientos, causación), nómina.
- **Facturación electrónica** como motor propio: se **integra** con el sistema que
  el tenant ya use.
- ~~"Créditos/fiado" en versión operativa mínima~~ → **enmendado por ADR-010
  (nov-2026):** la **cartera operativa** (saldos, abonos, cuotas, vencimientos,
  cupo, estado de cuenta, edades) **entra** como épica **E27** (`13-detalle-e27-cartera.md`),
  junto con encargos con anticipo, apartados y consignación. Lo contable/fiscal
  sigue fuera (integración/exportación). "Gastos" sigue en su versión mínima
  (gasto de caja menor).

---

## 8. Riesgos y decisiones a cerrar

- **Fundacional UoM + decimales + `stock_item` unificado**: entra temprano o se
  arrastra deuda. Decisión de modelo más delicada del conjunto.
- **Offline-first**: adoptado; su costo real está en **cola persistente,
  idempotencia, numeración sin colisión y conciliación de conflictos**, no en la
  UI. Definir el **grado de consistencia** aceptable del stock entre sedes.
- **Periféricos**: la interfaz de dispositivo debe quedar **abstracta**; evitar
  acoplar el dominio a una tecnología de impresión concreta.
- **Migración multiubicación**: cutover por fases con retrocompatibilidad probada.
- **Alcance anti-ERP**: mantener la frontera del §7 de forma disciplinada; cada vez
  que un requisito empuje hacia "lo contable", resolver por integración.

---

## 9. Secuencia sugerida (dimensionamiento, no compromiso)

1. **Fundaciones:** `stock_item` + UoM/decimales + **ledger de movimientos** +
   proyección de disponible (migra el descuento implícito actual al ledger, sin
   regresión).
2. **Multiubicación** (épica ya definida) + su migración.
3. **Compras/proveedores** (+ sugerencia de compra) → habilita **costeo**.
4. **BOM con política de consumo** (reusa combos/bundles) + **modificadores** +
   **costeo/mermas**.
5. **POS peldaño 3** (caja, venta rápida, tenders, devoluciones, vendedores,
   listas de precio, códigos de barras) **offline-first**.
6. **Servicio en sala** (comandas/KDS, mesas, propinas, división) y **cotizaciones/
   apartado**.
7. **Conectores** de facturación electrónica y exportación contable (sobre
   `integration_instances`).
8. **Reportes, tableros y alertas** se construyen de forma incremental **sobre los
   eventos** de cada paso anterior.

---

## 10. Catálogo de HU · E24 — Operaciones e inventario

> **Épica.** Fundación de inventario, compras, producción y costeo como capa
> **opt-in por plan**. **Precede** a E18 (multiubicación), que se apoya en su
> ledger. Todo **🔲 (roadmap)**. Las claves de feature (`inventory_ledger`,
> `procurement`, `bom_production`, `costing`, `price_lists`, `modifiers`,
> `quotes`) son **nombres abstractos de capacidad**; su alta en el catálogo de
> entitlements (HU-239/359) se define al priorizar.

> **UI (v211):** primera pantalla del módulo — **admin `/inventario`** (gated por el
> entitlement `inventory`, nuevo en el catálogo + flag de dev): lista de ítems con
> **disponible** (proyección del libro), **costo** (promedio ponderado) y unidad de
> medida; alta rápida de ítems (API `POST /api/admin/inventory/items`, gated); y
> **kardex** por ítem (`/inventario/[key]`) con el historial de movimientos.
> Grupo **"Operaciones"** en el sidebar, oculto sin la feature. Tests: admin 266,
> tenancy 30 verdes. **Pendiente de UI:** compras/proveedores, recetas, producción,
> edición de ítems y ajustes manuales de stock.

### HU-400 — Ítem de inventario unificado (`stock_item`) + clases + unidad de medida · E24

> Como plataforma, quiero un sujeto de inventario único con unidad de medida y clase, para contar cualquier existencia (materia prima, insumo, terminado) sin casos especiales.

**Estimación:** L (8 puntos) · **Módulo:** `stock_item` + UoM + conversiones; la variante vendible pasa a ser una clase de `stock_item` · **Estado:** ✅ **(verificado v291)** — Datos + capa (v204) — migración `e17/63` (`uoms` con dimensión + `to_base_factor`, `stock_items` con clase/UoM/sellable, enlace opcional `product_variants.stock_item_id`, RLS admin-only, seed de unidades base por tenant); helpers **puros** `uom.ts` (`toBase`/`fromBase`/`convertUom` por dimensión, `normalizeQty`, `isItemClass`, `normalizeStockItemInput`) + CRUD `stock-items.ts`; tipos en `types.ts`. Tests: **database 532 (+11)**, tsc limpio admin/web. **Pendiente:** UI de gestión en el admin + seed de UoM para tenants nuevos (onboarding/preset, HU-410).

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Ítem | `stock_item` con **clase** (materia prima / insumo / terminado / servicio) y **unidad de medida base**; no todo ítem es vendible |
| AC-2 | Cantidades | Soporta **cantidades decimales** + conversiones de UoM (factor a la unidad base) |
| AC-3 | Enlace con catálogo | La **variante de producto** se vincula a un `stock_item` de clase *terminado* (el catálogo no se reescribe) |
| AC-4 | Multi-tenant | `tenant_id` + RLS heredados; scoping por ubicación preparado para E18 |

### HU-401 — Libro de movimientos (`stock_movement`) + proyección de disponible · E24

> Como plataforma, quiero un libro de movimientos tipificado como única verdad del stock, para registrar toda entrada/salida con su motivo y referencia, con o sin factura.

**Estimación:** XL (13 puntos) · **Módulo:** `stock_movement` (append-only) + proyección `disponible por (ítem, ubicación)` + RPCs idempotentes · **Estado:** ✅ **(verificado v291)** — Datos + capa (v205) — migración `e17/64`: tabla **`stock_movements`** (append-only, tipada: purchase/production_consume/production_output/sale/waste/adjustment/transfer/sample/return + `direction`, `qty`+`uom`+`qty_base` con signo, `location_id` E18-ready, `ref_type/ref_id`, **idempotencia por `op_key`** con índice único parcial), **vista de proyección `stock_item_available`** (suma por ítem/ubicación), RLS admin-only. Helpers **puros** `stock-movements.ts` (`buildMovementRow` resuelve dirección+signo, `defaultDirection`, `isMovementType`) + capa `recordMovement` (idempotente), `listMovements` (kardex), `getAvailable`/`getAvailableMap`. **Aditiva y paralela:** NO cambia el descuento actual (HU-098). Tests: **database 540 (+8)**, tsc limpio admin/web. **Pendiente (AC-4, con E18·HU-178):** migrar el descuento implícito del checkout al libro (cutover coordinado) + UI kardex.

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Movimiento | Fila tipificada (compra, consumo de producción, salida de producción, venta, merma, ajuste, traslado, obsequio, devolución) con cantidad, UoM, ubicación, motivo y **referencia opcional** (pedido, producción, compra, cliente, factura externa) |
| AC-2 | Disponible | El stock disponible es una **proyección materializada** del ledger, no un contador editado a mano |
| AC-3 | Idempotencia/atomicidad | Clave de idempotencia por operación; reintentos no duplican; sin stock negativo cuando no hay backorder |
| AC-4 | Migración del descuento actual | El descuento "implícito" de HU-098 se reexpresa como movimiento con referencia al pedido, **sin cambiar el comportamiento** (coordinado con E18 · HU-178) |
| AC-5 | Salida sin factura | Permite registrar salidas (muestra, entrega, ajuste) **sin** pedido ni factura asociados |

### HU-402 — Compras / aprovisionamiento (proveedores, órdenes y recepción) · E24

> Como operador, quiero registrar compras y recibir mercancía, para aumentar existencias y alimentar el costo, y saber qué debo reponer.

**Estimación:** L (8 puntos) · **Módulo:** `supplier`, `purchase_order`, `purchase_receipt` → entrada al ledger + costo · **Estado:** ✅ **(verificado v291)** — Datos + capa (v206) — migración `e17/65`: `suppliers`, `purchases` (cabecera, estado draft/received/cancelled), `purchase_items` (líneas con `qty`/UoM/`unit_cost`), `location_id` E18-ready, RLS admin-only, + `stock_movements.unit_cost` (costo por unidad base, para costeo). Capa `procurement.ts`: CRUD proveedores/compras + **`receivePurchase`** (anexa un movimiento 'purchase' por línea con costo por unidad base, **idempotente** por `op_key=purchase:<id>:<item>`, marca la compra recibida) + helpers puros `purchaseLineTotal`/`purchaseTotal`/`costPerBase`. Tests: **database 543 (+3)**, tsc limpio. **Pendiente:** UI admin de compras/proveedores + sugerencia de reposición (enlaza HU-409).

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Proveedor | CRUD de proveedores (datos de contacto; **sin** cuentas por pagar contables) |
| AC-2 | Compra | Orden de compra → recepción que **anexa movimientos de entrada** al ledger con costo unitario |
| AC-3 | Sugerencia | Ítems bajo mínimo sugieren reposición (enlaza HU-409) |

### HU-403 — Costeo (promedio ponderado / FIFO + roll-up por receta) · E24

> Como negocio, quiero conocer el costo de cada ítem y de cada producto elaborado, para fijar precios y medir margen.

**Estimación:** L (8 puntos) · **Módulo:** motor puro de costeo sobre el ledger + recepciones; roll-up por BOM · **Estado:** ✅ **(verificado v291)** — Costo directo (v207) — motor **puro** `costing.ts`: `weightedAverageCost` (promedio ponderado por unidad base sobre las **entradas con costo** del libro — compra/producción; ignora salidas y movimientos sin costo) + `inventoryValue` (disponible × costo). Capa `getItemCost`/`getItemCostMap` lee `stock_movements` (con `unit_cost`). Sin migración (usa `e17/65`). Tests: **database 547 (+4)**, tsc limpio. **Pendiente:** FIFO configurable + **roll-up por BOM** (costo del terminado) → se habilita con **HU-404** (receta/BOM).

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Costo del ítem | Promedio ponderado (o FIFO configurable) derivado de las recepciones |
| AC-2 | Roll-up | El costo del terminado se calcula por **explosión del BOM** (componentes + insumos) |
| AC-3 | Puro/testeable | Funciones puras; el costo es atributo del movimiento, **no** un asiento contable |

### HU-404 — Receta / BOM con política de consumo (generaliza bundles) · E24

> Como negocio, quiero definir de qué se compone un producto y cuándo se descuentan sus insumos, para cubrir tanto la elaboración al momento como la producción a inventario.

**Estimación:** L (8 puntos) · **Módulo:** `bom` (salida ← componentes, multinivel) + `consumption_policy` · **Estado:** ✅ **(verificado v291)** — Datos + capa (v208) — migración `e17/66`: `boms` (ítem de salida + **`consumption_policy`** `al_vender`/`al_producir` + `yield_qty`) y `bom_components` (cualquier `stock_item` + qty/UoM), RLS admin-only. Helpers **puros** `bom.ts`: `explodeComponents` (escala por `outputQty/yield`), `bomUnitCost` (roll-up directo de un nivel → **costo del terminado**, con flag `complete`), `isConsumptionPolicy`; capa `getBomByOutput`/`listBoms`/`createBom`/`deleteBom`. Cierra el **roll-up de costeo** de HU-403 (un nivel). Tests: **database 552 (+5)**, tsc limpio. **Pendiente:** multinivel (resolver recursivo), aplicación en venta/producción (HU-405) y **refactor de bundles** para reusar el motor (hoy HU-168 sigue siendo la instancia implementada de `al_vender`).

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Receta | Ítem de salida ← componentes (cualquier `stock_item`, incl. empaques) con cantidades por UoM; soporta **múltiples niveles** |
| AC-2 | Política de consumo | `al_vender` (el producto no stockea; vender descuenta componentes — caso de HU-168) **o** `al_producir` (ver HU-405) |
| AC-3 | Reutilización | El motor de expansión de bundles (HU-168) se **generaliza**, no se duplica |

### HU-405 — Órdenes de producción (consumo/salida + merma/rendimiento) · E24

> Como operador, quiero registrar la transformación de insumos en producto terminado, controlando lo consumido, lo obtenido y la merma.

**Estimación:** L (8 puntos) · **Módulo:** `production_order` sobre BOM `al_producir` + ledger + costeo · **Estado:** ✅ **(verificado v291)** — Datos + capa (v209) — migración `e17/67`: `production_orders` (ítem de salida + BOM + `planned_qty`/`produced_qty` + estado), RLS admin-only. Capa `production.ts`: `createProductionOrder`, `listProductionOrders` y **`completeProductionOrder`** — explota la receta (HU-404), descuenta componentes (movimientos `production_consume`) y **crea stock del terminado** (`production_output`) con el **costo del lote** (de los componentes vía costeo HU-403), idempotente por `op_key`; devuelve **rendimiento/merma** y si el costo quedó completo. Helpers puros `yieldRatio`, `producedLotUnitCost`. Tests: **database 554 (+2)**, tsc limpio. **Con esto el caso `al_producir` queda cerrado** (café/manufactura). **Pendiente:** UI de órdenes de producción.

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Orden | Consume componentes (movimientos de salida) y **crea stock** del terminado (movimiento de entrada), en una ubicación |
| AC-2 | Merma/rendimiento | Registra la diferencia esperado vs. obtenido; alimenta costo y alertas (HU-409) |
| AC-3 | Costo | El costo del lote producido se reparte entre las unidades obtenidas (HU-403) |

### HU-406 — Modificadores / opciones de producto · E24

> Como negocio, quiero ofrecer opciones que ajusten precio y, si aplica, consuman inventario, para personalizar productos sin crear variantes nuevas.

**Estimación:** M (5 puntos) · **Módulo:** `modifier_group` sobre producto; consumo opcional de `stock_item` · **Estado:** ✅ **(verificado v291)** — Datos + capa (v210) — migración `e17/68`: `modifier_groups` (sobre producto, min/max/required) y `modifier_options` (ajuste de precio + consumo opcional de `stock_item`), **lectura pública por tenant** (storefront) + admin_all. Helpers **puros** `modifiers.ts`: `validateSelection` (required/min/max), `selectionPriceDelta`, `selectionConsumption` (inventario a descontar, escalado por cantidad); capa `getProductModifiers`/`createModifierGroup`/`createModifierOption`. Transversal (sala/online/retail). Tests: **database 557 (+3)**, tsc limpio. **UI (v216):** página **`/modificadores`** (gated por `inventory`, grupo "Operaciones") — seleccionar producto, crear grupos (nombre + min/max/obligatorio) y opciones (ajuste de precio + consumo opcional de ítem/cantidad/unidad) vía `GET`/`POST /api/admin/inventory/modifiers` y `POST .../modifiers/options` (RLS). **Pendiente:** aplicación en venta/POS (ajuste de precio + movimientos de consumo).

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Grupo de opciones | Opciones con ajuste de precio (+/−), selección simple/múltiple, obligatorias/opcionales |
| AC-2 | Consumo | Una opción **puede** descontar su propio componente del inventario (movimiento) |
| AC-3 | Transversal | Sirve a venta en línea y a POS/servicio en sala; sin modificadores el producto no cambia |

### HU-407 — Listas de precio por canal / ubicación / segmento · E24

> Como negocio, quiero precios distintos según el canal, la sede o el tipo de cliente, para vender al precio correcto en cada contexto.

**Estimación:** M (5 puntos) · **Módulo:** `price_list` + resolución de precio efectivo por contexto · **Estado:** ✅ **(verificado v291)** — Datos + capa + UI (v217) — migración `e17/69`: `price_lists` (ámbito `channel/location/segment/generic` + `scope_value` + `priority` + `active`) y `price_list_items` (precio por `(lista, producto)` o `(lista, variante)`, exactamente uno), RLS tenant_read + admin_all. Helpers **puros** en `price-lists.ts`: `selectApplicableLists` (filtra por contexto; genéricas siempre), `resolveEffectivePrice` (variante > producto; mayor `priority`; empate → más reciente; **sin entradas → precio base**, AC-3). Capa `listPriceLists`/`getPriceListItems`/`createPriceList`/`updatePriceList`/`setPriceListItem` (upsert)/`deletePriceListItem`. Feature `price_lists` (default false). **UI** `/listas-precio` (grupo "Operaciones", gated por `price_lists`): crear listas con ámbito/prioridad, activar/desactivar y definir precios por producto; APIs `/api/admin/price-lists` (+ `[id]`, `[id]/items`, `items/[itemId]`). Tests: **database 563 (+6)**, admin 266, tsc limpio. **Pendiente:** aplicación del precio efectivo en venta/PDP (coordinada con el checkout); precios por variante en la UI.

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Lista | Precio por `(ítem/variante, lista)`; listas por canal (en línea/mostrador), ubicación o segmento |
| AC-2 | Resolución | El precio efectivo se resuelve por contexto, encima del precio único + precio de campaña existentes |
| AC-3 | Compatibilidad | Sin listas definidas, rige el precio actual (cero regresión) |

### HU-408 — Cotizaciones y apartado/reserva · E24

> Como operador, quiero cotizar y permitir apartar con pagos parciales, para cerrar ventas que no se pagan de una vez.

**Estimación:** M (5 puntos) · **Módulo:** pedido en borrador (cotización) + reserva de stock con abonos · **Estado:** ✅ **(verificado v291: F1 + F2a (APIs y `/cotizaciones`) + F2b (conversión cotización→pedido))** — Fase 1 (v221) — fundación. Migración `e17/71`: `quotes` (ciclo `draft→sent→accepted→converted|expired|cancelled` + `valid_until` + `converted_order_id`) y `quote_items` (snapshot nombre/precio + ref opcional a producto/variante), RLS admin_all. Lógica **pura** en `quotes.ts`: `quoteLineTotal`/`quoteTotals` (descuento topado al subtotal), `isQuoteExpired`, `canConvertQuote` (bloquea convertida/cancelada/vencida). Capa `listQuotes`/`getQuote`/`createQuote`/`updateQuoteStatus`. Feature `quotes` (default false). **UI (F2a, v222):** página **`/cotizaciones`** (grupo "Operaciones", gated por `quotes`): crear cotizaciones (líneas con concepto/cantidad/precio, prellenables desde un producto; descuento + total en vivo) y avanzar el estado (borrador→enviada→aceptada / cancelar / vencer) vía `/api/admin/quotes` (+ `[id]`). Tests: **database 577 · admin 266**. **Fase 2b (v228) — conversión a orden (AC-1).** `convertQuoteToOrder` reusa `createOrder` (pago `manual`, estado `pending`) con las líneas/totales de la cotización (`quoteItemsToOrderItems`, puro; líneas sin variante → `variant_id` 0, no enlazan stock) y marca la cotización `converted` con `converted_order_id`; valida con `canConvertQuote` (no convierte vencida/cancelada/ya convertida). API `POST /api/admin/quotes/[id]/convert` + botón **"Convertir a orden"** en `/cotizaciones`. Tests: database 589. **Pendiente:** **apartado con abonos** (AC-2, motor de pagos) y **reserva de stock en el ledger** con caducidad (AC-3; requiere tipo de movimiento de reserva — ahora apoyable en el motor venta→ledger de E18·HU-178).

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Cotización | Pedido en estado borrador convertible a orden (reusa el modelo de orden) |
| AC-2 | Apartado | Abonos parciales (reusa el motor de pagos) que **reservan stock** (movimiento de reserva en el ledger) — **implementado en E27 · HU-453** (v267) |
| AC-3 | Caducidad | Reserva con vencimiento configurable que libera el stock si no se completa — **implementado en E27 · HU-453** (v267) |

### HU-409 — Reportes, tableros y alertas de operaciones · E24

> Como operador, quiero ver existencias, compras, producción, costo y movimientos, y recibir alertas, para decidir con datos.

**Estimación:** L (8 puntos) · **Módulo:** reportes/tableros sobre proyecciones del ledger + motor de alertas por eventos; **absorbe** HU-106/116/183 como casos base · **Estado:** ✅ **(verificado v291: F1 + F2a (alertas) + F2b (exports CSV de operaciones, kardex, compras y producción))** — Fase 1 (v218) — tablero base. Capa `operations-report.ts` con helpers **puros** `summarizeInventory` (existencias por clase + valor a costo + ítems sin costo, AC-1/AC-2) y `summarizeMovements` (conteo/entradas/salidas/valor por tipo), sobre las proyecciones del ledger (disponible + costo ponderado); queries `inventorySummary` y `movementsSummarySince`. **UI** `/operaciones` (grupo "Operaciones", gated por `inventory`): KPIs (valor a costo, ítems activos/vendibles, movimientos 30 días, ítems sin costo), existencias por clase y resumen de movimientos de 30 días. Tests: **database 566 (+3)**, admin 266, tsc limpio. **Pendiente (Fase 2):** reportes exportables (AC-1), tableros configurables/multi-sede (AC-2) y **motor de alertas** (AC-3: bajo mínimo por `(ítem, ubicación)`, merma fuera de rango, por recibir, fallo de sync POS/integración).

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Reportes | Existencias por clase/ubicación, compras, producción (merma/rendimiento), ventas por canal, **kardex por ítem**, costo y margen; todos exportables |
| AC-2 | Tableros | Operación del día, inventario (valor a costo, bajo mínimo), producción, comparativo multi-sede; como **vistas configurables** (encaja con el tipo *dashboard* del Constructor) |
| AC-3 | Alertas | Bajo mínimo por `(ítem, ubicación)` (generaliza HU-106), merma fuera de rango, descuadre de caja, traslado/compra por recibir, **fallo de sincronización POS** y fallo de integración — por los canales existentes |

> **Fase 2b (v223+v235) — reportes exportables (AC-1, parcial).** Valorización de inventario por ítem (`inventoryValuationRows` = disponible × costo ponderado), resumen de movimientos y **kardex por ítem**, con builders **puros** `inventoryValuationToCsv`/`movementsSummaryToCsv`/`kardexToCsv` (reusan `objectsToCsv`). Endpoint `GET /api/admin/operations/export?type=valuation|movements&days=N|kardex&item=<id>|purchases|production` (gated por `inventory`, RLS) + botones **Exportar** en `/operaciones`, **"Exportar kardex (CSV)"** en `/inventario/[key]` y **"Exportar (CSV)"** en `/compras` y `/produccion` (builders puros `purchasesToCsv`/`productionOrdersToCsv`). Tests: **database 594**. Con esto AC-1 queda cubierto para existencias/valorización, movimientos, kardex, compras y producción. Pendiente: tableros configurables (AC-2) y alertas de merma/caja/sync (AC-3, dependen del POS).

> **Fase 2a (v220) — alertas de bajo mínimo por ítem.** Migración `e17/70`: `stock_items.reorder_point` (numeric, nullable; sin valor → sin alerta). Motor **puro** `operations-alerts.ts` · `evaluateInventoryAlerts` (emite `low_stock`/`out_of_stock` con severidad `warning`/`critical`, ordena crítico primero) + query `inventoryAlerts` sobre el disponible del ledger. UI: sección **Alertas de inventario** en `/operaciones` (enlaza al kardex) + campo **punto de reorden** en la edición de ítem. Generaliza HU-106 al ledger (por ítem; `(ítem, ubicación)` y merma/caja/sync quedan para fases siguientes, dependen de E18/E25). Tests: **database 573 (+3)**, admin 266. **Pendiente:** merma fuera de rango, por recibir, descuadre de caja, fallo de sync POS/integración + envío por canales (correo).

### HU-410 — Preset + plan "Operaciones" (entitlements) · E24

> Como operador de plataforma, quiero un preset/plan que encienda el vertical de operaciones, para aprovisionar este tipo de tienda sin trabajo manual.

**Estimación:** S (3 puntos) · **Módulo:** preset de nicho (HU-233/235) + entitlements (HU-239/359) que encienden E24 · **Estado:** ✅ **(verificado v291)** — (v219) — **AC-1**: el preset acepta un bloque `operations` (UoMs + ítems + recetas de ejemplo, **datos no código**); `normalizeOperationsPreset` (puro) deriva claves, aplica defaults (clase `insumo`, política `al_vender`, rendimiento 1) y descarta referencias inválidas; `seedOperations` (en `applyPresetToStore`) siembra **idempotente** (UoMs por `code`, ítems por `key`, recetas por `output`) reusando la capa del ledger. **AC-2**: gated por `opts.allowInventory` (feature `inventory`); sin el plan, el bloque se omite (`skipped`, comportamiento solo-tienda idéntico). Cableado en la ruta de aprovisionamiento de la consola (`resolveFeature(INVENTORY)`) y en el onboarding del admin. El **plan "Operaciones"** se arma en el editor de planes de la consola (HU-239) encendiendo `inventory`/`price_lists` (config, no código). Tests: **database 570 (+4)**; tsc admin/console limpio.

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Preset | Unidades de medida, clases de ítem y recetas de ejemplo de arranque (datos, no código) |
| AC-2 | Plan | Las features de E24 se activan por plan; sin ellas, el comportamiento solo-tienda queda idéntico |

---

## 11. Catálogo de HU · E25 — Punto de venta (POS) offline-first

> **Épica.** Superficie de venta presencial **offline-first con sincronización**,
> sobre el catálogo, el ledger (E24) y la multiubicación (E18). Todo **🔲 (roadmap)**.
> Features abstractas: `pos`, `cash_management`, `pos_dinein`, `barcodes`; límites `max_pos_locations` y `max_pos_devices`.
> Arquitectura y decisiones de despliegue, identidad, sincronización, periféricos y custodia de datos: **ADR-015**.

### HU-420 — Caja: apertura/cierre + medios de pago locales · E25

> Como cajero, quiero abrir y cerrar caja y registrar los medios de pago, para controlar el efectivo y cuadrar al cierre.

**Estimación:** L (8 puntos) · **Módulo:** `cash_session` por ubicación+operador + "tenders" + gasto de caja menor · **Estado:** ✅ Hecho (v351) — apertura con base, entradas/salidas con supervisor, cierre con arqueo por medio (`cash_sessions`, `cash_movements`, `pos_tenders`). Feature `pos` (gestión de caja incluida)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Sesión | Apertura con base; cierre con conteo; **arqueo** esperado vs. contado por tender y operador |
| AC-2 | Tenders | Medios de pago locales (efectivo, mixto…) distintos de las pasarelas en línea |
| AC-3 | Caja menor | Gasto operativo como anotación de la sesión (**no** contabilidad ni conciliación bancaria) |

### HU-421 — Sincronización offline-first · E25

> Como negocio, quiero seguir vendiendo sin conexión y sincronizar al reconectar, para no detener la operación por fallas de red.

**Estimación:** XL (13 puntos) · **Módulo:** réplica local + cola persistente + eventos idempotentes + numeración sin colisión + conciliación · **Estado:** ✅ Hecho (v351) — réplica en IndexedDB, cola cifrada, `processPosEvents` idempotente por `event_id`, lotes de 50, numeración `C01-000001` por prefijo de caja, conflictos marcados (`oversold`, `price_mismatch`)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Operación local | Vende sobre réplica local (catálogo/precios/modificadores; clientes cifrados según HU-429) y **encola** eventos (ventas, aperturas/cierres, movimientos, altas de clientes) de forma persistente |
| AC-2 | Idempotencia | Cada operación lleva una **clave única de cliente**; el servidor deduplica y aplica en orden; reintentos no duplican |
| AC-3 | Numeración | Consecutivos con **rangos/prefijos por dispositivo o sesión** para no colisionar al sincronizar; el identificador canónico es el del cliente |
| AC-4 | Conflictos | El stock se concilia al sincronizar; **sobreventa** marcada para gestión por excepción; consistencia eventual entre sedes, fuerte por operación en el servidor |
| AC-5 | Límites | Cobro con pasarela en línea, factura externa y disponibilidad entre-sedes **requieren conexión**; sin ella se registra con tender local y se posterga, **comunicándolo** en la UI |
| AC-6 | Contrato | Un endpoint por lotes con versión de contrato; respuesta por evento `applied`/`duplicate`/`rejected`; la versión anterior sigue aceptada; nunca se descartan eventos por versión |
| AC-7 | Precio | Cada venta lleva la versión de catálogo; una diferencia de precio sin autorización de supervisor se acepta y se marca `price_mismatch` para revisión |

### HU-422 — Venta rápida en punto de venta · E25

> Como cajero/vendedor, quiero cobrar rápido, buscando o escaneando productos, para atender ágil en mostrador.

**Estimación:** L (8 puntos) · **Módulo:** superficie POS sobre catálogo/ledger; `salesperson` + atribución · **Estado:** ✅ Hecho (v351) — búsqueda/lector, carrito, descuento con umbral de supervisor, cliente, cobro mixto, recibo. `salesperson` = `pos_operator_id`

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Venta | Búsqueda rápida + lectura de **código de barras/SKU**; cobro con tenders (incl. mixto) → **orden unificada** + movimientos en el ledger |
| AC-2 | Vendedor | Atribución de la venta a un operador/vendedor (base de comisión/reporte) |
| AC-3 | Unificación | La venta presencial convive con la venta en línea en el mismo modelo de orden e inventario |

### HU-423 — Devoluciones en punto de venta · E25

> Como cajero, quiero procesar devoluciones en el punto, para resolver cambios y reembolsos presenciales.

**Estimación:** M (5 puntos) · **Módulo:** extiende el flujo de devolución existente (HU-107a) al POS · **Estado:** ✅ Hecho (v351) — desde el historial de la caja (sin conexión) o por tiquete (en línea); siempre con supervisor; efectivo, saldo a favor o reverso en datáfono. v352: la devolución parcial repone solo las unidades devueltas y el monto prorratea el descuento global

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Devolución | Reingreso al inventario como **movimiento de devolución** (ledger); reusa el motor de HU-107a |
| AC-2 | Reembolso | Efectivo del cajón, u otro tender, o **saldo a favor** (reusa store credit, HU-148) |

### HU-424 — Servicio en sala (comandas/KDS, mesas, propinas, división) · E25

> Como restaurante/cafetería, quiero tomar pedidos por mesa, enviar comandas a cocina y dividir cuentas, para operar el servicio en local.

**Estimación:** XL (13 puntos) · **Módulo:** mesas, comanda (impresa/pantalla), modificadores (HU-406), división, propina, resumen de consumo · **Estado:** ✅ Hecho (v351) — mesas, cuentas por mesa en el equipo, comandas solo de lo nuevo, KDS en `/kds`, propina y cuenta dividida. Feature `pos_sala`. Modificadores en la caja: ✅ HU-491 (v357)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Mesas y comanda | Cuenta por mesa; comanda a cocina (impresa y/o en pantalla/KDS) con adiciones/modificadores |
| AC-2 | División y propina | División de cuenta y propina configurables; resumen de consumo por mesa |
| AC-3 | Inventario | Al cerrar el consumo se descuentan los componentes de la receta `al_vender` (HU-404) |

### HU-425 — Capa de periféricos (interfaz de dispositivo abstracta) · E25

> Como plataforma, quiero una interfaz de dispositivo intercambiable, para imprimir, abrir cajón o mostrar comandas sin acoplar el dominio a un hardware concreto.

**Estimación:** L (8 puntos) · **Módulo:** contrato de dispositivo + **registro de adaptadores** para **impresoras** (recibo/comanda), **cajones monederos** y **lectores de código de barras** (luego KDS y pantalla de cliente); configuración y prueba por caja · **Estado:** ✅ Hecho (v351) — contrato `printReceipt`/`openDrawer`/lector; adaptadores navegador, agente local ESC/POS, lector como teclado y cámara; configuración y prueba por caja

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Contrato | El dominio pide acciones abstractas (`imprimirRecibo`, `imprimirComanda`, `abrirCajon`, `onCodigoLeido`); el adaptador decide cómo. **Sin marcas, modelos ni protocolos** en el dominio |
| AC-2 | Registro de adaptadores | Cada adaptador declara qué familias cubre (impresora, cajón, lector), sus parámetros y su prueba; integrar un equipo nuevo = agregar un adaptador, **sin tocar la venta**. Sin lista certificada al arrancar: los modelos se integran según la demanda |
| AC-3 | Adaptadores iniciales | Impresión del navegador, **lector como teclado** (HID), cámara del dispositivo como lector de respaldo y **agente local** genérico (impresoras de recibos con comandos ESC/POS y cajón conectado a la impresora) |
| AC-4 | Configuración por caja | En el admin, cada caja elige adaptador por familia y lo prueba («imprimir prueba», «abrir cajón», «leer un código»); la configuración funciona sin conexión |
| AC-5 | Degradación | Sin periférico disponible, la venta continúa (recibo diferido o digital, apertura manual del cajón **registrada**), avisando en la UI |

### HU-426 — Tableros y alertas del POS · E25

> Como administrador, quiero ver la operación de venta en vivo y recibir alertas operativas, para supervisar varios puntos/sedes.

**Estimación:** M (5 puntos) · **Módulo:** tableros POS sobre eventos (reusa HU-409) · **Estado:** ✅ Hecho (v351) — tablero en Punto de venta (ventas por caja, cajas sin sincronizar, arqueos con diferencia, alertas)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Tablero | Ventas por canal/operador, ticket promedio, cajas abiertas, comparativo entre sedes |
| AC-2 | Alertas | Caja sin cerrar, **descuadre** en cierre, **cola de sincronización** sin drenar sobre umbral |

### HU-427 — Preset + plan "Punto de venta / servicio en sala" (entitlements) · E25

> Como operador de plataforma, quiero un preset/plan que encienda el POS (y, si aplica, el servicio en sala), para aprovisionar estos negocios sin trabajo manual.

**Estimación:** S (3 puntos) · **Módulo:** preset (HU-233/235) + entitlements (HU-239/359) para E25 · **Estado:** ✅ Hecho (v351) — features `pos`/`pos_sala`, límites `pos_cajas`/`pos_sedes`; preset con `pos.tables` siembra mesas en la sede por defecto si el plan incluye `pos_sala`

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Preset | Arranque de POS (medios de pago locales, ubicación por defecto) y, opcional, servicio en sala (mesas) |
| AC-2 | Plan | `pos`/`pos_dinein`/`cash_management` se activan por plan; sin ellas, nada del POS aparece |
| AC-3 | Cobro por caja y por sede | Límites `max_pos_locations` (sedes con POS activo) y `max_pos_devices` (cajas emparejadas), con precio por sede y por caja definidos en el editor de planes (config, no código) |
| AC-4 | Cumplimiento | El límite se valida al activar una sede para POS y al emparejar una caja; **nunca** bloquea una caja en plena operación. Si el plan baja, las cajas sobrantes no pueden abrir caja hasta desemparejar o ampliar el plan, con aviso en el admin |

### HU-428 — Emparejamiento de cajas y cajeros con PIN · E25

> Como dueño de la tienda, quiero emparejar cada caja desde el admin y que los cajeros entren con PIN, para operar sin conexión y poder revocar un equipo perdido.

**Estimación:** M (5 puntos) · **Módulo:** `pos_devices` + código de emparejamiento + credencial de dispositivo (hash) + `pos_operators` con PIN derivado · **Estado:** ✅ Hecho (v351) — código `MKP-…` de un solo uso (15 min), credencial con hash, cajeros con PIN PBKDF2, revocación con borrado remoto y exportación de pendientes

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Emparejar | El admin crea la caja (sede + nombre) y obtiene un código de un solo uso y corta vida; el equipo lo canjea y recibe una credencial propia; la plataforma guarda solo su hash. Respeta `max_pos_devices` (HU-427) |
| AC-2 | Revocar | Revocar desde el admin invalida la credencial; el equipo borra su réplica y lo ya sincronizado; los eventos pendientes se conservan cifrados y solo un supervisor puede exportarlos |
| AC-3 | Cajeros | Alta/baja de cajeros con rol cajero o supervisor; al equipo baja solo la derivación lenta del PIN; validación sin conexión; bloqueo tras N intentos |
| AC-4 | Supervisor | Descuentos sobre umbral, anulaciones, devoluciones y apertura del cajón sin venta exigen PIN de supervisor, también sin conexión, y quedan en el evento |
| AC-5 | Auditoría | Emparejamiento, revocación, cambios de cajeros y autorizaciones quedan en la auditoría (HU-146) |

### HU-429 — Clientes en la caja con custodia de datos personales · E25

> Como cajero, quiero buscar y crear clientes en la caja aun sin conexión, para facturar y fidelizar; y como tienda, quiero que esos datos estén protegidos y bajo control.

**Estimación:** L (8 puntos) · **Módulo:** réplica de clientes cifrada (AES-GCM, clave por caja envuelta por cajero con secreto no exportable del equipo) + índice ciego + ciclo de vida · **Estado:** ✅ Hecho (v351) — clientes cifrados AES-GCM + índice ciego HMAC; clave por dispositivo abierta solo en sesión de cajero (desviación documentada en ADR-015 §7.1); alta con consentimiento; consulta auditada

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Minimización | Solo clientes con **autorización de tratamiento de datos** vigente, de la **sede** (con compra en los últimos N meses o creados en la caja), y solo nombre, documento, correo o teléfono y saldos para mostrar. Nunca direcciones completas, historial, notas ni datos de pago |
| AC-2 | Cifrado en reposo | Cada registro cifrado con la clave de datos de la caja; sin sesión de cajero abierta no se puede descifrar; copiar la base local a otro equipo no sirve |
| AC-3 | Uso controlado | Búsqueda por documento o teléfono exactos (índice ciego); por nombre solo con sesión abierta; datos **enmascarados** en pantalla salvo al facturar; **sin exportación ni listados completos** |
| AC-4 | Alta sin conexión | El cliente nuevo queda cifrado en la cola junto con la constancia de su autorización; al sincronizar se deduplica por documento o correo |
| AC-5 | Ciclo de vida | Purga local por antigüedad; borrado remoto al revocar la caja; una solicitud de supresión (HU-151) lo elimina de **todas** las cajas en la siguiente sincronización; rotación de la clave al re-emparejar o a pedido |
| AC-6 | Trazabilidad | Cada consulta de un cliente queda como evento (cajero, caja, fecha) en la auditoría; alerta por volumen de consultas anómalo |
| AC-7 | Puesta en marcha | La guía de instalación recomienda perfil de navegador dedicado o modo quiosco y bloqueo de pantalla del sistema operativo |

### Retail (moda, calzado y almacenes) · E25 · v352

> Ajuste tras revisar el flujo de un almacén sin mesas: la venta base (HU-422) y la devolución (HU-423) sirven, pero faltan piezas propias del retail. Todas son agnósticas al nicho (ropa, calzado, ferretería, papelería…): las tallas y colores son atributos de la variante, no campos especiales.

### HU-480 — Cambio de producto en un solo paso · E25

> Como cajero de un almacén, quiero cambiar una prenda por otra (otra talla, color o producto) en una sola operación, para no hacer una devolución y una venta aparte y cobrar o devolver solo la diferencia.

**Estimación:** L (8 puntos) · **Módulo:** evento `exchange` (devolución parcial + venta nueva + liquidación de la diferencia) · **Estado:** ✅ Hecho (v352) — evento `exchange` (venta nueva con medio «crédito por cambio» + devolución aprobada con reposición de las unidades + reembolsos idempotentes); saldo en efectivo/datáfono con supervisor o saldo a favor; migración e17/111

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Origen | Desde el tiquete original (historial de la caja sin conexión, o búsqueda en línea de cualquier caja) se eligen las unidades que vuelven |
| AC-2 | Crédito | El crédito es el valor pagado por esas unidades (prorrateando el descuento global de la venta original) y nunca supera lo que queda por devolver del tiquete |
| AC-3 | Lo que se lleva | Se agregan los productos nuevos como en una venta normal (lector, búsqueda o selector de tallas), con las mismas reglas de descuento y supervisor |
| AC-4 | Diferencia a cobrar | Si lo nuevo vale más, se cobra solo la diferencia con cualquier medio de pago |
| AC-5 | Diferencia a favor | Si vale menos, el saldo se devuelve en efectivo o datáfono (con supervisor) o queda como **saldo a favor** del cliente |
| AC-6 | Registro | Queda una venta nueva del canal POS pagada en parte con «crédito por cambio», una devolución aprobada sobre el tiquete original con reembolso registrado (nota crédito si hay facturación electrónica) y el inventario de las unidades devueltas repuesto en la sede |
| AC-7 | Sin conexión e idempotencia | Funciona sin conexión; reenviar el evento no duplica la venta, la devolución, el reembolso ni la reposición |

### HU-481 — Selector de tallas y colores (matriz de variantes) · E25

> Como cajero, quiero elegir talla y color en una matriz con la disponibilidad de cada combinación, para no buscar entre decenas de tarjetas sueltas.

**Estimación:** M (5 puntos) · **Módulo:** catálogo agrupado por producto + matriz por atributos de la variante · **Estado:** ✅ Hecho (v352) — catálogo agrupado por producto, matriz por atributos (`variantMatrix`), disponible de la sede para productos con inventario por sede

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Catálogo agrupado | La cuadrícula muestra un producto por tarjeta (con rango de precio y disponibilidad total); el lector y la búsqueda por código siguen agregando la variante exacta |
| AC-2 | Matriz | Con dos atributos (p. ej. talla × color) se muestra una tabla; con uno, una fila de botones; cada celda indica disponible, agotado o inexistente |
| AC-3 | Agotados | Una combinación agotada se puede vender solo si el producto permite venta sin stock; si no, se ve deshabilitada |
| AC-4 | Disponibilidad por sede | Para productos con inventario por sede (E18) la disponibilidad es la de la sede de la caja |

### HU-482 — Disponibilidad en otras sedes · E25

> Como cajero, quiero ver si una talla agotada está en otra sede, para ofrecerla al cliente.

**Estimación:** S (3 puntos) · **Módulo:** consulta en línea de disponible por sede · **Estado:** ✅ Hecho (v352) — `GET /api/pos/stock` + «Ver en otras sedes» en la matriz

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Consulta | Desde la matriz, «Ver en otras sedes» muestra el disponible de esa variante por sede (requiere conexión; sin conexión lo indica) |
| AC-2 | Alcance | Solo variantes con inventario por sede; para las demás muestra el total de la tienda |

### HU-483 — Asesor de la venta · E25

> Como dueño de un almacén, quiero registrar qué asesor atendió cada venta aunque cobre otro cajero, para medir y comisionar.

**Estimación:** S (3 puntos) · **Módulo:** `orders.salesperson_id` + selector en la caja + reporte · **Estado:** ✅ Hecho (v352) — `orders.salesperson_id`, selector «Asesor» en la caja, tablero «Por asesor»

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Elegir asesor | En la venta se elige el asesor entre el personal de la sede (cajeros y supervisores); queda fijo para las siguientes ventas hasta cambiarlo o bloquear la caja |
| AC-2 | Registro | La venta guarda cajero y asesor por separado; sin asesor, el asesor es el cajero |
| AC-3 | Reporte | El tablero del POS muestra ventas por asesor en el periodo |

### HU-484 — Recibo de regalo · E25

> Como cajero, quiero imprimir un recibo sin precios para que el cliente lo regale y quien lo reciba pueda cambiarlo.

**Estimación:** XS (1 punto) · **Módulo:** variante del recibo · **Estado:** ✅ Hecho (v352) — botón «Recibo de regalo» al terminar la venta y desde Devoluciones

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Imprimir | Al terminar la venta o desde el historial se imprime un recibo con productos y cantidades, sin precios ni medios de pago, con el número de tiquete para el cambio |

### HU-485 — Saldo a favor y tarjetas de regalo al cobrar · E25

> Como cajero, quiero cobrar con el saldo a favor del cliente o con una tarjeta de regalo, para cerrar cambios y devoluciones que dejaron saldo y aceptar las tarjetas que vende la tienda.

**Estimación:** M (5 puntos) · **Módulo:** canje en línea con la RPC atómica `redeem_store_value` (HU-298) + medios `store_credit`/`gift_card` · **Estado:** ✅ Hecho (v355, migración e17/113)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Consulta | Con conexión, el cobro muestra el saldo a favor del cliente de la venta y el de una tarjeta por su código (vigencia, moneda) |
| AC-2 | Canje atómico | Se descuenta en el servidor con clave de intento: un reintento no vuelve a descontar y dos cajas no gastan el mismo saldo |
| AC-3 | Cancelación | Si se quita el medio o se cancela el cobro, el valor se devuelve (evento `value_void`, también sin conexión) |
| AC-4 | Verificación | La venta lleva la clave del canje; el servidor marca `value_mismatch` si lo declarado supera lo canjeado |
| AC-5 | Arqueo | Saldo y tarjeta no cuentan como dinero en el cierre de caja |
| AC-6 | Sin conexión | El panel indica que el canje requiere conexión; el resto del cobro sigue funcionando |

### HU-486 — Configuración de la caja desde el panel · E25

> Como dueño, quiero ajustar las reglas de mis cajas sin depender de un desarrollador.

**Estimación:** S (3 puntos) · **Módulo:** `pos_settings` por tenant + pestaña Punto de venta → Configuración · **Estado:** ✅ Hecho (v356, migración e17/114)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Reglas | Descuento máximo sin supervisor, bloqueo por inactividad, intentos de PIN y meses de clientes en la caja, con límites validados |
| AC-2 | Recibo y propinas | Encabezado (NIT, dirección…), pie y propinas sugeridas para servicio en sala |
| AC-3 | Alertas | Minutos sin sincronizar y horas de caja abierta que disparan alertas en el tablero |
| AC-4 | Propagación | Las cajas reciben la configuración en su próxima actualización de réplica; el cambio queda en auditoría |

### HU-487 — Reportes del punto de venta y separación por canal · E25

> Como dueño, quiero ver y exportar lo que vendió cada caja por medio de pago, y separar la tienda en línea del punto de venta en pedidos y reportes.

**Estimación:** M (5 puntos) · **Módulo:** `getPosReport` + `posReportToCsv` + filtros de canal · **Estado:** ✅ Hecho (v356)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Reporte | Rango de fechas: ventas, tiquetes, ticket promedio, devuelto; tabla por día × medio de pago (efectivo neto de cambio); por caja y por asesor |
| AC-2 | Exportar | CSV por día y medio de pago |
| AC-3 | Pedidos | Filtro «Tienda en línea» / «Punto de venta», distintivo POS con el tiquete y búsqueda por número de tiquete |
| AC-4 | Reportes de ventas | Selector de canal (todos, en línea, punto de venta) en Reportes y su CSV |

### HU-488 — Detalle de un arqueo · E25

> Como dueño o supervisor, quiero abrir un arqueo y ver qué lo compone, para explicar una diferencia.

**Estimación:** S (3 puntos) · **Módulo:** `getCashSessionDetail` + modal en Arqueos · **Estado:** ✅ Hecho (v356)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Resumen | Caja, quién abrió y cerró, base, ventas, esperado/contado/diferencia por medio y nota del cierre |
| AC-2 | Ventas | Cada venta con hora, tiquete (enlace al pedido), cajero, medios de pago con cambio, devoluciones y marcas de revisión |
| AC-3 | Movimientos | Entradas, salidas, abonos y anticipos con su medio, motivo y cajero |

### HU-489 — Conteo a ciegas, cierre con supervisor y cambio de turno · E25

> Como dueño, quiero que el cajero cuente sin ver lo esperado, que un supervisor avale el cierre y que cada turno tenga su propio arqueo.

**Estimación:** M (5 puntos) · **Módulo:** `pos_settings.blind_count` / `close_requires_supervisor` + cierre de turno en la caja · **Estado:** ✅ Hecho (v357, migración e17/115)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Conteo a ciegas | Con la opción activa, la caja no muestra el efectivo esperado; tras registrar el conteo muestra la diferencia por medio |
| AC-2 | Supervisor | Con la opción activa, cerrar o cambiar de turno pide el PIN de un supervisor y queda en el arqueo (`close_supervisor_id`) |
| AC-3 | Cambio de turno | Cierra el arqueo del turno y abre otro con la base que queda (sugerida: el efectivo contado); la caja se bloquea para que entre el siguiente cajero |

### HU-490 — Asesores sin acceso a la caja · E25

> Como dueño de un almacén, quiero registrar asesores que atienden pero no cobran, sin darles PIN.

**Estimación:** S (2 puntos) · **Módulo:** rol `seller` en `pos_operators` (sin PIN) · **Estado:** ✅ Hecho (v357)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Alta | En Cajeros se elige «Asesor (sin acceso a la caja)»; no pide PIN |
| AC-2 | Uso | Aparece en el selector «Asesor» de la venta y en el reporte por asesor; no aparece en la pantalla de PIN |

### HU-491 — Modificadores en la venta de la caja · E25

> Como cajero de un restaurante o cafetería, quiero elegir tamaño, adiciones o variaciones al agregar un producto.

**Estimación:** M (5 puntos) · **Módulo:** grupos de modificadores (HU-406) en la réplica + selección en la caja + inventario de la opción en el servidor · **Estado:** ✅ Hecho (v357)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Selección | Un producto con modificadores abre la selección (obligatorio, mínimo y máximo por grupo) y muestra el precio resultante |
| AC-2 | Venta | La línea lleva los modificadores con su ajuste de precio; líneas con los mismos modificadores se agrupan; el recibo y la comanda a cocina los muestran |
| AC-3 | Servidor | El ajuste se contrasta con la opción (marca `price_mismatch` si difiere) y el inventario de la opción (p. ej. «extra queso») se descuenta en la sede, idempotente por evento |

### HU-492 — Caja en varios idiomas · E25

> Como dueño con personal o clientes que no hablan español, quiero usar la caja y sus recibos en otro idioma.

**Estimación:** M (5 puntos) · **Módulo:** frases de la caja (`pos.en.ts`) sobre `@merkiai/i18n` + idioma por equipo · **Estado:** ✅ Hecho (v358)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Idioma | La caja usa el idioma por defecto de la tienda (mercado) o el que se elija en Ajustes para ese equipo; cambiarlo recarga sin perder la venta en curso |
| AC-2 | Cobertura | Toda la interfaz (venta, caja, devoluciones, clientes, sala, cocina, ajustes), los recibos (normal, de regalo, cierre, abonos) y los mensajes; fechas y montos en el formato del idioma |
| AC-3 | Calidad | `i18n:check` cubre `apps/pos` y exige la traducción de cada frase; las frases de la caja tienen prioridad sobre las del panel cuando el mismo texto significa otra cosa |

### HU-493 — Desemparejar una caja · E25

> Como dueño o supervisor, quiero liberar un equipo de su caja para emparejarlo con otra caja o usar esa caja en otro equipo, sin perder la caja ni su numeración.

**Estimación:** S (3 puntos) · **Módulo:** estado «Sin emparejar» en `pos_devices` + acción en la caja (Ajustes) y en el panel (Cajas) · **Estado:** ✅ Hecho (v359)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Desde el equipo | En Ajustes → «Desemparejar este equipo», con PIN de supervisor: si la caja está cerrada y todo sincronizado, el equipo borra sus datos y vuelve a «Emparejar esta caja». Con turno abierto o pendientes, se bloquea con el motivo |
| AC-2 | Desde el panel | En Cajas → «Desemparejar» (equipo dañado o ausente): queda «Sin emparejar»; con turno abierto o pendientes pide confirmar y fuerza. El equipo anterior, al conectarse, borra sus datos (como en la revocación) |
| AC-3 | Se conserva | La caja mantiene nombre, sede, prefijo y periféricos; se empareja de nuevo con un código nuevo y la numeración de tiquetes **continúa** (no se repiten). Revocar queda solo para equipos perdidos o comprometidos |
| AC-4 | Control | Para emitir un código, una caja activa debe desemparejarse antes (no hay dos equipos con la misma caja). Todo queda en Auditoría (`pos.device_unpair`, con supervisor o usuario y si fue forzado) |

### HU-494 — Endurecer el emparejamiento de cajas · E25

> Como dueño, quiero que nadie pueda emparejar una caja de mi tienda adivinando códigos, aunque la URL de la caja sea la misma para todas las tiendas.

**Estimación:** S (3 puntos) · **Módulo:** `POST /api/pos/pair` + límites + estado de la caja · **Estado:** ✅ Hecho (v360) — tope por tienda 30/15 min desde cualquier IP con alerta y auditoría `pos.pairing_locked`, falla cerrada, aprobación opcional (`pos_settings.approve_new_devices`, estado `awaiting_approval`, e17/116)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Tope por tienda | Además del límite por IP (10/10 min), un tope de intentos fallidos por tienda (p. ej. 30/15 min, cualquier IP) bloquea el emparejamiento de esa tienda un tiempo y muestra una alerta en el tablero del POS |
| AC-2 | Falla cerrada | Si el contador de intentos no responde, el emparejamiento se rechaza (hoy deja pasar) |
| AC-3 | Aprobación (opcional) | Con «Aprobar cajas nuevas» activo en Configuración del POS, la caja recién emparejada queda pendiente de aprobación y no recibe catálogo ni vende hasta que el dueño la aprueba en Cajas |
| AC-4 | Sin pistas | La pantalla y los errores no revelan el formato del código ni el motivo del rechazo (✅ v359); el motivo queda en el log del servidor |

### HU-495 — Editar cajeros: rol y sedes · E25

> Como dueño, quiero cambiar el rol de un cajero y limitar en qué sedes puede entrar, sin tener que borrarlo y crearlo de nuevo.

**Estimación:** S (2 puntos) · **Módulo:** Punto de venta → Cajeros (la API y la columna `location_ids` ya existen) · **Estado:** ✅ Hecho (v360) — «Editar» en Cajeros (nombre, rol, sedes); la réplica ya filtra por sede

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Rol | Se cambia Cajero ↔ Supervisor ↔ Asesor; pasar a Asesor quita el PIN y pasar de Asesor a otro rol lo exige |
| AC-2 | Sedes | Se eligen las sedes del cajero (vacío = todas); la caja solo lo muestra en la pantalla de ingreso si su sede está incluida |
| AC-3 | Nombre | Se puede corregir el nombre; todo cambio queda en Auditoría y llega a las cajas en la siguiente sincronización |

### HU-496 — Apartados sin inventario por sede · E25 (toca E27)

> Como tienda que no lleva inventario por sede, quiero apartar productos con anticipo desde la caja igual que una tienda con inventario por sede.

**Estimación:** S (3 puntos) · **Módulo:** `handleLayaway` (reserva sobre el stock de la variante cuando no hay `stock_item` por sede) · **Estado:** ✅ Hecho (v360) — reserva idempotente por línea (`receivable_lines.variant_reserved`, e17/117); sin existencias la caja rechaza el apartado

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Reserva | Al apartar, la cantidad se reserva sobre el disponible de la variante y deja de venderse en tienda y en línea |
| AC-2 | Cierre | Al completar el pago se entrega (descuenta); al cancelar o vencer, la reserva se libera |
| AC-3 | Consistencia | Mismo comportamiento y reportes que con inventario por sede (HU-454); idempotente por evento |

### HU-497 — Imágenes de producto en la caja · E25

> Como cajero de un café o restaurante, quiero ver la foto de cada producto para encontrarlo rápido, sin que la caja se vuelva lenta.

**Estimación:** S (3 puntos) · **Módulo:** miniaturas en el admin + catálogo de la caja · **Estado:** ✅ Hecho (v362)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Miniatura | Al subir una imagen (producto o biblioteca), el navegador del admin genera una miniatura 160×160 WebP (~5–10 KB) que se guarda junto al original (`<archivo>.thumb.webp`, caché de un año). Sin dependencias en el servidor |
| AC-2 | Anteriores | Punto de venta → Configuración → «Generar miniaturas faltantes» crea las de las imágenes ya subidas (consulta cuáles faltan y las genera una por una) |
| AC-3 | Caja | Ajustes → «Mostrar imágenes de los productos», por equipo (por defecto sí con sala, no en retail). Sin miniatura o sin red se muestran iniciales con color estable; nunca bloquea la venta |

### HU-498 — Caja responsiva (teléfono, tablet y escritorio) · E25

> Como dueño, quiero poder vender desde un teléfono o una tablet sin perder acceso al carrito ni al cobro.

**Estimación:** S (2 puntos) · **Módulo:** estilos y vistas de Vender y Mesas · **Estado:** ✅ Hecho (v362)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Teléfono (≤ 720 px) | El catálogo ocupa la pantalla con una barra fija «Ver carrito (n) · total»; el carrito (o la cuenta de la mesa) se abre como vista aparte con «← Seguir vendiendo» y el botón Cobrar siempre visible |
| AC-2 | Tablet y escritorio | Catálogo y carrito lado a lado desde 721 px (tablet vertical incluida) |
| AC-3 | Altura real | La caja usa la altura visible del dispositivo (`dvh`), sin cortes por la barra del navegador móvil |

### HU-499 — Promociones automáticas y cupones en la caja · E25 (usa E10)

> Como cajero, quiero que la caja aplique sola las promociones vigentes de la tienda y acepte cupones, para que el cliente reciba el mismo beneficio que en la tienda en línea.

**Estimación:** M (5 puntos) · **Módulo:** réplica de promociones, carrito de la caja (Vender y Mesas), venta en el servidor · **Estado:** ✅ Hecho (v363) · migración `e17/120`

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Promociones automáticas | Las promociones vigentes (% al carrito, monto fijo, % por categoría, lleva N paga M) viajan en la réplica y se calculan en el equipo con el mismo motor de la tienda; funcionan sin conexión. El carrito muestra cada promoción aplicada |
| AC-2 | Cupón | «Cupón» en el carrito valida el código en línea (vigencia, mínimo, usos). Sin conexión se informa que no se puede validar. Se puede quitar |
| AC-3 | Servidor | Al sincronizar la venta, el servidor recalcula promociones y cupón; si difieren de lo enviado, la venta se registra tal como se cobró y se marca para revisión. El uso del cupón se cuenta una sola vez por venta |
| AC-4 | Recibo y reportes | El recibo y el detalle de la venta muestran promociones y cupón por separado del descuento manual |

### HU-500 — Puntos de fidelización en la caja · E25 (usa HU de puntos E10)

> Como cliente registrado, quiero acumular y redimir mis puntos también cuando compro en la tienda física.

**Estimación:** M (5 puntos) · **Módulo:** réplica (programa de puntos), cobro, venta y devoluciones en el servidor · **Estado:** ✅ Hecho (v363) · migración `e17/120`

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Ver saldo | Al asignar un cliente en la caja se ve su saldo de puntos (consultado en línea; si no hay red, el último conocido) |
| AC-2 | Acumular | Las ventas de la caja con cliente asignado acumulan puntos con la misma regla del programa (monto pagado / gasto por punto), una sola vez por venta, al sincronizar |
| AC-3 | Redimir | En el cobro, «Canjear N puntos» (en línea; mínimo y saldo validados) convierte los puntos necesarios en saldo a favor y lo aplica a la venta como medio «Saldo a favor». Si sobra, queda como saldo del cliente; si se cancela el cobro, el saldo vuelve al cliente (no se reconvierte en puntos). Sin conexión no se ofrece |
| AC-4 | Devolución | Al devolver una venta de la caja se revierten los puntos ganados proporcionalmente |

### HU-501 — Entregar en caja pedidos web (compra en línea, recoge en tienda) · E25

> Como cajero, quiero buscar un pedido web por número o cliente y marcarlo como entregado, cobrando el saldo si quedó pendiente.

**Estimación:** M (5 puntos) · **Módulo:** pestaña «Pedidos web» de la caja + evento `pickup_deliver` · **Estado:** ✅ Hecho (v364)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Lista | La caja ve los pedidos web con retiro en SU sede, no entregados ni cancelados; busca por número o nombre. Muestra productos, total, si está pagado y solo los 4 últimos dígitos del teléfono (sin dirección ni correo). En línea |
| AC-2 | Entregar | Confirmando la verificación de identidad, el pedido pasa a «Retirado», queda en auditoría y el cliente recibe el correo «Pedido retirado». Evento idempotente (sirve sin conexión después de consultar) |
| AC-3 | Cobro | Si no estaba pagado, se cobra el total (efectivo, datáfono o transferencia), entra al arqueo por su medio, el pago queda aprobado y el inventario sale en ese momento |
| AC-4 | Otra sede | Un pedido de otra sede no se puede entregar desde esta caja |

### HU-502 — Devolver en tienda compras en línea · E25

> Como cliente, quiero devolver en la tienda física un producto comprado en línea.

**Estimación:** M (5 puntos) · **Módulo:** caja → Devoluciones → «Compra en línea» · evento `web_return` · **Estado:** ✅ Hecho (v366)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Buscar | Con conexión, la caja busca el pedido por su número: ve cliente, productos, total, envío y lo ya devuelto (sin dirección ni correo). No se pueden devolver ventas de caja (van por tiquete), pedidos cancelados, sin pago aprobado, ya reembolsados o sin saldo |
| AC-2 | Valor | Se eligen las unidades; el valor es lo pagado por ellas prorrateando el descuento del pedido, **sin el envío**, y nunca supera lo que queda por reembolsar. El servidor lo recalcula y rechaza si no coincide |
| AC-3 | Reembolso | **Medio original** (la pasarela del pedido, si es la activa y reembolsa por API; se ejecuta al sincronizar), **saldo a favor** (con cliente registrado y en la moneda de la tienda) o **efectivo** (solo si no hay reembolso por pasarela; sale del arqueo y abre el cajón). Siempre con supervisor |
| AC-4 | Inventario | Las unidades reingresan al inventario de **la sede de la caja** (libro por sede; las variantes sin inventario por sede suman al stock general) |
| AC-5 | Trazas | Devolución aprobada en el pedido, reembolso con nota «Devolución en tienda · POS», reverso proporcional de puntos y auditoría `order.returned_in_store`. Idempotente por evento (un reintento no repone dos veces) |

### HU-503 — Pedir a otra sede (pasillo infinito) · E25 (toca E18)

> Como cajero, quiero vender un producto agotado en mi sede y que se despache desde otra sede o bodega.

**Estimación:** M (5 puntos) · **Módulo:** caja → Vender → «📦 Pedir a otra sede» · `SalePayload.aisle` · **Estado:** ✅ Hecho (v368) · sin migración

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Ofrecer | Si el carrito supera lo disponible en la sede, aparece «Pedir a otra sede» (requiere cliente). Con conexión se listan las sedes que tienen todo el carrito (primero las que cubren, luego por existencias) |
| AC-2 | Recibir | Retiro en esta tienda o envío a domicilio (dirección, ciudad y teléfono). El carrito muestra la sede que despacha |
| AC-3 | Cobro | Se cobra aquí como una venta normal (arqueo, recibo, puntos, comisión del asesor); no se permite a crédito. El recibo indica que es un pedido a otra sede |
| AC-4 | Servidor | Revalida cliente, sede activa y existencias en la sede origen; el pedido queda «En preparación» con la sede origen como despacho (el inventario sale de allí), retiro en la sede de la caja o dirección de envío; aviso al cliente por correo y auditoría `pos.aisle_order` |
| AC-5 | Entrega | Si es retiro, aparece en «Pedidos web» de la sede de la caja y se entrega sin volver a cobrar; si es envío, se despacha desde el panel como cualquier pedido (guía desde la sede origen) |

### HU-504 — Historial del cliente en la caja · E25

> Como asesor, quiero ver las compras recientes, tallas y preferencias del cliente para atenderlo mejor (con custodia de datos).

**Estimación:** S (3 puntos) · **Módulo:** Clientes y carrito (🕘) · **Estado:** ✅ Hecho (v364)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Historial | En la ficha del cliente y con el botón 🕘 del carrito: últimas 10 compras pagadas (tienda y en línea) con productos y talla/variante, número de compras, total, última compra, lo que más compra, puntos y saldo a favor. En línea; nada se guarda en el equipo |
| AC-2 | Custodia | La consulta de la ficha sigue registrándose (HU-429) |

### HU-505 — Cobro con QR (Bre-B, Nequi, Daviplata) · E25

> Como cajero, quiero mostrar un QR de pago y que la venta se confirme sola al recibir el pago.

**Estimación:** M (5 puntos) · **Módulo:** Punto de venta → Configuración → Cobro con QR · caja → Cobrar · migración `e17/125_pos_qr_payment` · **Estado:** 🟡 Parcial (v370) — confirmación manual; la automática espera el proveedor

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Configurar | El comercio pega el contenido del QR con el que ya cobra (llave Bre-B, enlace de pago o el texto del QR de su banco o billetera), el nombre que ve el cliente e instrucciones |
| AC-2 | Cobrar | «Cobrar $X con QR …»: la caja dibuja el QR (generador propio, verificado con un lector independiente) con el monto, también en la pantalla del cliente; funciona sin conexión |
| AC-3 | Confirmar | El cajero confirma al ver el pago y anota la referencia (mín. 4 caracteres): queda como «Transferencia» con referencia `QR <nombre> · <ref>` en el arqueo |
| AC-4 | Pendiente | Confirmación automática (QR dinámico con monto + aviso del pago) al conectar un proveedor con API Bre-B o de la billetera; se agrega como adaptador sin cambiar la caja |

### HU-506 — Datáfono integrado · E25

> Como cajero, quiero enviar el monto al datáfono y recibir la aprobación sin digitarla.

**Estimación:** L (8 puntos) · **Módulo:** Punto de venta → Cajas → Periféricos («Datáfono») · caja → Cobrar · protocolo `docs/POS-AGENTE-LOCAL.md` · **Estado:** ✅ Hecho (v370) — falta el agente de la marca elegida

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Configurar | Por caja: sin integrar (se digita la aprobación, como hoy) o «integrado por el agente local» con su dirección `localhost` |
| AC-2 | Cobrar | «Cobrar $X en el datáfono» envía el monto al agente; espera la respuesta (consulta cada 2 s hasta 120 s) y se puede cancelar |
| AC-3 | Resultado | Aprobado → pago «Tarjeta (datáfono)» con referencia `Marca *1234 Aut 123456`; rechazado o error → mensaje y se puede reintentar u otro medio. Reintentos idempotentes por referencia del intento |
| AC-4 | PCI | La caja nunca recibe el número de tarjeta: solo autorización, marca y últimos 4 dígitos (si llegan más dígitos se descartan) |
| AC-5 | Probar | `scripts/pos-terminal-mock.mjs` simula un datáfono (aprueba pares, rechaza impares, «en curso» los grandes) |

### HU-507 — Recibo digital por WhatsApp o correo · E25

> Como cliente, quiero recibir el recibo en mi teléfono o correo en lugar de papel.

**Estimación:** S (3 puntos) · **Módulo:** ventana «Venta registrada» · plantilla `pos.receipt` · **Estado:** ✅ Hecho (v364)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Correo | Campo de correo (precargado con el del cliente) y «Enviar por correo»: el servidor envía la plantilla editable «Recibo de compra en tienda» y lo registra en el log de correos. Máx. 60 envíos por hora por caja |
| AC-2 | WhatsApp | Campo de celular (precargado) y «Enviar por WhatsApp»: abre WhatsApp con el recibo; con 10 dígitos en tienda COP antepone 57. No usa proveedor ni guarda nada |

### HU-508 — Recepción de mercancía y conteos desde la caja · E25 (toca E18)

> Como encargado de sede, quiero registrar llegadas de mercancía y conteos cíclicos con el lector de la caja.

**Estimación:** M (5 puntos) · **Módulo:** caja → pestaña «Inventario» · eventos `stock_receive` y `stock_count` · **Estado:** ✅ Hecho (v366)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Escanear | Mismo buscador, lector (teclado o cámara) y catálogo que Vender; cada lectura suma 1 y la cantidad se puede editar. Máx. 300 productos por registro |
| AC-2 | Recibir | «Recibir mercancía» con proveedor o factura opcional y supervisor: entrada `purchase` al libro **en la sede de la caja** (idempotente por evento e ítem); variantes sin inventario por sede suman al stock general; las de receta «al vender» no se reciben como terminado. Funciona sin conexión (evento en cola) |
| AC-3 | Contar | «Conteo cíclico»: con conexión se revisan las diferencias contra lo esperado en la sede; al registrar (con supervisor) el servidor recalcula con el saldo de ese momento y anexa un ajuste `adjustment` por la diferencia. Las variantes sin inventario por sede se informan y no se ajustan |
| AC-4 | Trazas | Movimientos con referencia `pos_receipt` / `pos_count` (visibles en el kardex) y auditoría `pos.stock_receive` / `pos.stock_count` con supervisor, diferencias y omitidos |

### HU-509 — Etiquetas con código de barras · E25

> Como encargado, quiero imprimir etiquetas de precio con código de barras para los productos que no lo traen.

**Estimación:** S (3 puntos) · **Módulo:** admin Punto de venta → Etiquetas · Code 128 puro · **Estado:** ✅ Hecho (v364)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Elegir | Buscar por nombre o SKU, agregar variantes y fijar copias (hasta 500 c/u) |
| AC-2 | Imprimir | Tamaños 50×25, 40×30 y 60×40 mm, con o sin precio; nombre, variante, precio, código de barras Code 128 del SKU y el SKU legible. Se imprime desde el navegador |
| AC-3 | Sin SKU | Las variantes sin SKU (o con caracteres no imprimibles) no se pueden agregar y se avisa |

### HU-510 — Venta por peso o granel · E25

> Como cajero de mercado, quiero vender por kilo o gramo, leyendo la báscula o etiquetas con peso embebido.

**Estimación:** M (5 puntos) · **Módulo:** ficha del producto · Punto de venta → Configuración y Cajas · caja → Vender · migración `e17/122_pos_weight_sale` · **Estado:** ✅ Hecho (v367)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Producto | En la variante: «Se vende por peso en la caja», precio por kg, g o lb y PLU de báscula (1–6 dígitos, único por tienda) |
| AC-2 | Pesar | Al tocar el producto la caja pide el peso (3 decimales) o lo lee de la báscula por puerto serie/USB (Web Serial; velocidad y comando por caja en Punto de venta → Cajas). Cada pesada es una línea con su peso y su importe |
| AC-3 | Etiquetas | Con «Leer etiquetas de báscula» activo, un EAN-13 con prefijo (2 o 20–29) + PLU + peso o precio + dígito de control se reconoce al escanearlo y agrega el producto con su peso (o el peso que corresponde al precio) |
| AC-4 | Inventario | El libro por sede descuenta el peso exacto; el stock general (entero) se descuenta redondeado hacia arriba y su reverso repone lo mismo. Recepción y conteos aceptan pesos |
| AC-5 | Compatibilidad | Sin la migración 122 la caja y el panel funcionan igual que antes (los campos nuevos no se envían) |

### HU-511 — Seriales, lotes y vencimientos en la venta · E25 (toca E18)

> Como cajero, quiero registrar el serial o lote vendido para garantías y trazabilidad.

**Estimación:** L (8 puntos) · **Módulo:** ficha del producto («Trazabilidad en la caja») · caja → Vender e Inventario · Punto de venta → Trazabilidad · migración `e17/124_pos_traceability` · **Estado:** ✅ Hecho (v369)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Producto | Cada variante puede pedir **serial por unidad** o **lote y vencimiento** al venderse |
| AC-2 | Vender | Al agregar el producto la caja pide escanear un serial por unidad (sin repetidos) o el lote, el vencimiento (opcional) y la cantidad; un lote vencido no se puede vender y avisa si vence en ≤ 30 días. El serial o lote sale en el recibo y en el pedido |
| AC-3 | Servidor | Guarda qué serial/lote salió en cada pedido, marca el serial como vendido y, como la venta ya ocurrió (puede ser sin conexión), en vez de rechazar marca la venta con `trace_missing`, `serial_reused` o `lot_expired` para revisión |
| AC-4 | Recibir y devolver | En «Recibir mercancía» se registran lote/vencimiento o seriales por sede; al devolver, los seriales vuelven al inventario de la sede |
| AC-5 | Consultar | Punto de venta → Trazabilidad: buscar un serial o lote (pedido, cliente, fecha, estado y sede) para garantías o retiros, y lista de lotes vencidos o por vencer (7–90 días) |
| AC-6 | Compatibilidad | Sin la migración 124 la caja y el panel funcionan igual (los productos no piden serial ni lote) |

### HU-512 — Metas y comisiones por asesor · E25

> Como dueño, quiero fijar metas por asesor y ver su avance y comisión desde las ventas atribuidas.

**Estimación:** M (5 puntos) · **Módulo:** Punto de venta → Metas y comisiones · caja → Caja («Mi meta del mes») · migración `e17/123_pos_goals` · **Estado:** ✅ Hecho (v367)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Meta | Por asesor y mes: monto objetivo, % de comisión y % de bono al cumplir. Se puede copiar del mes anterior y quitar; queda en auditoría |
| AC-2 | Avance | Ventas netas = ventas de la caja atribuidas al asesor en el mes (sin propinas ni devoluciones), tiquetes, % de avance y si cumplió. Lista también a los asesores con ventas y sin meta |
| AC-3 | Comisión | Comisión = % sobre las ventas netas; bono = % adicional sobre las mismas ventas solo si cumple la meta; total a pagar por asesor y del equipo; exportable en CSV |
| AC-4 | En la caja | En Caja, el asesor con sesión ve su barra de avance, lo que le falta y la comisión estimada (en línea) |

### HU-513 — Pantalla para el cliente · E25

> Como cliente, quiero ver en una segunda pantalla lo que se registra y el total a pagar.

**Estimación:** S (3 puntos) · **Módulo:** caja → Ajustes → «Abrir pantalla del cliente» · ruta `/display` · **Estado:** ✅ Hecho (v367)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Abrir | Se abre en una ventana del mismo equipo para llevarla al segundo monitor; funciona sin conexión (canal local del navegador, sin servidor) |
| AC-2 | Carrito | Muestra cada línea (cantidad × producto, importe), subtotal, promociones, cupón y descuento por separado, crédito de un cambio y el total a pagar; letra grande |
| AC-3 | Fin | Al cobrar muestra «¡Gracias por tu compra!», el total, el vuelto y los puntos ganados; a los 10 s vuelve a la bienvenida |
| AC-4 | Privacidad | No muestra datos del cliente ni del cajero |

> **Apartados y abonos en la caja:** siguen en **HU-457** (E27), que ahora tiene la superficie del POS disponible.

---

*Detalle formal de las épicas **E24** (HU-400…410) y **E25** (HU-420…429). No crea
código ni migraciones: fija alcance, abstracción, criterios de aceptación y la
reconciliación con E18. Las claves de feature son **nombres abstractos de
capacidad**; su alta en el catálogo de entitlements se define al priorizar. Sin
marcas ni clientes: cualquier caso de uso es una **instancia de datos** sobre estas
primitivas.*

---

### HU-521 — Línea gráfica de la caja alineada con el panel y la consola · E25 (toca ADR-003)

> Como comercio, quiero que la caja se vea como el resto de Merkiai (panel y consola), ordenada y profesional, sin perder lo que necesita un punto de venta: botones grandes, alto contraste y rapidez.

**Estado:** ✅ Hecho (v376)

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Misma marca | ✅ Tokens idénticos al panel (`--brand-*`, `--ui-*`): superficies claras, barra oscura slate-900, acento índigo, Cormorant Garamond + DM Sans (`next/font`, funciona sin conexión), radios 10/16 y sombras suaves |
| AC-2 | Navegación ordenada | ✅ Barra superior con marca de la tienda, sede/caja, estados en chips, cajero con avatar y bloqueo; secciones con iconos (columna lateral en pantallas ≥ 1180 px, pestañas en tablet/teléfono) |
| AC-3 | Vender | ✅ Buscador con icono, tarjetas de producto con sombra y foco, carrito con encabezado «Venta actual» + contador, cantidades en control segmentado, total destacado y avisos (cambio, pedido a otra sede) en franja informativa |
| AC-4 | Acceso | ✅ Emparejar, PIN, caja pendiente y revocada con la composición del inicio de sesión del panel (franja de marca + tarjeta); cajeros como tarjetas con iniciales |
| AC-5 | Consistencia | ✅ Iconos de trazo de `@merkiai/ui` (copia local `components/icon.tsx`) en lugar de emojis; modales con encabezado y cierre uniformes; notificaciones (toast) de marca; páginas con ancho y márgenes comunes (`.page`); KDS y pantalla del cliente con la misma marca |

### HU-522 — Atribución confiable de la venta al asesor · E25 (cierra huecos de HU-483/512)

> Como dueño que paga comisiones, quiero que cada venta quede a nombre de quien la atendió y poder corregirla con registro, para liquidar sin discusiones.

**Estado:** ✅ Hecho (v377) · migración `e17/130_pos_salesperson_goals`

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Asesor obligatorio | ✅ Configuración del punto de venta → «Exigir asesor en cada venta»: la caja no cobra hasta elegirlo (puede ser quien cobra, elegido explícitamente); el selector se marca y el botón Cobrar avisa. Con un solo usuario en la sede no se exige |
| AC-2 | Caja desactualizada | ✅ Si llega una venta sin asesor y la tienda lo exige, el servidor la acepta (nunca se pierde una venta sin conexión) y la marca `no_salesperson`; el tablero del POS la muestra como alerta |
| AC-3 | Recibo | ✅ El recibo imprime «Asesor: …» cuando atendió alguien distinto de quien cobra |
| AC-4 | Corrección auditada | ✅ En el detalle del arqueo cada venta muestra su asesor y «Cambiar»: nuevo asesor + motivo obligatorio; solo ventas del mes actual o del anterior; queda en Auditoría (anterior → nuevo, motivo) y quita la marca `no_salesperson` |
| AC-5 | Cambio de turno | ✅ Al cerrar la caja se borra el asesor elegido; el siguiente turno empieza sin arrastrarlo |

### HU-523 — Metas por sede · E25

> Como dueño de varias sedes, quiero una meta mensual por sede y ver si las metas de los asesores la cubren.

**Estado:** ✅ Hecho (v377) · migración `e17/130_pos_salesperson_goals`

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Meta | ✅ Punto de venta → Metas y comisiones → «Metas por sede»: meta mensual por sede (crear, actualizar, quitar; auditado) |
| AC-2 | Avance | ✅ Ventas netas de las cajas de la sede (total − propina − reembolsado, por la sede de la caja que vendió), tiquetes, % de avance y si cumplió; total del mes |
| AC-3 | Cuadre | ✅ Suma de las metas de los asesores asignados solo a esa sede y «Sin repartir» (meta de la sede − metas de asesores; se resalta si los asesores suman más). Los asesores de varias sedes o de todas se informan aparte |

### HU-524 — Supervisor de sede en el panel · E25

> Como dueño de varias sedes, quiero que el líder de cada sede fije las metas y corrija el asesor de las ventas de su sede, sin darle permisos de administrador.

**Estado:** ✅ Hecho (v378) · migración `e17/131_pos_panel_supervisors`

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Asignar | ✅ Punto de venta → Metas y comisiones → «Supervisores de sede» (solo Admin): correo del usuario del panel + sedes. Alta, edición y baja auditadas |
| AC-2 | Metas | ✅ El supervisor edita metas de los asesores cuyas sedes están todas dentro de las suyas (los asesores «de todas las sedes» quedan para el Admin) y la meta de sus sedes. Copiar el mes anterior sigue siendo solo del Admin |
| AC-3 | Asesor de la venta | ✅ Corrige el asesor solo en ventas de cajas de sus sedes y solo hacia asesores que trabajan en esa sede (mismas reglas de motivo y plazo de la HU-522) |
| AC-4 | Servidor | ✅ El alcance se valida en la API (no solo en la pantalla): fuera de su sede responde 403. El usuario necesita además acceso a Pedidos para ver el punto de venta |

### HU-525 — Color de la tienda en la caja · E25

> Como comercio, quiero que la caja use el color de mi marca, igual que el panel.

**Estado:** ✅ Hecho (v378) · sin migración

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Color | ✅ La réplica de la caja recibe el acento del panel (Configuración → Apariencia) y lo aplica a botones, pestañas y resaltados |
| AC-2 | Legibilidad | ✅ El texto sobre el acento pasa a oscuro cuando el color es claro (contraste WCAG); un color inválido deja el índigo por defecto |

### HU-526 — Resumen de metas por correo · E25

> Como dueño, quiero que cada asesor reciba su avance y cada supervisor de sede el de sus sedes, sin tener que entrar al panel.

**Estado:** ✅ Hecho (v379) · migración `e17/132_pos_goals_digest`

| # | Escenario | Resultado esperado |
|---|-----------|-------------------|
| AC-1 | Activar | ✅ Punto de venta → Configuración → «Enviar resumen de metas por correo» (apagado por defecto) |
| AC-2 | Correo del asesor | ✅ Cajeros → Editar → «Correo (opcional)». Solo lo ve quien administra y no viaja a las cajas |
| AC-3 | Cuándo | ✅ Barrido diario de la consola: cada lunes el avance del mes; la primera corrida del mes, el cierre del anterior. Se marca la fecha para no repetir; si la tienda no tiene correo configurado, no marca y reintenta |
| AC-4 | Contenido | ✅ Asesor: ventas netas vs. meta, %, lo que falta y comisión (con bono). Supervisor de sede (HU-524): sus sedes y los asesores en su alcance, ordenados por avance |
| AC-5 | Enviar ahora | ✅ Metas y comisiones → «Enviar resumen por correo» para el mes elegido (solo Admin; auditado; no cambia la fecha del envío automático) |


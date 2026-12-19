# Detalle · E26 — Infraestructura multi-celda, agnosticismo de proveedor y dominios a escala

> **Épica:** **E26 · Infraestructura multi-celda** (HU-430…437). Todo 🔲 (roadmap).
> **Diseño:** **ADR-008** (celdas + agnosticismo + dominios a escala + cómputo/cacheo) y **ADR-007** (vault). **Construye sobre:** E17 (HU-200 aislamiento, HU-360–364 infra/vault, HU-201 identidad).
>
> **Contexto.** El cómputo (admin+web) es multi-tenant por host y se comparte; lo que se
> aprovisiona por **celda** es datos + storage. Una celda aloja `N` tenants con RLS;
> **dedicado = celda de 1**. Agnóstico en 4 ejes: cómputo, datos (Supabase/Neon), storage
> (Supabase/R2/S3), identidad (Stack). Dominios de clientes a escala con Cloudflare for SaaS.
> Secretos de cada celda en **kms-vault** (ADR-007).

---

## HU-430 — Registro de celdas + colocación por capacidad · E26

> Como operador, quiero un registro de **celdas** (cómputo+datos+storage) con su capacidad y
> conteo, y que el alta de un tenant lo **coloque** en una celda con cupo, para empaquetar
> muchos tenants por celda y abrir una nueva cuando se llene.

**Módulo:** generaliza `tenant_infra_config` (1:1 por tenant) → **`infra_cells`** (muchos
tenants → una celda); `tenants.db_ref` → celda; gestor de colocación + conteo; consola.
**Depende de:** HU-361/362 (config+vault). · **Estado:** 🔲

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Modelo | `infra_cells` (proveedor, endpoint, capacidad, conteo, estado, región, refs a secretos) + `tenants.db_ref → celda` |
| AC-2 | Colocación | Al alta, se asigna una celda `active` con `tenant_count < capacity_limit` (región/plan compatibles); si no hay, se exige/provisiona una nueva |
| AC-3 | Dedicado = celda de 1 | Un cliente grande se coloca en una celda con `capacity_limit = 1`; unifica el caso dedicado |
| AC-4 | Factory sin cambios | El connection factory resuelve por `db_ref` (= celda); consumidores intactos, fail-closed |

## HU-431 — HostingPort + Cloudflare for SaaS (dominios/TLS a escala) · E26

> Como plataforma, quiero registrar y certificar los **dominios propios** de los clientes a
> escala sin topar el límite de dominios por proyecto de cómputo, para que la mayoría de
> tiendas use su dominio.

**Módulo:** `HostingPort` (alta/verificación/baja de hostname) + adaptador **Cloudflare for
SaaS** (custom hostnames + TLS); reemplaza/extiende `HOSTING_*`; token en vault. **Estado:** 🟡 en código (v263): `CloudflareSaasHostingProvider` (alta apex+www como custom hostnames con validación **TXT** de propiedad y certificado → certificado listo antes del cambio de DNS; estado abstracto `awaiting_dns/certificate/active/error` + registros TXT/CNAME para el comerciante; duplicado en nuestra zona = idempotente, en otra = `conflict`; baja de apex y www), selección por `HOSTING_PROVIDER=cloudflare` (Vercel sigue por defecto → sin cambios hasta activarlo), **token en kms-vault** cargado desde la consola (ref en `platform_settings`, migración `platform/15`). API verificada en la doc de Cloudflare for SaaS. **Pendiente:** activar en un ambiente (zona + fallback origin + CNAME target en Cloudflare) y probar con un dominio real; AC-2 se cumple al mover el origen (HU-435).

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Alta de dominio | La consola da de alta el dominio del tenant como custom hostname en Cloudflare; TLS automático |
| AC-2 | Desacople | El dominio enruta al origen compartido; cambiar el cómputo no re-registra dominios |
| AC-3 | Subdominios | El wildcard `*.merkiai.com` sigue para trial/landing (sin consumir hostnames) |
| AC-4 | Secreto | El token de Cloudflare se custodia en kms-vault (no en env plano) |

## HU-432 — StoragePort + S3/R2 + medición de uso · E26

> Como plataforma, quiero un almacenamiento de objetos **agnóstico** (Supabase Storage / R2 /
> S3) por celda, y **medir el uso por tenant**, para desacoplar storage de la BD y tarifar por plan.

**Módulo:** `StoragePort` (put/get/url/usage) + adaptador **R2/S3** (egreso gratis en R2);
medición de uso por celda/tenant; tope por plan. **Estado:** 🟡 en código (v265): `S3StorageProvider` (R2/S3 con firma **SigV4** propia —sin SDK—, validada contra el vector oficial de AWS; claves `<carpeta>/<tenant>/<archivo>` iguales a Supabase → migrar de proveedor no cambia el aislamiento), selección por `STORAGE_PROVIDER` (Supabase por defecto), **medición de uso** (`e17/75_storage_objects.sql`: inventario por tenant + vista `storage_usage`, con backfill desde `media_assets`), **tope del plan** `max_medios_mb` aplicado al subir (413 con mensaje claro; fail-open si no se puede medir) y barra de uso en Medios; carpetas de destino en lista blanca (antes el cliente podía crear buckets arbitrarios). **Pendiente:** activar R2 en un ambiente (bucket + dominio público + llaves) y migrar los archivos existentes; llaves por celda en vault con HU-430.

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Interfaz | Subida/lectura/URL firmada vía `StoragePort`; adaptador R2/S3 y Supabase Storage |
| AC-2 | Medición | Uso de storage por tenant/celda visible; base para cobro de excedentes |
| AC-3 | Tope por plan | Enforcement de cuota de storage según entitlement del plan |

## HU-433 — Adaptador de datos Neon / Postgres (driver + GUC) · E26

> Como plataforma, quiero soportar **Neon/Postgres** además de Supabase como destino de celda,
> para elegir el proveedor de datos por costo/caso sin reescribir la app.

**Módulo:** `DbTarget.kind` (`supabase` | `postgres`); adaptador Postgres directo con **RLS por
GUC `app.tenant_id`** + rol dedicado (ADR-001); migraciones aplicables a ambos destinos. **Estado:** 🔲 — depende de **HU-438** (fábrica única) y **HU-444** (`withTenant`); la implementación alternativa se hará con **Kysely** detrás de las funciones de `packages/database` (ver ola "costuras de datos").

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | `kind` | El target distingue Supabase (PostgREST+JWT-RLS) de Postgres (driver+GUC) |
| AC-2 | Scoping Neon | En Postgres, cada request fija `app.tenant_id` y la RLS acota; nunca cruza tenant |
| AC-3 | Migraciones multi-destino | El schema se versiona y aplica consistente en Supabase y Neon (HU-200 AC-5) |
| AC-4 | Fail-closed | Sin rol/GUC resoluble, lanza; no degrada a acceso sin scoping |

## HU-434 — Cacheo por capas (CDN/ISR + Redis) tenant-aware · E26

> Como plataforma, quiero una estrategia de cacheo por capas para bajar costo y latencia, con
> aislamiento por tenant, para sostener tráfico alto sin disparar la factura.

**Módulo:** CDN/borde (Cloudflare) + **ISR** + R2 para el storefront; **Redis** (Upstash →
ElastiCache) para estado distribuido (rate-limit HU-300, caché `resolve-tenant`/entitlements,
`cacheHandler` ISR multi-instancia). Ver ADR-008 §5B. **Estado:** 🟡 parcial (v270 · v365): AC-2 rate-limit en Redis (Upstash REST, claves `rl:<tenant>:…`) entregado y opcional por env; **AC-1 y AC-3 (borde por comercio) entregados en HU-515**; caché de resolución/entitlements e ISR multi-instancia pendientes.

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Borde | Páginas/ISR/imágenes cacheadas en Cloudflare+R2; origen atiende poco |
| AC-2 | Estado distribuido | Redis compartido para rate-limit y caché de resolución/entitlements entre instancias |
| AC-3 | Tenant-aware | Toda clave de caché incluye `tenant_id`/host (CDN cache key + prefijo Redis); sin fuga entre tenants |
| AC-4 | Invalidación | Al cambiar `db_ref` (promoción) se invalidan caché de `resolve-tenant` y del factory (enlaza HU-363 AC-7) |

## HU-435 — Cómputo portable a escala (contenedor detrás de Cloudflare) · E26

> Como plataforma, quiero poder mover el **origen** de Vercel a contenedores cuando el costo lo
> justifique, sin cambiar la app, para optimizar el gasto a gran escala.

**Módulo:** empaquetado en **Docker** + despliegue en **App Runner/Fargate** (coherencia AWS)
o **Cloud Run**; Cloudflare delante; co-localizar cómputo+BD; dedicado = cómputo propio solo
enterprise. **Estado:** 🔲 — Vercel sigue para dev/test y prod temprana.

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Portabilidad | La app corre idéntica en contenedor (sin acoplar a Vercel) |
| AC-2 | Regla de corte | Se migra el origen cuando la factura de Vercel supera contenedor+operación |
| AC-3 | Co-localización | Cómputo y BD en la misma nube/región para minimizar egreso |
| AC-4 | ISR compartido | Al multi-instancia, `cacheHandler` de ISR respaldado por Redis (HU-434) |

## HU-436 — Orquestador de aprovisionamiento de celda · E26

> Como operador, quiero aprovisionar una **celda nueva** de forma orquestada (crear BD, storage,
> dominios base, secretos y migraciones), para abrir capacidad sin pasos manuales frágiles.

**Módulo:** extiende HU-363 a celdas: compone Supabase **Management API** / Neon + bucket
R2/S3 + Cloudflare + **kms-vault** + `db-apply`; idempotente, con rollback. **Estado:** 🔲

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Alta orquestada | "Nueva celda" crea destino de datos + storage + registra en `infra_cells` + guarda secretos en vault |
| AC-2 | Migraciones | Aplica el schema a la celda nueva (idempotente) antes de marcarla `active` |
| AC-3 | Idempotente + rollback | Si un paso falla, revierte; re-ejecutar no duplica |
| AC-4 | Verificación | Chequeo lectura/escritura acotada antes de habilitar colocación |

## HU-437 — Observabilidad y capacidad por celda · E26

> Como operador, quiero ver el **uso y la capacidad** de cada celda (conexiones, storage, filas,
> tráfico), para saber cuándo abrir una celda nueva o drenar una, y para tarifar.

**Módulo:** métricas por celda (concreta HU-200 AC-7); umbral de apertura/drenaje; costo por
celda base del modelo de precios. **Estado:** 🔲

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Métricas | Uso por celda (conexiones/storage/filas) y por tenant visible en la consola |
| AC-2 | Umbrales | Alertas al acercarse a `capacity_limit` → disparar HU-436 (nueva celda) |
| AC-3 | Estados | Celda `active/filling/full/draining`; la colocación respeta el estado |
| AC-4 | Costos | Costo por celda alimenta el modelo de precios/márgenes (go-to-market) |

---

# Ola "costuras de datos" — antes de salir a producción (decisión nov-2026)

> **Decisión (v294):** se **mantiene Supabase** como proveedor de la celda compartida y de la
> base de plataforma, pero se reducen las dependencias **antes del go-live** (aún no hay
> clientes, así que el costo de hacerlo es mínimo). No se adopta un ORM de forma masiva: las
> costuras dejan el cambio de proveedor reducido a reimplementar `packages/database` y la
> fábrica de conexiones. Si más adelante una celda usa Neon/RDS/Aurora, esa implementación
> alternativa se hace con un *query builder* liviano (**Kysely**, o Drizzle solo para consultas),
> nunca Prisma. Ver ADR-008 §"Costuras de datos".
>
> **Diagnóstico de partida:** ~720 consultas usan la API REST de Supabase (`.from(...)`); ~380
> ya viven en `packages/database` y **~340 están en las apps** (admin ~180 · console ~90 · web
> ~70, en 112 archivos). Además, el enrutamiento a tenants **dedicados** solo existe en las
> páginas del storefront: el admin (`getAdminDb`) y el cliente de máquina de web
> (`getMachineDb`: webhooks, crons, APIs) siempre usan la base compartida.
>
> **Orden sugerido:** HU-438 → HU-439 → HU-444 → HU-445 (HU-446 cuando se active su disparador). HU-438 es **bloqueante** para el
> primer tenant dedicado.

## HU-438 — Fábrica única de conexiones por tenant (compartida o dedicada) · E26

> Como plataforma, quiero que **toda** conexión a datos de un tenant (storefront, admin,
> webhooks, crons) se cree en un solo lugar que resuelva su destino, para que un tenant
> dedicado nunca quede con datos partidos entre dos bases y para poder cambiar de proveedor
> tocando un solo módulo.

**Talla:** M · **Módulo:** `@merkiai/tenancy` (sobre `resolveDbTarget` y el `DbTarget` que ya
entrega `resolve-tenant` del console) + reemplazo de `getAdminDb`, `getMachineDb`,
`getRequestCatalogDb`, `getRequestUserDb` por llamadas a la fábrica. Caché de la resolución por
tenant (memoria por instancia; Redis con HU-434). **Bloqueante para el primer tenant dedicado.**
**Estado:** ✅ (v301) — AC-1…AC-6 cumplidos; queda solo el modo de compatibilidad documentado abajo.

**Implementación (v295):**
- `createRoutedTenantClient` (`@merkiai/tenancy`): el cliente se crea **síncrono** (las 511 llamadas
  no cambian) y se enruta en el primer request — un `fetch` propio reescribe origen y `apikey` al
  destino dedicado y el `accessToken` firma con su `jwtSecret`. Fallo de resolución o dedicado sin
  `jwtSecret` → el request falla (nunca cae al compartido).
- `createControlPlaneTargetResolver`: consulta `GET /api/internal/tenants/{id}/db-target` (console,
  `x-internal-secret`, sin caché HTTP) con caché por instancia (TTL 60 s, incluye "compartido") y
  deduplicación en vuelo; los errores no se cachean. Sin `CONSOLE_URL`/`INTERNAL_API_SECRET`
  (desarrollo single-tenant) → compartido.
- `getAdminDb`, `getMachineDb`, `getTenantDb`, `getUserTenantDb` y `getRequest*Db` pasan por la
  fábrica (por host se reusa el `dedicatedTarget` ya resuelto, sin segunda llamada).
- La service key del dedicado **ya no sale** del control plane (`resolve-tenant` y `db-target`
  devuelven solo url, anonKey y jwtSecret). Lógica compartida en `apps/console/src/lib/dedicated-target.ts`.
- Guard en CI `scripts/check-db-clients.mjs` (`pnpm db:clients:check`): prohíbe crear clientes
  fuera de la fábrica y `createServerClient` (service-role) salvo una lista de excepciones
  justificadas (falla también si una excepción queda obsoleta).

**Cierre AC-4 (v301):**
- **Webhook de Skydropx:** resuelve la tienda por el HOST (la URL que muestra el admin es la del
  dominio de la tienda) y busca el pedido con el cliente del tenant (su base). La URL global sin
  tienda queda solo como compatibilidad (service-role, BD compartida, con aviso en logs).
- **Cron de cartera:** la consola envía los `dedicatedTenantIds` (tenants activos con `db_ref` propio)
  y el admin los suma a los descubiertos en la BD compartida; cada uno se opera con `getAdminDb`.
- **Seed/purga de tenants:** `getProvisioningDb` — compartido → service-role (como antes);
  dedicado → cliente de la fábrica hacia SU base (RLS admin). Fail-closed si el destino no resuelve.
- Subida a storage en modo legado (sin RLS) sigue en la compartida: se retira al activar
  `STORAGE_RLS_ENFORCED=true` (requerido en todos los ambientes) y con HU-432.
Limitación conocida: Realtime (websocket) no se enruta (no se usa en servidor).

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Un solo punto | Ningún archivo de las apps crea un cliente de Supabase directamente; todos usan la fábrica (guard en CI) |
| AC-2 | Tenant compartido | Comportamiento idéntico al actual (mismas variables, misma RLS) — cero regresión |
| AC-3 | Tenant dedicado en el admin | El panel lee y escribe en la base dedicada del tenant (no en la compartida) |
| AC-4 | Tenant dedicado en webhooks/crons | Confirmación de pago, inventario y cartera del tenant dedicado ocurren en su base |
| AC-5 | Fail-closed | Si el destino dedicado no se puede resolver, la operación falla con error (nunca cae a la compartida) |
| AC-6 | Caché | La resolución por tenant se reutiliza durante un TTL corto; un cambio de `db_ref` se refleja sin redeploy |

## HU-439 — Consultas solo en `packages/database` + guard en CI · E26

> Como equipo, quiero que las apps no armen consultas a la base y llamen funciones con nombre
> de negocio, para que cambiar el acceso a datos (proveedor, celda, *query builder*) se haga en
> un solo paquete.

**Talla:** L (por módulos) · **Módulo:** mover las ~340 consultas de `apps/admin`, `apps/console`
y `apps/web` a funciones de `packages/database` (que reciben `db` por parámetro), con sus
pruebas; script de CI que falla si aparece `.from(`/`.rpc(` fuera de `packages/database` (lista
de excepciones temporal que se vacía por módulo). Orden: pagos/pedidos → inventario/cartera →
catálogo → contenido → consola. **Estado:** ✅ (v299) — 0 consultas fuera de `packages/database`; línea base del guard vacía (AC-3).

**Avance (v296):** guard `scripts/check-db-queries.mjs` en CI con trinquete por archivo
(`scripts/db-queries-baseline.json`; `pnpm db:queries:update` tras migrar un módulo). Línea base
inicial: 350 consultas en 117 archivos. Migrado el módulo **pagos/pedidos del storefront** (webhooks
de las 5 pasarelas, conciliaciones Bold/TuCompra, checkout, estado del pago, guía de envío, abonos
de cartera, "pagar saldo", saldo a favor, direcciones del comprador, repreciado del carrito) a
funciones de `packages/database` (`findOrderByNumber`, `updateOrderByNumber`, `patchOrderByNumber`,
`patchOrderById`, `findCustomerIdForUser`, `saveCheckoutAddressIfNew`, `customer-addresses.ts`,
`variant-prices.ts`, `findReceivableDocumentForPayment`, `clearRedemptionIdempotency`) con pruebas.
**v297:** storefront (`apps/web`) **completo — 0 consultas**: cuenta/perfil, bienvenida, newsletter,
VIP, slugs por idioma/sitemap y webhook de Skydropx (`findOrderTenantByShipment`,
`updateOrderStatusByShipment`, con la validación anti-inyección dentro del paquete).

**v298:** panel admin (`apps/admin`) **completo — 0 consultas**: pedidos/pagos/cartera, tablero,
productos (CRUD, importación, lote, export), categorías, blog, newsletter, equipo y clientes, CMS
(CRUD genérico con lista blanca de tablas, duplicar, borradores), navegación, medios, plantillas,
snapshot del sitio y respaldos. Módulos nuevos: `dashboard`, `admin-products`, `admin-categories`,
`admin-content`, `admin-users`, `admin-lookups`, `admin-cms`, `admin-site-snapshot`. La búsqueda de
pedidos del panel ahora sanea el término (`sanitizeSearchTerm`) antes del filtro `or(...)`. Pruebas:
`@merkiai/database/testing` → `realDataFns()` para que los mocks de las apps ejecuten las funciones
reales.

**v299 · consola (plano de plataforma):** nuevo submódulo `@merkiai/database/platform/*`, separado
del plano de tienda: `tenants` (tenants, resolución host→tenant con validación de charset antes
del filtro `or`, planes y presets), `tenant-infra`, `billing`, `fee-invoices`, `custom-domains`,
`domain-service`, `domain-verification`, `platform-settings`, `merkiai-pagos` y `secret-store`.
Los repos con lógica de negocio (cobranza, cobro de comisiones) conservan su lógica en la consola y
delegan solo el acceso a datos; los módulos puramente de datos se movieron y la consola los
re-exporta (`apps/console/src/lib/*.ts`) para no tocar imports. La consola ahora depende de
`@merkiai/database` (workspace). **Resultado: 0 consultas en `apps/*`.**

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Guard | CI falla si se agrega una consulta nueva fuera de `packages/database` |
| AC-2 | Migración por módulos | Cada módulo movido conserva su comportamiento (tests verdes, E2E verdes) |
| AC-3 | Cero excepciones | Al cerrar la HU, la lista de excepciones del guard queda vacía |
| AC-4 | Política | No se agregan dependencias exclusivas de Supabase (Realtime, Edge Functions, Auth de Supabase); documentado en ADR-008 |

## HU-444 — Contexto de tenant para RLS sin PostgREST (`withTenant`) · E26

> Como plataforma, quiero un helper que fije el contexto de tenant/rol en Postgres por
> transacción, para que la misma RLS funcione si una celda se consulta con un driver directo
> (Neon/RDS/Aurora) en lugar de la API REST de Supabase.

**Talla:** S · **Módulo:** `withTenant(conn, { tenantId, role, claims }, fn)` en
`@merkiai/tenancy`: `begin` → `set local role authenticated|service_role` →
`set_config('request.jwt.claims', …, true)` → `fn` → `commit`; pruebas contra un Postgres real
en CI (contenedor de servicio) que verifican que las políticas existentes aíslan igual que vía
PostgREST. Base de HU-433. **Estado:** 🟡 (v300) — implementado; falta la primera corrida verde del job `rls-postgres` en CI.

**Implementación (v300):** `withTenant(conn, { role, tenantId, userId, claims, allowServiceRole }, fn)`
en `@merkiai/tenancy` (driver-agnóstico: cualquier cliente con `query(text, params)`, p. ej. `pg`).
Abre transacción, fija `request.jwt.claims` / `request.jwt.claim.sub|role` con `set_config(…, true)`
y `set local role` (rol de lista blanca), ejecuta `fn`, `commit` o `rollback`. Fail-closed:
`anon`/`authenticated` exigen `tenantId`; `service_role` exige `allowServiceRole`; `role`/`tenant_id`/`sub`
no se pueden sobreescribir con `claims`. Pruebas: unitarias con conexión falsa + `with-tenant.pg.test.ts`
contra Postgres real (emula roles y `auth.jwt()` de Supabase y aplica las políticas REALES de
`products` leídas de `e17/02` y `e17/09`): aislamiento por tenant, `with check` entre tenants, rol
sin `is_admin` sin escritura, `service_role` explícito, y que una conexión reutilizada (también tras
un error) no conserva rol ni claims. Job de CI `rls-postgres` (servicio `postgres:16-alpine`).
Requiere `pg` como devDependency de `@merkiai/tenancy`.

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Aislamiento | Con `withTenant(A)` una consulta directa solo ve filas del tenant A (mismas políticas actuales) |
| AC-2 | Sin fugas entre transacciones | El contexto es local a la transacción (`set local` / `is_local=true`); una conexión reutilizada no hereda el tenant anterior |
| AC-3 | Roles | `authenticated` respeta RLS; `service_role` solo donde hoy se usa (islas sin sesión) |
| AC-4 | CI | La suite corre contra Postgres en el pipeline (no solo con mocks) |

## HU-445 — Prueba de carga y capacidad de la celda compartida · E26

> Como operador, quiero conocer cuántos tenants soporta una celda compartida con tráfico
> realista, para fijar `capacity_limit`, las alertas y el momento de subir cómputo o abrir otra
> celda.

**Talla:** M · **Módulo:** escenario de carga (k6/Artillery) en **staging**: N tenants sembrados
con catálogo y pedidos típicos, mezcla de navegación/checkout/admin; métricas de CPU, RAM,
latencia p95 y consultas/s por tamaño de cómputo; revisión de índices por `tenant_id` en tablas
grandes (pedidos, productos, movimientos). Alimenta HU-437 y el modelo de costos. **Estado:** 🟡 (v324) — herramientas listas: escenario k6 `loadtest/k6/celda-compartida.js` (mezcla home/listado/PDP/búsqueda/carrito, solo lectura, umbral p95 < 500 ms, bloquea hosts de producción); guard de CI `scripts/check-tenant-indexes.mjs --strict` (AC-2 estático: toda tabla con `tenant_id` tiene índice que empieza por `tenant_id`; tablas hijas consultadas por la llave del padre justificadas en `scripts/tenant-indexes-baseline.json`) + migración **e17/96** (índice de `customer_segments`); procedimiento, tabla de resultados, umbrales (AC-3) y fórmula de costo por comercio (AC-4) en `docs/CAPACIDAD-CELDA.md`. **Falta:** correr la medición en staging y llenar la tabla.

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Medición | Tabla "tenants soportados" por tamaño de cómputo (Micro/Small/Medium) con p95 < 500 ms |
| AC-2 | Índices | Las consultas más frecuentes usan índices que empiezan por `tenant_id` (plan de ejecución revisado) |
| AC-3 | Umbrales | Alertas definidas (CPU/disco > 70 %, p95) y documentadas en el runbook |
| AC-4 | Costos | El `N` medido actualiza `MODELO-COSTOS` (costo por tenant en celda compartida) |

## HU-446 — Firmar los tokens de tenant con JWT Signing Keys (salir del Legacy JWT secret) · E26

> Como plataforma, quiero firmar los JWT con `tenant_id` usando una llave asimétrica registrada en
> las **JWT Signing Keys** de Supabase, para no depender del *Legacy JWT secret* (HS256) que
> Supabase marca como legado y podría retirar, y para poder rotar llaves sin cortar el servicio.

**Contexto:** hoy `mintTenantJwt` firma HS256 con `SUPABASE_JWT_SECRET` (el *Legacy JWT secret*).
En los proyectos nuevos ese secreto aparece como "migrated… still used / only verify": Supabase aún
acepta los tokens, pero el camino soportado son las llaves asimétricas. Supabase permite **importar
una llave privada propia** (ES256/RS256) como llave de firma; con ella la app sigue acuñando sus
tokens y Supabase los verifica por `kid`.

**Talla:** M · **Módulo:** `@merkiai/tenancy` (`mintTenantJwt` con `alg` ES256 + `kid`, llave privada
JWK desde el vault/env; HS256 queda como modo de compatibilidad), `DbTarget` dedicado con
`jwtKey` en lugar de `jwtSecret`, runbook de rotación por ambiente. **Estado:** 🟡 (v324) — código listo: `mintTenantJwt`/`verifyTenantJwt` aceptan como material un JWK privado (ES256 P-256 o RS256, `kid` obligatorio) o el legacy secret (HS256); el tipo de material decide el `alg` (sin mezcla ni confusión de algoritmos); `tenantSigningKeyFromEnv` prioriza `SUPABASE_JWT_PRIVATE_KEY` (+`SUPABASE_JWT_KID`) sobre `SUPABASE_JWT_SECRET` y lo usan web/admin; un dedicado guarda su JWK en el mismo secreto del vault (`secret_ref_jwt_secret`) → AC-4 sin cambiar el contrato; 11 pruebas de firma/verificación (AC-6 unitario). Runbook `docs/RUNBOOK-JWT-SIGNING-KEYS.md` (AC-3). **Falta:** ejecutar el runbook en test/staging y la prueba contra PostgREST real · **Disparador:**
antes de que Supabase anuncie fecha de retiro del legacy secret, o al abrir la primera celda dedicada.

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Firma asimétrica | Con `SUPABASE_JWT_PRIVATE_KEY` (JWK) + `SUPABASE_JWT_KID`, los tokens se firman ES256 con `kid` y Supabase/PostgREST los acepta; la RLS por `tenant_id` funciona igual |
| AC-2 | Compatibilidad | Sin la llave privada, se sigue firmando HS256 con el legacy secret (sin regresión); nunca se mezclan ambos en un mismo token |
| AC-3 | Rotación sin corte | Runbook: importar la llave como *standby* → rotar a *in use* → esperar el TTL de los tokens (1 h) → revocar el legacy secret; verificado en test y staging antes de producción |
| AC-4 | Dedicados | El destino de un tenant dedicado entrega su propia llave (`jwtKey`) desde el vault; fail-closed si falta |
| AC-5 | Secretos | La llave privada vive solo en el vault/variables de servidor; nunca en el repo ni en el cliente; la pública se puede publicar (JWKS) |
| AC-6 | Pruebas | Unitarias de firma/verificación ES256 y prueba contra Postgres/PostgREST (job de CI) de que el token asimétrico pasa la RLS |

---

# Ola «Merkiai distribuida» — entrega, red e infraestructura (v365)

> Ciclo DevOps completo para reducir fallos en producción, costo de servir contenido y
> tiempo para habilitar comercios y ambientes. No cambia funcionalidades de negocio.
> Runbook de Cloudflare: `docs/CDN-CLOUDFLARE.md`.

## HU-514 — Gate de promoción por flujos críticos E2E · E26

> Como equipo, quiero que una promoción (pruebas → staging → producción) se bloquee
> si falla un flujo crítico, para que los errores no lleguen a producción.

**Estado:** ✅ código (v365) · **Falta:** activar la protección de ramas con el script.

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Flujos críticos | Etiqueta `@critical`: compra con pago aprobado, no sobreventa (409), venta → ledger, aislamiento entre comercios (panel y RLS). Datos de prueba idempotentes; sin pagos reales |
| AC-2 | Orden | El workflow E2E corre primero `pnpm test:critical`; si falla, el job falla antes del resto de la suite |
| AC-3 | Promoción | E2E corre en PR a `develop` (contra pruebas) y a `main` (contra staging); el job «Gate de promoción» es el check único |
| AC-4 | Protección | `scripts/setup-branch-protection.mjs` aplica las reglas (`develop`: CI + RLS + Gate; `main`: + Infra + 1 aprobación), idempotente, con `--dry-run` y pruebas |

## HU-515 — Caché del storefront en Cloudflare por comercio · E26 (cierra HU-434 AC-1/AC-3)

> Como plataforma, quiero servir desde el borde lo público de cada tienda sin mezclar
> comercios ni cachear datos personales, para bajar latencia y costo de origen.

**Estado:** ✅ código (v365) · **Falta:** zona, Cache Rule y token en cada ambiente.

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Política | `edgeCachePolicy` (pura): robots/sitemap y APIs públicas de lectura con TTL; HTML público solo si `CDN_HTML_TTL>0` (apagado por el nonce de la CSP); checkout, carrito, cuenta, pagos, archivos, APIs, sesión, vista previa y `Set-Cookie` → `no-store` explícito en el borde |
| AC-2 | Por comercio | Llave de caché por host (default de Cloudflare) + `Cache-Tag: host:<host>`; prueba de aislamiento entre dos comercios |
| AC-3 | Invalidación | Al guardar contenido, productos, categorías, menú, temas o configuración se purgan los hosts del comercio (subdominio, dominio propio, `www`) por la API de Cloudflare, después de responder y con antirrebote de 10 s; no-op sin credenciales |
| AC-4 | Seguridad administrada | WAF administrado y anti-DDoS de Cloudflare + medios en R2 (HU-432) documentados en el runbook; sin reglas a la medida ni Workers |

## HU-516 — Dominios en Cloudflare for SaaS: piloto y estado desde la consola · E26 (extiende HU-431)

> Como operador, quiero pasar un grupo piloto de comercios a Cloudflare for SaaS y ver
> el estado y el tiempo de activación de sus dominios, sin migrar a todos de golpe.

**Estado:** ✅ código (v365) · migración `platform/17_hosting_pilot.sql` · **Falta:** probar con un dominio real.

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Proveedor por comercio | `tenants.hosting_provider` (null = global `HOSTING_PROVIDER`); todas las rutas de dominios usan el proveedor del comercio |
| AC-2 | Piloto | Consola → Infraestructura → «Piloto de dominios en Cloudflare»: pasar/volver un comercio; al pasar, da de alta sus dominios (TXT + TLS antes del DNS) |
| AC-3 | Estado | «Consultar estado en Cloudflare» registra la primera activación; panel con mediana y p90 del tiempo alta → TLS listo |

## HU-517 — Infraestructura AWS como código con CDK revisable en el PR · E26

> Como equipo, quiero que KMS, IAM y S3 de cada ambiente vivan como código y se revisen
> en el mismo flujo que la aplicación, para evitar cambios manuales y deriva.

**Estado:** ✅ código (v365) · **Falta:** desplegar `MerkiaiStorage-<env>` y `MerkiaiCiDiff`; variable `AWS_CDK_DIFF_ROLE_ARN`.

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Stacks por ambiente | `MerkiaiKmsVault-<env>` (KEK + IAM mínimo), `MerkiaiStorage-<env>` (S3 de respaldos con KMS propio, versionado, solo TLS, sin acceso público, ciclo de vida, IAM que solo escribe/lee `backups/`), prod retiene recursos |
| AC-2 | Pruebas | Aserciones CDK sobre los templates (sin comodines en IAM, cifrado, TLS, retención, OIDC limitado al repo) |
| AC-3 | En cada PR | Workflow **Infra**: type-check + pruebas + `cdk synth` de test/dev/prod (check «Infra · CDK synth y pruebas») |
| AC-4 | Diff y deriva | Con el rol OIDC de solo lectura: `cdk diff` publicado en el PR y revisión semanal de deriva en prod |

## HU-518 — Métricas DORA e indicadores por componente · E26

> Como equipo, quiero medir el antes y el después del ciclo DevOps con métricas
> estándar y con indicadores de cada componente.

**Estado:** ✅ código (v365) · **Falta:** primera corrida en GitHub (línea base real).

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | DORA | `scripts/lib/dora.mjs` (puro, con pruebas): frecuencia de despliegue, tiempo de entrega (mediana/p90), tasa de fallo de cambios (despliegue fallido, smoke fallido o *revert*), tiempo de restauración y banda DORA |
| AC-2 | Fuente | `scripts/dora-metrics.mjs` (GitHub API, solo lectura): deployments de Producción o merges a `main`; workflow mensual **Métricas DORA** con artefacto |
| AC-3 | Indicadores | CI y E2E (éxito, bloqueos, duración), deriva de infraestructura, proporción de caché en el borde (Cloudflare GraphQL) y activación de dominios (consola) |
| AC-4 | Latencia | `scripts/edge-probe.mjs`: p50/p95, `cf-cache-status` y cabeceras de caché por URL para la línea base y la comparación |

## HU-519 — Ambientes nuevos desde cero: la línea base aplica en un Postgres limpio · E26

> Como equipo, quiero crear un ambiente nuevo (o una celda) aplicando todas las migraciones
> en un Postgres vacío, sin parches manuales, para que el aprovisionamiento sea reproducible.

**Estado:** ✅ código (v366) · Sin migración nueva: las bases existentes no cambian.

| # | Escenario | Resultado |
|---|-----------|-----------|
| AC-1 | Postgres limpio | `01_schema.sql` aplica en una base vacía: el tipo `shipping_provider_type` se crea solo si no existe y `shipping_config.id` es `INTEGER DEFAULT 1` (antes `SERIAL` + `DEFAULT 1`, que fallaba con «multiple default values») |
| AC-2 | Idempotencia | `e17/04_fk_compuestas.sql` agrega la llave única `<tabla>_id_tenant_uk` solo si falta (antes la borraba y recreaba, lo que rompía las FK dependientes al re-ejecutar) |
| AC-3 | Runner | `scripts/migrate.mjs` reconoce los checksums anteriores de esos dos archivos como **equivalentes** (`EQUIVALENT_CHECKSUMS` en `migrate-core.mjs`): las bases que ya los aplicaron no los ven como «cambiados» ni se bloquean |
| AC-4 | Prueba | Validado en Postgres 17 limpio: 140 de 141 migraciones aplican (solo `99_product_embeddings` requiere la extensión `vector`, que Supabase trae) y 139 se re-ejecutan sin error; prueba unitaria del runner |

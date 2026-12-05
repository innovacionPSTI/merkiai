# Plan de implementación por olas — Salida a producción y escalamiento

> Ruta desde "infra dedicada lista (código)" hasta **producción con primeros clientes** y luego
> **escalamiento por celdas**. Cada incremento entra por la ruta **CI/CD** (feature → `test` →
> `develop` → `main`) + pruebas. Las olas de **infra (E26)** son **a demanda**: no se construyen
> todas por adelantado, se disparan por un criterio. Los **epics de producto** (E19/E20/E21/E22/
> E23/E24/E25) entran en paralelo por prioridad comercial, independientes de estas olas.

---

## Ola 0 — Cimiento de infra dedicada (✅ código; falta verificación)

ADR-007 + HU-361/362 implementadas: `tenant_infra_config`, vault (AWS KMS por CDK), `resolve-tenant`
devuelve destino dedicado, web lo consume, carga de secretos desde la consola. **Pendiente:**
verificación end-to-end con un tenant dedicado real (crear celda/config + cargar secretos + probar).

---

## Ola 1 — Salida a producción (MVP SaaS vendible) · **crítica**

Objetivo: poder **cobrar y operar** los primeros clientes sobre la **celda compartida por defecto**
(no se necesita E26 todavía).

1. **HU-364 — Congelar el set de variables de entorno** + rename `CONTROL_PLANE_URL → CONSOLE_URL`
   + retirar las muertas. (Gate antes de cerrar el pipeline: las vars del CI deben ser las finales.)
2. **Cerrar CI/CD + E2E** de 3 ramas en verde de punta a punta (provisioning automático + specs).
3. **Billing PayZen/Lyra (E17 · HU-440, sobre `BillingProvider` HU-192/193/194 · ADR-009):**
   **cobro recurrente tokenizado** de los planes + **validación por IPN** (webhooks idempotentes) +
   **correos** (activación, recibo, aviso de impago) + **ciclo de cuenta** `active / past_due / suspended`
   con **suspensión por impago** y reactivación. (Construible contra la doc **sin llaves de producción**.)
4. **Pagos del tenant (Uso 2 · ADR-009):** **"Merkiai Pagos"** (HU-441, reventa PayZen con markup, sin
   custodia) + **BYO** (HU-442, Wompi/MP/PayZen propio). El **agregador/SEN** (HU-443) queda **diferido**
   (requiere validación jurídica) — **fuera del release**.
5. **Release a producción** + **onboarding de los primeros clientes** en la celda compartida.

**Criterio de salida:** E2E verde · billing operativo · suspensión/reactivación por impago probada ·
runbook de release.

**Estado (v260):** 1 🟡 (rename + guard hechos; falta retiro de alias y separación de prod) ·
2 ⏸️ **diferido a justo antes del release** (decisión del dueño) · 3 🟡 **código completo** (backend,
IPN, dunning + cron, correos, pago en admin, vista de suscripciones) — falta probar con llaves de test ·
4 🟡 **código completo** HU-442 (PayZen BYO) y HU-441 (Merkiai Pagos con comisión por plan/tienda) —
cobro mensual de comisiones incluido; falta probar con llaves · 5 🔲.

**Bloqueante externo:** llaves de prueba de PayZen (tienda de Merkiai) para validar 3 y 4 de punta a punta.

---

## Línea de producto · Operaciones · *paralela a las olas de infra, tras el release*

No bloquea la salida a producción. Capacidades de negocio que se ofrecen por plan (opt-in).

- **E27 · Cartera operativa (ADR-010, HU-450…457)** — **v268: código completo salvo POS (HU-457, con E25)**; falta aplicar `e17/76` y activar las features `receivables`/`consignment` en un plan: venta a crédito, encargos con anticipo, apartados y consignación sobre el inventario por ubicación. Orden sugerido: HU-450 núcleo → HU-451 plan de pago → HU-452 encargos → HU-454 consignación → HU-453 apartado → HU-455 cobro → HU-456 facturación/reportes → HU-457 POS (con E25).
- **E25 · POS** (HU-420…429; ADR-015): HU-457 de E27 se integra aquí.

## Línea de producto · Internacionalización · *tras el release, sin mercado prioritario*

- **E28 · Internacionalización y mercados (ADR-011, HU-460…468)** — 🔲 planteada. No bloquea el release. Base mínima para abrir cualquier mercado: HU-460 (fundaciones) → HU-461 (idiomas y mercados) → HU-468 (formatos regionales) → HU-463 (contenido) → HU-462 (rutas + hreflang) → HU-465 (storefront/checkout/correos). Luego HU-464 (editor), HU-466 (admin/consola, progresiva) y HU-467 (multimoneda) cuando haya un mercado vendible en otra moneda. Vender en España como mercado exige una pasarela en EUR (no integrada).

---

## Ola 2 — Dominios propios y storage a escala · *disparo: clientes con dominio / crece la media*

La mayoría de tiendas usará **dominio propio** → esta ola desbloquea ese caso y el storage agnóstico.

- **HU-431 — Cloudflare for SaaS** (custom hostnames + TLS a escala; desacopla dominio del cómputo;
  retira los `HOSTING_*` de Vercel).
- **HU-432 — StoragePort + R2/S3** + medición de uso por tenant (R2: egreso gratis).
- *(Anticipable)* **CDN/ISR de HU-434** (parte de borde): barato y de alto impacto en costo; conviene
  activarlo ya aunque el Redis espere a la Ola 4.

**Disparo:** primer cliente con dominio propio · costo de egreso/almacenamiento empieza a pesar.


**Estado (v263):** HU-431 🟡 en código (Cloudflare for SaaS tras `HOSTING_PROVIDER`, token en vault) — falta activarlo en un ambiente con un dominio real · HU-432 🟡 en código (R2/S3 tras `STORAGE_PROVIDER`, medición de uso y tope por plan) — falta activar R2 y migrar archivos existentes.
---

## Ola 3 — Celdas y capacidad · *disparo: la celda compartida se acerca a su límite*

- **HU-430 — Registro de celdas + colocación** (`tenant_infra_config` → `infra_cells`; `tenant→celda`;
  dedicado = celda de 1). Aquí se completa el **retiro de las Supabase-vars de web/admin** (se
  resuelven por celda desde `infra_cells`+vault) → cierra lo pendiente de HU-364.
- **HU-436 — Orquestador de aprovisionamiento de celda** (Supabase Mgmt/Neon + storage + Cloudflare +
  vault + migraciones, idempotente con rollback).
- **HU-437 — Observabilidad y capacidad por celda** (métricas → umbral de nueva celda).

**Disparo:** métricas de la celda compartida (conexiones/storage/filas) cerca del `capacity_limit`.

---

## Ola 4 — Agnosticismo de datos, cacheo y cómputo · *disparo: costo/tráfico o requisito Neon*

- **HU-433 — Adaptador Neon/Postgres** (driver + GUC) + `DbTarget.kind` (cuando un caso/cliente lo pida).
- **HU-434 — Cacheo por capas (completo):** Redis (Upstash → ElastiCache) para rate-limit distribuido,
  caché de `resolve-tenant`/entitlements y `cacheHandler` de ISR multi-instancia (tenant-aware).
- **HU-435 — Cómputo portable** (contenedor App Runner/Fargate/Cloud Run detrás de Cloudflare) cuando
  la factura de Vercel supere contenedor + operación.

**Disparo:** factura de Vercel/tráfico · múltiples instancias · necesidad de Neon.

---

## Transversal — Epics de producto (en paralelo, por prioridad comercial)

E19 (marketing/VIP) · E20/E21 (servicios, formularios/trámites) · E22 (analytics) · E24/E25
(operaciones/POS) · E23 (portal institucional). Cada uno es **independiente** de las olas de infra y
entra por la misma ruta CI/CD + pruebas según el plan comercial.

---

## Resumen de la secuencia

```
Ola 0 (verificar dedicado)
  └─ Ola 1  HU-364 + CI/CD E2E + Billing PayZen + RELEASE → primeros clientes   [crítica]
        └─ Ola 2  Cloudflare for SaaS + Storage R2/S3  [disparo: dominios/media]
              └─ Ola 3  Celdas + orquestación + capacidad  [disparo: celda llena]
                    └─ Ola 4  Neon + cacheo/Redis + cómputo en contenedor  [disparo: costo/tráfico]
Producto (E19…E25): en paralelo, por prioridad comercial, vía CI/CD.
```

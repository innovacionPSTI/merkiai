# Product Backlog — Merkiai (índice)

> **El backlog se dividió en `docs/backlog/`** (antes era un solo archivo de ~5000 líneas) para reducir lecturas y dejarlo listo para migrar a Jira cuando salga la versión operativa. Este archivo es solo el **índice**; el detalle vive en los archivos de abajo. Busca por `HU-XXX` dentro del archivo correspondiente.

## Mapa de archivos

| Archivo | Contenido | HUs |
|---|---|---|
| [`docs/backlog/01-objetivos-y-mapa.md`](docs/backlog/01-objetivos-y-mapa.md) | Objetivos del proyecto · Product backlog · **mapa de épicas (E1–E23)** | — |
| [`docs/backlog/02-historias-usuario.md`](docs/backlog/02-historias-usuario.md) | Historias de usuario (base + refinada con edge cases y story points) | HU-001…~090 |
| [`docs/backlog/03-detalle-mvp-hecho.md`](docs/backlog/03-detalle-mvp-hecho.md) | Detalle del **MVP ya implementado** (E2/E14/E8/E15/E6/E9 + proveedores) | histórico ✅ |
| [`docs/backlog/04-detalle-e16-ia-y-expansion.md`](docs/backlog/04-detalle-e16-ia-y-expansion.md) | E16 (IA) + expansión de roadmap + **ola PDP (283…287)** + **E19 Club VIP / early access (288…296)** | HU-101…155, 283…296 |
| [`docs/backlog/05-detalle-e17-plataforma.md`](docs/backlog/05-detalle-e17-plataforma.md) | **E17 multi-tenant / control plane / billing / aislamiento / identidad / infra dedicada** | HU-156…175, 192…201, 360…363 |
| [`docs/backlog/06-detalle-seguridad-y-servicios.md`](docs/backlog/06-detalle-seguridad-y-servicios.md) | Seguridad transversal (HU-202…206) + extracción a servicios (HU-195…199) | HU-195…206 |
| [`docs/backlog/07-detalle-e18-y-pci.md`](docs/backlog/07-detalle-e18-y-pci.md) | E18 (inventario multi-ubicación) + hardening PCI DSS | HU-176…191 |
| [`docs/backlog/08-cobertura-olas-dod-pruebas.md`](docs/backlog/08-cobertura-olas-dod-pruebas.md) | **Cobertura · roadmap por olas · DoD · pruebas** + HUs recientes (HU-207/209/215/216) | E17 en curso |
| [`docs/backlog/09-detalle-e20-e23-vertical-servicios.md`](docs/backlog/09-detalle-e20-e23-vertical-servicios.md) | **Vertical Servicios/Educación**: E20 (cobros recurrentes/matrículas) · E21 (formularios/trámites/certificados) · E22 (marketing & analytics) · E23 (portal institucional, horizonte) | HU-310…343 🔲 |
| [`docs/backlog/10-detalle-constructor-v2.md`](docs/backlog/10-detalle-constructor-v2.md) | **Constructor v2** (E2/E3): autoría unificada + **layout adaptable (Filas/Columnas)** + **colecciones/contenido dirigido por datos** + plantillas por tipo + bloques dinámicos/globales + biblioteca de medios. Habilita educación (E20) y portal (E23). | Ola 1 ✅ (HU-350/351/352) · Olas 1-3 ✅ · HU-359 🟡 · Ola 4 propuesta (HU-364…375 UX/unificación) |
| [`docs/backlog/11-detalle-pos-operaciones.md`](docs/backlog/11-detalle-pos-operaciones.md) | **E24 Operaciones e inventario** + **E25 Punto de venta** | HU-400…427 |
| [`docs/backlog/12-detalle-e26-infra-celdas.md`](docs/backlog/12-detalle-e26-infra-celdas.md) | **E26 Infra multi-celda** (ADR-008) | HU-430…437 |
| [`docs/backlog/13-detalle-e27-cartera.md`](docs/backlog/13-detalle-e27-cartera.md) | **E27 Cartera operativa** (ADR-010) | HU-450…457 |
| [`docs/backlog/14-detalle-e28-i18n.md`](docs/backlog/14-detalle-e28-i18n.md) | **E28 Idiomas y mercados** (ADR-011) | HU-460…468 |
| [`docs/backlog/15-detalle-e29-experiencia-panel.md`](docs/backlog/15-detalle-e29-experiencia-panel.md) | **E29 Experiencia del panel por intención** (preferencias de comunicación, inicio por grupo, funciones del plan, Ctrl+K, configura tu tienda, estados vacíos) | HU-527…532 |
| [`docs/backlog/JIRA-MIGRATION.md`](docs/backlog/JIRA-MIGRATION.md) | Plan de migración a Jira (HU→issue, épica→epic, ola→fixVersion, estado→status) | — |

## Estado actual (verificado contra el código · v399 · dic-2026)

| Épica | Estado | Qué falta |
|---|---|---|
| E1–E15 · MVP (tienda, carrito, checkout, pagos, envíos, correo, blog, admin, SEO) | ✅ | Pruebas con sandbox de Stripe y PayPal (HU-108 ✅ v398/v399, plan en `docs/PAGOS-INTERNACIONALES.md`) |
| E2/E3 · Constructor v2 (Olas 1–5) | ✅ | — |
| E6 · Facturación electrónica | 🟡 | HU-166: costuras agnósticas ✅ (v348); falta elegir y conectar el proveedor tecnológico DIAN |
| E8 · Correo, newsletter y mensajería | ✅ | — (multiproveedor, supresión, Beehiiv/Mailchimp/Brevo, WhatsApp/SMS, preferencias por cliente HU-527) |
| E16 · IA | 🟡 | Cimientos, seguridad y gobierno ✅ (HU-135…138, 140…142, 145, 470…477 con pendientes menores en 473/474/476); falta búsqueda por imagen (HU-139/137 imagen), imágenes de producto con IA (HU-144) y completar apariencia por chat (HU-143) — dependen del proveedor de imagen |
| E17 · Plataforma SaaS | 🟡 | Pruebas del cobro de planes PayZen (HU-440/441); ejecutar el verificador de separación de producción (HU-364); promoción automática a BD dedicada al cambiar de plan (HU-200 AC-3); vault por tenant activo (HU-362, código listo); despliegue de app dedicado (HU-360/363); segundo `IdentityProvider` (HU-201); agregador SEN diferido por figura jurídica (HU-443) |
| E18 · Multi-ubicación | ✅ | — |
| E19 · Club VIP | ✅ | — |
| E20–E23 · Vertical servicios / portal | ✅ | — (formularios, trámites, certificados, marketing, membresías, portal, intranet, sub-portales, buscador) |
| E24 · Operaciones e inventario | ✅ | — |
| E25 · Punto de venta | ✅ | Confirmación automática del cobro con QR (HU-505: hoy manual; espera proveedor Bre-B/Nequi/Daviplata) |
| E26 · Infra multi-celda | 🟡 | En staging: primera corrida verde de `withTenant` (HU-444), prueba de carga k6 (HU-445), runbook de JWT Signing Keys (HU-446). Después: celdas, Neon y cómputo portable (HU-430/433/435…437) |
| E27 · Cartera | ✅ | — |
| E28 · Idiomas y mercados | ✅ | — |
| E29 · Experiencia del panel | ✅ | Deuda visual registrada: 20 pestañas/filtros con estilo propio y 1 estado vacío (consola · Merkiai Pagos) |
| Seguridad transversal | ✅ | Revalidar PCI SAQ A con Stripe/PayPal tras sus pruebas |
| Servicios / arquitectura | ✅ | — (límites por dominio, outbox, eventos, trazas W3C/OTLP: HU-195…199) |

Los estados se verificaron contra el código en v399 (dic-2026). Detalle por HU en `docs/backlog/`.

> **Changelog / progreso de implementación:** `PROGRESS.md` (entradas por versión, más recientes arriba).

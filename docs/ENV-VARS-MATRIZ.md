# Matriz de variables de entorno por proyecto y ambiente — Merkiai

> **Estado: v400 (dic-2026) — definitiva para el código.** `pnpm env:check` (CI) falla si una app
> usa una variable que no está en su `.env.example` **y** en esta matriz (HU-364). La separación
> de producción se verifica con `node scripts/verify-env-separation.mjs` sobre los archivos que
> exporta Vercel. Pasos de configuración y despliegue: guía de ambientes (fuera del repo) y
> `docs/CICD.md`.
>
> **Cambios desde v325:** trazas OpenTelemetry (`OTEL_*`, v386), login social
> (`NEXT_PUBLIC_AUTH_OAUTH_PROVIDERS`, v387), caché en el borde (`CDN_*`, `CLOUDFLARE_CDN_*`, v365),
> IA (`AI_*`, v328–v339), BDs dedicadas en el workflow de migraciones (`DEDICATED_DATABASE_URLS`,
> v394) y variables locales de promoción (`PROMOTE_*`, v394). **Retirada:** `MAINTENANCE_MODE`
> (el mantenimiento se activa por tienda en el panel). Stripe, PayPal, WhatsApp/SMS, newsletter y
> correo por tienda **no usan variables**: se configuran por tienda en el panel (ver §8).

## Leyenda

- Columnas: **Producción** (`main`, cuenta `production.merkiai@`) · **Staging** (`develop`, cuenta
  `develop.merkiai@`, Preview rama `develop`) · **Test** (`test`, misma cuenta, Preview rama `test`).
- **propio** — recurso propio y aislado de ese ambiente (su Supabase / su Stack / su secreto).
- **= web / = admin** — mismo valor que esa app en el **mismo** ambiente.
- **compartido** — mismo valor entre las apps del **mismo** ambiente, distinto entre ambientes.
- **omitir** — no cargar la variable.
- Secretos en **negrita** en la descripción. *(opcional)* = tiene default o se apaga sin ella.
- **No cargar** las que pone la plataforma: `NODE_ENV`, `VERCEL_ENV`, `VERCEL_URL`, `NEXT_RUNTIME`.

---

## 1. merkiai-web (tienda · `apps/web`)

| Variable | Descripción | Producción | Staging | Test |
|---|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | URL del Supabase de **tienda** | propio | propio | propio |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable key (`sb_publishable_…`) de ese Supabase | propio | propio | propio |
| `SUPABASE_SERVICE_ROLE_KEY` | **Secret key** (`sb_secret_…`, omite RLS); solo islas sin sesión | propio | propio | propio |
| `SUPABASE_JWT_SECRET` | **Legacy JWT secret**: firma el claim `tenant_id` (RLS). Crítico | propio | propio | propio |
| `SUPABASE_JWT_PRIVATE_KEY` · `SUPABASE_JWT_KID` *(opcional, HU-446)* | **JWK privado ES256** de *JWT Signing Keys*; si existe reemplaza al legacy. Runbook `docs/RUNBOOK-JWT-SIGNING-KEYS.md` | propio | propio | omitir |
| `CONSOLE_URL` | URL de la consola: host→tienda, destino de datos (compartido/dedicado), plan y Merkiai Pagos. **Obligatoria** | consola prod | consola staging | consola test |
| `INTERNAL_API_SECRET` | **Secreto server-to-server**, igual en las 4 apps del ambiente | compartido | compartido | compartido |
| `NEXT_PUBLIC_ROOT_DOMAIN` | Dominio raíz de los subdominios de tienda | `merkiai.com` | `staging.merkiai.com` | `test.merkiai.com` |
| `NEXT_PUBLIC_SITE_URL` | URL pública base del storefront | prod | staging | test |
| `TENANT_RESOLUTION_STRICT` | Multi-tienda fail-closed (sin tienda por defecto) | `true` | `true` | `true` |
| `CREDENTIALS_ENCRYPTION_KEYS` | **Llavero** `kid:base64(32 bytes)` que cifra credenciales de integraciones (HU-184). **= admin y pos** | propio | propio | propio |
| `CREDENTIALS_ENCRYPTION_REQUIRED` | `true` = no se guardan credenciales sin cifrar | `true` | `true` | vacío |
| `NEXT_PUBLIC_HEXCLAVE_PROJECT_ID` · `NEXT_PUBLIC_HEXCLAVE_PUBLISHABLE_CLIENT_KEY` | Proyecto Stack **web** (compradores) | propio | propio | propio |
| `HEXCLAVE_SECRET_SERVER_KEY` | **Server key** del Stack web | propio | propio | propio |
| `NEXT_PUBLIC_AUTH_OAUTH_PROVIDERS` *(opcional, HU-111)* | Botones de login social (`google`, `apple`); vacío los oculta. Cada proveedor habilitado en Stack | `google,apple` | `google` | `google` |
| `PREVIEW_SIGNING_SECRET` | **HMAC** de la vista previa. **= admin** | compartido | compartido | compartido |
| `ADMIN_PREVIEW_ORIGIN` | Origin del admin que puede incrustar la vista previa (CSP) | admin prod | admin staging | admin test |
| `API_CORS_ALLOWED_ORIGINS` *(opcional, HU-202)* | Orígenes externos que llaman `/api` desde el navegador (coma, sin comodines). Vacío = deny | vacío | vacío | vacío |
| `PLATFORM_EMAIL_API_KEY` · `PLATFORM_EMAIL_FROM` *(opcional, ADR-013)* | **Llave Resend solo de envío** + remitente: respaldo transaccional para tiendas en trial | compartido | compartido | omitir |
| `AI_ANTHROPIC_API_KEY` *(opcional, ADR-014)* | **API key** de IA (asistente, textos). Sin ella, IA apagada | compartido | compartido | omitir |
| `AI_VOYAGE_API_KEY` · `AI_COHERE_API_KEY` *(opcional, HU-137)* | **API key** de embeddings (Voyage preferida). En producción solo con modelo aprobado | compartido | compartido | omitir |
| `UPSTASH_REDIS_REST_URL` · `UPSTASH_REDIS_REST_TOKEN` *(opcional, HU-434)* | Rate limit en Redis; sin ellas usa la RPC de Postgres | recomendado | opcional | omitir |
| `NEXT_PUBLIC_VITALS_SAMPLE_RATE` *(opcional, HU-155)* | Fracción de visitas que envían Core Web Vitals (0–1, default 1) | `1` (o `0.3`) | `1` | `0` |
| `CDN_HTML_TTL` · `CDN_API_TTL` · `CDN_CRAWL_TTL` *(opcional, HU-515)* | Segundos de caché en Cloudflare (HTML anónimo default 0, APIs 60, robots/sitemap 3600). Sin Cloudflare no tienen efecto | `120` tras activar CF | `0` | `0` |
| `STORAGE_PUBLIC_BASE_URL` *(solo R2/S3)* | Dominio público del bucket (imágenes y CSP). **= admin** | media prod | media staging | omitir |
| `DEFAULT_TENANT_ID` | Solo desarrollo local sin modo estricto | omitir | omitir | omitir |

## 2. merkiai-admin (panel · `apps/admin`)

| Variable | Descripción | Producción | Staging | Test |
|---|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` · `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase de **tienda** | = web | = web | = web |
| `SUPABASE_SERVICE_ROLE_KEY` · `SUPABASE_JWT_SECRET` · `SUPABASE_JWT_PRIVATE_KEY` · `SUPABASE_JWT_KID` | Igual que web (firma `is_admin`) | = web | = web | = web |
| `CONSOLE_URL` · `INTERNAL_API_SECRET` | Consola del ambiente (entitlements, planes, dominios, destino de datos) y **secreto** compartido. **Obligatorias** | = web | = web | = web |
| `NEXT_PUBLIC_HEXCLAVE_PROJECT_ID` · `NEXT_PUBLIC_HEXCLAVE_PUBLISHABLE_CLIENT_KEY` | Proyecto Stack **admin** (≠ web) | propio | propio | propio |
| `HEXCLAVE_SECRET_SERVER_KEY` | **Server key** del Stack admin | propio | propio | propio |
| `NEXT_PUBLIC_STACK_API_URL` | API base de Hexclave | igual en los 3 | igual | igual |
| `ADMIN_REQUIRE_2FA` | 2FA del panel: `true` (todos) · `admins` · vacío | `true` | `admins` | vacío |
| `NEXT_PUBLIC_SITE_URL` · `STOREFRONT_BASE_DOMAIN` | Storefront y dominio base de las tiendas | prod | staging | test |
| `NEXT_PUBLIC_ADMIN_URL` | URL del admin (enlaces de invitación) | admin prod | admin staging | admin test |
| `NEXT_PUBLIC_POS_URL` *(opcional)* | URL de la app de cajas (emparejamiento) | pos prod | pos staging | pos test |
| `PREVIEW_SIGNING_SECRET` | **HMAC** de la vista previa. **= web** | compartido | compartido | compartido |
| `CREDENTIALS_ENCRYPTION_KEYS` · `CREDENTIALS_ENCRYPTION_REQUIRED` | **= web** | = web | = web | = web |
| `NEXT_PUBLIC_FEATURE_PAGE_BUILDER` · `NEXT_PUBLIC_FEATURE_COLLECTIONS` · `NEXT_PUBLIC_FEATURE_INVENTORY` | Flags de compilación (además del plan) | según negocio | `true` | `true` |
| `STORAGE_PROVIDER` | `supabase` (default) · `r2` · `s3` | `supabase` (o `r2`) | `supabase` | `supabase` |
| `STORAGE_RLS_ENFORCED` *(solo supabase)* | Subidas con el JWT de la tienda + RLS de `storage.objects` (tras `e17/77`) | `true` | `true` | `true` |
| `STORAGE_S3_ENDPOINT` · `STORAGE_S3_BUCKET` · `STORAGE_S3_REGION` · `STORAGE_S3_ACCESS_KEY_ID` · `STORAGE_S3_SECRET_ACCESS_KEY` · `STORAGE_PUBLIC_BASE_URL` *(solo r2/s3)* | Bucket y **llaves** de escritura; URL pública = web | propio | propio | omitir |
| `API_CORS_ALLOWED_ORIGINS` *(opcional)* | Igual que web | vacío | vacío | vacío |
| `PLATFORM_EMAIL_API_KEY` · `PLATFORM_EMAIL_FROM` *(opcional)* | **= web** | = web | = web | omitir |
| `AI_ANTHROPIC_API_KEY` · `AI_VOYAGE_API_KEY` · `AI_COHERE_API_KEY` *(opcional)* | **= web** (redacción con IA, indexación al guardar productos) | = web | = web | omitir |
| `AI_REDTEAM_ENABLED` · `AI_REDTEAM_TENANT_ID` *(solo staging)* | Endpoint de pruebas de integridad de IA sobre una tienda de prueba. Se apaga solo en producción | omitir | `true` + uuid | omitir |
| `RETENTION_AUDIT_DAYS` · `RETENTION_EMAIL_DAYS` *(opcional, HU-185)* | Días de auditoría (mín. 365, default 400) y de registro de correos (mín. 30, default 180) | vacío | vacío | vacío |
| `CLOUDFLARE_CDN_ZONE_ID` · `CLOUDFLARE_CDN_API_TOKEN` *(opcional, HU-515)* | Zona de Cloudflare y **token** «Zone → Cache Purge» para purgar al publicar | zona prod | zona staging | omitir |

## 3. merkiai-console (plataforma · `apps/console`)

| Variable | Descripción | Producción | Staging | Test |
|---|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase de **plataforma** (tenants, planes, suscripciones) | propio | propio | propio |
| `SUPABASE_SERVICE_ROLE_KEY` | **Secret key** de plataforma | propio | propio | propio |
| `ADMIN_APP_URL` | URL del admin (llamadas internas: dueños, barridos, cartera, membresías) | admin prod | admin staging | admin test |
| `INTERNAL_API_SECRET` | **= web/admin/pos** | compartido | compartido | compartido |
| `CRON_SECRET` | **Secreto de Vercel Cron** (≥ 16 chars) para los barridos | propio | propio | propio |
| `NEXT_PUBLIC_HEXCLAVE_PROJECT_ID` · `NEXT_PUBLIC_HEXCLAVE_PUBLISHABLE_CLIENT_KEY` · `HEXCLAVE_SECRET_SERVER_KEY` | Stack **consola** (operadores); la server key es **secreta** | propio | propio | propio |
| `NEXT_PUBLIC_ADMIN_HEXCLAVE_PROJECT_ID` · `NEXT_PUBLIC_ADMIN_HEXCLAVE_PUBLISHABLE_CLIENT_KEY` · `ADMIN_HEXCLAVE_SECRET_SERVER_KEY` | Stack **admin** (crea equipos y dueños). = admin | = admin | = admin | = admin |
| `CONSOLE_REQUIRE_2FA` | 2FA obligatorio para operadores | `true` | `true` | vacío |
| `AWS_ACCESS_KEY_ID` · `AWS_SECRET_ACCESS_KEY` | **Llaves IAM** de `merkiai-<env>-vault` (abren el vault; root of trust) | propio | propio | omitir |
| `AWS_REGION` · `MERKIAI_VAULT_KEY_ALIAS` | Región y alias de la KEK (`alias/merkiai-<env>-tenant-secrets`) | prod | dev | omitir |
| `PAYZEN_SHOP_ID` · `PAYZEN_PASSWORD` · `PAYZEN_PUBLIC_KEY` | Tienda PayZen **de Merkiai** para cobrar planes (HU-440); la contraseña es **secreta** y firma las IPN | llaves prod | llaves test | llaves test |
| `PAYZEN_API_URL` *(opcional)* | Base de la API (default `https://api.payzen.lat/api-payment/V4`) | omitir | omitir | omitir |
| `BILLING_DUNNING_MAX_ATTEMPTS` · `BILLING_DUNNING_GRACE_DAYS` *(opcional)* | Intentos (default 3) y días de gracia (default 7) antes de suspender | según negocio | omitir | omitir |
| `RESEND_API_KEY` · `BILLING_EMAIL_FROM` | **API key** de Resend y remitente de los correos de facturación de planes | propio | propio | omitir |
| `HOSTING_PROVIDER` | Dominios propios: `vercel` (default) o `cloudflare` (HU-431) | `cloudflare` al migrar | igual | igual |
| `HOSTING_ZONE_ID` · `HOSTING_CNAME_TARGET` | Zona de Merkiai en Cloudflare y CNAME que usan los comerciantes | prod | staging | test |
| `HOSTING_API_TOKEN` | **Token** del proveedor (con Cloudflare se guarda en el vault desde la consola; esta env es respaldo) | token | token | omitir |
| `HOSTING_PROJECT_ID` · `HOSTING_TEAM_ID` · `HOSTING_A_RECORD` | Solo con `vercel` (se retiran al pasar a Cloudflare) | web prod | web staging | web test |

## 4. merkiai-pos (cajas · `apps/pos`)

Sin Stack Auth ni service-role: la caja usa su credencial de dispositivo y el cliente RLS de máquina.

| Variable | Descripción | Producción | Staging | Test |
|---|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` · `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase de **tienda** | = web | = web | = web |
| `SUPABASE_JWT_PRIVATE_KEY` · `SUPABASE_JWT_KID` (o `SUPABASE_JWT_SECRET`) | **Firma** del JWT de máquina | = web | = web | = web |
| `CREDENTIALS_ENCRYPTION_KEYS` · `CREDENTIALS_ENCRYPTION_REQUIRED` | **Llavero** que sella la clave de datos de cada caja | = admin | = admin | = admin |
| `CONSOLE_URL` · `INTERNAL_API_SECRET` | Consola del ambiente y **secreto** compartido | = web | = web | = web |
| `NEXT_PUBLIC_SITE_URL` | Storefront del ambiente (enlaces) | = web | = web | = web |
| `SUPABASE_SERVICE_ROLE_KEY` · `PLATFORM_EMAIL_*` · `AI_*` | Las leen paquetes compartidos en rutas que la caja no usa | **omitir** | omitir | omitir |

## 5. Observabilidad (web, admin, consola y caja)

| Variable | Descripción | Producción | Staging | Test |
|---|---|---|---|---|
| `SENTRY_DSN` · `NEXT_PUBLIC_SENTRY_DSN` | DSN de Sentry (servidor / navegador); un proyecto común o uno por app | recomendado | opcional | omitir |
| `SENTRY_ENVIRONMENT` · `NEXT_PUBLIC_SENTRY_ENVIRONMENT` | `production` · `staging` · `test` | `production` | `staging` | — |
| `SENTRY_TRACES_SAMPLE_RATE` · `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` | Muestreo de trazas (`0` = solo errores) | `0.1` | `0` | — |
| `SENTRY_AUTH_TOKEN` *(opcional, solo build)* | **Token** para subir source maps | opcional | omitir | omitir |
| `OTEL_EXPORTER_OTLP_ENDPOINT` · `OTEL_EXPORTER_OTLP_HEADERS` · `OTEL_SERVICE_NAME` *(opcional, HU-199)* | Colector OTLP/HTTP, **cabeceras** con la llave del APM y nombre del servicio (`merkiai-web`, `merkiai-admin`, …). Sin endpoint solo se propagan los ids | recomendado | opcional | omitir |

## 6. GitHub Actions (Settings → Secrets and variables)

### 6.1 Por Environment

| Nombre | Tipo | `test` | `staging` | `production` |
|---|---|---|---|---|
| `TEST_DATABASE_URL` | Secret | URI Postgres **tienda** test (Session pooler, 5432) | URI tienda staging | — |
| `STORE_DATABASE_URL` | Secret | — | — | URI tienda prod (permiso DDL) |
| `PLATFORM_DATABASE_URL` | Secret | URI plataforma test | URI plataforma staging | URI plataforma prod |
| `DEDICATED_DATABASE_URLS` *(opcional, HU-200)* | Secret | — | si hay BDs dedicadas | DSN de BDs dedicadas (coma o líneas) |
| `E2E_INTERNAL_SECRET` | Secret | = `INTERNAL_API_SECRET` test | = staging | — |
| `HEXCLAVE_SECRET_SERVER_KEY` | Secret | Stack **admin** test | Stack admin staging | — |
| `E2E_ADMIN_EMAIL` · `E2E_ADMIN_PASSWORD` | Secret | admin de prueba | admin de prueba | — |
| `E2E_WEB_URL` · `E2E_ADMIN_URL` · `E2E_CONSOLE_URL` · `E2E_POS_URL` | Variable | URLs de test (`E2E_POS_URL` opcional) | URLs de staging | — |
| `E2E_TENANT_ID` · `E2E_TENANT_HOST` | Variable | `…0001` · `e2e.test.merkiai.com` | `…0001` · `e2e.staging.merkiai.com` | — |
| `NEXT_PUBLIC_STACK_API_URL` · `HEXCLAVE_PROJECT_ID` · `HEXCLAVE_PUBLISHABLE_CLIENT_KEY` | Variable | Stack admin test | Stack admin staging | — |
| `INTERNAL_API_SECRET` | Secret | — | = staging (pruebas de IA) | — |
| `STAGING_ADMIN_URL` | Variable | — | admin staging (HU-476) | — |
| `GISKARD_LLM_MODEL` · `GISKARD_EMBEDDING_MODEL` *(opcional)* | Variable | — | modelos del escaneo Giskard | — |
| `GISKARD_JUDGE_API_KEY` *(opcional)* | Secret | — | **llave** del modelo juez | — |
| `PROD_WEB_URL` | Variable | — | — | tienda real (smoke de solo lectura) |

Deployment branches: `test` → rama `test`; `staging` → `develop`; `production` → `main` con
**required reviewers** (aprueba las migraciones de producción).

### 6.2 Del repositorio

| Nombre | Tipo | Uso |
|---|---|---|
| `FREQUENT_CRONS` | Variable | `on` para disparar desde Actions los barridos frecuentes mientras Vercel esté en Hobby |
| `CRON_CONSOLE_URL` · `CRON_SECRET` | Variable · Secret | Consola y `CRON_SECRET` de esos barridos |
| `AWS_CDK_DIFF_ROLE_ARN` · `AWS_REGION` | Variable | Rol OIDC de solo lectura para `cdk diff` en PRs (HU-517) |
| `CLOUDFLARE_CDN_ZONE_ID` · `CLOUDFLARE_ANALYTICS_TOKEN` | Variable · Secret | Métricas del borde en el reporte DORA (HU-518) |

## 7. Solo en la máquina del operador

| Nombre | Uso |
|---|---|
| `DATABASE_URL` · `PLATFORM_DATABASE_URL` | `node scripts/migrate.mjs` en local (plan o `--apply`) |
| `PROMOTE_SOURCE_URL` · `PROMOTE_TARGET_URL` | **DSN** de origen y destino para `scripts/promote-tenant.mjs` (HU-200). Nunca en Vercel ni GitHub |
| `GITHUB_TOKEN` | Token admin para `scripts/setup-branch-protection.mjs` |

## 8. Configuración por tienda (no son variables)

Se cargan en el panel de cada tienda y se guardan **cifradas** con el llavero
(`CREDENTIALS_ENCRYPTION_KEYS`) en `integration_instances`:

| Integración | Dónde | Webhook que se registra en el proveedor |
|---|---|---|
| Wompi, Mercado Pago, Bold, Tu Compra, PayZen propio | Configuración → Pagos | `https://<dominio-tienda>/api/webhooks/<proveedor>` |
| **Stripe** (HU-108) | Configuración → Pagos (llave secreta + secreto del webhook) | `/api/webhooks/stripe` · eventos `checkout.session.*` |
| **PayPal** (HU-108) | Configuración → Pagos (Client ID, Secret, entorno, Webhook ID) | `/api/webhooks/paypal` · `CHECKOUT.ORDER.APPROVED`, `PAYMENT.CAPTURE.*` |
| Merkiai Pagos (HU-441) | La activa el operador en la consola | IPN en la consola |
| Skydropx | Configuración → Envíos | `https://<dominio-tienda>/api/webhooks/skydropx` (la tienda se resuelve por el dominio; con BD dedicada es obligatorio usar el dominio) |
| Resend / SMTP | Configuración → Correo de la tienda | Resend: `/api/webhooks/email` (`email.bounced`, `email.complained`) |
| Beehiiv / Mailchimp / Brevo | Configuración → Píxeles y email-marketing | `/api/webhooks/newsletter?token=<token>` |
| WhatsApp Cloud / Twilio | Configuración → WhatsApp y SMS | — |
| Factura electrónica (proveedor DIAN) | Configuración → Factura electrónica | según el proveedor |

## 9. Destino de cada variable (env · vault · retiro)

| Clase | Variables | Dónde viven |
|---|---|---|
| **Bootstrap (siempre en env)** | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `MERKIAI_VAULT_KEY_ALIAS`, `INTERNAL_API_SECRET` | env (abren el vault) |
| **Infra por ambiente** | Supabase, Stack, URLs, `PREVIEW_SIGNING_SECRET`, flags, `TENANT_RESOLUTION_STRICT`, `STORAGE_*`, `UPSTASH_*`, `CDN_*`, observabilidad | env por ambiente |
| **Billing de plataforma** | `PAYZEN_*`, `RESEND_API_KEY`, `BILLING_*`, `CRON_SECRET` | env de la consola |
| **Por tienda (nunca en env)** | Pasarelas, envíos, correo, newsletter, mensajería, DIAN; token del medio de pago del plan; tiendas dedicadas | `integration_instances` cifrado / kms-vault / `tenant_infra_config` |
| **Con celdas (E26)** | Las `SUPABASE_*` de web/admin pasarán a resolverse por celda | kms-vault + `infra_cells` |
| **Retiradas (borrar en Vercel)** | `MAINTENANCE_MODE` (v400), `CONTROL_PLANE_URL`, `DRAFT_SECRET`, `NEXT_PUBLIC_DRAFT_SECRET`, `DOMAIN_A_RECORD`, `DOMAIN_CNAME_TARGET`; con Cloudflare: `HOSTING_PROJECT_ID`, `HOSTING_TEAM_ID`, `HOSTING_A_RECORD` | — |

## 10. Reglas transversales

- `INTERNAL_API_SECRET`, `PREVIEW_SIGNING_SECRET` y `CREDENTIALS_ENCRYPTION_KEYS`: **iguales entre
  las apps del mismo ambiente**, **distintos entre ambientes**.
- web, admin y pos usan el Supabase de **tienda**; la consola, el de **plataforma**.
- El Stack **admin** es el mismo en `merkiai-admin` (`HEXCLAVE_*`) y en la consola (`ADMIN_HEXCLAVE_*`).
- `TENANT_RESOLUTION_STRICT=true` en los tres ambientes; `DEFAULT_TENANT_ID` se omite.
- **Llaves de producción solo en producción** (PayZen, Stripe/PayPal live de las tiendas, AWS).
- `STORAGE_RLS_ENFORCED=true` solo después de aplicar `e17/77_storage_rls.sql`.
- Orden de despliegue: **consola primero** (o a la vez) que web, admin y pos.
- Crons de la consola en `apps/console/vercel.json` con `CRON_SECRET` (fail-closed sin él).

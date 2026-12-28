# CI/CD y flujo de ramas — Merkiai

Automatización de integración y despliegue con **tres entornos** mapeados a tres
ramas. GitHub Actions corre las validaciones (CI + E2E) y **Vercel** despliega por
rama. Las pruebas E2E se definen en `apps/e2e` (guía: `docs/E2E-PRUEBAS.md`).

---

## 1. Ramas y entornos

| Rama | Entorno | Propósito | Despliega a |
|------|---------|-----------|-------------|
| `test` | **Test** | Validar features integradas con **E2E** antes de staging | Vercel Preview (proyecto/entorno *test*) + Supabase branch *test* |
| `develop` | **Staging** | Integración continua, QA manual, demo | Vercel Preview (staging) + Supabase branch *staging* |
| `main` | **Producción** | Release estable | Vercel **Production** + Supabase producción |

**Flujo de promoción (el que se usa desde v300):**

```
feature/* ──merge --no-ff──▶ develop ──fast-forward──▶ test ──fast-forward──▶ main
   (CI local)                (CI + E2E staging)        (CI + E2E test)         (CI · smoke prod)
```

- Cada cambio vive en una rama `feature/*` (o `docs/*`, `fix/*`) y se integra en `develop` con
  `git merge --no-ff` (un commit de merge por versión, p. ej. «Merge feature/paypal (v399)»).
- `test` y `main` avanzan por **fast-forward** al mismo commit de `develop`: las tres ramas quedan
  idénticas tras cada versión y producción recibe exactamente lo probado.
- **Antes** de llevar una versión con migraciones a un ambiente, se aplican sus migraciones en ese
  ambiente (workflow **Migraciones**). Las migraciones son aditivas: el código anterior sigue
  funcionando con la base ya migrada.
- Con la protección de ramas activa (§4), el avance de `develop`/`main` se hace por *pull request*
  (`feature → develop`, `develop → test`, `develop → main`) con los mismos commits.
- Runbook de cada versión: §9.

---

## 2. Workflows (GitHub Actions)

- **`.github/workflows/ci.yml`** — en push/PR a `test`/`develop`/`main`: **guard de variables
  de entorno** (`scripts/check-env-docs.mjs`, HU-364: falla si el código usa una variable no
  documentada en `.env.example`), **guard de conexiones por tenant** (`scripts/check-db-clients.mjs`,
  HU-438: ningún cliente de datos fuera de la fábrica única), **guard de consultas**
  (`scripts/check-db-queries.mjs`, HU-439: trinquete por archivo en `scripts/db-queries-baseline.json`;
  falla si aparece una consulta `.from(`/`.rpc(` nueva en las apps), `type-check`, `lint`, `test` (unitarias/integración, vía Turbo).
  Gate rápido, sin red externa.
- **`ci.yml` · job `RLS · Postgres real`** (HU-444) — levanta `postgres:16-alpine` como servicio y corre `with-tenant.pg.test.ts`: verifica que `withTenant` + las políticas RLS reales aíslan por tenant con un driver directo (sin PostgREST).
- **`ci.yml` · job `E2E · Type-check`** — compila la suite `apps/e2e` (sin navegadores) para que una spec rota no llegue al entorno.
- **`.github/workflows/smoke.yml`** — **post-despliegue a producción** (cuando Vercel reporta un deploy exitoso a *Production*, o a mano): corre solo las pruebas `@smoke` del storefront contra `vars.PROD_WEB_URL`, **de solo lectura** (sin seed, sin sesión, sin pedidos). Environment `production`.
- **`.github/workflows/e2e.yml`** — en push a `test` (Environment `test`), push a `develop` (Environment `staging`, mismos nombres de secretos) y PR hacia `develop` (o manual):
  **aprovisiona el entorno** (`scripts/e2e-provision.sh`), instala Playwright y
  corre la suite **contra el entorno desplegado** (no reconstruye el stack en el
  runner, porque depende de Stack Auth y del control-plane). Sube el `playwright-report`.

> **Provisioning automático (`scripts/e2e-provision.sh`), idempotente, en 3 capas:**
> 1. **Plataforma** (`PLATFORM_DATABASE_URL`): aplica `supabase/platform/*.sql` y
>    siembra el plan **`e2e`** (todas las features on + límites altos) y el **tenant
>    de prueba** (`platform/seeds/e2e.sql`).
> 2. **Tienda** (`DATABASE_URL`): corre `scripts/db-apply.sh` (baseline → `upgrade.sql`
>    → `e17/*.sql` → seeds base) y siembra el **perfil admin** `super_admin`
>    (`seeds/e2e-admin.sql`).
> 3. **Stack Auth**: crea el **usuario admin de prueba** por API de servidor
>    (`apps/e2e/scripts/ensure-stack-user.mjs`; el registro está deshabilitado en el
>    panel). Best-effort: sin las claves `HEXCLAVE_*` avisa y sigue (créalo a mano una vez).
>
> El **catálogo y las operaciones de ejemplo** los siembra la suite al arrancar
> (`global-setup`, `E2E_SEED=1`) reusando el endpoint interno de preset. Todo es
> reejecutable sin duplicar. En local: `DATABASE_URL=… E2E_ADMIN_EMAIL=… pnpm e2e:provision`.

---

## 2.1 Migraciones (HU-363 · F1)

Un solo runner, `scripts/migrate.mjs`, para la base de **plataforma** (`platform/*.sql`) y la de **tienda** (`01_schema.sql` → `upgrade.sql` → `e17/*.sql`):

- Registra lo aplicado en `public.schema_migrations` de cada base (plano, archivo, checksum, fecha) y **solo corre lo pendiente**, cada archivo en su propia transacción y bajo un bloqueo (dos ejecuciones no chocan).
- Si un archivo ya aplicado **cambió**, aborta (no se editan migraciones aplicadas); `--reapply-changed` lo re-aplica a propósito (son idempotentes).
- En una base que ya estaba al día (migrada a mano), la primera ejecución repasa todo sin efecto y desde ahí solo corre lo nuevo.

| Ambiente | Cómo se migra |
|---|---|
| test / staging | **Automático**: el job E2E (`scripts/e2e-provision.sh` → `db-apply*.sh` → runner) en cada push a `test`/`develop`. |
| producción | **Workflow "Migraciones"** (`migrate.yml`, manual): elegir `production`, primero `plan` y luego `apply`. El Environment `production` exige aprobación. **Antes** de mergear a `main`. |

Secretos del Environment `production`: `STORE_DATABASE_URL` y `PLATFORM_DATABASE_URL` (URI Postgres con permiso de DDL; si es single-DB, el mismo valor). En local: `DATABASE_URL=… node scripts/migrate.mjs --plane all` (plan) o `--apply`.

## 3. Despliegue (Vercel, por rama)

Configura el proyecto en Vercel (dashboard → Settings → Git):

- **Production Branch = `main`** → cada push a `main` publica a producción.
- **Preview Deployments** habilitados para `develop` y `test` (y PRs).
- Variables de entorno **por Environment** (Production / Preview): define los valores
  de `develop`/`test` en *Preview* y los de producción en *Production*. Si necesitas
  separar `develop` y `test`, usa dos proyectos Vercel o *Environment Variables* con
  *Git Branch* específico.

Con esto el **deploy es automático por rama** y GitHub Actions actúa como **gate de
calidad** (checks obligatorios antes de mergear). No se añade un workflow de deploy
propio para no duplicar los despliegues de Vercel.

---

## 4. Protección de ramas (GitHub → Settings → Branches)

> **HU-514 · automatizado:** `GITHUB_TOKEN=<token admin> node scripts/setup-branch-protection.mjs owner/repo`
> aplica estas reglas (usa `--dry-run` para verlas). `develop` exige `Lint · Type-check · Unit`,
> `RLS · Postgres real` y **`Gate de promoción`** (E2E críticos); `main` además
> `Infra · CDK synth y pruebas` y 1 aprobación. **Ojo:** con la protección activa ya no se puede
> hacer *push* directo a `develop`/`main`; la promoción pasa a ser por *pull request*.
> El workflow **E2E** corre primero `@critical` (compra con pago aprobado, no sobreventa,
> venta → ledger, aislamiento entre comercios) y el job «Gate de promoción» resume el resultado.

Reglas recomendadas para `develop` y `main`:

- **Require a pull request before merging** (sin push directo).
- **Require status checks to pass**: marca como obligatorios `CI / Lint · Type-check · Unit`
  y, para `develop`, `E2E / Playwright (entorno de pruebas)`.
- **Require branches to be up to date** antes de mergear.
- `main`: además **Require approvals** (1+) y restringe quién puede mergear.

---

## 5. Secretos y variables

> **Fuente única:** `docs/ENV-VARS-MATRIZ.md` §6 (GitHub por Environment y del repositorio) y
> §1–§5 (Vercel por app y ambiente). Lo que sigue es el resumen del Environment `test`.

En GitHub → Settings → Secrets and variables → Actions (y en el *Environment* `test`):

**Variables** (`vars.*`, no sensibles):
`E2E_WEB_URL`, `E2E_ADMIN_URL`, `E2E_CONSOLE_URL`, `E2E_TENANT_ID`, `E2E_TENANT_HOST`,
`NEXT_PUBLIC_STACK_API_URL`, `HEXCLAVE_PROJECT_ID`, `HEXCLAVE_PUBLISHABLE_CLIENT_KEY`.

**Secretos** (`secrets.*`):
`TEST_DATABASE_URL` (Postgres de tienda de pruebas), `PLATFORM_DATABASE_URL` (Postgres
de **plataforma** de pruebas; si es single-DB compartida, repite `TEST_DATABASE_URL`),
`E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD` (usuario admin de prueba en Stack Auth),
`E2E_INTERNAL_SECRET` (= `INTERNAL_API_SECRET` del admin, para el seed del tenant),
`HEXCLAVE_SECRET_SERVER_KEY` (clave de servidor de Stack Auth, para crear el usuario
de prueba automáticamente).

> Si NO configuras las claves `HEXCLAVE_*`, el provisioning salta la creación del
> usuario de Stack Auth y basta con crearlo **una sola vez** a mano en el entorno de
> pruebas (con `E2E_ADMIN_EMAIL`/`E2E_ADMIN_PASSWORD`); el resto sigue siendo automático.

En **Vercel** (por Environment): las variables de runtime de cada app
(`SUPABASE_URL`/claves, Stack Auth, `INTERNAL_API_SECRET`, URLs de control-plane, etc.).
Nunca apuntes el entorno de pruebas a la base de producción.

---

## 6. Puesta en marcha (checklist)

**Estado (v292):** pipeline y suite listos en el repo (CI + type-check E2E, E2E en test/staging, smoke de producción). Lo que sigue son configuraciones **fuera del repo** que debe hacer quien administra las cuentas:

| # | Dónde | Qué | Hecho |
|---|---|---|---|
| 1 | GitHub | Publicar ramas `test` y `develop` | ☐ |
| 2 | Supabase | Bases de **test** y **staging** separadas de producción (cadena de conexión de cada una) | ☐ |
| 3 | Vercel | `main` = Production; previews de `test`/`develop`; variables por Environment (ver `docs/ENV-VARS-MATRIZ.md`) | ☐ |
| 4 | GitHub → Environments | Crear `test`, `staging` y `production`; cargar secretos/variables de §5 en `test` y `staging`; en `production` solo `PROD_WEB_URL` | ☐ |
| 5 | GitHub → Branches | Protección de `develop`/`main` con checks obligatorios `CI / Lint · Type-check · Unit`, `CI / E2E · Type-check` y (en `develop`) `E2E / Playwright` | ☐ |
| 6 | GitHub | Primer PR `feature/*` → `test` y verificar CI + E2E en verde | ☐ |


Las ramas `develop` y `test` ya existen en local. Lo que falta, en orden:

1. **Publicar las ramas** (dispara el primer deploy de preview en Vercel una vez conectado):

   ```bash
   git push -u origin test develop
   ```

   > `git push origin main` publica a **producción**. Hazlo solo cuando quieras release.

2. **Supabase** — crear las bases de **pruebas** y **staging** separadas de producción
   (ver §7 si están en otra cuenta). No hace falta aplicarles el schema a mano: el
   workflow lo hace con `scripts/e2e-provision.sh`. Solo necesitas la **cadena de
   conexión** (`postgres://…`) de cada una.

3. **Vercel** — conectar el repo, fijar `main` como Production branch, habilitar
   previews para `develop`/`test`, y cargar las variables de runtime **por Environment**
   (Production = prod; Preview = test/staging). Nunca apuntes Preview a la base de prod.

4. **GitHub → Settings → Secrets and variables → Actions** — cargar los secretos/
   variables de §5 **en el Environment `test`** (no a nivel de repo, ver §8).

5. **Protección de ramas** (§4) + **protección del Environment `test`** (§8).

6. **Disparar**: abre un PR de `feature/*` → `test` y confirma que CI y luego E2E
   corren en verde. El provisioning crea plan/tenant/perfil/usuario de prueba solo.

> **El tenant de prueba, sus entitlements y el perfil admin ya NO se crean a mano:**
> el workflow los aprovisiona con `scripts/e2e-provision.sh`. Lo único que puede quedar
> manual es el **usuario de Stack Auth** si decides no cargar `HEXCLAVE_SECRET_SERVER_KEY`
> (crearlo una vez). Para montar un entorno local completo:
> `DATABASE_URL=… PLATFORM_DATABASE_URL=… E2E_ADMIN_EMAIL=… E2E_ADMIN_PASSWORD=… pnpm e2e:provision`.

---

## 7. Entornos en cuentas/correos distintos (Vercel y Supabase)

**Sí, es posible y además es lo recomendable.** Producción y pruebas pueden (idealmente
deben) vivir en **proyectos, organizaciones o incluso cuentas/correos diferentes**. El
pipeline no asume una sola cuenta: solo consume **cadenas de conexión** (Supabase) y
**URLs desplegadas** (Vercel) vía secretos/variables. Mientras cada secreto apunte al
entorno correcto, da igual en qué cuenta esté.

Patrones válidos, de más simple a más aislado:

| Patrón | Supabase | Vercel | Aislamiento |
|--------|----------|--------|-------------|
| A — Un proyecto, varios entornos | 1 proyecto + *branches* (prod/staging/test) | 1 proyecto, vars por Environment | Básico |
| B — Proyectos separados | proyectos distintos (misma org) | 1–2 proyectos | Medio |
| **C — Cuentas/orgs separadas (recomendado)** | **org/cuenta de prod ≠ org/cuenta de test** | **team de prod ≠ team de test** | **Alto** |

Recomendaciones para el patrón C (cuentas/correos distintos):

- **Producción en su propia cuenta/org**, con acceso restringido a quien administra
  releases. Pruebas/staging en otra cuenta (o sub-cuenta) con credenciales propias.
- La **separación la define el valor de cada secreto**, no el código: `TEST_DATABASE_URL`
  y `PLATFORM_DATABASE_URL` apuntan a la(s) base(s) de **la cuenta de pruebas**; las vars
  de runtime de producción viven en el Vercel de **la cuenta de prod**. No se cruzan.
- Usa una **identidad de servicio/máquina** (no un correo personal) como dueña de las
  integraciones de CI, para que el pipeline no dependa de la cuenta de una persona.
- Si prod y plataforma comparten base hoy (single-DB), en pruebas puedes repetir el
  mismo valor en `PLATFORM_DATABASE_URL` = `TEST_DATABASE_URL`; cuando separes la
  plataforma a su propio proyecto/cuenta, solo cambias ese secreto, sin tocar código.

> Regla de oro: **ninguna credencial de pruebas debe poder tocar producción**, y
> viceversa. Cuentas separadas lo garantizan por construcción (no hay forma de que una
> clave de test alcance la base de prod si están en organizaciones distintas).

---

## 8. Higiene de seguridad (evitar brechas)

- **Nada de secretos en el repo.** Todo va en GitHub Secrets / Vercel env vars. Los
  archivos `.env.example` y las semillas **no** llevan valores reales (verificado:
  el provisioning solo recibe credenciales por variables de entorno).
- **Secretos en el *Environment* `test`, no a nivel de repo.** Así solo los jobs que
  declaran `environment: test` (como `e2e.yml`) pueden leerlos, y puedes exigir
  **required reviewers** antes de que un workflow los use (Settings → Environments →
  `test` → *Required reviewers* / *Deployment branches* = solo `test`).
- **Mínimo privilegio en las claves.** Usa claves de Supabase/Stack **del entorno de
  pruebas**, nunca las de producción. La `HEXCLAVE_SECRET_SERVER_KEY` es potente (crea
  usuarios): que sea la del proyecto de **test**. Si no quieres cargarla, omítela y crea
  el usuario de prueba a mano una vez (§5).
- **PRs desde forks no reciben secretos** por defecto (comportamiento de Actions): bien,
  no los relajes. Mantén el trigger de E2E en push a `test` y PR interno hacia `develop`.
- **Rotación.** Si una clave se expone, rótala en Supabase/Stack/Vercel y actualiza el
  secreto; como están por entorno, rotar test no afecta prod.
- **`main` protegida** con PR + aprobación + checks obligatorios (§4): ninguna ruta
  llega a producción sin pasar por review y por el pipeline.
- **Logs.** Los scripts no imprimen credenciales (solo nombres de archivo y el email del
  admin de prueba). No añadas `echo` de `DATABASE_URL`/claves en overrides locales.

## Crons de la consola y plan de Vercel

Vercel **Hobby** solo permite crons **diarios**; un horario más frecuente hace fallar el despliegue. Por eso `apps/console/vercel.json` lleva todos los barridos una vez al día:

| Barrido | Hobby (actual) | Con Pro (restaurar) |
|---|---|---|
| `/api/internal/billing/sweep` | `0 11 * * *` | `0 11 * * *` |
| `/api/internal/retention/sweep` | `30 8 * * *` | `30 8 * * *` |
| `/api/internal/carts/sweep` | `15 9 * * *` | `15 * * * *` (cada hora) |
| `/api/internal/webhooks/sweep` | `45 9 * * *` | `*/5 * * * *` |
| `/api/internal/einvoicing/sweep` | `50 9 * * *` | `*/10 * * * *` |

Mientras tanto, los barridos frecuentes los dispara **GitHub Actions** (`.github/workflows/cron-frecuente.yml`), con interruptor:

- `FREQUENT_CRONS` (variable del repositorio): `on` para encender, cualquier otro valor para apagar.
- `CRON_CONSOLE_URL` (variable) y `CRON_SECRET` (secret, igual al `CRON_SECRET` de esa consola en Vercel).
- También se puede ejecutar a mano (Actions → «Barridos frecuentes (consola)» → Run workflow).

Al comprar Pro: restaurar la columna «Con Pro» en `vercel.json` y poner `FREQUENT_CRONS = off`.

---

## 9. Despliegue de cada versión (runbook)

Para cada versión `vNNN` (ver `PROGRESS.md` y la guía de ambientes, §9–§10):

1. **Leer las notas de la versión**: migraciones nuevas (tienda `e17/…` y/o plataforma
   `platform/…`), variables nuevas y configuración externa (webhooks, planes en la consola).
2. **Variables**: si la versión agrega variables, cargarlas en Vercel **antes** de desplegar, en
   el alcance correcto (*Production* en la cuenta de producción; *Preview* + rama `develop` o
   `test` en la cuenta de staging/test). Fuente: `docs/ENV-VARS-MATRIZ.md`.
3. **Migraciones por ambiente** (test → staging → producción): Actions → **Migraciones** →
   Environment · `all` · `plan` (revisar) → `apply` (producción pide aprobación). Con BDs
   dedicadas, el secreto `DEDICATED_DATABASE_URLS` las incluye. Test y staging también se
   migran solos en el job E2E.
4. **Promover**: `develop` (staging) → `test` → `main` (fast-forward). Vercel despliega cada
   rama; la consola primero o a la vez que web/admin/pos.
5. **Verificar**: E2E verdes en staging/test (`Gate de promoción`), smoke de producción verde,
   Sentry sin errores nuevos y, si la versión trae integraciones, su «Verificar» en el panel.
6. **Separación de producción** (tras cambiar variables): exportar con `vercel env pull` a
   `<app>.<prod|staging|test>.env` y correr `node scripts/verify-env-separation.mjs <carpeta>`.

**Rollback:** revertir el merge en `develop` y avanzar de nuevo `test`/`main`, o en Vercel
«Promote» del despliegue anterior. Las migraciones **no** se revierten (son aditivas); cada
archivo trae su bloque `Rollback` comentado si hiciera falta.

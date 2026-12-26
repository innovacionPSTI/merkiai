# Promover una tienda a BD dedicada (HU-200)

Runbook para mover una tienda de la BD compartida (pooled + RLS) a su propia BD,
cuando su plan lo pide (`data_isolation = dedicated`) o por residencia de datos.
La consola marca esos casos en **Tenants → Aislamiento**: «El plan pide más
aislamiento: promover».

La promoción **no reescribe la app**: la fábrica única de conexiones (HU-438)
enruta por `db_ref`. Es **reversible** mientras no se purgue el origen: basta con
volver `db_ref` a compartido.

## Antes de empezar

- La BD dedicada existe (proyecto Supabase propio o Neon) y tienes su DSN.
- Sus llaves (URL, anon, JWT) están registradas como destino dedicado del tenant
  en la consola (HU-362), **sin** cambiar todavía `db_ref`.
- En tu máquina: `psql` y el repo con dependencias instaladas.
- Variables **solo locales** (no van en Vercel ni en GitHub):
  `PROMOTE_SOURCE_URL` (BD compartida del ambiente) y `PROMOTE_TARGET_URL` (dedicada).

## Pasos

1. **Migrar la BD dedicada** con el mismo esquema:
   ```bash
   DATABASE_URL=$PROMOTE_TARGET_URL node scripts/migrate.mjs --plane store --apply
   ```
   Desde aquí, agrega su DSN al secreto `DEDICATED_DATABASE_URLS` del Environment
   para que el workflow **Migraciones** la mantenga al día junto con la compartida.
2. **Plan** (no escribe nada): `node scripts/promote-tenant.mjs --tenant <uuid>`
   — tablas, filas por tabla, ciclos y referencias fuera de `public`.
3. **Copiar**: `node scripts/promote-tenant.mjs --tenant <uuid> --apply`
   — una transacción en el destino, inserciones idempotentes (`on conflict do nothing`),
   secuencias ajustadas. Se puede repetir: solo agrega lo que falte.
4. **Verificar**: `node scripts/promote-tenant.mjs --tenant <uuid> --verify`
   — compara conteos por tabla; si falta algo, repite el paso 3.
5. **Cambiar `db_ref`** en la consola (queda en la auditoría). Para no perder
   escrituras, hazlo en una ventana de bajo tráfico: suspende la tienda unos minutos
   desde la consola (muestra «servicio pausado»), repite 3 y 4 (copia lo nuevo),
   cambia `db_ref` y reactívala.
6. **Purgar el origen** (opcional, días después y con la tienda ya operando en su BD):
   ```bash
   node scripts/promote-tenant.mjs --tenant <uuid> --purge-source --confirm <uuid>
   ```
   Solo procede si el destino tiene todos los datos. **No se puede deshacer.**

Cada paso deja un informe `promocion-<tenant>-<modo>-<fecha>.json` (sin credenciales).

## Volver atrás

Antes de purgar: cambia `db_ref` a compartido en la consola. Si la tienda escribió
datos en la dedicada mientras tanto, cópialos de vuelta con el mismo script
intercambiando `PROMOTE_SOURCE_URL` y `PROMOTE_TARGET_URL`.

## Qué no cubre

- Archivos de Storage (se quedan en el bucket compartido, aislados por prefijo de tenant, HU-283).
- Nivel `schema` (un esquema por tienda en la misma BD): pendiente.
- Costos por destino en la consola (AC-7): pendiente.

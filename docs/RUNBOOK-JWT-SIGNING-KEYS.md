# Runbook · Migrar la firma de tokens de tenant a JWT Signing Keys (HU-446)

Hoy `mintTenantJwt` firma HS256 con el *Legacy JWT secret* (`SUPABASE_JWT_SECRET`).
Con HU-446 acepta además un **JWK privado** (ES256 recomendado, RS256 soportado) y
firma con `kid` en la cabecera. Supabase verifica el token por `kid` contra sus
*JWT Signing Keys*. La RLS por `tenant_id` no cambia.

**Regla:** el tipo de material decide el algoritmo. Si `SUPABASE_JWT_PRIVATE_KEY`
existe se firma con él; si no, HS256 con el legacy secret. Nunca se mezclan.

Ejecutar en orden: **test → staging → producción**, un ambiente a la vez.

## 1. Generar la llave (fuera del repo)

```bash
# Llave EC P-256 en JWK (requiere Node 20+)
node -e "const {generateKeyPair,exportJWK}=require('jose');(async()=>{const {privateKey}=await generateKeyPair('ES256',{extractable:true});const j=await exportJWK(privateKey);j.kid=require('crypto').randomUUID();console.log(JSON.stringify(j))})()"
```

Guarda la salida **solo** en el gestor de secretos del ambiente. No la pegues en
tickets, chats ni commits.

## 2. Importarla en Supabase como *standby*

Supabase › Project Settings › JWT Keys › *Import* → pegar el JWK privado →
dejarla en estado **standby**. Anotar el `kid` que muestra el panel; debe coincidir
con el del JWK.

## 3. Configurar la app (web + admin, mismo valor)

| Variable | Valor |
|---|---|
| `SUPABASE_JWT_PRIVATE_KEY` | JWK privado en una línea |
| `SUPABASE_JWT_KID` | `kid` (solo si el JWK no lo trae) |
| `SUPABASE_JWT_SECRET` | se mantiene durante la transición |

Para un **tenant dedicado**, el secreto `secret_ref_jwt_secret` de su
`tenant_infra_config` puede contener el JWK privado de *su* proyecto en lugar del
legacy secret (el vault lo entrega igual). Si falta, la firma falla cerrada.

## 4. Rotar a *in use*

1. Desplegar web y admin con las variables nuevas.
2. En Supabase, pasar la llave importada de *standby* a **in use**.
3. Verificar (abajo).
4. Esperar al menos **1 h** (TTL de los tokens de tenant) antes del paso 5.

## 5. Revocar el legacy secret

Supabase › JWT Keys › *Legacy JWT secret* → **revoke**. Después, quitar
`SUPABASE_JWT_SECRET` de web y admin y volver a desplegar.

## Verificación por ambiente

- Storefront: catálogo y PDP cargan (rol `anon` + `tenant_id`).
- Cuenta del comprador: "Mis pedidos" muestra solo los suyos (rol `authenticated`).
- Panel: listado de productos y edición (claim `is_admin`).
- Aislamiento: con un token del tenant A no se ven filas del B (suite E2E de aislamiento).
- En los logs de PostgREST no aparecen errores `PGRST301` (firma no válida).

## Reversión

Antes del paso 5: quitar `SUPABASE_JWT_PRIVATE_KEY` y redesplegar. La app vuelve a
HS256 con el legacy secret, que Supabase sigue aceptando. Después del paso 5 la
reversión exige reimportar o crear un nuevo secreto: por eso se espera el TTL y
se verifica antes de revocar.

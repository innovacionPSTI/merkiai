# Cloudflare delante del storefront: caché por comercio y dominios (HU-515 · HU-516)

Runbook de activación por ambiente (test → staging → producción). El código ya está
listo; lo que sigue es configuración en Cloudflare y variables de entorno.

## 1. Qué hace el código

| Pieza | Dónde | Comportamiento |
|---|---|---|
| Política de caché de borde | `packages/tenancy/src/edge-cache.ts` (pura, con pruebas) | Decide `CDN-Cache-Control` para cada respuesta del storefront. Solo lo **público y anónimo** se cachea; todo lo demás sale `no-store` en el borde |
| Middleware del storefront | `apps/web/src/middleware.ts` | Emite `CDN-Cache-Control` y `Cache-Tag: host:<host>` (el navegador no los usa; Next.js no los pisa) |
| Purga al publicar | `apps/admin/src/lib/cdn.ts` + `packages/database/src/providers/cdn/cloudflare.ts` | Contenido, productos, categorías, menú, temas y configuración: al guardar con éxito se purgan los hosts del comercio (subdominio, dominio propio y `www`). Mínimo 10 s entre purgas del mismo comercio. No-op sin credenciales |
| Dominios por comercio | consola → Infraestructura → «Piloto de dominios en Cloudflare» | Pasa un comercio (y sus dominios) a Cloudflare for SaaS, consulta el estado TLS y mide el tiempo de activación |

**Qué se cachea** (TTL por variable, en segundos):

| Ruta | Default | Variable |
|---|---|---|
| `/robots.txt`, `/sitemap.xml` | 3600 | `CDN_CRAWL_TTL` |
| `/api/search/suggest`, `/api/locales` | 60 | `CDN_API_TTL` |
| HTML público (sin sesión, sin vista previa, sin `Set-Cookie`) | **0 = apagado** | `CDN_HTML_TTL` (máx. 600) |
| `/checkout`, `/cart`, `/account`, `/pagar-saldo`, `/archivos`, `/handler`, `/api/*` (salvo las de arriba), con sesión o vista previa | nunca | — |

**Por qué el HTML va apagado por defecto:** la CSP usa un *nonce* por petición. Si el HTML
se cachea, todos los visitantes reciben el mismo nonce durante el TTL. La CSP sigue
funcionando, pero un nonce fijo debilita la defensa contra XSS. Actívalo con un TTL
corto (60–120 s) solo después de revisar el contenido que publican los comercios, o
cuando se implemente la reescritura de nonce en el borde.

**Llave de caché por comercio:** la llave por defecto de Cloudflare incluye el *host*,
así que cada comercio (subdominio o dominio propio) tiene su propia copia. No uses
reglas que ignoren el host en la llave.

## 2. Configuración en Cloudflare (una vez por zona)

1. **Zona** de la plataforma (p. ej. `merkiai.com`) con el proxy (nube naranja) en los
   registros del storefront. El origen sigue siendo Vercel (HU-435 lo moverá después).
2. **Cache Rule** «Storefront»: *Hostname* coincide con la zona y los custom hostnames →
   *Eligible for cache*, **Edge TTL: «Use cache-control header if present»** y en
   *Status code TTL* solo `200` con caché (los demás «no store»). Así una página de
   error nunca queda en caché.
3. **Seguridad administrada (incluida):** *Managed Rules* (WAF de Cloudflare) y
   protección DDoS HTTP en modo predeterminado; *Bot Fight Mode* opcional. No se
   escriben reglas a la medida (fuera de alcance).
4. **Medios en R2** (HU-432, ya en código): bucket R2 + dominio público
   (`media.<zona>`), y en web/admin `STORAGE_PROVIDER=r2` con `STORAGE_S3_*` y
   `STORAGE_PUBLIC_BASE_URL` (ver `docs/ENV-VARS-MATRIZ.md`). Migrar los archivos
   existentes antes de cambiar el proveedor.
5. **Token de purga:** *API Tokens → Create* con permiso **Zone · Cache Purge · Purge**
   solo sobre la zona. En el **admin**: `CLOUDFLARE_CDN_ZONE_ID` y `CLOUDFLARE_CDN_API_TOKEN`.
6. **Token de analítica** (para el indicador de caché, HU-518): permiso
   **Zone · Analytics · Read**. En GitHub: secreto `CLOUDFLARE_ANALYTICS_TOKEN` y variable
   `CLOUDFLARE_CDN_ZONE_ID`.

## 3. Dominios propios (Cloudflare for SaaS, HU-431/HU-516)

1. En la zona: *SSL/TLS → Custom Hostnames* → **fallback origin** (p. ej.
   `origin.merkiai.com`, proxied, apuntando al storefront) y un **CNAME target** para
   los comerciantes (p. ej. `tiendas.merkiai.com`).
2. Consola: `HOSTING_ZONE_ID`, `HOSTING_CNAME_TARGET` y el token (permiso
   *SSL and Certificates: Edit*) cargado en **Infraestructura → Dominios propios**
   (se cifra en el vault). `HOSTING_PROVIDER` puede quedar en `vercel`.
3. Aplicar la migración de plataforma `platform/17_hosting_pilot.sql`.
4. **Piloto:** en *Piloto de dominios en Cloudflare*, «Pasar a Cloudflare» en 1–3
   comercios. Se dan de alta sus dominios (validación TXT: el certificado queda listo
   antes de tocar el DNS). El comerciante cambia su CNAME al destino; «Consultar estado
   en Cloudflare» registra cuándo quedó activo (mediana y p90 de activación).
5. Para volver atrás: «Volver al global» (el comercio usa de nuevo `HOSTING_PROVIDER`).
6. Cuando el piloto esté estable: `HOSTING_PROVIDER=cloudflare` para todos.

## 4. Verificación

```bash
# cabeceras que emite el origen (sin Cloudflare): no-store en checkout, TTL en robots
curl -sI https://<tienda>/checkout | grep -i cdn-cache-control
curl -sI https://<tienda>/robots.txt | grep -iE 'cdn-cache-control|cache-tag'
# con Cloudflare: la segunda petición debe ser HIT
node scripts/edge-probe.mjs https://<tienda>/robots.txt https://<tienda>/checkout --n 20
```

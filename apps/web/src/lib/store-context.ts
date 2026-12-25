/**
 * Contexto de tienda por request (HU-217).
 *
 * ÚNICA fuente de verdad del tenant activo y su "chrome" (config/nav/footer/tema).
 * Resuelve el tenant por host (RLS) y trae todo lo compartido UNA sola vez por
 * request gracias a `React.cache`: aunque lo llamen el root layout, el
 * `<StoreShell>` y varias páginas, la resolución + las queries corren una vez.
 *
 * Con esto el tenant-scoping del storefront vive en un solo lugar (imposible de
 * olvidar) y es la base reutilizable para el sistema de Templates: los datos
 * (repositorio + este contexto) son estables; solo cambia la presentación.
 */
import { cache } from 'react'
import { notFound } from 'next/navigation'
import { MissingTenantContextError, resolveFeature, featureAllowed, FEATURES } from '@merkiai/tenancy'
import { headers } from 'next/headers'
import { getStoreConfig, getFooterPages, getNavTree, getActiveTheme, listSubportals, subportalForPath, normalizeLayoutVariants, type Subportal } from '@merkiai/database'
import { getRequestCatalogDb } from './tenant-db'
import { resolveTenant } from './tenant-context'

export const getStoreContext = cache(async () => {
  const { tenantId, entitlements } = await resolveTenant()
  const db = await getRequestCatalogDb()
  const [config, footerPages, navItems, theme] = await Promise.all([
    getStoreConfig(db, tenantId).catch(() => null),
    getFooterPages(db).catch(() => []),
    getNavTree(db).catch(() => []),
    getActiveTheme(db).catch(() => null),
  ])
  // HU-121: la "plantilla" = tema (paleta) + su layout. El layout efectivo lo
  // manda el tema activo; si no declara uno, cae al legacy de store_config y
  // finalmente a 'default'.
  const template = theme?.template || config?.template || 'default'
  // HU-173 · peldaño e-commerce. Default true (fail-open); un plan "vitrina"
  // lo pone en false y la UI oculta carrito/compra (el checkout ya se bloquea
  // server-side). El render del catálogo nunca se afecta.
  const ecommerceEnabled = resolveFeature(entitlements, FEATURES.ECOMMERCE)
  // HU-122a · variantes de disposición elegidas por la tienda (mandan sobre la plantilla).
  // Si el plan apaga «Disposición del sitio», manda la plantilla (lo guardado no se borra).
  const layoutVariants = featureAllowed(entitlements, FEATURES.LAYOUT_VARIANTS) ? normalizeLayoutVariants(config?.layout_variants) : {}
  // HU-153 · avisos por WhatsApp/SMS habilitados por el plan (fail-open).
  const messagingEnabled = featureAllowed(entitlements, FEATURES.MESSAGING)
  return { tenantId, db, config, navItems, footerPages, theme, template, layoutVariants, entitlements, ecommerceEnabled, messagingEnabled }
})

export type StoreContext = Awaited<ReturnType<typeof getStoreContext>>

/**
 * Igual que `getStoreContext`, pero traduce un tenant no resuelto (modo estricto
 * de HU-229 → `MissingTenantContextError`) en un **404 limpio** en vez de un 500.
 * Úsalo en las superficies del storefront (StoreShell, páginas). El root layout
 * puede seguir usando `getStoreContext().catch(...)` para degradar el chrome.
 */
export async function requireStoreContext(): Promise<StoreContext> {
  try {
    return await getStoreContext()
  } catch (e) {
    if (e instanceof MissingTenantContextError) notFound()
    throw e
  }
}

/**
 * E23 · HU-341 · sub-portal de la petición (por el primer segmento de la ruta,
 * que el middleware deja en `x-pathname`) con su menú; sin sub-portal → null.
 * Si el sub-portal aún no tiene menú propio, se usa el del portal principal.
 */
export const getSubportalContext = cache(async (): Promise<{ subportal: Subportal; navItems: StoreContext['navItems'] } | null> => {
  const ctx = await getStoreContext().catch(() => null)
  if (!ctx || !resolveFeature(ctx.entitlements, FEATURES.SUBPORTALS)) return null
  const path = (await headers()).get('x-pathname')
  if (!path || path === '/') return null
  const list = await listSubportals(ctx.db, { onlyEnabled: true }).catch(() => [])
  const key = subportalForPath(path, list)
  const subportal = key ? list.find((x) => x.key === key) ?? null : null
  if (!subportal) return null
  const own = await getNavTree(ctx.db, subportal.key).catch(() => [])
  return { subportal, navItems: own.length ? own : ctx.navItems }
})

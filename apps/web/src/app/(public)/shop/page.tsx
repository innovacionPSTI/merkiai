import { getProductsPage, getCatalogFacets, getTemplateVariant, getVariantTypes, buildSwatchColorMap } from '@merkiai/database'
import ShopClient from '@/components/shop/ShopClient'
import { getRequestCatalogDb } from '@/lib/tenant-db'
import { requireStoreContext } from '@/lib/store-context'
import { parseShopUrl } from '@/lib/shop-filters'
import { semanticProductIds } from '@/lib/semantic-search'
import { resolveTenant } from '@/lib/tenant-context'
import type { Metadata } from 'next'
import { localize, alternatesFor } from '@/lib/request-locale'

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: 'Tienda',
    description: 'Explora nuestra selección de productos.',
    // HU-462 · canónica + hreflang por idioma.
    alternates: await alternatesFor('/shop').catch(() => undefined),
  }
}

// E17/HU-157 + HU-270: catálogo del tenant resuelto por Host, paginado en BD.
export const dynamic = 'force-dynamic'

const PAGE_SIZE = 12

export default async function TiendaPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const sp = await searchParams
  const state = parseShopUrl(sp)
  const db = await getRequestCatalogDb()
  // HU-119 · ids por similitud (vacío = solo texto). Nunca rompe la página.
  const semanticIds = state.q
    ? await resolveTenant().then(({ tenantId }) => semanticProductIds(db, tenantId, state.q)).catch(() => [])
    : []

  // HU-270: búsqueda/filtros/orden/paginación resueltos en BD + facetas aparte.
  const [pageResult, facets, ctx, variantTypes] = await Promise.all([
    getProductsPage(db, {
      search: state.q,
      semanticIds,
      categoryId: state.categoria,
      attrs: state.attrs,
      minPrice: state.minPrice,
      maxPrice: state.maxPrice,
      sort: state.orden,
      limit: PAGE_SIZE,
      offset: (state.page - 1) * PAGE_SIZE,
    }).catch(() => ({ products: [], total: 0 })),
    getCatalogFacets(db).catch(() => ({ categories: [], attrFilters: [], priceBounds: null })),
    requireStoreContext().catch(() => null),
    getVariantTypes(true, db).catch(() => []),
  ])

  const gridVariant = getTemplateVariant(ctx?.template, 'product_grid', ctx?.layoutVariants)
  const colorMap = buildSwatchColorMap(variantTypes)

  return (
    <ShopClient
      products={await localize(db, 'product', pageResult.products)}
      total={pageResult.total}
      pageSize={PAGE_SIZE}
      facets={facets}
      state={state}
      gridVariant={gridVariant}
      colorMap={colorMap}
    />
  )
}

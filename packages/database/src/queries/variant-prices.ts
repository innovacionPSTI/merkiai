/**
 * HU-439 · Precios base de variantes y kits para repreciar carrito y checkout
 * (el precio final por mercado/moneda lo calcula `market-pricing`).
 */
import type { Db } from '../client'

export interface VariantPriceRow { id: number; price: number; product_id: number }
export interface VariantPriceCategoryRow extends VariantPriceRow { category_id: number | null }

export async function getVariantPrices(ids: number[], db: Db): Promise<VariantPriceRow[]> {
  if (!ids.length) return []
  const { data } = await db.from('product_variants').select('id, price, product_id').in('id', ids)
  return ((data ?? []) as Array<{ id: number; price: number; product_id: number }>).map((r) => ({ id: r.id, price: r.price, product_id: r.product_id }))
}

/** Igual que `getVariantPrices` + la categoría del producto (para promociones). */
export async function getVariantPricesWithCategory(ids: number[], db: Db): Promise<VariantPriceCategoryRow[]> {
  if (!ids.length) return []
  const { data } = await db.from('product_variants').select('id, price, product_id, products!inner(category_id)').in('id', ids)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map((v) => {
    const prod = Array.isArray(v.products) ? v.products[0] : v.products
    return { id: v.id, price: v.price, product_id: v.product_id, category_id: prod?.category_id ?? null }
  })
}

export async function getBundlePrices(ids: number[], db: Db): Promise<Array<{ id: number; price: number }>> {
  if (!ids.length) return []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (db as any).from('bundles').select('id, price').in('id', ids)
  return (data ?? []) as Array<{ id: number; price: number }>
}

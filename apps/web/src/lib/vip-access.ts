import { listLiveVipGates, customerSegmentIds, resolveProductGate, findCustomerIdByStackId, getVariantPricesWithCategory } from '@merkiai/database'
import type { GateStatus, VipGateCampaign } from '@merkiai/database'
import { stackServerApp } from '@/stack'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'

/**
 * Gating de acceso anticipado VIP (HU-290). Resolución SERVER-SIDE: el storefront
 * nunca confía en la UI. Usa el cliente-máquina (service-role) porque las tablas
 * VIP solo son gestionables por is_admin; la pertenencia del visitante se deriva
 * de su sesión (Stack Auth → customer → segmentos).
 */

export interface VipGateInfo { status: GateStatus; campaign?: VipGateCampaign }

/** Segmentos del visitante actual (o [] si no hay sesión/cliente). */
export async function getViewerSegmentIds(tenantId: string): Promise<number[]> {
  const user = await stackServerApp.getUser().catch(() => null)
  if (!user) return []
  const db = getMachineDb(tenantId)
  return customerSegmentIds(db, await findCustomerIdByStackId(user.id, db))
}

/** Resuelve el gate de un producto para el visitante actual. */
export async function resolveGateForProduct(
  productId: number,
  categoryId: number | null,
): Promise<VipGateInfo> {
  try {
    const { tenantId } = await resolveTenant()
    const db = getMachineDb(tenantId)
    const [gates, memberSegmentIds] = await Promise.all([
      listLiveVipGates(db),
      getViewerSegmentIds(tenantId),
    ])
    return resolveProductGate(gates, { productId, categoryId, memberSegmentIds })
  } catch {
    // Fail-open: si falla la resolución, no bloquear la tienda.
    return { status: 'open' }
  }
}

/**
 * Revalida el acceso VIP de un conjunto de variantes en checkout (AC-4). Dada la
 * lista de variant_ids, mapea a producto/categoría y devuelve los que están
 * bloqueados para el visitante (no deberían poder comprarse).
 */
export async function findLockedVariants(
  tenantId: string,
  variantIds: number[],
): Promise<number[]> {
  if (!variantIds.length) return []
  const db = getMachineDb(tenantId)
  const [gates, memberSegmentIds, variants] = await Promise.all([
    listLiveVipGates(db),
    getViewerSegmentIds(tenantId),
    getVariantPricesWithCategory(variantIds, db),
  ])
  if (gates.length === 0) return []
  const locked: number[] = []
  for (const v of variants) {
    const gate = resolveProductGate(gates, {
      productId: v.product_id,
      categoryId: v.category_id,
      memberSegmentIds,
    })
    if (gate.status === 'locked') locked.push(v.id)
  }
  return locked
}

/**
 * HU-293 · precio de campaña VIP. Para el visitante actual (miembro elegible
 * dentro de la ventana), calcula el descuento total server-side sobre las líneas
 * cuyos productos están en una campaña con `offer_percent`. No hay fuga para
 * no-elegibles (status !== 'vip_member' → sin descuento). Autoridad del servidor.
 */
export async function computeVipMemberDiscount(
  tenantId: string,
  items: Array<{ variant_id: number; qty: number }>,
): Promise<number> {
  if (!items.length) return 0
  const db = getMachineDb(tenantId)
  const [gates, memberSegmentIds, variants] = await Promise.all([
    listLiveVipGates(db),
    getViewerSegmentIds(tenantId),
    getVariantPricesWithCategory(items.map((i) => i.variant_id), db),
  ])
  if (gates.length === 0) return 0
  const vmap = new Map<number, { price: number; product_id: number; category_id: number | null }>()
  for (const v of variants) {
    vmap.set(v.id, { price: Number(v.price), product_id: v.product_id, category_id: v.category_id })
  }
  let discount = 0
  for (const i of items) {
    const m = vmap.get(i.variant_id)
    if (!m) continue
    const gate = resolveProductGate(gates, { productId: m.product_id, categoryId: m.category_id, memberSegmentIds })
    const pct = gate.status === 'vip_member' ? (gate.campaign?.offer_percent ?? 0) : 0
    if (pct > 0) discount += Math.round((m.price * i.qty * pct) / 100)
  }
  return discount
}

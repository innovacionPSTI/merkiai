import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { listPurchases, listSuppliers, listStockItems, listUoms, getPurchaseItems } from '@merkiai/database'
import { requireAdminDb } from '@/lib/admin-context'
import { userCanAccess } from '@/lib/roles'
import { FEATURES as FLAGS } from '@/lib/features'
import { getTenantEntitlements } from '@/lib/entitlements'
import { resolveFeature, FEATURES } from '@merkiai/tenancy'
import PurchasesManager from './PurchasesManager'
import { getAdminTx } from '@/lib/ui-locale'
import FeatureLocked from '@/components/FeatureLocked'

export const metadata: Metadata = { title: 'Compras' }
export const dynamic = 'force-dynamic'

/** E24 · Compras / proveedores (HU-402). Recibir una compra ingresa stock con costo. */
export default async function ComprasPage() {
  const tx = await getAdminTx()
  const { adminUser, db } = await requireAdminDb()
  if (!userCanAccess(adminUser, 'productos')) redirect('/no-autorizado')
  const { entitlements } = await getTenantEntitlements().catch(() => ({ entitlements: null }))
  // HU-529 · sin la función en el plan: aviso con el plan que la incluye (no 404).
  if (!(FLAGS.inventory || resolveFeature(entitlements, FEATURES.INVENTORY))) return <FeatureLocked feature={FEATURES.INVENTORY} />

  const [purchases, suppliers, items, uoms] = await Promise.all([
    listPurchases(db, { limit: 100 }), listSuppliers(db), listStockItems(db, { activeOnly: true }), listUoms(db),
  ])
  const supplierName = new Map(suppliers.map((s) => [s.id, s.name]))

  // Totales por compra (suma de sus líneas).
  const withTotals = await Promise.all(purchases.map(async (p) => {
    const lines = await getPurchaseItems(db, p.id)
    const total = lines.reduce((s, l) => s + l.qty * l.unit_cost, 0)
    return {
      id: p.id, reference: p.reference, status: p.status,
      supplier: p.supplier_id != null ? (supplierName.get(p.supplier_id) ?? '') : '',
      lines: lines.length, total,
    }
  }))

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <PageHeader title={tx("Compras")} description="Registra compras y recíbelas para que la mercancía entre al inventario con su costo." />
        <a href="/api/admin/operations/export?type=purchases" className="rounded-full border border-gray-200 text-brand-primary px-4 py-2 font-brand text-sm hover:bg-slate-50 whitespace-nowrap mt-1">Exportar (CSV)</a>
      </div>
      <PurchasesManager
        initial={withTotals}
        suppliers={suppliers.map((s) => ({ id: s.id, name: s.name }))}
        items={items.map((i) => ({ id: i.id, name: i.name, uom_id: i.uom_id }))}
        uoms={uoms.map((u) => ({ id: u.id, code: u.code }))}
      />
    </div>
  )
}

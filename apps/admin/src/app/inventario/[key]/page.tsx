import { redirect, notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { getStockItem, listMovements, getAvailable, getItemCost, listUoms, getAvailableByLocation, listLocations, listTransfers } from '@merkiai/database'
import { requireAdminDb } from '@/lib/admin-context'
import { userCanAccess } from '@/lib/roles'
import { FEATURES as FLAGS } from '@/lib/features'
import { getTenantEntitlements } from '@/lib/entitlements'
import { resolveFeature, FEATURES } from '@merkiai/tenancy'
import AdjustForm from './AdjustForm'
import EditItemForm from './EditItemForm'
import TransferForm from './TransferForm'
import TransferInbox from './TransferInbox'
import { formatNumber, formatDateTime } from '@merkiai/i18n'
import { T } from '@merkiai/ui'
import { getAdminTx } from '@/lib/ui-locale'

export const metadata: Metadata = { title: 'Kardex' }
export const dynamic = 'force-dynamic'

const TYPE_LABEL: Record<string, string> = {
  purchase: 'Compra', production_consume: 'Consumo producción', production_output: 'Salida producción',
  sale: 'Venta', waste: 'Merma', adjustment: 'Ajuste', transfer: 'Traslado', sample: 'Muestra', return: 'Devolución',
}
function fmt(n: number): string { return formatNumber(n, { maximumFractionDigits: 3 }) }

/** E24 · Kardex de un ítem: historial de movimientos del libro (HU-401). */
export default async function KardexPage({ params }: { params: Promise<{ key: string }> }) {
  const tx = await getAdminTx()
  const { key } = await params
  const { adminUser, db } = await requireAdminDb()
  if (!userCanAccess(adminUser, 'productos')) redirect('/no-autorizado')
  const { entitlements } = await getTenantEntitlements().catch(() => ({ entitlements: null }))
  if (!(FLAGS.inventory || resolveFeature(entitlements, FEATURES.INVENTORY))) notFound()

  const item = await getStockItem(db, key)
  if (!item) notFound()

  const [movs, available, cost, uoms, byLocation, locations] = await Promise.all([
    listMovements(db, { stockItemId: item.id, limit: 200 }),
    getAvailable(db, item.id),
    getItemCost(db, item.id),
    listUoms(db),
    getAvailableByLocation(db, item.id),
    listLocations(db),
  ])
  const uomCode = new Map(uoms.map((u) => [u.id, u.code]))
  const locName = new Map(locations.map((l) => [l.id, l.name]))
  // Mostrar desglose por ubicación solo si hay ubicaciones definidas y algún
  // movimiento quedó asignado a una (E18·HU-177).
  const showByLocation = locations.length > 0 && byLocation.some((b) => b.location_id != null)
  // Transferir requiere multi_location y al menos 2 ubicaciones activas (E18·HU-181).
  const activeLocations = locations.filter((l) => l.active)
  const multiLocation = resolveFeature(entitlements, FEATURES.MULTI_LOCATION)
  const showTransfer = multiLocation && activeLocations.length > 1
  const inTransit = multiLocation ? await listTransfers(db, { status: 'in_transit', stockItemId: item.id, limit: 100 }) : []

  return (
    <div className="space-y-6">
      <PageHeader title={tx("Kardex · {itemName}", { itemName: item.name })} description={tx("Disponible: {available} · Costo unitario: {cost}", { available: fmt(available), cost: cost == null ? '—' : fmt(cost) })} />
      <div className="flex items-center gap-4">
        <a href="/inventario" className="font-brand text-sm text-brand-primary/60 underline"><T>← Volver a Inventario</T></a>
        <a href={`/api/admin/operations/export?type=kardex&item=${item.id}`} className="font-brand text-sm text-brand-primary underline">Exportar kardex (CSV)</a>
        <EditItemForm item={{ id: item.id, name: item.name, item_class: item.item_class, uom_id: item.uom_id, sellable: item.sellable, active: item.active, reorder_point: item.reorder_point ?? null }} uoms={uoms.map((u) => ({ id: u.id, code: u.code }))} />
      </div>
      {showByLocation && (
        <div className="bg-white rounded-2xl p-5 shadow-sm">
          <h2 className="font-display text-brand-primary text-lg mb-3"><T>Disponible por ubicación</T></h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm font-brand max-w-md">
            <tbody>
              {byLocation.map((b) => (
                <tr key={String(b.location_id)} className="border-t border-gray-100 first:border-t-0">
                  <td className="py-2 text-brand-primary/70">{b.location_id != null ? (locName.get(b.location_id) ?? `#${b.location_id}`) : tx("Sin ubicación")}</td>
                  <td className="py-2 text-right tabular-nums text-brand-primary">{fmt(b.available)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}
      <AdjustForm itemId={item.id} uoms={uoms.map((u) => ({ id: u.id, code: u.code }))} />
      {inTransit.length > 0 && (
        <TransferInbox transfers={inTransit.map((t) => ({ id: t.id, from: locName.get(t.from_location_id) ?? `#${t.from_location_id}`, to: locName.get(t.to_location_id) ?? `#${t.to_location_id}`, qty: t.qty, shipped_at: t.shipped_at }))} />
      )}
      {showTransfer && (
        <TransferForm
          itemId={item.id}
          uoms={uoms.map((u) => ({ id: u.id, code: u.code }))}
          locations={activeLocations.map((l) => ({ id: l.id, name: l.name }))}
        />
      )}
      <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm font-brand">
          <thead className="bg-slate-50 text-brand-primary/60 text-xs uppercase">
            <tr>
              <th className="text-left px-4 py-3"><T>Fecha</T></th>
              <th className="text-left px-4 py-3"><T>Tipo</T></th>
              <th className="text-right px-4 py-3"><T>Cantidad</T></th>
              <th className="text-left px-4 py-3"><T>Unidad</T></th>
              <th className="text-left px-4 py-3"><T>Motivo</T></th>
              <th className="text-left px-4 py-3"><T>Referencia</T></th>
            </tr>
          </thead>
          <tbody>
            {movs.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-brand-primary/40"><T>Sin movimientos.</T></td></tr>
            )}
            {movs.map((m) => (
              <tr key={m.id} className="border-t border-gray-100">
                <td className="px-4 py-3 text-brand-primary/70">{formatDateTime(m.created_at)}</td>
                <td className="px-4 py-3">{TYPE_LABEL[m.movement_type] ?? m.movement_type}</td>
                <td className={`px-4 py-3 text-right tabular-nums ${m.direction === 'in' ? 'text-green-700' : 'text-red-600'}`}>
                  {m.direction === 'in' ? '+' : '−'}{fmt(m.qty)}
                </td>
                <td className="px-4 py-3 text-brand-primary/70">{m.uom_id != null ? (uomCode.get(m.uom_id) ?? '') : '—'}</td>
                <td className="px-4 py-3 text-brand-primary/60">{m.reason ?? '—'}</td>
                <td className="px-4 py-3 text-brand-primary/60">{m.ref_type ? `${m.ref_type} ${m.ref_id ?? ''}` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  )
}

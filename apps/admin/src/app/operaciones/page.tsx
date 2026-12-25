import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { inventorySummary, movementsSummarySince, inventoryAlerts, inventoryAlertsByLocation, listLocations } from '@merkiai/database'
import { requireAdminDb } from '@/lib/admin-context'
import { userCanAccess } from '@/lib/roles'
import { FEATURES as FLAGS } from '@/lib/features'
import { getTenantEntitlements } from '@/lib/entitlements'
import { resolveFeature, FEATURES } from '@merkiai/tenancy'
import { formatMoney, formatNumber } from '@merkiai/i18n'
import { T } from '@merkiai/ui'
import { getAdminTx } from '@/lib/ui-locale'
import FeatureLocked from '@/components/FeatureLocked'

export const metadata: Metadata = { title: 'Operaciones' }
export const dynamic = 'force-dynamic'

const CLASS_LABEL: Record<string, string> = { materia_prima: 'Materia prima', insumo: 'Insumo', terminado: 'Terminado', servicio: 'Servicio' }
const TYPE_LABEL: Record<string, string> = {
  purchase: 'Compras', production_consume: 'Consumo producción', production_output: 'Salida producción',
  sale: 'Ventas', waste: 'Merma', adjustment: 'Ajustes', transfer: 'Traslados', sample: 'Muestras', return: 'Devoluciones',
}
function money(n: number): string { return formatMoney(n) }
function num(n: number): string { return formatNumber(n, { maximumFractionDigits: 3 }) }

/** E24 · Tablero de operaciones (HU-409 F1): valor del inventario a costo,
 *  existencias por clase y resumen de movimientos de los últimos 30 días, sobre
 *  las proyecciones del ledger. Las alertas (bajo mínimo, merma) llegan después. */
export default async function OperacionesPage() {
  const tx = await getAdminTx()
  const { adminUser, db } = await requireAdminDb()
  if (!userCanAccess(adminUser, 'productos')) redirect('/no-autorizado')
  const { entitlements } = await getTenantEntitlements().catch(() => ({ entitlements: null }))
  // HU-529 · sin la función en el plan: aviso con el plan que la incluye (no 404).
  if (!(FLAGS.inventory || resolveFeature(entitlements, FEATURES.INVENTORY))) return <FeatureLocked feature={FEATURES.INVENTORY} />

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
  const multiLocation = resolveFeature(entitlements, FEATURES.MULTI_LOCATION)
  const [inv, mov, alerts, locAlerts, locations] = await Promise.all([
    inventorySummary(db), movementsSummarySince(db, since), inventoryAlerts(db),
    multiLocation ? inventoryAlertsByLocation(db) : Promise.resolve([]),
    multiLocation ? listLocations(db) : Promise.resolve([]),
  ])
  const locName = new Map(locations.map((l) => [l.id, l.name]))

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <PageHeader title={tx("Operaciones")} description="Tablero sobre el libro de inventario: valor a costo, existencias por clase y movimientos de los últimos 30 días." />
        <div className="flex gap-2 pt-1">
          {multiLocation && <a href="/operaciones/sedes" className="rounded-full border border-gray-200 text-brand-primary px-4 py-2 font-brand text-sm hover:bg-slate-50"><T>Inventario por sede</T></a>}
          <a href="/api/admin/operations/export?type=valuation" className="rounded-full border border-gray-200 text-brand-primary px-4 py-2 font-brand text-sm hover:bg-slate-50"><T>Exportar valorización</T></a>
          <a href="/api/admin/operations/export?type=movements&days=30" className="rounded-full border border-gray-200 text-brand-primary px-4 py-2 font-brand text-sm hover:bg-slate-50">Exportar movimientos (30d)</a>
        </div>
      </div>

      {/* Alertas (HU-409 F2a) */}
      {alerts.length > 0 && (
        <section className="bg-white rounded-2xl p-5 shadow-sm">
          <h2 className="font-display text-brand-primary text-lg mb-3"><T>Alertas de inventario</T> <span className="font-brand text-sm text-brand-primary/40">({alerts.length})</span></h2>
          <ul className="space-y-2">
            {alerts.map((a) => (
              <li key={a.stock_item_id} className="flex items-center justify-between gap-3 border-t border-gray-100 pt-2 first:border-t-0 first:pt-0">
                <span className="flex items-center gap-2 font-brand text-sm">
                  <span className={`inline-block w-2 h-2 rounded-full ${a.severity === 'critical' ? 'bg-red-500' : 'bg-amber-400'}`} />
                  <a href={`/inventario/${a.key}`} className="text-brand-primary underline">{a.name}</a>
                  <span className="text-brand-primary/50">{a.kind === 'out_of_stock' ? 'agotado' : 'bajo mínimo'}</span>
                </span>
                <span className="font-brand text-sm tabular-nums text-brand-primary/60">{num(a.available)} <T>/ mín</T> {num(a.reorder_point)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Alertas por ubicación (HU-183) */}
      {locAlerts.length > 0 && (
        <section className="bg-white rounded-2xl p-5 shadow-sm">
          <h2 className="font-display text-brand-primary text-lg mb-3"><T>Alertas por ubicación</T> <span className="font-brand text-sm text-brand-primary/40">({locAlerts.length})</span></h2>
          <ul className="space-y-2">
            {locAlerts.map((a, i) => (
              <li key={`${a.stock_item_id}-${a.location_id}-${i}`} className="flex items-center justify-between gap-3 border-t border-gray-100 pt-2 first:border-t-0 first:pt-0">
                <span className="flex items-center gap-2 font-brand text-sm">
                  <span className={`inline-block w-2 h-2 rounded-full ${a.severity === 'critical' ? 'bg-red-500' : 'bg-amber-400'}`} />
                  <a href={`/inventario/${a.key}`} className="text-brand-primary underline">{a.name}</a>
                  <span className="text-brand-primary/50">· {a.location_id != null ? (locName.get(a.location_id) ?? `#${a.location_id}`) : tx("Sin ubicación")}</span>
                  <span className="text-brand-primary/50">{a.kind === 'out_of_stock' ? 'agotado' : 'bajo mínimo'}</span>
                </span>
                <span className="font-brand text-sm tabular-nums text-brand-primary/60">{num(a.available)} <T>/ mín</T> {num(a.reorder_point)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Kpi label={tx("Valor del inventario (a costo)")} value={money(inv.totalValue)} />
        <Kpi label={tx("Ítems activos")} value={String(inv.totalItems)} hint={`${inv.sellableItems} vendibles`} />
        <Kpi label={tx("Movimientos (30 días)")} value={String(mov.total)} />
        <Kpi label={tx("Ítems sin costo")} value={String(inv.withoutCost)} hint="con disponible, sin costo" />
      </div>

      {/* Existencias por clase */}
      <section className="bg-white rounded-2xl p-5 shadow-sm">
        <h2 className="font-display text-brand-primary text-lg mb-3"><T>Existencias por clase</T></h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm font-brand">
          <thead className="text-brand-primary/50 text-xs uppercase">
            <tr><th className="text-left py-1"><T>Clase</T></th><th className="text-right py-1"><T>Ítems</T></th><th className="text-right py-1"><T>Valor a costo</T></th></tr>
          </thead>
          <tbody>
            {inv.byClass.length === 0 && <tr><td colSpan={3} className="py-3 text-brand-primary/40"><T>Sin ítems de inventario.</T></td></tr>}
            {inv.byClass.map((c) => (
              <tr key={c.item_class} className="border-t border-gray-100">
                <td className="py-2 text-brand-primary">{CLASS_LABEL[c.item_class] ?? c.item_class}</td>
                <td className="py-2 text-right tabular-nums text-brand-primary/70">{c.count}</td>
                <td className="py-2 text-right tabular-nums text-brand-primary/70">{money(c.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>

      {/* Movimientos últimos 30 días */}
      <section className="bg-white rounded-2xl p-5 shadow-sm">
        <h2 className="font-display text-brand-primary text-lg mb-3"><T>Movimientos · últimos 30 días</T></h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm font-brand">
          <thead className="text-brand-primary/50 text-xs uppercase">
            <tr>
              <th className="text-left py-1"><T>Tipo</T></th>
              <th className="text-right py-1">N.º</th>
              <th className="text-right py-1"><T>Entradas</T></th>
              <th className="text-right py-1"><T>Salidas</T></th>
              <th className="text-right py-1"><T>Valor entradas</T></th>
            </tr>
          </thead>
          <tbody>
            {mov.byType.length === 0 && <tr><td colSpan={5} className="py-3 text-brand-primary/40"><T>Sin movimientos en el período.</T></td></tr>}
            {mov.byType.map((t) => (
              <tr key={t.movement_type} className="border-t border-gray-100">
                <td className="py-2 text-brand-primary">{TYPE_LABEL[t.movement_type] ?? t.movement_type}</td>
                <td className="py-2 text-right tabular-nums text-brand-primary/70">{t.count}</td>
                <td className="py-2 text-right tabular-nums text-green-700">{t.qtyIn ? num(t.qtyIn) : '—'}</td>
                <td className="py-2 text-right tabular-nums text-red-600">{t.qtyOut ? num(t.qtyOut) : '—'}</td>
                <td className="py-2 text-right tabular-nums text-brand-primary/70">{t.valueIn ? money(t.valueIn) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>
    </div>
  )
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-white rounded-2xl p-5 shadow-sm">
      <p className="font-brand text-xs uppercase tracking-wide text-brand-primary/50">{label}</p>
      <p className="font-display text-brand-primary text-2xl mt-1 tabular-nums">{value}</p>
      {hint && <p className="font-brand text-xs text-brand-primary/40 mt-1">{hint}</p>}
    </div>
  )
}

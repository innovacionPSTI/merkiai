import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader, T } from '@merkiai/ui'
import { inventoryByLocation, listLocations } from '@merkiai/database'
import { requireAdminDb } from '@/lib/admin-context'
import { userCanAccess } from '@/lib/roles'
import { getTenantEntitlements } from '@/lib/entitlements'
import { resolveFeature, FEATURES } from '@merkiai/tenancy'
import { formatNumber } from '@merkiai/i18n'
import { getAdminTx } from '@/lib/ui-locale'
import FeatureLocked from '@/components/FeatureLocked'

export const metadata: Metadata = { title: 'Inventario por sede' }
export const dynamic = 'force-dynamic'

const CLASSES = ['materia_prima', 'insumo', 'terminado', 'servicio'] as const
const CLASS_LABEL: Record<string, string> = { materia_prima: 'Materia prima', insumo: 'Insumo', terminado: 'Terminado', servicio: 'Servicio' }
const num = (n: number) => formatNumber(n, { maximumFractionDigits: 3 })

/**
 * E18 · HU-183 · Inventario por sede: matriz ítem × sede sobre el libro, con
 * filtros (sede, clase, texto, solo bajos), marcas de bajo mínimo y CSV con los
 * mismos filtros. Requiere el permiso de productos y la función multisede.
 */
export default async function InventarioPorSedePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const tx = await getAdminTx()
  const { adminUser, db } = await requireAdminDb()
  if (!userCanAccess(adminUser, 'productos')) redirect('/no-autorizado')
  const { entitlements } = await getTenantEntitlements().catch(() => ({ entitlements: null }))
  // HU-529 · sin la función en el plan: aviso con el plan que la incluye (no 404).
  if (!resolveFeature(entitlements, FEATURES.MULTI_LOCATION)) return <FeatureLocked feature={FEATURES.MULTI_LOCATION} />

  const sp = await searchParams
  const filter = {
    location: sp.location || null,
    itemClass: CLASSES.includes(sp.class as (typeof CLASSES)[number]) ? sp.class! : null,
    q: sp.q?.slice(0, 60) || null,
    onlyLow: sp.low === '1',
  }
  const [rows, allLocations] = await Promise.all([inventoryByLocation(db, filter), listLocations(db, { activeOnly: true })])
  const locations = filter.location ? allLocations.filter((l) => String(l.id) === filter.location) : allLocations
  const qs = new URLSearchParams(Object.entries({ location: filter.location ?? '', class: filter.itemClass ?? '', q: filter.q ?? '', low: filter.onlyLow ? '1' : '' }).filter(([, v]) => v))
  const field = 'rounded-lg border border-gray-200 px-3 py-2 font-brand text-sm'

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <PageHeader title={tx('Inventario por sede')} description={tx('Disponible de cada ítem en cada sede según el libro de inventario. Rojo: agotado o bajo el punto de reorden.')} />
        <div className="flex gap-2 pt-1">
          <a href="/operaciones" className="rounded-full border border-gray-200 text-brand-primary px-4 py-2 font-brand text-sm hover:bg-slate-50"><T>Volver a operaciones</T></a>
          <a href={`/api/admin/operations/export?type=by_location&${qs}`} className="rounded-full bg-brand-primary text-white px-4 py-2 font-brand text-sm"><T>Exportar CSV</T></a>
        </div>
      </div>

      <form className="bg-white rounded-2xl p-4 shadow-sm flex flex-wrap items-end gap-3" method="get">
        <label className="block text-xs text-brand-primary/60"><T>Sede</T>
          <select name="location" defaultValue={filter.location ?? ''} className={`${field} block mt-1`}>
            <option value="">{tx('Todas')}</option>
            {allLocations.map((l) => <option key={l.id} value={String(l.id)}>{l.name}</option>)}
          </select>
        </label>
        <label className="block text-xs text-brand-primary/60"><T>Clase</T>
          <select name="class" defaultValue={filter.itemClass ?? ''} className={`${field} block mt-1`}>
            <option value="">{tx('Todas')}</option>
            {CLASSES.map((c) => <option key={c} value={c}>{tx(CLASS_LABEL[c])}</option>)}
          </select>
        </label>
        <label className="block text-xs text-brand-primary/60"><T>Buscar</T>
          <input name="q" defaultValue={filter.q ?? ''} placeholder={tx('Nombre o clave')} className={`${field} block mt-1`} />
        </label>
        <label className="flex items-center gap-2 font-brand text-sm text-brand-primary/70 pb-2"><input type="checkbox" name="low" value="1" defaultChecked={filter.onlyLow} /> <T>Solo bajos o agotados</T></label>
        <button type="submit" className="rounded-lg bg-brand-primary px-4 py-2 font-brand text-sm text-white"><T>Filtrar</T></button>
      </form>

      <section className="bg-white rounded-2xl shadow-sm overflow-x-auto">
        <table className="w-full text-sm font-brand">
          <thead className="text-brand-primary/50 text-xs uppercase">
            <tr>
              <th className="text-left p-3"><T>Ítem</T></th>
              <th className="text-right p-3"><T>Mín.</T></th>
              {locations.map((l) => <th key={l.id} className="text-right p-3">{l.name}</th>)}
              <th className="text-right p-3"><T>Total</T></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={locations.length + 3} className="p-4 text-brand-primary/40"><T>Sin ítems con esos filtros.</T></td></tr>}
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-gray-100">
                <td className="p-3"><a href={`/inventario/${r.key}`} className="text-brand-primary underline">{r.name}</a> <span className="text-brand-primary/40 text-xs">· {tx(CLASS_LABEL[r.item_class] ?? r.item_class)}</span></td>
                <td className="p-3 text-right tabular-nums text-brand-primary/50">{r.reorder_point != null ? num(r.reorder_point) : '—'}</td>
                {locations.map((l) => {
                  const v = r.byLocation[String(l.id)]
                  const low = r.low.includes(String(l.id))
                  return <td key={l.id} className={`p-3 text-right tabular-nums ${low ? 'text-red-600 font-semibold' : ''}`} title={low ? tx('Bajo el punto de reorden') : undefined}>{v != null ? num(v) : '—'}</td>
                })}
                <td className="p-3 text-right tabular-nums font-semibold">{num(r.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}

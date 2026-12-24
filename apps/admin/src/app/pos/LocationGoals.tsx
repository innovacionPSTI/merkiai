'use client'
/** E25 · HU-523 · Metas por sede: meta del mes, avance con las ventas de sus cajas y cuadre con las metas de sus asesores. */
import { useCallback, useEffect, useState } from 'react'
import { T, useTx } from '@merkiai/ui'
import { formatMoney } from '@merkiai/i18n'

interface Row { locationId: number; locationName: string; target: number | null; goalId: number | null; net: number; tickets: number; progressPct: number; achieved: boolean; advisorTargets: number; advisors: number; gap: number | null }

const input = 'w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm'

export default function LocationGoals({ period, canEdit }: { period: string; canEdit: boolean }) {
  const tx = useTx()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [unassigned, setUnassigned] = useState(0)
  const [edit, setEdit] = useState<Record<number, string>>({})
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [scope, setScope] = useState<number[] | null | 'none'>('none')
  const load = useCallback(async () => {
    const r = await fetch(`/api/admin/pos/goals/locations?period=${period}`)
    const d = await r.json().catch(() => ({}))
    if (!r.ok) { setRows([]); setMsg({ ok: false, text: d.error ?? tx('No se pudieron consultar las metas por sede.') }); return }
    setRows(d.rows); setUnassigned(d.unassignedAdvisorTargets ?? 0); setScope(d.scope === undefined ? 'none' : d.scope)
    setEdit(Object.fromEntries((d.rows as Row[]).map((x) => [x.locationId, x.target != null ? String(x.target) : ''])))
  }, [period, tx])
  useEffect(() => { void load() }, [load])

  const save = async (locationId: number) => {
    setBusy(true); setMsg(null)
    const r = await fetch('/api/admin/pos/goals/locations', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ locationId, period, target: Number(edit[locationId] || 0) }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) setMsg({ ok: false, text: d.error ?? tx('No se pudo guardar.') }); else { setMsg({ ok: true, text: tx('Meta de la sede guardada') }); void load() }
  }
  const remove = async (id: number) => { setBusy(true); await fetch(`/api/admin/pos/goals/locations?id=${id}`, { method: 'DELETE' }); setBusy(false); void load() }
  // HU-524 · el supervisor de sede edita solo sus sedes (scope = lista); el Admin todas.
  const can = (locationId: number) => canEdit || (Array.isArray(scope) && scope.includes(locationId))
  const totals = (rows ?? []).reduce((a, r) => ({ target: a.target + (r.target ?? 0), net: a.net + r.net }), { target: 0, net: 0 })

  return (
    <section className="space-y-3">
      <div>
        <h3 className="font-semibold text-gray-800"><T>Metas por sede</T></h3>
        <p className="text-xs text-gray-500"><T>Ventas netas de las cajas de cada sede en el mes. «Metas de asesores» suma las metas de quienes tienen solo esa sede asignada; la diferencia muestra si la meta de la sede está repartida.</T></p>
      </div>
      {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}
      {rows && !rows.length && !msg && <p className="text-sm text-gray-500"><T>No hay sedes activas.</T></p>}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto rounded-2xl bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-gray-500"><tr>
              <th className="p-3"><T>Sede</T></th><th className="p-3"><T>Meta</T></th><th className="p-3 text-right"><T>Ventas netas</T></th><th className="p-3"><T>Avance</T></th>
              <th className="p-3 text-right"><T>Metas de asesores</T></th><th className="p-3 text-right"><T>Sin repartir</T></th><th className="p-3" />
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.locationId} className="border-t border-gray-100">
                  <td className="p-3 font-medium">{r.locationName}<span className="block text-xs font-normal text-gray-500">{tx('{n} tiquete(s)', { n: r.tickets })}</span></td>
                  <td className="p-3 min-w-[120px]"><input className={input} inputMode="decimal" aria-label={tx('Meta de {n}', { n: r.locationName })} disabled={!can(r.locationId)} value={edit[r.locationId] ?? ''} onChange={(e) => setEdit({ ...edit, [r.locationId]: e.target.value })} /></td>
                  <td className="p-3 text-right">{formatMoney(r.net)}</td>
                  <td className="p-3 min-w-[140px]">
                    {r.target ? (
                      <>
                        <div className="h-2 w-full rounded-full bg-gray-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, r.progressPct)} aria-label={tx('Avance de {n}', { n: r.locationName })}>
                          <div className={`h-2 rounded-full ${r.achieved ? 'bg-green-600' : 'bg-brand-primary'}`} style={{ width: `${Math.min(100, r.progressPct)}%` }} />
                        </div>
                        <span className="text-xs text-gray-600">{r.progressPct}%{r.achieved ? ` · ${tx('cumplida')}` : ''}</span>
                      </>
                    ) : <span className="text-xs text-gray-400"><T>Sin meta</T></span>}
                  </td>
                  <td className="p-3 text-right">{formatMoney(r.advisorTargets)}<span className="block text-xs text-gray-500">{tx('{n} asesor(es)', { n: r.advisors })}</span></td>
                  <td className={`p-3 text-right ${r.gap != null && r.gap < 0 ? 'text-amber-700' : ''}`}>{r.gap == null ? '—' : formatMoney(r.gap)}{r.gap != null && r.gap < 0 && <span className="block text-xs"><T>Los asesores suman más que la sede</T></span>}</td>
                  <td className="p-3 whitespace-nowrap">
                    {can(r.locationId) && <button type="button" disabled={busy} onClick={() => void save(r.locationId)} className="rounded-lg bg-brand-primary px-3 py-1.5 text-xs text-white disabled:opacity-50"><T>Guardar</T></button>}
                    {can(r.locationId) && r.goalId && <button type="button" disabled={busy} onClick={() => void remove(r.goalId!)} className="ml-2 text-xs text-red-600"><T>Quitar</T></button>}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="border-t border-gray-200 font-medium"><td className="p-3"><T>Total</T></td><td className="p-3">{formatMoney(totals.target)}</td><td className="p-3 text-right">{formatMoney(totals.net)}</td><td colSpan={4} /></tr></tfoot>
          </table>
        </div>
      )}
      {unassigned > 0 && <p className="text-xs text-gray-500">{tx('Metas de asesores asignados a varias sedes o a todas: {m} (no se reparten por sede).', { m: formatMoney(unassigned) })}</p>}
    </section>
  )
}

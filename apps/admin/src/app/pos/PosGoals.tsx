'use client'
/** E25 · HU-512 · Metas y comisiones por asesor: meta del mes, % de comisión, bono al cumplir, avance y CSV. */
import { useCallback, useEffect, useState } from 'react'
import { T, useTx } from '@merkiai/ui'
import { formatMoney } from '@merkiai/i18n'
import LocationGoals from './LocationGoals'
import PanelSupervisors from './PanelSupervisors'

interface Row {
  id?: number; operatorId: number; operatorName: string; period: string; target: number; commissionPct: number; bonusPct: number
  net: number; tickets: number; progressPct: number; achieved: boolean; commission: number; bonus: number; earned: number; hasGoal: boolean
  editable?: boolean
}

const input = 'w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm'
const thisMonth = () => new Date().toISOString().slice(0, 7)
const prevMonth = (p: string) => { const [y, m] = p.split('-').map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return d.toISOString().slice(0, 7) }

/**
 * `canEdit` = Admin (todas las sedes, copia de mes, supervisores). Un supervisor de
 * sede (HU-524) llega con `canEdit=false` y edita solo las filas que la API marca `editable`.
 */
export default function PosGoals({ canEdit, locations = [] }: { canEdit: boolean; locations?: Array<{ id: number; name: string }> }) {
  const tx = useTx()
  const [period, setPeriod] = useState(thisMonth())
  const [rows, setRows] = useState<Row[] | null>(null)
  const [edit, setEdit] = useState<Record<number, { target: string; commissionPct: string; bonusPct: string }>>({})
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    setMsg(null)
    const r = await fetch(`/api/admin/pos/goals?period=${period}`)
    const d = await r.json().catch(() => ({}))
    if (!r.ok) { setRows([]); setMsg({ ok: false, text: d.error ?? tx('No se pudieron consultar las metas.') }); return }
    setRows(d.rows)
    setEdit(Object.fromEntries((d.rows as Row[]).map((x) => [x.operatorId, { target: String(x.target || ''), commissionPct: String(x.commissionPct || ''), bonusPct: String(x.bonusPct || '') }])))
  }, [period, tx])
  useEffect(() => { void load() }, [load])

  const save = async (operatorId: number) => {
    const e = edit[operatorId]
    setBusy(true); setMsg(null)
    const r = await fetch('/api/admin/pos/goals', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ operatorId, period, target: Number(e.target || 0), commissionPct: Number(e.commissionPct || 0), bonusPct: Number(e.bonusPct || 0) }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) setMsg({ ok: false, text: d.error ?? tx('No se pudo guardar.') }); else { setMsg({ ok: true, text: tx('Meta guardada') }); void load() }
  }
  const remove = async (id: number) => {
    setBusy(true)
    await fetch(`/api/admin/pos/goals?id=${id}`, { method: 'DELETE' })
    setBusy(false); void load()
  }
  const copy = async () => {
    setBusy(true); setMsg(null)
    const r = await fetch('/api/admin/pos/goals', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ copyFrom: prevMonth(period), period }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    setMsg(r.ok ? { ok: true, text: tx('{n} meta(s) copiadas del mes anterior', { n: d.copied ?? 0 }) } : { ok: false, text: d.error ?? tx('No se pudieron copiar las metas.') })
    if (r.ok) void load()
  }
  const sendDigest = async () => {
    setBusy(true); setMsg(null)
    const r = await fetch('/api/admin/pos/goals/digest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ period }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    setMsg(r.ok ? { ok: true, text: tx('Resumen enviado: {a} asesor(es) y {s} supervisor(es)', { a: d.advisors ?? 0, s: d.supervisors ?? 0 }) } : { ok: false, text: d.error ?? tx('No se pudo enviar el resumen.') })
  }
  const set = (id: number, k: 'target' | 'commissionPct' | 'bonusPct', v: string) => setEdit({ ...edit, [id]: { ...edit[id], [k]: v } })
  const totals = (rows ?? []).reduce((a, r) => ({ net: a.net + r.net, earned: a.earned + r.earned }), { net: 0, earned: 0 })
  const can = (r: Row) => canEdit || r.editable === true

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-2xl bg-white p-4 shadow-sm">
        <label className="block text-xs text-gray-600"><T>Mes</T><input type="month" className="mt-1 block rounded-lg border border-gray-200 px-3 py-2 text-sm" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} /></label>
        {canEdit && <button type="button" disabled={busy} onClick={() => void copy()} className="rounded-lg border border-gray-300 px-3 py-2 text-sm"><T>Copiar metas del mes anterior</T></button>}
        <a className="rounded-lg border border-gray-300 px-3 py-2 text-sm" href={`/api/admin/pos/goals?period=${period}&format=csv`}><T>Exportar CSV</T></a>
        {canEdit && <button type="button" disabled={busy} onClick={() => void sendDigest()} className="rounded-lg border border-gray-300 px-3 py-2 text-sm"><T>Enviar resumen por correo</T></button>}
        <p className="text-xs text-gray-500"><T>Ventas netas = ventas de la caja atribuidas al asesor, sin propinas ni devoluciones. La comisión es un % de esas ventas; el bono es un % adicional si cumple la meta.</T></p>
      </div>
      {canEdit && <PanelSupervisors locations={locations} />}
      <LocationGoals period={period} canEdit={canEdit} />
      <h3 className="font-semibold text-gray-800"><T>Metas por asesor</T></h3>
      {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}
      {rows && !rows.length && !msg && <p className="text-sm text-gray-500"><T>No hay asesores activos.</T></p>}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto rounded-2xl bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-gray-500"><tr>
              <th className="p-3"><T>Asesor</T></th><th className="p-3"><T>Meta</T></th><th className="p-3"><T>Comisión %</T></th><th className="p-3"><T>Bono %</T></th>
              <th className="p-3 text-right"><T>Ventas netas</T></th><th className="p-3"><T>Avance</T></th><th className="p-3 text-right"><T>A pagar</T></th><th className="p-3" />
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.operatorId} className="border-t border-gray-100">
                  <td className="p-3 font-medium">{r.operatorName}<span className="block text-xs font-normal text-gray-500">{tx('{n} tiquete(s)', { n: r.tickets })}</span></td>
                  <td className="p-3"><input className={input} inputMode="decimal" aria-label={tx('Meta de {n}', { n: r.operatorName })} disabled={!can(r)} value={edit[r.operatorId]?.target ?? ''} onChange={(e) => set(r.operatorId, 'target', e.target.value)} /></td>
                  <td className="p-3"><input className={input} inputMode="decimal" aria-label={tx('Comisión de {n}', { n: r.operatorName })} disabled={!can(r)} value={edit[r.operatorId]?.commissionPct ?? ''} onChange={(e) => set(r.operatorId, 'commissionPct', e.target.value)} /></td>
                  <td className="p-3"><input className={input} inputMode="decimal" aria-label={tx('Bono de {n}', { n: r.operatorName })} disabled={!can(r)} value={edit[r.operatorId]?.bonusPct ?? ''} onChange={(e) => set(r.operatorId, 'bonusPct', e.target.value)} /></td>
                  <td className="p-3 text-right">{formatMoney(r.net)}</td>
                  <td className="p-3 min-w-[140px]">
                    {r.target > 0 ? (
                      <>
                        <div className="h-2 w-full rounded-full bg-gray-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, r.progressPct)} aria-label={tx('Avance de {n}', { n: r.operatorName })}>
                          <div className={`h-2 rounded-full ${r.achieved ? 'bg-green-600' : 'bg-brand-primary'}`} style={{ width: `${Math.min(100, r.progressPct)}%` }} />
                        </div>
                        <span className="text-xs text-gray-600">{r.progressPct}%{r.achieved ? ` · ${tx('cumplida')}` : ''}</span>
                      </>
                    ) : <span className="text-xs text-gray-400"><T>Sin meta</T></span>}
                  </td>
                  <td className="p-3 text-right">{formatMoney(r.earned)}{r.bonus > 0 && <span className="block text-xs text-gray-500">{tx('incluye bono {b}', { b: formatMoney(r.bonus) })}</span>}</td>
                  <td className="p-3 whitespace-nowrap">
                    {can(r) && <button type="button" disabled={busy} onClick={() => void save(r.operatorId)} className="rounded-lg bg-brand-primary px-3 py-1.5 text-xs text-white disabled:opacity-50"><T>Guardar</T></button>}
                    {can(r) && r.id && <button type="button" disabled={busy} onClick={() => void remove(r.id!)} className="ml-2 text-xs text-red-600"><T>Quitar</T></button>}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="border-t border-gray-200 font-medium"><td className="p-3" colSpan={4}><T>Total</T></td><td className="p-3 text-right">{formatMoney(totals.net)}</td><td /><td className="p-3 text-right">{formatMoney(totals.earned)}</td><td /></tr></tfoot>
          </table>
        </div>
      )}
    </section>
  )
}

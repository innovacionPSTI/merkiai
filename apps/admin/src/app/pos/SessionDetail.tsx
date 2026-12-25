'use client'
/** E25 · HU-488 · Detalle de un arqueo: ventas con sus medios, movimientos de caja y abonos. */
import { Fragment, useEffect, useState } from 'react'
import Link from 'next/link'
import { T, useTx } from '@merkiai/ui'
import { formatMoney, formatDate } from '@merkiai/i18n'

interface Detail {
  session: { id: number; device_name: string; opened_at: string; closed_at: string | null; opening_float: number; expected: Record<string, number> | null; counted: Record<string, number> | null; difference: number | null; note: string | null; opened_by: string | null; closed_by: string | null }
  sales: Array<{ id: number; order_number: string; ticket: string | null; created_at: string; total: number; operator: string | null; salespersonId: number | null; salesperson: string | null; refunded: number; flags: string[]; tenders: Array<{ method: string; label: string; amount: number; change: number }> }>
  movements: Array<{ id: number; kind: 'in' | 'out'; method: string; amount: number; reason: string; created_at: string; operator: string | null }>
}

export default function SessionDetail({ id, methods, onClose, canFixSalesperson = true }: { id: number; methods: Record<string, string>; onClose: () => void; canFixSalesperson?: boolean }) {
  const tx = useTx()
  const [d, setD] = useState<Detail | null>(null)
  const [error, setError] = useState('')
  const load = () => fetch(`/api/admin/pos/sessions/${id}`).then(async (r) => { const j = await r.json(); if (r.ok) setD(j); else setError(j.error ?? tx('No encontrado')) })
  useEffect(() => { void load() }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  // HU-522 · corrección del asesor (motivo obligatorio; queda en Auditoría).
  const [ops, setOps] = useState<Array<{ id: number; name: string; active: boolean }>>([])
  const [editing, setEditing] = useState<{ orderId: number; operatorId: string; reason: string; error: string } | null>(null)
  useEffect(() => { void fetch('/api/admin/pos/operators').then(async (r) => (r.ok ? setOps((await r.json()).operators ?? []) : undefined)) }, [])
  const saveSalesperson = async () => {
    if (!editing) return
    const r = await fetch(`/api/admin/pos/sales/${editing.orderId}/salesperson`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ operatorId: Number(editing.operatorId), reason: editing.reason }) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) { setEditing({ ...editing, error: j.error ?? tx('No se pudo cambiar el asesor.') }); return }
    setEditing(null); await load()
  }
  const money = (n: number | null | undefined) => formatMoney(Number(n ?? 0))
  const time = (s: string) => new Date(s).toLocaleTimeString()
  return (
    <div role="dialog" aria-modal="true" aria-label={tx('Detalle del arqueo')} className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="w-full max-w-4xl space-y-4 rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-800">{d ? tx('Arqueo · {c}', { c: d.session.device_name }) : tx('Detalle del arqueo')}</h2>
            {d && <p className="text-xs text-gray-500">{formatDate(d.session.opened_at)} → {d.session.closed_at ? formatDate(d.session.closed_at) : tx('Abierta')} · {tx('Abrió {a}', { a: d.session.opened_by ?? '—' })}{d.session.closed_by ? ` · ${tx('Cerró {c}', { c: d.session.closed_by })}` : ''}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs" aria-label={tx('Cerrar')}>✕</button>
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {!d && !error && <p className="text-sm text-gray-500"><T>Cargando…</T></p>}
        {d && (
          <>
            <div className="grid gap-3 text-sm sm:grid-cols-3">
              <div className="rounded-xl bg-gray-50 p-3"><p className="text-xs text-gray-500"><T>Base</T></p><p className="font-semibold">{money(d.session.opening_float)}</p></div>
              <div className="rounded-xl bg-gray-50 p-3"><p className="text-xs text-gray-500"><T>Ventas</T></p><p className="font-semibold">{money(d.sales.reduce((n, s) => n + s.total, 0))} · {d.sales.length}</p></div>
              <div className="rounded-xl bg-gray-50 p-3"><p className="text-xs text-gray-500"><T>Diferencia</T></p><p className={`font-semibold ${d.session.difference ? 'text-red-700' : 'text-green-700'}`}>{d.session.difference == null ? '—' : money(d.session.difference)}</p></div>
            </div>
            {d.session.expected && (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                <thead><tr className="text-left text-gray-500"><th className="py-1"><T>Medio</T></th><th className="text-right"><T>Esperado</T></th><th className="text-right"><T>Contado</T></th><th className="text-right"><T>Diferencia</T></th></tr></thead>
                <tbody>{Object.keys({ ...d.session.expected, ...(d.session.counted ?? {}) }).map((m) => {
                  const e = d.session.expected?.[m] ?? 0, c = d.session.counted?.[m]
                  return <tr key={m} className="border-t border-gray-100"><td className="py-1.5">{tx(methods[m] ?? m)}</td><td className="text-right tabular-nums">{money(e)}</td><td className="text-right tabular-nums">{c == null ? '—' : money(c)}</td><td className={`text-right tabular-nums ${c != null && c !== e ? 'text-red-700' : ''}`}>{c == null ? '—' : money(c - e)}</td></tr>
                })}</tbody>
              </table>
              </div>
            )}
            {d.session.note && <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">{tx('Nota del cierre: {n}', { n: d.session.note })}</p>}
            <div>
              <h3 className="mb-1 font-semibold text-gray-800"><T>Ventas</T></h3>
              <div className="max-h-80 overflow-y-auto">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                  <thead><tr className="text-left text-gray-500"><th className="py-1"><T>Hora</T></th><th><T>Tiquete</T></th><th><T>Cajero</T></th><th><T>Asesor</T></th><th><T>Medios</T></th><th className="text-right"><T>Total</T></th></tr></thead>
                  <tbody>{d.sales.map((s) => (<Fragment key={s.id}>
                    <tr key={s.id} className="border-t border-gray-100 align-top">
                      <td className="py-1.5">{time(s.created_at)}</td>
                      <td><Link href={`/pedidos/${s.id}`} className="underline">{s.ticket ?? s.order_number}</Link>{s.flags.length > 0 && <span className="ml-1 text-amber-700" title={s.flags.join(', ')}>⚠</span>}{s.refunded > 0 && <span className="ml-1 text-red-700">{tx('devuelto {m}', { m: money(s.refunded) })}</span>}</td>
                      <td>{s.operator ?? '—'}</td>
                      <td>
                        <span className={s.flags.includes('no_salesperson') ? 'text-amber-700' : ''}>{s.flags.includes('no_salesperson') ? tx('Sin asesor') : (s.salesperson ?? '—')}</span>
                        {canFixSalesperson && editing?.orderId !== s.id && <button type="button" className="ml-1 text-brand-primary underline" onClick={() => setEditing({ orderId: s.id, operatorId: String(s.salespersonId ?? ''), reason: '', error: '' })}><T>Cambiar</T></button>}
                      </td>
                      <td>{s.tenders.map((x) => `${tx(methods[x.method] ?? x.label)} ${money(x.amount)}${x.change ? ` (${tx('cambio')} ${money(x.change)})` : ''}`).join(' · ')}</td>
                      <td className="text-right tabular-nums">{money(s.total)}</td>
                    </tr>
                    {editing?.orderId === s.id && (
                      <tr key={`edit-${s.id}`} className="bg-gray-50">
                        <td colSpan={6} className="p-2">
                          <div className="flex flex-wrap items-end gap-2">
                            <label className="text-xs text-gray-600"><T>Asesor</T>
                              <select className="ml-1 rounded-lg border border-gray-300 px-2 py-1" value={editing.operatorId} onChange={(e) => setEditing({ ...editing, operatorId: e.target.value })}>
                                <option value="">{tx('Elige…')}</option>
                                {ops.filter((o) => o.active || String(o.id) === editing.operatorId).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                              </select>
                            </label>
                            <label className="flex-1 text-xs text-gray-600"><T>Motivo</T>
                              <input className="ml-1 w-full rounded-lg border border-gray-300 px-2 py-1" maxLength={200} value={editing.reason} onChange={(e) => setEditing({ ...editing, reason: e.target.value })} placeholder={tx('Ej.: lo atendió otra asesora')} />
                            </label>
                            <button type="button" className="rounded-lg bg-brand-primary px-3 py-1.5 text-white disabled:opacity-50" disabled={!editing.operatorId || editing.reason.trim().length < 3} onClick={() => void saveSalesperson()}><T>Guardar</T></button>
                            <button type="button" className="rounded-lg border border-gray-300 px-3 py-1.5" onClick={() => setEditing(null)}><T>Cancelar</T></button>
                          </div>
                          {editing.error && <p role="alert" className="mt-1 text-red-600">{editing.error}</p>}
                          <p className="mt-1 text-gray-500"><T>Solo ventas del mes actual o del anterior. El cambio queda en Auditoría.</T></p>
                        </td>
                      </tr>
                    )}
                  </Fragment>))}</tbody>
                </table>
                </div>
                {!d.sales.length && <p className="text-xs text-gray-500"><T>Sin ventas.</T></p>}
              </div>
            </div>
            <div>
              <h3 className="mb-1 font-semibold text-gray-800"><T>Movimientos de caja</T></h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                <thead><tr className="text-left text-gray-500"><th className="py-1"><T>Hora</T></th><th><T>Motivo</T></th><th><T>Medio</T></th><th><T>Cajero</T></th><th className="text-right"><T>Monto</T></th></tr></thead>
                <tbody>{d.movements.map((m) => (
                  <tr key={m.id} className="border-t border-gray-100"><td className="py-1.5">{time(m.created_at)}</td><td>{m.reason}</td><td>{tx(methods[m.method] ?? m.method)}</td><td>{m.operator ?? '—'}</td><td className={`text-right tabular-nums ${m.kind === 'out' ? 'text-red-700' : 'text-green-700'}`}>{m.kind === 'out' ? '−' : '+'}{money(m.amount)}</td></tr>
                ))}</tbody>
              </table>
              </div>
              {!d.movements.length && <p className="text-xs text-gray-500"><T>Sin movimientos.</T></p>}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

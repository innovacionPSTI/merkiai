'use client'
/** HU-141 · Propuesta de segmentos por afinidad: revisar, nombrar y guardar. */
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { T, useTx } from '@merkiai/ui'
import { formatNumber } from '@merkiai/i18n'

interface Cluster { key: number; suggestedName: string; size: number; traits: { topCategories: Array<{ name: string; share: number }>; avgOrders: number; avgSpend: number; medianRecencyDays: number | null } }
interface Result { customers: number; k: number; silhouette: number; clusters: Cluster[]; discarded: number }

export default function AfinidadClient() {
  const tx = useTx()
  const [data, setData] = useState<Result | null>(null)
  const [loading, setLoading] = useState(true)
  const [names, setNames] = useState<Record<number, string>>({})
  const [picked, setPicked] = useState<Record<number, boolean>>({})
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  function load() {
    setLoading(true); setMsg('')
    fetch('/api/admin/segments/affinity').then((r) => r.json()).then((d: Result) => {
      setData(d)
      setNames(Object.fromEntries(d.clusters.map((c) => [c.key, c.suggestedName])))
      setPicked(Object.fromEntries(d.clusters.map((c) => [c.key, true])))
    }).catch(() => setData(null)).finally(() => setLoading(false))
  }
  useEffect(load, [])

  async function save() {
    setBusy(true); setMsg('')
    const selections = (data?.clusters ?? []).filter((c) => picked[c.key]).map((c) => ({ key: c.key, name: names[c.key] }))
    const r = await fetch('/api/admin/segments/affinity', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ selections }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    setMsg(r.ok ? tx('Guardados {n} segmentos ✓ Ya puedes usarlos en Ventas VIP → Campañas.', { n: d.saved?.length ?? 0 }) : (d.error ?? tx('Error al guardar')))
  }

  if (loading) return <p className="text-sm text-slate-500"><T>Calculando grupos…</T></p>
  if (!data) return <p className="text-sm text-slate-500"><T>No se pudieron cargar los datos.</T></p>
  if (!data.clusters.length) {
    return <p className="rounded-xl bg-white p-5 text-sm text-slate-600 shadow-sm">{tx('Aún no hay suficientes clientes con historial para agrupar (hay {n}; se necesitan al menos 20).', { n: data.customers })}</p>
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        {tx('{n} clientes analizados en {k} grupos.', { n: data.customers, k: data.clusters.length })}{' '}
        {data.discarded > 0 && tx('{d} clientes quedaron fuera por estar en grupos de menos de 5 (privacidad).', { d: data.discarded })}
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        {data.clusters.map((c) => (
          <section key={c.key} className="space-y-2 rounded-2xl bg-white p-5 shadow-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={!!picked[c.key]} onChange={(e) => setPicked((p) => ({ ...p, [c.key]: e.target.checked }))} />
              <input aria-label={tx('Nombre del segmento')} value={names[c.key] ?? ''} maxLength={80} onChange={(e) => setNames((n) => ({ ...n, [c.key]: e.target.value }))} className="flex-1 rounded-lg border border-slate-200 px-2 py-1 text-sm font-semibold" />
            </label>
            <p className="text-2xl font-semibold tabular-nums text-slate-800">{c.size} <span className="text-sm font-normal text-slate-500"><T>clientes</T></span></p>
            <ul className="space-y-0.5 text-sm text-slate-600">
              {c.traits.topCategories.length > 0 && <li>{tx('Prefieren: {cats}', { cats: c.traits.topCategories.map((x) => `${x.name} (${Math.round(x.share * 100)}%)`).join(', ') })}</li>}
              <li>{tx('Pedidos promedio: {n}', { n: c.traits.avgOrders })}</li>
              <li>{tx('Ticket promedio: {v}', { v: formatNumber(c.traits.avgSpend) })}</li>
              {c.traits.medianRecencyDays != null && <li>{tx('Última compra (mediana): hace {d} días', { d: c.traits.medianRecencyDays })}</li>}
            </ul>
          </section>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} disabled={busy || !Object.values(picked).some(Boolean)} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{busy ? tx('Guardando…') : tx('Guardar como segmentos')}</button>
        <button type="button" onClick={load} className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-600"><T>Recalcular</T></button>
        <Link href="/ventas-vip" className="text-sm text-indigo-700 underline"><T>Ir a Ventas VIP</T></Link>
        <span role="status" className="text-sm text-slate-600">{msg}</span>
      </div>
      <p className="text-xs text-slate-400"><T>Se usan pedidos pagados del último año y la navegación de clientes con sesión iniciada que aceptaron analítica. Solo se muestran rasgos del grupo, nunca datos de una persona.</T></p>
    </div>
  )
}

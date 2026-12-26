'use client'
/**
 * HU-295 · Audiencia sugerida para la campaña: puntúa los segmentos existentes y
 * propone nuevos según el alcance (productos/categorías). El comerciante decide:
 * «Usar» elige un segmento existente; «Crear y usar» crea el propuesto. Nunca envía nada.
 */
import { useState } from 'react'
import { T, useTx, EmptyList } from '@merkiai/ui'

interface Suggestion { kind: 'existing' | 'rules' | 'affinity'; key: string; name: string; size: number; score: number; affinityPct: number; activePct: number; reason: string; segmentId?: number }

export default function SegmentSuggester({ productIds, categoryIds, onUse, onCreated }: {
  productIds: number[]; categoryIds: number[]
  onUse: (segmentId: number) => void
  onCreated: (segment: { id: number; name: string; size: number }) => void
}) {
  const tx = useTx()
  const [items, setItems] = useState<Suggestion[] | null>(null)
  const [names, setNames] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const scope = { product_ids: productIds, category_ids: categoryIds }

  const load = async () => {
    setBusy(true); setMsg('')
    const r = await fetch('/api/admin/vip-campaigns/suggest-segments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(scope) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) { setMsg(d.error ?? tx('No se pudieron calcular las sugerencias.')); return }
    setItems(d.suggestions ?? [])
    setNames(Object.fromEntries((d.suggestions as Suggestion[] ?? []).map((s) => [s.key, s.name])))
  }
  const create = async (s: Suggestion) => {
    setBusy(true); setMsg('')
    const r = await fetch('/api/admin/vip-campaigns/suggest-segments', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: s.key, name: names[s.key] || s.name, ...scope }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) { setMsg(d.error ?? tx('No se pudo crear el segmento.')); return }
    onCreated(d.segment)
    setMsg(tx('Segmento «{n}» creado con {c} cliente(s) y elegido para la campaña.', { n: d.segment.name, c: d.segment.size }))
    setItems((x) => (x ?? []).map((i) => (i.key === s.key ? { ...i, kind: 'existing', segmentId: d.segment.id, name: d.segment.name, key: `existing:${d.segment.id}` } : i)))
  }

  return (
    <div className="sm:col-span-2 rounded-xl border border-brand-primary/10 bg-brand-primary/[0.03] p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void load()} disabled={busy} className="rounded-lg border border-brand-primary/20 bg-white px-3 py-1.5 font-brand text-xs text-brand-primary disabled:opacity-50">
          {busy ? tx('Calculando…') : tx('Sugerir audiencia')}
        </button>
        <span className="font-brand text-xs text-brand-primary/50"><T>Según lo que incluye la campaña y cómo compran tus clientes. Tú decides; no se envía nada.</T></span>
      </div>
      {msg && <p role="status" className="font-brand text-xs text-brand-primary/70">{msg}</p>}
      {items && items.length === 0 && <EmptyList icon="target" title={<T>Aún no hay suficientes compras para sugerir audiencias</T>} description={<T>Se necesitan al menos 5 clientes por grupo.</T>} className="py-6" />}
      {items && items.length > 0 && (
        <ul className="divide-y divide-brand-primary/10">
          {items.map((s) => (
            <li key={s.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                {s.kind === 'existing'
                  ? <p className="font-brand text-sm text-brand-primary">{s.name}</p>
                  : <input aria-label={tx('Nombre del segmento')} value={names[s.key] ?? s.name} maxLength={80} onChange={(e) => setNames({ ...names, [s.key]: e.target.value })} className="w-64 max-w-full rounded-md border border-brand-primary/15 px-2 py-1 font-brand text-sm" />}
                <p className="font-brand text-xs text-brand-primary/50">
                  {s.kind === 'existing' ? tx('Segmento existente') : s.kind === 'rules' ? tx('Propuesta por reglas') : tx('Propuesta por afinidad')}
                  {' · '}{tx('{n} cliente(s)', { n: s.size })}{' · '}{tx('puntaje {p}/100', { p: s.score })}{' · '}{s.reason}
                </p>
              </div>
              {s.kind === 'existing'
                ? <button type="button" onClick={() => onUse(s.segmentId!)} className="rounded-lg bg-brand-primary px-3 py-1.5 font-brand text-xs text-white"><T>Usar</T></button>
                : <button type="button" disabled={busy} onClick={() => void create(s)} className="rounded-lg bg-brand-primary px-3 py-1.5 font-brand text-xs text-white disabled:opacity-50"><T>Crear y usar</T></button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

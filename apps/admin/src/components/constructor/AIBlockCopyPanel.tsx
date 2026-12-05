'use client'
/**
 * HU-223 · «Redactar con IA» para un bloque del Constructor. El comerciante
 * describe qué quiere comunicar; la IA propone SOLO textos del bloque. La
 * propuesta se muestra para revisar y, al aplicarla, rellena el formulario sin
 * guardar: el comerciante decide guardar (borrador si está publicado).
 */
import { useEffect, useState } from 'react'
import { Icon, T, useTx } from '@merkiai/ui'
import { blockOutputSpec } from '@merkiai/database/blocks'

const TONES = [
  { value: 'profesional', label: 'Profesional' },
  { value: 'cercano', label: 'Cercano' },
  { value: 'premium', label: 'Premium' },
  { value: 'divertido', label: 'Divertido' },
] as const

let statusCache: Promise<boolean> | null = null
function aiAvailable(): Promise<boolean> {
  statusCache ??= fetch('/api/admin/ai/status').then((r) => r.json()).then((d) => !!d?.available).catch(() => false)
  return statusCache
}

interface Props {
  sectionType: string
  current: Record<string, unknown>
  labels: Record<string, string>
  onApply: (patch: Record<string, string>) => void
}

export default function AIBlockCopyPanel({ sectionType, current, labels, onApply }: Props) {
  const tx = useTx()
  const spec = blockOutputSpec(sectionType, { textOnly: true })
  const hasText = !!spec && Object.keys(spec).length > 0
  const [available, setAvailable] = useState(false)
  const [open, setOpen] = useState(false)
  const [brief, setBrief] = useState('')
  const [tone, setTone] = useState('profesional')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [suggestion, setSuggestion] = useState<Record<string, string> | null>(null)

  useEffect(() => { if (hasText) aiAvailable().then(setAvailable) }, [hasText])
  if (!hasText || !available) return null

  async function generate() {
    setBusy(true); setError('')
    try {
      const r = await fetch('/api/admin/ai/block-copy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sectionType, brief, tone, current }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.suggestion) { setError(d.error ?? tx('No se pudo generar la sugerencia. Intenta de nuevo.')); return }
      setSuggestion(d.suggestion)
    } catch {
      setError(tx('No se pudo generar la sugerencia. Intenta de nuevo.'))
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-50">
        <Icon name="sparkles" size={13} /> <T>Redactar con IA</T>
      </button>
    )
  }

  return (
    <div className="space-y-2 rounded-lg border border-dashed border-indigo-200 p-3" aria-live="polite">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-700"><Icon name="sparkles" size={13} /> <T>Redactar con IA</T></div>
      <label htmlFor="ai-brief" className="block text-[11px] text-slate-600"><T>¿Qué quieres comunicar en este bloque?</T></label>
      <textarea id="ai-brief" rows={3} maxLength={2000} value={brief} onChange={(e) => setBrief(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm" placeholder={tx('Ej.: invitar a conocer la nueva colección de verano, con envíos a todo el país')} />
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="ai-block-tone"><T>Tono</T></label>
        <select id="ai-block-tone" value={tone} onChange={(e) => setTone(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1 text-xs">
          {TONES.map((t) => <option key={t.value} value={t.value}>{tx(t.label)}</option>)}
        </select>
        <button type="button" onClick={generate} disabled={busy || brief.trim().length < 5} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">
          {busy ? tx('Generando...') : suggestion ? tx('Generar otra') : tx('Generar')}
        </button>
        <button type="button" onClick={() => { setOpen(false); setSuggestion(null) }} className="text-xs text-slate-500 underline"><T>Cerrar</T></button>
      </div>
      <p className="text-[11px] text-slate-400"><T>La IA solo propone textos; enlaces, imágenes y ajustes no cambian. Revisa antes de guardar.</T></p>
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      {suggestion && (
        <div className="space-y-2">
          <p className="text-[11px] uppercase tracking-wide text-slate-400"><T>Sugerencia generada con IA</T></p>
          {Object.entries(suggestion).filter(([, v]) => typeof v === 'string' && v).map(([k, v]) => (
            <div key={k} className="rounded-md bg-slate-50 p-2">
              <div className="text-[11px] font-medium text-slate-500">{labels[k] ?? k}</div>
              <p className="whitespace-pre-line text-sm text-slate-700">{v}</p>
            </div>
          ))}
          <button type="button" onClick={() => { onApply(suggestion); setSuggestion(null); setOpen(false) }} className="rounded-lg border border-indigo-300 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-50">
            <T>Usar en el bloque</T>
          </button>
        </div>
      )}
    </div>
  )
}

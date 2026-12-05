'use client'
/**
 * IA-01 · Sugerir descripción y textos SEO con IA (CU-IA-01).
 * Humano en el circuito: la sugerencia se muestra para revisar; solo se copia al
 * formulario cuando el comerciante pulsa «Usar», y se guarda con el producto.
 */
import { useState } from 'react'
import { Icon, T, useTx } from '@merkiai/ui'

export interface ProductCopySuggestion { description: string; seo_title: string; meta_description: string }

interface Props {
  getFacts: () => { name: string; category?: string; options?: Record<string, string[]>; notes?: string }
  onApply: (patch: Partial<{ description: string; seo_title: string; seo_desc: string }>) => void
}

const TONES = [
  { value: 'profesional', label: 'Profesional' },
  { value: 'cercano', label: 'Cercano' },
  { value: 'premium', label: 'Premium' },
  { value: 'divertido', label: 'Divertido' },
] as const

export default function AIProductCopyPanel({ getFacts, onApply }: Props) {
  const tx = useTx()
  const [tone, setTone] = useState<string>('profesional')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [suggestion, setSuggestion] = useState<ProductCopySuggestion | null>(null)

  async function generate() {
    const facts = getFacts()
    if (!facts.name.trim()) { setError(tx('Escribe el nombre del producto primero.')); return }
    setLoading(true); setError('')
    try {
      const res = await fetch('/api/admin/ai/product-copy', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...facts, tone }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.suggestion) { setError(data.error ?? tx('No se pudo generar la sugerencia. Intenta de nuevo.')); return }
      setSuggestion(data.suggestion)
    } catch {
      setError(tx('No se pudo generar la sugerencia. Intenta de nuevo.'))
    } finally {
      setLoading(false)
    }
  }

  const btn = 'font-brand text-xs border border-gray-200 rounded-lg px-3 py-1.5 text-brand-primary hover:bg-gray-50'

  return (
    <div className="rounded-xl border border-dashed border-brand-primary/20 p-4 space-y-3" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <Icon name="sparkles" size={16} />
        <span className="font-brand text-sm font-semibold text-brand-primary"><T>Sugerir textos con IA</T></span>
        <label className="sr-only" htmlFor="ai-tone"><T>Tono</T></label>
        <select id="ai-tone" value={tone} onChange={(e) => setTone(e.target.value)} className="ml-auto font-brand text-xs border border-gray-200 rounded-lg px-2 py-1.5">
          {TONES.map((t) => <option key={t.value} value={t.value}>{tx(t.label)}</option>)}
        </select>
        <button type="button" onClick={generate} disabled={loading} className="font-brand text-xs bg-brand-primary text-brand-cream rounded-lg px-3 py-1.5 disabled:opacity-50">
          {loading ? tx('Generando...') : suggestion ? tx('Generar otra') : tx('Generar')}
        </button>
      </div>
      <p className="font-brand text-[11px] text-brand-primary/40">
        <T>Usa el nombre, la categoría, las variantes y tu descripción actual. Revisa el resultado: la IA puede equivocarse y no debe inventar datos.</T>
      </p>
      {error && <p role="alert" className="font-brand text-xs text-red-600">{error}</p>}

      {suggestion && (
        <div className="space-y-3">
          <p className="font-brand text-[11px] uppercase tracking-wide text-brand-primary/40"><T>Sugerencia generada con IA</T></p>
          <Field label={tx('Descripción')} value={suggestion.description} onUse={() => onApply({ description: suggestion.description })} btn={btn} />
          <Field label={tx('Título SEO')} value={suggestion.seo_title} onUse={() => onApply({ seo_title: suggestion.seo_title })} btn={btn} />
          <Field label={tx('Meta descripción')} value={suggestion.meta_description} onUse={() => onApply({ seo_desc: suggestion.meta_description })} btn={btn} />
          <div className="flex gap-2">
            <button type="button" className={btn} onClick={() => { onApply({ description: suggestion.description, seo_title: suggestion.seo_title, seo_desc: suggestion.meta_description }); setSuggestion(null) }}>
              <T>Usar todo</T>
            </button>
            <button type="button" className={btn} onClick={() => setSuggestion(null)}><T>Descartar</T></button>
          </div>
        </div>
      )}
    </div>
  )
}

function Field({ label, value, onUse, btn }: { label: string; value: string; onUse: () => void; btn: string }) {
  return (
    <div className="rounded-lg bg-gray-50 p-3">
      <div className="flex items-center justify-between mb-1">
        <span className="font-brand text-xs text-brand-primary/50">{label}</span>
        <button type="button" className={btn} onClick={onUse}><T>Usar</T></button>
      </div>
      <p className="font-brand text-sm text-brand-primary whitespace-pre-line">{value}</p>
    </div>
  )
}

'use client'
/**
 * HU-224a · «Crear página con IA»: el comerciante describe la página; la IA
 * arma bloques y textos y se crea como BORRADOR (no se publica). Se abre en el
 * Constructor para revisar, editar y publicar.
 */
import { useEffect, useState } from 'react'
import { Icon, T, useTx } from '@merkiai/ui'

const TONES = [
  { value: 'profesional', label: 'Profesional' },
  { value: 'cercano', label: 'Cercano' },
  { value: 'premium', label: 'Premium' },
  { value: 'divertido', label: 'Divertido' },
] as const

let statusCache: Promise<boolean> | null = null
const aiAvailable = () => (statusCache ??= fetch('/api/admin/ai/status').then((r) => r.json()).then((d) => !!d?.available).catch(() => false))

export default function AIPageDialog({ onCreated }: { onCreated: (page: { key: string; slug: string; label: string }) => void }) {
  const tx = useTx()
  const [available, setAvailable] = useState(false)
  const [open, setOpen] = useState(false)
  const [brief, setBrief] = useState('')
  const [label, setLabel] = useState('')
  const [tone, setTone] = useState('profesional')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // HU-224c · modo «sitio completo»: plan editable → una página en borrador por ítem.
  const [mode, setMode] = useState<'page' | 'site'>('page')
  const [sitePlan, setSitePlan] = useState<Array<{ label: string; purpose: string; on: boolean }> | null>(null)
  const [progress, setProgress] = useState<string>('')
  useEffect(() => { aiAvailable().then(setAvailable) }, [])
  if (!available) return null

  async function planSite() {
    setBusy(true); setError('')
    try {
      const r = await fetch('/api/admin/ai/site-plan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ brief }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.plan) { setError(d.error ?? tx('No se pudo crear la página. Intenta de nuevo.')); return }
      setSitePlan(d.plan.pages.map((p: { label: string; purpose: string }) => ({ ...p, on: true })))
    } catch {
      setError(tx('No se pudo crear la página. Intenta de nuevo.'))
    } finally {
      setBusy(false)
    }
  }

  async function createSite() {
    const pages = (sitePlan ?? []).filter((p) => p.on && p.label.trim() && p.purpose.trim())
    setBusy(true); setError('')
    let done = 0
    for (const p of pages) {
      setProgress(tx('Creando {n} de {total}: {label}', { n: done + 1, total: pages.length, label: p.label }))
      try {
        const r = await fetch('/api/admin/ai/page-draft', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ brief: `${brief}\n\nEsta página: ${p.purpose}`, label: p.label, tone }) })
        const d = await r.json().catch(() => ({}))
        if (!r.ok || !d.page) { setError(`${p.label}: ${d.error ?? tx('No se pudo crear la página. Intenta de nuevo.')}`); break }
        done++
        onCreated(d.page)
      } catch {
        setError(`${p.label}: ${tx('No se pudo crear la página. Intenta de nuevo.')}`); break
      }
    }
    setBusy(false); setProgress('')
    if (done === pages.length) { setOpen(false); setBrief(''); setSitePlan(null); setMode('page') }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault()
    if (mode === 'site') { if (sitePlan) await createSite(); else await planSite(); return }
    setBusy(true); setError('')
    try {
      const r = await fetch('/api/admin/ai/page-draft', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ brief, label, tone }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.page) { setError(d.error ?? tx('No se pudo crear la página. Intenta de nuevo.')); return }
      setOpen(false); setBrief(''); setLabel('')
      onCreated(d.page)
    } catch {
      setError(tx('No se pudo crear la página. Intenta de nuevo.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 px-3 py-2 text-sm font-medium text-indigo-700 hover:bg-indigo-50">
        <Icon name="sparkles" size={14} /> <T>Crear con IA</T>
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal="true" aria-labelledby="ai-page-title">
          <form onSubmit={create} className="w-full max-w-lg space-y-3 rounded-2xl bg-white p-5 shadow-xl">
            <h2 id="ai-page-title" className="flex items-center gap-2 text-base font-semibold text-slate-800"><Icon name="sparkles" size={16} /> <T>Crear página con IA</T></h2>
            <div className="flex gap-1 rounded-lg bg-slate-100 p-1 text-xs" role="tablist">
              {(['page', 'site'] as const).map((m) => (
                <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setSitePlan(null); setError('') }}
                  className={`flex-1 rounded-md px-3 py-1.5 ${mode === m ? 'bg-white font-semibold text-slate-800 shadow-sm' : 'text-slate-500'}`}>
                  {m === 'page' ? tx('Una página') : tx('Sitio completo')}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500">
              {mode === 'page'
                ? tx('Describe la página: de qué trata, a quién va dirigida y qué quieres que haga el visitante. La IA propone los bloques y sus textos y la página se crea como borrador para que la revises antes de publicarla. No agrega imágenes ni testimonios.')
                : tx('Describe tu negocio y lo que quieres en el sitio. La IA propone hasta 5 páginas; las revisas y cada una se crea como borrador (cada página usa una generación de tu cupo). El menú no cambia: agrégalas cuando las publiques.')}
            </p>
            <label htmlFor="ai-page-brief" className="block text-xs font-medium text-slate-600"><T>Encargo</T></label>
            <textarea id="ai-page-brief" required rows={5} maxLength={3000} value={brief} onChange={(e) => setBrief(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              placeholder={tx('Ej.: página «Nosotros» para una tienda de cerámica artesanal: contar que somos un taller familiar en Ráquira, cómo hacemos las piezas, preguntas frecuentes sobre cuidados y envíos, y una invitación a ver la tienda.')} />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className={mode === 'site' ? 'hidden' : ''}>
                <label htmlFor="ai-page-label" className="block text-xs font-medium text-slate-600"><T>Nombre de la página (opcional)</T></label>
                <input id="ai-page-label" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
              </div>
              <div>
                <label htmlFor="ai-page-tone" className="block text-xs font-medium text-slate-600"><T>Tono</T></label>
                <select id="ai-page-tone" value={tone} onChange={(e) => setTone(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
                  {TONES.map((t) => <option key={t.value} value={t.value}>{tx(t.label)}</option>)}
                </select>
              </div>
            </div>
            {mode === 'site' && sitePlan && (
              <ul className="max-h-56 space-y-2 overflow-y-auto">
                {sitePlan.map((p, i) => (
                  <li key={i} className="rounded-lg border border-slate-200 p-2">
                    <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                      <input type="checkbox" checked={p.on} onChange={(e) => setSitePlan((sp) => sp!.map((x, j) => j === i ? { ...x, on: e.target.checked } : x))} />
                      <input aria-label={tx('Nombre de la página (opcional)')} value={p.label} maxLength={40} onChange={(e) => setSitePlan((sp) => sp!.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} className="flex-1 rounded border border-slate-200 px-2 py-1 text-sm" />
                    </label>
                    <textarea aria-label={tx('Encargo')} rows={2} maxLength={600} value={p.purpose} onChange={(e) => setSitePlan((sp) => sp!.map((x, j) => j === i ? { ...x, purpose: e.target.value } : x))} className="mt-1 w-full rounded border border-slate-200 px-2 py-1 text-xs text-slate-600" />
                  </li>
                ))}
              </ul>
            )}
            {progress && <p role="status" className="text-xs text-indigo-700">{progress}</p>}
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-600"><T>Cancelar</T></button>
              <button type="submit" disabled={busy || brief.trim().length < (mode === 'site' ? 20 : 15) || (mode === 'site' && !!sitePlan && !sitePlan.some((p) => p.on))} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
                {busy ? (mode === 'site' && !sitePlan ? tx('Generando...') : tx('Creando la página… (puede tardar un minuto)'))
                  : mode === 'page' ? tx('Crear borrador')
                  : sitePlan ? tx('Crear {n} páginas en borrador', { n: sitePlan.filter((p) => p.on).length }) : tx('Proponer páginas')}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  )
}

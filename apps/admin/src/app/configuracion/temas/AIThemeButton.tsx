'use client'
/**
 * HU-224b · «Proponer con IA»: describe cómo quieres que se vea el sitio y la IA
 * propone colores y fuentes. La propuesta se abre en el editor de temas (vista
 * previa + contraste) para revisarla; nada se guarda ni se activa solo.
 */
import { useEffect, useState } from 'react'
import { Icon, T, useTx } from '@merkiai/ui'

export interface AIThemeProposal {
  name: string
  rationale: string
  colors: Record<string, string>
  font_display: string
  font_body: string
  adjusted: string[]
}

let statusCache: Promise<boolean> | null = null
const aiAvailable = () => (statusCache ??= fetch('/api/admin/ai/status').then((r) => r.json()).then((d) => !!d?.available).catch(() => false))

export default function AIThemeButton({ onProposal }: { onProposal: (p: AIThemeProposal) => void }) {
  const tx = useTx()
  const [available, setAvailable] = useState(false)
  const [open, setOpen] = useState(false)
  const [brief, setBrief] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { aiAvailable().then(setAvailable) }, [])
  if (!available) return null

  async function propose(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const r = await fetch('/api/admin/ai/theme-proposal', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ brief }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.proposal) { setError(d.error ?? tx('No se pudo generar la propuesta. Intenta de nuevo.')); return }
      setOpen(false); setBrief('')
      onProposal(d.proposal)
    } catch {
      setError(tx('No se pudo generar la propuesta. Intenta de nuevo.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-2 border border-indigo-200 text-indigo-700 rounded-xl px-4 py-2 text-sm font-medium hover:bg-indigo-50">
        <Icon name="sparkles" size={15} /> <T>Proponer con IA</T>
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal="true" aria-labelledby="ai-theme-title">
          <form onSubmit={propose} className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 shadow-xl">
            <h2 id="ai-theme-title" className="flex items-center gap-2 text-base font-semibold text-gray-800"><Icon name="sparkles" size={16} /> <T>Proponer apariencia con IA</T></h2>
            <label htmlFor="ai-theme-brief" className="block text-xs text-gray-600"><T>¿Cómo quieres que se vea tu sitio?</T></label>
            <textarea id="ai-theme-brief" rows={4} maxLength={1500} value={brief} onChange={(e) => setBrief(e.target.value)} required className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm"
              placeholder={tx('Ej.: más minimalista, en tonos verdes y con una letra moderna y fácil de leer')} />
            <p className="text-[11px] text-gray-400"><T>Verás la propuesta en el editor con vista previa y contraste. Se guarda como un tema nuevo sin activar; tu tema actual no cambia.</T></p>
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-600"><T>Cancelar</T></button>
              <button type="submit" disabled={busy || brief.trim().length < 5} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{busy ? tx('Generando...') : tx('Proponer')}</button>
            </div>
          </form>
        </div>
      )}
    </>
  )
}

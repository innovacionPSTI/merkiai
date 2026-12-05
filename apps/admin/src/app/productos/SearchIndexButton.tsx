'use client'
/** HU-137 · Botón «Búsqueda inteligente»: estado del índice y reindexado manual. */
import { useEffect, useState } from 'react'
import { Icon, T, useTx } from '@merkiai/ui'

export default function SearchIndexButton() {
  const tx = useTx()
  const [state, setState] = useState<{ indexed: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    fetch('/api/admin/ai/search-index').then((r) => r.json()).then((d) => { if (d?.configured) setState({ indexed: d.indexed ?? 0 }) }).catch(() => undefined)
  }, [])

  if (!state) return null

  async function reindex() {
    setBusy(true); setMsg('')
    try {
      const r = await fetch('/api/admin/ai/search-index', { method: 'POST' })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setMsg(d.error ?? tx('No se pudo reindexar. Intenta de nuevo.')); return }
      setState((s) => ({ indexed: (s?.indexed ?? 0) + (d.indexed ?? 0) }))
      setMsg(tx('Índice actualizado: {indexed} nuevos o cambiados, {skipped} sin cambios, {failed} con error.', { indexed: d.indexed ?? 0, skipped: d.skipped ?? 0, failed: d.failed ?? 0 }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="inline-flex items-center gap-2" aria-live="polite">
      <button type="button" onClick={reindex} disabled={busy} title={tx('Productos en el índice de búsqueda inteligente: {n}', { n: state.indexed })}
        className="border border-brand-primary/20 text-brand-primary rounded-full px-5 py-2 font-brand text-sm hover:bg-brand-cream transition-colors inline-flex items-center gap-2 disabled:opacity-50">
        <Icon name="sparkles" size={16} /> {busy ? tx('Indexando...') : <T>Búsqueda inteligente</T>}
      </button>
      {msg && <span className="font-brand text-xs text-brand-primary/60">{msg}</span>}
    </span>
  )
}

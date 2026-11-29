'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { T, useTx } from '@merkiai/ui'
import { formatDateTime } from '@merkiai/i18n'

interface Revision {
  id: number
  pageKey: string
  summary: string | null
  reason: 'edit' | 'publish' | 'restore' | 'before_restore' | 'import'
  authorEmail: string | null
  createdAt: string
}

const REASON_LABEL: Record<Revision['reason'], string> = {
  edit: 'Edición',
  publish: 'Publicación',
  restore: 'Restauración',
  before_restore: 'Antes de restaurar',
  import: 'Importación',
}

const fmt = (s: string) => formatDateTime(s, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export default function HistoryManager({ pages, pageKey, initial }: {
  pages: Array<{ key: string; label: string }>
  pageKey: string | null
  initial: Revision[]
}) {
  const tx = useTx()
  const router = useRouter()
  const [rows, setRows] = useState<Revision[]>(initial)
  const [confirming, setConfirming] = useState<number | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  async function reload() {
    if (!pageKey) return
    const res = await fetch(`/api/admin/cms/revisions?page_key=${encodeURIComponent(pageKey)}`)
    if (res.ok) setRows((await res.json()).revisions ?? [])
  }

  async function restore(id: number) {
    setBusy(id); setMsg(null)
    try {
      const res = await fetch('/api/admin/cms/revisions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision_id: id }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setMsg({ ok: false, text: data.error ?? tx('No se pudo restaurar') }); return }
      setMsg({ ok: true, text: tx('Versión restaurada. La versión anterior quedó guardada en el historial.') })
      await reload()
      router.refresh()
    } finally { setBusy(null); setConfirming(null) }
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl p-4 shadow-sm flex flex-wrap items-center gap-3">
        <label htmlFor="hist-page" className="font-brand text-sm text-brand-primary/70"><T>Página</T></label>
        <select
          id="hist-page" value={pageKey ?? ''}
          onChange={(e) => router.push(`/historial?page=${encodeURIComponent(e.target.value)}`)}
          className="rounded-lg border border-brand-primary/15 px-3 py-2 font-brand text-sm text-brand-primary focus:border-brand-primary focus:outline-none"
        >
          {pages.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
        {pageKey && (
          <a href="/constructor" className="ml-auto font-brand text-sm text-brand-primary underline-offset-2 hover:underline"><T>Volver al Constructor</T></a>
        )}
      </div>

      {msg && (
        <p role="status" className={`rounded-xl px-4 py-3 font-brand text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>
      )}

      <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
        {rows.length === 0 ? (
          <p className="p-6 font-brand text-sm text-brand-primary/50">
            <T>Aún no hay versiones de esta página. Se registran automáticamente al guardar cambios.</T>
          </p>
        ) : (
          <ul className="divide-y divide-brand-primary/5">
            {rows.map((r, i) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
                <div className="min-w-0 flex-1">
                  <p className="font-brand text-sm text-brand-primary">
                    {r.summary ?? tx('Cambios')}
                    {i === 0 && <span className="ml-2 rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-700"><T>Actual</T></span>}
                  </p>
                  <p className="font-brand text-xs text-brand-primary/50 mt-0.5">
                    {tx(REASON_LABEL[r.reason] ?? r.reason)} · {fmt(r.createdAt)}{r.authorEmail ? ` · ${r.authorEmail}` : ''}
                  </p>
                </div>
                {i > 0 && (confirming === r.id ? (
                  <div className="flex items-center gap-2">
                    <span className="font-brand text-xs text-brand-primary/60"><T>¿Restaurar esta versión?</T></span>
                    <button type="button" disabled={busy !== null} onClick={() => restore(r.id)}
                      className="rounded-lg bg-brand-primary px-3 py-1.5 font-brand text-xs text-white disabled:opacity-50">
                      {busy === r.id ? tx('Restaurando…') : tx('Sí, restaurar')}
                    </button>
                    <button type="button" onClick={() => setConfirming(null)}
                      className="rounded-lg border border-brand-primary/15 px-3 py-1.5 font-brand text-xs text-brand-primary"><T>Cancelar</T></button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setConfirming(r.id)}
                    className="rounded-lg border border-brand-primary/15 px-3 py-1.5 font-brand text-xs text-brand-primary hover:bg-brand-primary/5"><T>Restaurar</T></button>
                ))}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

'use client'

import { useState } from 'react'
import { Icon, buttonClass } from '@merkiai/ui'
import { getPreviewUrlAction } from './preview-action'
import { useTx } from '@merkiai/ui'

/** Botón "Vista previa": abre la tienda en modo borrador en una pestaña nueva (HU-128). */
export default function PreviewButton({ path = '/' }: { path?: string }) {
  const tx = useTx()
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')

  async function open() {
    setLoading(true); setErr('')
    const r = await getPreviewUrlAction(path)
    setLoading(false)
    if (r.url) window.open(r.url, '_blank', 'noopener,noreferrer')
    else setErr(r.error ?? 'Error')
  }

  return (
    <div className="flex items-center gap-2">
      {err && <span className="font-brand text-xs text-red-500 max-w-[260px]">{err}</span>}
      <button
        onClick={open}
        disabled={loading}
        className={buttonClass('secondary', 'sm', 'inline-flex items-center gap-2')}
      >
        <Icon name="external" size={16} /> {loading ? tx("Generando…") : tx("Vista previa")}
      </button>
    </div>
  )
}

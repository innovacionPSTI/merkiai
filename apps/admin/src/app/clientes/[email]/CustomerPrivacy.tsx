'use client'

/** HU-151 · Atender solicitudes de habeas data del cliente desde el panel. */
import { useState } from 'react'
import { T, useTx } from '@merkiai/ui'

export default function CustomerPrivacy({ email }: { email: string }) {
  const tx = useTx()
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  async function erase() {
    setBusy(true); setMsg(null)
    try {
      const res = await fetch('/api/admin/customers/privacy', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, confirm }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setMsg({ ok: false, text: d.error ?? tx('No se pudo completar') }); return }
      window.location.href = '/clientes'
    } finally { setBusy(false) }
  }

  return (
    <div className="bg-white rounded-2xl p-5 shadow-sm space-y-3">
      <h3 className="font-brand font-semibold text-brand-primary"><T>Datos personales (habeas data)</T></h3>
      <p className="font-brand text-xs text-brand-primary/50"><T>Atiende solicitudes del cliente: entrega una copia de sus datos o suprímelos. Los pedidos y el saldo a favor se conservan por obligación legal.</T></p>
      <a href={`/api/admin/customers/privacy?email=${encodeURIComponent(email)}`} className="inline-block rounded-full border border-brand-primary/20 px-3 py-1.5 font-brand text-xs text-brand-primary hover:bg-brand-cream"><T>Descargar sus datos</T></a>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="block font-brand text-xs text-red-600 underline"><T>Suprimir sus datos</T></button>
      ) : (
        <div className="space-y-2">
          <label className="block">
            <span className="font-brand text-xs text-brand-primary/60"><T>Escribe ELIMINAR para confirmar</T></span>
            <input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" className="mt-1 w-full rounded-lg border border-red-300 px-3 py-1.5 font-brand text-sm" />
          </label>
          <button type="button" onClick={erase} disabled={busy || confirm.trim().toUpperCase() !== 'ELIMINAR'} className="rounded-full bg-red-600 px-3 py-1.5 font-brand text-xs text-white disabled:opacity-40">
            {busy ? tx('Eliminando…') : tx('Suprimir definitivamente')}
          </button>
        </div>
      )}
      {msg && <p role="status" className={`font-brand text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-600'}`}>{msg.text}</p>}
    </div>
  )
}

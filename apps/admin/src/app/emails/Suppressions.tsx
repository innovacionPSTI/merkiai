'use client'
/** HU-161 · Lista de supresión: direcciones a las que la tienda ya no envía (rebote duro, queja o manual). */
import { useCallback, useEffect, useState } from 'react'
import { T, useTx } from '@merkiai/ui'
import { formatDateTime } from '@merkiai/i18n'

interface Row { id: number; email: string; reason: 'bounce' | 'complaint' | 'manual'; source: string; detail: string | null; created_at: string }

export default function Suppressions() {
  const tx = useTx()
  const [rows, setRows] = useState<Row[]>([])
  const [missing, setMissing] = useState(false)
  const [q, setQ] = useState('')
  const [email, setEmail] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const REASON: Record<Row['reason'], string> = { bounce: tx('Rebote'), complaint: tx('Queja (spam)'), manual: tx('Manual') }

  const load = useCallback(async () => {
    const r = await fetch(`/api/admin/email-suppressions?q=${encodeURIComponent(q)}`)
    const d = await r.json().catch(() => ({}))
    if (r.ok) { setRows(d.rows ?? []); setMissing(!!d.missing) }
  }, [q])
  useEffect(() => { const h = setTimeout(() => void load(), 250); return () => clearTimeout(h) }, [load])

  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null)
    const r = await fetch('/api/admin/email-suppressions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: d.error ?? tx('No se pudo guardar.') }); return }
    setEmail(''); setMsg({ ok: true, text: tx('Dirección suprimida') }); void load()
  }
  const remove = async (id: number) => {
    setBusy(true)
    await fetch(`/api/admin/email-suppressions?id=${id}`, { method: 'DELETE' })
    setBusy(false); void load()
  }

  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
      <div>
        <h2 className="font-semibold text-gray-800"><T>Lista de supresión</T></h2>
        <p className="text-xs text-gray-500"><T>La tienda no envía correos a estas direcciones. Se agregan solas por rebotes permanentes y quejas (webhook del proveedor o rechazo del servidor SMTP); también puedes agregarlas o quitarlas a mano.</T></p>
      </div>
      {missing && <p className="text-sm text-amber-700"><T>Para la lista de supresión aplica la migración e17/133_email_suppressions.</T></p>}
      {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="block text-xs text-gray-600"><T>Buscar</T>
          <input className="mt-1 block rounded-lg border border-gray-200 px-3 py-2 text-sm" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <form onSubmit={add} className="flex items-end gap-2">
          <label className="block text-xs text-gray-600"><T>Suprimir dirección</T>
            <input type="email" required className="mt-1 block rounded-lg border border-gray-200 px-3 py-2 text-sm" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <button type="submit" disabled={busy} className="rounded-lg bg-brand-primary px-3 py-2 text-sm text-white disabled:opacity-50"><T>Agregar</T></button>
        </form>
      </div>
      {rows.length === 0 ? <p className="text-sm text-gray-500"><T>No hay direcciones suprimidas.</T></p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-gray-500"><tr><th className="py-2"><T>Correo</T></th><th><T>Motivo</T></th><th><T>Detalle</T></th><th><T>Fecha</T></th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-gray-100">
                  <td className="py-2 font-medium">{r.email}</td>
                  <td>{REASON[r.reason] ?? r.reason}</td>
                  <td className="max-w-xs truncate text-xs text-gray-500" title={r.detail ?? ''}>{r.detail ?? '—'}</td>
                  <td className="whitespace-nowrap text-xs text-gray-500">{formatDateTime(r.created_at, { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                  <td className="text-right"><button type="button" disabled={busy} onClick={() => void remove(r.id)} className="text-xs text-red-600"><T>Permitir de nuevo</T></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

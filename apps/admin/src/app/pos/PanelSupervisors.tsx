'use client'
/** E25 · HU-524 · Supervisores de sede: usuarios del panel que fijan metas y corrigen asesores solo en sus sedes. */
import { useCallback, useEffect, useState } from 'react'
import { T, useTx } from '@merkiai/ui'

interface Row { id: number; email: string; locationIds: number[] }

export default function PanelSupervisors({ locations }: { locations: Array<{ id: number; name: string }> }) {
  const tx = useTx()
  const [rows, setRows] = useState<Row[]>([])
  const [form, setForm] = useState<{ email: string; locationIds: number[] }>({ email: '', locationIds: [] })
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    const r = await fetch('/api/admin/pos/supervisors')
    const d = await r.json().catch(() => ({}))
    if (r.ok) setRows(d.rows ?? [])
  }, [])
  useEffect(() => { void load() }, [load])
  const name = (id: number) => locations.find((l) => l.id === id)?.name ?? `#${id}`
  const toggle = (id: number) => setForm((f) => ({ ...f, locationIds: f.locationIds.includes(id) ? f.locationIds.filter((x) => x !== id) : [...f.locationIds, id] }))

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null)
    const r = await fetch('/api/admin/pos/supervisors', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(form) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: d.error ?? tx('No se pudo guardar.') }); return }
    setMsg({ ok: true, text: tx('Supervisor guardado') }); setForm({ email: '', locationIds: [] }); void load()
  }
  const remove = async (id: number) => { setBusy(true); await fetch(`/api/admin/pos/supervisors?id=${id}`, { method: 'DELETE' }); setBusy(false); void load() }

  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
      <div>
        <h3 className="font-semibold text-gray-800"><T>Supervisores de sede</T></h3>
        <p className="text-xs text-gray-500"><T>Usuarios del panel (con acceso a Pedidos) que pueden fijar las metas y corregir el asesor de las ventas solo de las sedes que les asignes.</T></p>
      </div>
      {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}
      {rows.length > 0 && (
        <ul className="divide-y divide-gray-100 text-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span><span className="font-medium">{r.email}</span><span className="block text-xs text-gray-500">{r.locationIds.map(name).join(', ')}</span></span>
              <span className="flex gap-3">
                <button type="button" className="text-xs text-brand-primary" onClick={() => setForm({ email: r.email, locationIds: r.locationIds })}><T>Editar</T></button>
                <button type="button" disabled={busy} className="text-xs text-red-600" onClick={() => void remove(r.id)}><T>Quitar</T></button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={save} className="space-y-2">
        <label className="block text-xs text-gray-600"><T>Correo del usuario</T>
          <input type="email" required className="mt-1 block w-full max-w-sm rounded-lg border border-gray-200 px-3 py-2 text-sm" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </label>
        <fieldset className="flex flex-wrap gap-3 text-sm">
          <legend className="mb-1 text-xs text-gray-600"><T>Sedes</T></legend>
          {locations.map((l) => (
            <label key={l.id} className="flex items-center gap-1"><input type="checkbox" checked={form.locationIds.includes(l.id)} onChange={() => toggle(l.id)} />{l.name}</label>
          ))}
        </fieldset>
        <button type="submit" disabled={busy || !form.locationIds.length} className="rounded-lg bg-brand-primary px-3 py-2 text-sm text-white disabled:opacity-50"><T>Guardar supervisor</T></button>
      </form>
    </section>
  )
}

'use client'
/**
 * HU-149 · Clases de impuesto y tarifas por destino. Sin tarifas, el checkout
 * usa la tarifa única del mercado (Idiomas y mercados).
 */
import { useEffect, useState } from 'react'
import { T, useTx } from '@merkiai/ui'

interface TaxClass { id: number; name: string; is_default: boolean }
interface TaxRule { id: number; tax_class_id: number; country: string | null; region: string | null; rate: number; tax_name: string }

const input = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm'
const btn = 'rounded-lg border border-gray-300 px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-50'

export default function ImpuestosClient() {
  const tx = useTx()
  const [classes, setClasses] = useState<TaxClass[]>([])
  const [rules, setRules] = useState<TaxRule[]>([])
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [cls, setCls] = useState({ name: '', isDefault: false })
  const [rule, setRule] = useState({ tax_class_id: '', country: 'CO', region: '', rate: '19', tax_name: 'IVA' })

  const load = async () => { const d = await fetch('/api/admin/taxes').then((r) => r.json()); setClasses(d.classes ?? []); setRules(d.rules ?? []) }
  useEffect(() => { void load() }, [])

  async function call(path: string, method: string, body?: unknown, ok?: string) {
    setBusy(true); setMsg(null)
    try {
      const r = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setMsg({ ok: false, text: d.error ?? tx('Error al guardar') }); return false }
      if (ok) setMsg({ ok: true, text: ok })
      await load()
      return true
    } finally { setBusy(false) }
  }

  const className = (id: number) => classes.find((c) => c.id === id)?.name ?? `#${id}`

  return (
    <div className="space-y-6">
      {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}
      {!rules.length && <p className="rounded-xl bg-gray-50 px-4 py-3 text-sm text-gray-600"><T>Mientras no registres tarifas, el checkout usa la tarifa única de cada mercado. Al registrar la primera, se calcula por clase de producto y destino.</T></p>}

      <section className="space-y-3 rounded-2xl bg-white p-6 shadow-sm">
        <h2 className="font-semibold text-gray-800"><T>Clases de impuesto</T></h2>
        <form onSubmit={async (e) => { e.preventDefault(); if (await call('/api/admin/taxes/classes', 'POST', cls, tx('Clase creada.'))) setCls({ name: '', isDefault: false }) }} className="flex flex-wrap items-end gap-3">
          <label className="block flex-1 text-xs font-medium text-gray-600"><T>Nombre</T><input className={input} required placeholder={tx('Ej.: General, Reducido, Excluido')} value={cls.name} onChange={(e) => setCls({ ...cls, name: e.target.value })} /></label>
          <label className="flex items-center gap-2 text-xs text-gray-700"><input type="checkbox" checked={cls.isDefault} onChange={(e) => setCls({ ...cls, isDefault: e.target.checked })} /> <T>Por defecto</T></label>
          <button type="submit" disabled={busy} className="rounded-lg bg-brand-primary px-4 py-2 text-sm text-white disabled:opacity-50"><T>Agregar</T></button>
        </form>
        <ul className="divide-y divide-gray-100 text-sm">
          {classes.map((c) => (
            <li key={c.id} className="flex items-center gap-2 py-2">
              <span className="flex-1 text-gray-800">{c.name}{c.is_default && <span className="ml-2 rounded-full bg-green-100 px-2 py-0.5 text-[11px] text-green-700"><T>Por defecto</T></span>}</span>
              {!c.is_default && <button type="button" className={btn} disabled={busy} onClick={() => void call(`/api/admin/taxes/classes/${c.id}`, 'PATCH', { isDefault: true })}><T>Marcar por defecto</T></button>}
              <button type="button" className={`${btn} text-red-700`} disabled={busy} onClick={() => { if (confirm(tx('¿Eliminar la clase? Sus tarifas se borran y los productos pasan a la clase por defecto.'))) void call(`/api/admin/taxes/classes/${c.id}`, 'DELETE') }}><T>Eliminar</T></button>
            </li>
          ))}
        </ul>
        <p className="text-xs text-gray-500"><T>Asigna la clase en cada producto (Productos → editar → Clase de impuesto). Sin clase, el producto y el envío usan la clase por defecto.</T></p>
      </section>

      <section className="space-y-3 rounded-2xl bg-white p-6 shadow-sm">
        <h2 className="font-semibold text-gray-800"><T>Tarifas por destino</T></h2>
        <form onSubmit={async (e) => { e.preventDefault(); if (await call('/api/admin/taxes/rules', 'POST', { ...rule, tax_class_id: Number(rule.tax_class_id), rate: Number(rule.rate) }, tx('Tarifa registrada.'))) setRule({ ...rule, region: '' }) }} className="grid gap-2 sm:grid-cols-6">
          <label className="block text-xs font-medium text-gray-600 sm:col-span-2"><T>Clase</T>
            <select className={input} required value={rule.tax_class_id} onChange={(e) => setRule({ ...rule, tax_class_id: e.target.value })}>
              <option value="">—</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="block text-xs font-medium text-gray-600"><T>País</T><input className={input} maxLength={2} placeholder="CO" value={rule.country} onChange={(e) => setRule({ ...rule, country: e.target.value.toUpperCase() })} /></label>
          <label className="block text-xs font-medium text-gray-600"><T>Región (opcional)</T><input className={input} placeholder={tx('Ej.: San Andrés')} value={rule.region} onChange={(e) => setRule({ ...rule, region: e.target.value })} /></label>
          <label className="block text-xs font-medium text-gray-600"><T>Impuesto</T><input className={input} value={rule.tax_name} onChange={(e) => setRule({ ...rule, tax_name: e.target.value })} /></label>
          <label className="block text-xs font-medium text-gray-600"><T>Tarifa (%)</T><input type="number" min={0} max={100} step="0.001" className={input} required value={rule.rate} onChange={(e) => setRule({ ...rule, rate: e.target.value })} /></label>
          <div className="sm:col-span-6"><button type="submit" disabled={busy || !classes.length} className="rounded-lg bg-brand-primary px-4 py-2 text-sm text-white disabled:opacity-50"><T>Agregar tarifa</T></button></div>
        </form>
        <p className="text-xs text-gray-500"><T>Deja el país vacío para una tarifa que aplique a cualquier destino. Gana la regla más específica: país y región, luego país, luego cualquier destino.</T></p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-gray-500"><th className="py-1"><T>Clase</T></th><th><T>Destino</T></th><th><T>Impuesto</T></th><th><T>Tarifa</T></th><th /></tr></thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.id} className="border-t border-gray-100">
                <td className="py-1.5">{className(r.tax_class_id)}</td>
                <td>{r.country ? `${r.country}${r.region ? ` · ${r.region}` : ''}` : tx('Cualquier destino')}</td>
                <td>{r.tax_name}</td>
                <td className="tabular-nums">{r.rate} %</td>
                <td className="text-right"><button type="button" className={`${btn} text-red-700`} disabled={busy} onClick={() => void call(`/api/admin/taxes/rules/${r.id}`, 'DELETE')}><T>Eliminar</T></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>
    </div>
  )
}

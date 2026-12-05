'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { T, useTx } from '@merkiai/ui'
import type { RequestType, RequestState, RequestFieldDef } from '@merkiai/database'

const FIELD_TYPES: Array<[RequestFieldDef['type'], string]> = [
  ['text', 'Texto corto'], ['email', 'Correo'], ['tel', 'Teléfono'], ['textarea', 'Texto largo'], ['number', 'Número'],
  ['select', 'Lista de opciones'], ['checkbox', 'Casilla'], ['date', 'Fecha'], ['file', 'Archivo adjunto'],
]
const inp = 'rounded-lg border border-gray-200 px-2 py-1.5 font-brand text-sm'

export default function TypeEditor({ initial }: { initial: RequestType }) {
  const tx = useTx()
  const router = useRouter()
  const [t, setT] = useState<RequestType>(initial)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const set = (p: Partial<RequestType>) => setT((x) => ({ ...x, ...p }))
  const setState = (i: number, p: Partial<RequestState>) => set({ states: t.states.map((s, j) => (j === i ? { ...s, ...p } : s)) })
  const setField = (i: number, p: Partial<RequestFieldDef>) => set({ fields: t.fields.map((f, j) => (j === i ? { ...f, ...p } : f)) })
  const toggleTr = (from: string, to: string) => {
    const cur = t.transitions[from] ?? []
    set({ transitions: { ...t.transitions, [from]: cur.includes(to) ? cur.filter((x) => x !== to) : [...cur, to] } })
  }
  const tpl = t.certificateTemplate ?? {}

  async function save() {
    setBusy(true); setMsg(null)
    try {
      const res = await fetch(`/api/admin/request-types/${t.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(t) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setMsg({ ok: false, text: d.error ?? tx('No se pudo guardar') }); return }
      setT(d.type); setMsg({ ok: true, text: tx('Guardado.') }); router.refresh()
    } finally { setBusy(false) }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/tramites?vista=tipos" className="font-brand text-sm text-brand-primary/50 hover:text-brand-primary"><T>← Tipos de trámite</T></Link>
        <h1 className="font-display text-2xl text-brand-primary">{t.name}</h1>
        <a href={`/solicitudes/${t.key}`} target="_blank" rel="noreferrer" className="font-brand text-xs text-brand-primary underline">{tx('Formulario público')}: /solicitudes/{t.key}</a>
      </div>

      <section className="bg-white rounded-2xl p-6 shadow-sm grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="font-brand text-xs text-brand-primary/60"><T>Nombre</T></span><input value={t.name} onChange={(e) => set({ name: e.target.value })} className={`mt-1 w-full ${inp}`} /></label>
        <label className="block"><span className="font-brand text-xs text-brand-primary/60"><T>Clave (URL)</T></span><input value={t.key} onChange={(e) => set({ key: e.target.value })} className={`mt-1 w-full ${inp} font-mono`} /></label>
        <label className="block sm:col-span-2"><span className="font-brand text-xs text-brand-primary/60"><T>Descripción</T></span><textarea value={t.description ?? ''} onChange={(e) => set({ description: e.target.value })} rows={2} className={`mt-1 w-full ${inp}`} /></label>
        <label className="flex items-center gap-2 font-brand text-sm text-brand-primary"><input type="checkbox" checked={t.active} onChange={(e) => set({ active: e.target.checked })} /> <T>Activo (acepta solicitudes)</T></label>
      </section>

      <section className="bg-white rounded-2xl p-6 shadow-sm space-y-3">
        <h2 className="font-brand font-semibold text-brand-primary"><T>Estados</T></h2>
        {t.states.map((s, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <input aria-label={tx('Nombre del estado')} value={s.label} onChange={(e) => setState(i, { label: e.target.value })} className={`${inp} flex-1 min-w-[160px]`} />
            <code className="font-mono text-xs text-brand-primary/50">{s.key || '—'}</code>
            <label className="flex items-center gap-1 font-brand text-xs"><input type="radio" name="initial" checked={t.initialState === s.key} onChange={() => set({ initialState: s.key })} /> <T>Inicial</T></label>
            <label className="flex items-center gap-1 font-brand text-xs"><input type="checkbox" checked={!!s.terminal} onChange={(e) => setState(i, { terminal: e.target.checked })} /> <T>Final</T></label>
            <label className="flex items-center gap-1 font-brand text-xs"><input type="checkbox" checked={!!s.notify} onChange={(e) => setState(i, { notify: e.target.checked })} /> <T>Avisar al solicitante</T></label>
            <button type="button" onClick={() => set({ states: t.states.filter((_, j) => j !== i) })} className="font-brand text-xs text-red-600 underline"><T>Quitar</T></button>
          </div>
        ))}
        <button type="button" onClick={() => set({ states: [...t.states, { key: '', label: tx('Nuevo estado') }] })} className="font-brand text-xs text-brand-primary underline"><T>+ Agregar estado</T></button>

        <h3 className="font-brand text-sm font-semibold text-brand-primary pt-3"><T>Transiciones permitidas</T></h3>
        <div className="overflow-x-auto">
          <table className="font-brand text-xs">
            <thead><tr><th className="px-2 py-1 text-left text-brand-primary/50"><T>Desde ↓ / hacia →</T></th>{t.states.map((s) => <th key={s.key} className="px-2 py-1 text-brand-primary/70">{s.label}</th>)}</tr></thead>
            <tbody>
              {t.states.filter((s) => !s.terminal).map((from) => (
                <tr key={from.key}>
                  <td className="px-2 py-1 text-brand-primary">{from.label}</td>
                  {t.states.map((to) => (
                    <td key={to.key} className="px-2 py-1 text-center">
                      {from.key !== to.key && from.key && to.key && (
                        <input type="checkbox" aria-label={`${from.label} → ${to.label}`} checked={(t.transitions[from.key] ?? []).includes(to.key)} onChange={() => toggleTr(from.key, to.key)} />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-white rounded-2xl p-6 shadow-sm space-y-3">
        <h2 className="font-brand font-semibold text-brand-primary"><T>Formulario público</T></h2>
        {t.fields.map((f, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2 border-b border-gray-50 pb-2">
            <input aria-label={tx('Etiqueta')} value={f.label} onChange={(e) => setField(i, { label: e.target.value })} className={`${inp} flex-1 min-w-[160px]`} />
            <select aria-label={tx('Tipo de campo')} value={f.type} onChange={(e) => setField(i, { type: e.target.value as RequestFieldDef['type'] })} className={inp}>
              {FIELD_TYPES.map(([v, l]) => <option key={v} value={v}>{tx(l)}</option>)}
            </select>
            <label className="flex items-center gap-1 font-brand text-xs"><input type="checkbox" checked={!!f.required} onChange={(e) => setField(i, { required: e.target.checked })} /> <T>Obligatorio</T></label>
            {f.type === 'select' && <input aria-label={tx('Opciones separadas por coma')} value={(f.options ?? []).join(', ')} onChange={(e) => setField(i, { options: e.target.value.split(',').map((o) => o.trim()).filter(Boolean) })} placeholder={tx('Opciones separadas por coma')} className={`${inp} min-w-[200px]`} />}
            <button type="button" onClick={() => set({ fields: t.fields.filter((_, j) => j !== i) })} className="font-brand text-xs text-red-600 underline"><T>Quitar</T></button>
          </div>
        ))}
        <button type="button" onClick={() => set({ fields: [...t.fields, { id: '', label: tx('Nuevo campo'), type: 'text' }] })} className="font-brand text-xs text-brand-primary underline"><T>+ Agregar campo</T></button>
      </section>

      <section className="bg-white rounded-2xl p-6 shadow-sm space-y-3">
        <h2 className="font-brand font-semibold text-brand-primary"><T>Certificado</T></h2>
        <label className="block max-w-sm">
          <span className="font-brand text-xs text-brand-primary/60"><T>Emitir certificado al llegar al estado</T></span>
          <select value={t.certificateState ?? ''} onChange={(e) => set({ certificateState: e.target.value || null })} className={`mt-1 w-full ${inp}`}>
            <option value="">{tx('— No emite certificado —')}</option>
            {t.states.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
        {t.certificateState && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block"><span className="font-brand text-xs text-brand-primary/60"><T>Título del certificado</T></span><input value={tpl.title ?? ''} onChange={(e) => set({ certificateTemplate: { ...tpl, title: e.target.value } })} placeholder={t.name} className={`mt-1 w-full ${inp}`} /></label>
            <label className="block"><span className="font-brand text-xs text-brand-primary/60"><T>Firmante</T></span><input value={tpl.signerName ?? ''} onChange={(e) => set({ certificateTemplate: { ...tpl, signerName: e.target.value } })} className={`mt-1 w-full ${inp}`} /></label>
            <label className="block sm:col-span-2"><span className="font-brand text-xs text-brand-primary/60">{tx('Texto (puedes usar {v})', { v: '{nombre}, {documento}, {tramite}, {fecha}' })}</span><textarea value={tpl.body ?? ''} onChange={(e) => set({ certificateTemplate: { ...tpl, body: e.target.value } })} rows={3} className={`mt-1 w-full ${inp}`} /></label>
            <label className="block"><span className="font-brand text-xs text-brand-primary/60"><T>Cargo del firmante</T></span><input value={tpl.signerRole ?? ''} onChange={(e) => set({ certificateTemplate: { ...tpl, signerRole: e.target.value } })} className={`mt-1 w-full ${inp}`} /></label>
          </div>
        )}
      </section>

      <div className="flex items-center gap-3">
        <button type="button" onClick={save} disabled={busy} className="rounded-full bg-brand-primary px-5 py-2 font-brand text-sm text-brand-cream disabled:opacity-40">{busy ? tx('Guardando…') : tx('Guardar cambios')}</button>
        {msg && <p role="status" className={`font-brand text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-600'}`}>{msg.text}</p>}
      </div>
    </div>
  )
}

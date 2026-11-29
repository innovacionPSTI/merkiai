'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { T, useTx } from '@merkiai/ui'
import { formatDateTime } from '@merkiai/i18n'
import type { FormSubmission } from '@merkiai/database'

const STATUS_STYLE: Record<string, string> = { new: 'bg-blue-100 text-blue-700', read: 'bg-slate-100 text-slate-600', archived: 'bg-slate-50 text-slate-400' }
const STATUS_LABEL: Record<string, string> = { new: 'Nuevo', read: 'Leído', archived: 'Archivado' }

export default function SubmissionsInbox({ initial, total, supported, forms, status, form }: {
  initial: FormSubmission[]; total: number; supported: boolean; forms: string[]; status: string; form: string
}) {
  const tx = useTx()
  const router = useRouter()
  const [rows, setRows] = useState(initial)
  const [open, setOpen] = useState<number | null>(null)

  const nav = (p: Record<string, string>) => {
    const q = new URLSearchParams({ ...(status !== 'inbox' ? { estado: status } : {}), ...(form ? { form } : {}), ...p })
    for (const [k, v] of [...q.entries()]) if (!v) q.delete(k)
    router.push(`/formularios${q.toString() ? `?${q}` : ''}`)
  }
  async function setStatus(ids: number[], s: 'new' | 'read' | 'archived') {
    const res = await fetch('/api/admin/form-submissions', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, status: s }) })
    if (res.ok) setRows((r) => r.map((x) => (ids.includes(x.id) ? { ...x, status: s } : x)).filter((x) => status === 'all' || status === s || (status === 'inbox' && x.status !== 'archived')))
  }
  function toggle(r: FormSubmission) {
    setOpen(open === r.id ? null : r.id)
    if (r.status === 'new') void setStatus([r.id], 'read')
  }

  if (!supported) return <p className="rounded-xl bg-slate-50 px-4 py-3 font-brand text-sm text-brand-primary/60"><T>Los formularios se activan al aplicar la migración de base de datos de formularios.</T></p>

  const pill = (active: boolean) => `rounded-full px-3 py-1 font-brand text-xs border ${active ? 'bg-brand-primary text-brand-cream border-brand-primary' : 'border-gray-200 text-brand-primary/60'}`
  const csvHref = `/api/admin/form-submissions?format=csv&status=${status === 'inbox' ? 'all' : status}${form ? `&form=${encodeURIComponent(form)}` : ''}`

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {[['inbox', 'Bandeja'], ['new', 'Nuevos'], ['archived', 'Archivados'], ['all', 'Todos']].map(([v, l]) => (
          <button key={v} type="button" onClick={() => nav({ estado: v === 'inbox' ? '' : v })} className={pill(status === v)}>{tx(l)}</button>
        ))}
        {forms.length > 1 && (
          <select aria-label={tx('Formulario')} value={form} onChange={(e) => nav({ form: e.target.value })} className="ml-2 rounded-lg border border-gray-200 px-3 py-1.5 font-brand text-xs text-brand-primary">
            <option value="">{tx('Todos los formularios')}</option>
            {forms.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        )}
        <a href={csvHref} className="ml-auto rounded-full border border-brand-primary/20 px-3 py-1.5 font-brand text-xs text-brand-primary hover:bg-brand-cream"><T>Exportar CSV</T></a>
      </div>

      <div className="bg-white rounded-2xl shadow-sm divide-y divide-gray-100">
        {rows.length === 0 && <p className="p-8 text-center font-brand text-sm text-brand-primary/40"><T>No hay envíos en esta vista.</T></p>}
        {rows.map((r) => {
          const preview = r.data.slice(0, 2).map((e) => e.value).join(' · ')
          return (
            <div key={r.id}>
              <button type="button" onClick={() => toggle(r)} aria-expanded={open === r.id}
                className="flex w-full items-center gap-3 px-5 py-4 text-left hover:bg-slate-50">
                <span className={`rounded-full px-2 py-0.5 font-brand text-[11px] ${STATUS_STYLE[r.status]}`}>{tx(STATUS_LABEL[r.status])}</span>
                <span className={`flex-1 truncate font-brand text-sm ${r.status === 'new' ? 'font-semibold text-brand-primary' : 'text-brand-primary/70'}`}>{preview || '—'}</span>
                <span className="hidden sm:inline font-brand text-xs text-brand-primary/50">{r.formName}</span>
                <span className="font-brand text-xs text-brand-primary/40 tabular-nums">{formatDateTime(r.createdAt)}</span>
              </button>
              {open === r.id && (
                <div className="px-5 pb-5 space-y-3">
                  <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[180px_1fr]">
                    {r.data.map((e, i) => (
                      <div key={i} className="contents">
                        <dt className="font-brand text-xs text-brand-primary/50">{e.label}</dt>
                        <dd className="font-brand text-sm text-brand-primary whitespace-pre-wrap break-words">{e.value}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="font-brand text-xs text-brand-primary/40">
                    {r.pageKey ? `${tx('Página')}: ${r.pageKey}` : ''}{Object.keys(r.utm).length ? ` · UTM: ${Object.entries(r.utm).map(([k, v]) => `${k.replace('utm_', '')}=${v}`).join(', ')}` : ''}
                  </p>
                  <div className="flex gap-2">
                    {r.email && <a href={`mailto:${r.email}`} className="rounded-full bg-brand-primary px-3 py-1.5 font-brand text-xs text-brand-cream"><T>Responder por correo</T></a>}
                    {r.status !== 'archived'
                      ? <button type="button" onClick={() => setStatus([r.id], 'archived')} className="rounded-full border border-gray-200 px-3 py-1.5 font-brand text-xs text-brand-primary/70"><T>Archivar</T></button>
                      : <button type="button" onClick={() => setStatus([r.id], 'read')} className="rounded-full border border-gray-200 px-3 py-1.5 font-brand text-xs text-brand-primary/70"><T>Restaurar</T></button>}
                    {r.status !== 'new' && <button type="button" onClick={() => setStatus([r.id], 'new')} className="rounded-full border border-gray-200 px-3 py-1.5 font-brand text-xs text-brand-primary/70"><T>Marcar como nuevo</T></button>}
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
      {total > rows.length && <p className="font-brand text-xs text-brand-primary/50">{tx('Mostrando {n} de {total}. Usa la exportación CSV para ver todos.', { n: rows.length, total })}</p>}
    </div>
  )
}

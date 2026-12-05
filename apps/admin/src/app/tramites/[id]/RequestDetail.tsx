'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { T, useTx } from '@merkiai/ui'
import { formatDateTime } from '@merkiai/i18n'
import type { RequestRecord, RequestType, RequestEvent, RequestAttachmentMeta } from '@merkiai/database'

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`)

export default function RequestDetail({ detail }: { detail: { request: RequestRecord; type: RequestType; events: RequestEvent[]; attachments: RequestAttachmentMeta[] } }) {
  const tx = useTx()
  const router = useRouter()
  const { request: r, type, events, attachments } = detail
  const label = (k: string | null) => (k ? type.states.find((s) => s.key === k)?.label ?? k : null)
  const next = type.transitions[r.status] ?? []
  const [to, setTo] = useState('')
  const [comment, setComment] = useState('')
  const [visible, setVisible] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  async function submit() {
    setBusy(true); setMsg(null)
    try {
      const res = await fetch(`/api/admin/requests/${r.id}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to: to || null, comment, visible }) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setMsg({ ok: false, text: d.error ?? tx('No se pudo guardar') }); return }
      setMsg({ ok: true, text: d.certificate ? tx('Guardado. Se emitió el certificado {code}.', { code: d.certificate.code }) : tx('Guardado.') })
      setTo(''); setComment(''); router.refresh()
    } finally { setBusy(false) }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/tramites" className="font-brand text-sm text-brand-primary/50 hover:text-brand-primary"><T>← Trámites</T></Link>
        <h1 className="font-display text-2xl text-brand-primary font-mono">{r.number}</h1>
        <span className="rounded-full bg-slate-100 px-3 py-1 font-brand text-xs text-slate-700">{label(r.status)}</span>
        <span className="font-brand text-sm text-brand-primary/60">{type.name}</span>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <section className="bg-white rounded-2xl p-6 shadow-sm">
            <h2 className="font-brand font-semibold text-brand-primary mb-3"><T>Datos de la solicitud</T></h2>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[200px_1fr]">
              {r.data.map((e, i) => (<div key={i} className="contents"><dt className="font-brand text-xs text-brand-primary/50">{e.label}</dt><dd className="font-brand text-sm text-brand-primary whitespace-pre-wrap break-words">{e.value}</dd></div>))}
            </dl>
            {Object.keys(r.utm).length > 0 && <p className="font-brand text-xs text-brand-primary/40 mt-3">UTM: {Object.entries(r.utm).map(([k, v]) => `${k.replace('utm_', '')}=${v}`).join(', ')}</p>}
          </section>

          <section className="bg-white rounded-2xl p-6 shadow-sm">
            <h2 className="font-brand font-semibold text-brand-primary mb-3"><T>Soportes</T></h2>
            {attachments.length === 0 ? <p className="font-brand text-sm text-brand-primary/50"><T>Sin archivos adjuntos.</T></p> : (
              <ul className="space-y-2">
                {attachments.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 font-brand text-sm">
                    <a href={`/api/admin/requests/${r.id}/attachments/${a.id}`} className="text-brand-primary underline">{a.fileName}</a>
                    <span className="text-xs text-brand-primary/50">{a.fieldLabel} · {kb(a.sizeBytes)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="bg-white rounded-2xl p-6 shadow-sm">
            <h2 className="font-brand font-semibold text-brand-primary mb-3"><T>Historial</T></h2>
            <ol className="space-y-3 border-l border-brand-primary/15 pl-4">
              {events.map((e) => (
                <li key={e.id}>
                  <p className="font-brand text-xs text-brand-primary/50">{formatDateTime(e.createdAt)}{e.actorEmail ? ` · ${e.actorEmail}` : ''}{!e.visible ? ` · ${tx('nota interna')}` : ''}</p>
                  {e.toStatus && <p className="font-brand text-sm font-semibold text-brand-primary">{e.fromStatus ? `${label(e.fromStatus)} → ` : ''}{label(e.toStatus)}</p>}
                  {e.comment && <p className="font-brand text-sm text-brand-primary/80 whitespace-pre-wrap">{e.comment}</p>}
                </li>
              ))}
            </ol>
          </section>
        </div>

        <aside className="space-y-4">
          <section className="bg-white rounded-2xl p-5 shadow-sm space-y-3">
            <h2 className="font-brand font-semibold text-brand-primary"><T>Gestionar</T></h2>
            {next.length > 0 ? (
              <label className="block">
                <span className="font-brand text-xs text-brand-primary/60"><T>Cambiar estado a</T></span>
                <select value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 font-brand text-sm">
                  <option value="">{tx('— Sin cambio (solo comentario) —')}</option>
                  {next.map((k) => <option key={k} value={k}>{label(k)}</option>)}
                </select>
              </label>
            ) : <p className="font-brand text-xs text-brand-primary/50"><T>Este estado es final.</T></p>}
            <label className="block">
              <span className="font-brand text-xs text-brand-primary/60"><T>Comentario</T></span>
              <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={4} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 font-brand text-sm" />
            </label>
            <label className="flex items-center gap-2 font-brand text-xs text-brand-primary/70">
              <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> <T>Visible para el solicitante (y se le avisa por correo)</T>
            </label>
            <button type="button" onClick={submit} disabled={busy || (!to && !comment.trim())} className="w-full rounded-full bg-brand-primary px-4 py-2 font-brand text-sm text-brand-cream disabled:opacity-40">
              {busy ? tx('Guardando…') : tx('Guardar')}
            </button>
            {msg && <p role="status" className={`font-brand text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-600'}`}>{msg.text}</p>}
          </section>
          <section className="bg-white rounded-2xl p-5 shadow-sm font-brand text-xs text-brand-primary/60 space-y-1">
            <p>{tx('Recibida')}: {formatDateTime(r.createdAt)}</p>
            {r.applicantEmail && <p><a href={`mailto:${r.applicantEmail}`} className="underline">{r.applicantEmail}</a></p>}
          </section>
        </aside>
      </div>
    </div>
  )
}

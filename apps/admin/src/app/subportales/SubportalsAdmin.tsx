'use client'
/**
 * E23 · HU-341 · gestión de sub-portales (ADR-012): crear (dirección `/<slug>`),
 * modo de publicación (directa o con aprobación), color y logo propios, editores
 * por correo, solicitudes de publicación pendientes y visitas por sub-portal.
 * Las páginas y el menú de cada sub-portal se editan en el Constructor y en
 * Navegación eligiendo su ámbito.
 */
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { T, useTx } from '@merkiai/ui'
import { formatDateTime } from '@merkiai/i18n'

interface Sp { key: string; label: string; slug: string; publish_mode: 'direct' | 'approval'; style: { accent?: string; logo_url?: string }; enabled: boolean; editors: string[] }
interface Review { key: string; label: string; slug: string; subportal_key: string | null; review_requested_at: string; review_requested_by: string | null }
interface Traffic { key: string; views: number; topPages: Array<{ path: string; views: number }>; byDay: Array<{ day: string; views: number }> }
type Tab = 'lista' | 'aprobar' | 'visitas'

const input = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm'
const btn = 'rounded-lg border border-gray-300 px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-50'
const primary = 'rounded-lg bg-brand-primary px-4 py-2 text-sm text-white disabled:opacity-50'

export default function SubportalsAdmin({ isAdmin, siteUrl }: { isAdmin: boolean; siteUrl: string }) {
  const tx = useTx()
  const [tab, setTab] = useState<Tab>('lista')
  const [list, setList] = useState<Sp[]>([])
  const [limit, setLimit] = useState<number | null>(null)
  const [reviews, setReviews] = useState<Review[]>([])
  const [traffic, setTraffic] = useState<Traffic[]>([])
  const [days, setDays] = useState(30)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ label: '', slug: '', publishMode: 'direct' })
  const [editing, setEditing] = useState<Sp | null>(null)

  const load = async () => {
    const [a, r] = await Promise.all([fetch('/api/admin/subportals').then((x) => (x.ok ? x.json() : null)), fetch('/api/admin/subportals/reviews').then((x) => (x.ok ? x.json() : null))])
    if (a) { setList(a.subportals); setLimit(a.limit) }
    if (r) setReviews(r.reviews)
  }
  useEffect(() => { void load() }, [])
  useEffect(() => { if (tab === 'visitas') void fetch(`/api/admin/subportals/analytics?days=${days}`).then((x) => (x.ok ? x.json() : null)).then((d) => d && setTraffic(d.report)) }, [tab, days])

  async function call(path: string, method: string, body?: unknown, ok?: string) {
    setBusy(true); setMsg(null)
    try {
      const r = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setMsg({ ok: false, text: d.error ?? tx('Error al guardar') }); return null }
      if (ok) setMsg({ ok: true, text: ok })
      await load()
      return d
    } finally { setBusy(false) }
  }
  const nameOf = (key: string | null) => (key ? list.find((s) => s.key === key)?.label ?? key : tx('Portal principal'))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="tablist">
        {([['lista', tx('Sub-portales')], ['aprobar', reviews.length ? tx('Por aprobar ({n})', { n: reviews.length }) : tx('Por aprobar')], ['visitas', tx('Visitas')]] as Array<[Tab, string]>).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-full border px-4 py-1.5 text-sm ${tab === k ? 'border-brand-primary bg-brand-primary text-white' : 'border-gray-300 text-gray-700'}`}>{l}</button>
        ))}
      </div>
      {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-600'}`}>{msg.text}</p>}

      {tab === 'lista' && (
        <section className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
          <p className="text-sm text-gray-600"><T>Cada sub-portal vive en su propia dirección (por ejemplo /ingenieria) y tiene su portada, sus páginas y su menú. Créalos aquí; sus páginas se editan en el Constructor y su menú en Navegación, eligiendo el sub-portal.</T></p>
          {limit != null && <p className="text-xs text-gray-500">{tx('Tu plan permite {n} sub-portal(es).', { n: limit })}</p>}
          {isAdmin && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (await call('/api/admin/subportals', 'POST', form, tx('Sub-portal creado con su portada en borrador.'))) setForm({ label: '', slug: '', publishMode: 'direct' }) }}>
              <label className="block flex-1 text-xs font-medium text-gray-600"><T>Nombre</T><input className={input} value={form.label} maxLength={80} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder={tx('Facultad de Ingeniería')} /></label>
              <label className="block text-xs font-medium text-gray-600"><T>Dirección</T><input className={input} value={form.slug} maxLength={41} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase() })} placeholder="ingenieria" /></label>
              <label className="block text-xs font-medium text-gray-600"><T>Publicación</T>
                <select className={input} value={form.publishMode} onChange={(e) => setForm({ ...form, publishMode: e.target.value })}>
                  <option value="direct">{tx('Directa (los editores publican)')}</option>
                  <option value="approval">{tx('Con aprobación del administrador')}</option>
                </select>
              </label>
              <button type="submit" disabled={busy || form.label.trim().length < 2} className={primary}><T>Crear</T></button>
            </form>
          )}
          {!list.length && <p className="text-sm text-gray-500"><T>Aún no hay sub-portales.</T></p>}
          <ul className="divide-y divide-gray-100 text-sm">
            {list.map((s) => (
              <li key={s.key} className="flex flex-wrap items-center gap-2 py-3">
                <span className="h-4 w-4 shrink-0 rounded-full border border-gray-200" style={{ background: s.style.accent ?? 'transparent' }} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="text-gray-800">{s.label}</span> <span className="text-xs text-gray-500">/{s.slug}{!s.enabled ? ` · ${tx('inactivo')}` : ''}</span>
                  <span className="block text-xs text-gray-500">{s.publish_mode === 'approval' ? tx('Publica con aprobación') : tx('Publicación directa')} · {tx('{n} editor(es)', { n: s.editors.length })}</span>
                </span>
                {siteUrl && <a className={btn} href={`${siteUrl.replace(/\/$/, '')}/${s.slug}`} target="_blank" rel="noopener noreferrer"><T>Ver</T></a>}
                <Link className={btn} href={`/constructor?subportal=${encodeURIComponent(s.key)}`}><T>Páginas</T></Link>
                <Link className={btn} href={`/nav?subportal=${encodeURIComponent(s.key)}`}><T>Menú</T></Link>
                {isAdmin && <button type="button" className={btn} onClick={() => setEditing(s)}><T>Configurar</T></button>}
                {isAdmin && <button type="button" className={`${btn} text-red-700`} disabled={busy} onClick={() => { if (confirm(tx('¿Eliminar «{n}»? Sus páginas pasan al portal principal como borrador y su menú se borra.', { n: s.label }))) void call(`/api/admin/subportals/${s.key}`, 'DELETE', undefined, tx('Sub-portal eliminado.')) }}><T>Eliminar</T></button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === 'aprobar' && (
        <section className="space-y-3 rounded-2xl bg-white p-6 shadow-sm">
          <p className="text-sm text-gray-600"><T>Páginas que los editores enviaron a aprobación. Al aprobar, la página se publica; al rechazar, queda en borrador.</T></p>
          {!reviews.length && <p className="text-sm text-gray-500"><T>No hay páginas por aprobar.</T></p>}
          <ul className="divide-y divide-gray-100 text-sm">
            {reviews.map((r) => (
              <li key={r.key} className="flex flex-wrap items-center gap-2 py-2">
                <span className="min-w-0 flex-1 text-gray-800">{r.label} <span className="text-xs text-gray-500">/{r.slug} · {nameOf(r.subportal_key)}</span>
                  <span className="block text-xs text-gray-500">{tx('Enviada por {u} el {d}', { u: r.review_requested_by ?? '—', d: formatDateTime(r.review_requested_at, { dateStyle: 'short', timeStyle: 'short' }) })}</span>
                </span>
                <Link className={btn} href={`/constructor?page=${encodeURIComponent(r.key)}`}><T>Revisar</T></Link>
                {isAdmin && <button type="button" className={`${btn} border-emerald-600 text-emerald-700`} disabled={busy} onClick={() => void call('/api/admin/subportals/reviews', 'POST', { pageKey: r.key, approve: true }, tx('Página publicada.'))}><T>Aprobar y publicar</T></button>}
                {isAdmin && <button type="button" className={btn} disabled={busy} onClick={() => void call('/api/admin/subportals/reviews', 'POST', { pageKey: r.key, approve: false }, tx('Solicitud rechazada; la página sigue en borrador.'))}><T>Rechazar</T></button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === 'visitas' && (
        <section className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            {[7, 30, 90].map((d) => <button key={d} type="button" className={`${btn} ${days === d ? 'border-brand-primary text-brand-primary' : ''}`} onClick={() => setDays(d)}>{tx('{n} días', { n: d })}</button>)}
            <p className="text-xs text-gray-500"><T>Visitas a páginas, contadas sin datos personales ni cookies.</T></p>
          </div>
          {!traffic.length && <p className="text-sm text-gray-500"><T>Aún no hay visitas registradas.</T></p>}
          <div className="grid gap-4 md:grid-cols-2">
            {traffic.map((r) => (
              <div key={r.key || 'root'} className="rounded-xl border border-gray-100 p-4">
                <p className="font-semibold text-gray-800">{nameOf(r.key || null)} <span className="text-sm font-normal text-gray-500">· {tx('{n} visitas', { n: r.views })}</span></p>
                <ol className="mt-2 space-y-1 text-xs text-gray-600">
                  {r.topPages.map((p) => <li key={p.path} className="flex justify-between gap-2"><span className="truncate">{p.path}</span><span>{p.views}</span></li>)}
                </ol>
              </div>
            ))}
          </div>
        </section>
      )}

      {editing && <ConfigModal sp={editing} busy={busy} onClose={() => setEditing(null)} onSave={async (patch) => { if (await call(`/api/admin/subportals/${editing.key}`, 'PATCH', patch, tx('Sub-portal actualizado.'))) setEditing(null) }} />}
    </div>
  )
}

function ConfigModal({ sp, busy, onClose, onSave }: { sp: Sp; busy: boolean; onClose: () => void; onSave: (p: Record<string, unknown>) => void }) {
  const tx = useTx()
  const [label, setLabel] = useState(sp.label)
  const [mode, setMode] = useState(sp.publish_mode)
  const [accent, setAccent] = useState(sp.style.accent ?? '')
  const [logo, setLogo] = useState(sp.style.logo_url ?? '')
  const [enabled, setEnabled] = useState(sp.enabled)
  const [editors, setEditors] = useState(sp.editors.join('\n'))
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])
  return (
    <div role="dialog" aria-modal="true" aria-label={tx('Configurar {n}', { n: sp.label })} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <form className="w-full max-w-lg space-y-3 rounded-2xl bg-white p-6 shadow-xl" onSubmit={(e) => { e.preventDefault(); onSave({ label, publishMode: mode, enabled, style: { ...(accent ? { accent } : {}), ...(logo ? { logo_url: logo } : {}) }, editors }) }}>
        <h2 className="text-lg font-semibold text-gray-900">{tx('Configurar {n}', { n: sp.label })} <span className="text-sm font-normal text-gray-500">/{sp.slug}</span></h2>
        <label className="block text-xs font-medium text-gray-600"><T>Nombre</T><input className={input} value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} /></label>
        <label className="block text-xs font-medium text-gray-600"><T>Publicación</T>
          <select className={input} value={mode} onChange={(e) => setMode(e.target.value as Sp['publish_mode'])}>
            <option value="direct">{tx('Directa (los editores publican)')}</option>
            <option value="approval">{tx('Con aprobación del administrador')}</option>
          </select>
        </label>
        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-xs font-medium text-gray-600"><T>Color de acento</T>
            <span className="mt-1 flex items-center gap-2"><input type="color" value={accent || '#000000'} onChange={(e) => setAccent(e.target.value)} aria-label={tx('Color de acento')} />{accent && <button type="button" className={btn} onClick={() => setAccent('')}><T>Usar el del sitio</T></button>}</span>
          </label>
          <label className="block flex-1 text-xs font-medium text-gray-600"><T>Logo (URL https, opcional)</T><input className={input} value={logo} onChange={(e) => setLogo(e.target.value.trim())} placeholder="https://…" /></label>
        </div>
        <label className="block text-xs font-medium text-gray-600"><T>Editores (un correo por línea)</T>
          <textarea className={`${input} h-28 font-mono`} value={editors} onChange={(e) => setEditors(e.target.value)} />
        </label>
        <p className="text-xs text-gray-500"><T>Los editores deben ser usuarios del panel con rol de gestor; solo verán y editarán las páginas y el menú de este sub-portal.</T></p>
        <label className="flex items-center gap-2 text-sm text-gray-700"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> <T>Activo en el sitio</T></label>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={btn} onClick={onClose}><T>Cancelar</T></button>
          <button type="submit" disabled={busy || label.trim().length < 2} className={primary}><T>Guardar</T></button>
        </div>
      </form>
    </div>
  )
}

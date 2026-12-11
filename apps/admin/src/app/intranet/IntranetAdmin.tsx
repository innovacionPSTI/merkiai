'use client'
/**
 * E23 · HU-343 · Intranet: grupos (por correo) y archivos privados. Una página
 * del Constructor puede limitarse a grupos («Quién puede verla»); los archivos se
 * enlazan como `/archivos/<id>` y se sirven solo a quien tiene acceso.
 */
import { useEffect, useState } from 'react'
import { T, useTx } from '@merkiai/ui'
import { formatDate } from '@merkiai/i18n'

interface Group { id: number; name: string; members: number }
interface PFile { id: string; name: string; mime: string; size_bytes: number; access: 'authenticated' | 'members' | 'groups'; access_groups: number[] | null; created_at: string }
type Tab = 'grupos' | 'archivos'

const input = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm'
const btn = 'rounded-lg border border-gray-300 px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-50'
const primary = 'rounded-lg bg-brand-primary px-4 py-2 text-sm text-white disabled:opacity-50'
const kb = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

export default function IntranetAdmin({ canEdit }: { canEdit: boolean }) {
  const tx = useTx()
  const [tab, setTab] = useState<Tab>('grupos')
  const [groups, setGroups] = useState<Group[]>([])
  const [files, setFiles] = useState<PFile[]>([])
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [newGroup, setNewGroup] = useState('')
  const [editing, setEditing] = useState<Group | null>(null)
  const [upAccess, setUpAccess] = useState<PFile['access']>('authenticated')
  const [upGroups, setUpGroups] = useState<number[]>([])

  const load = async () => {
    const [g, f] = await Promise.all([fetch('/api/admin/portal/groups').then((r) => (r.ok ? r.json() : null)), fetch('/api/admin/portal/files').then((r) => (r.ok ? r.json() : null))])
    if (g) setGroups(g.groups)
    if (f) setFiles(f.files)
  }
  useEffect(() => { void load() }, [])

  async function call(path: string, method: string, body?: unknown, ok?: string) {
    setBusy(true); setMsg(null)
    try {
      const r = await fetch(path, { method, headers: body instanceof FormData ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setMsg({ ok: false, text: d.error ?? tx('Error al guardar') }); return null }
      if (ok) setMsg({ ok: true, text: ok })
      await load()
      return d
    } finally { setBusy(false) }
  }

  const groupNames = (ids: number[] | null) => (ids ?? []).map((id) => groups.find((g) => g.id === id)?.name ?? `#${id}`).join(', ')
  const accessLabel = (f: PFile) => (f.access === 'members' ? tx('Miembros con membresía activa') : f.access === 'groups' ? tx('Grupos: {g}', { g: groupNames(f.access_groups) }) : tx('Usuarios con sesión'))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="tablist">
        {([['grupos', tx('Grupos')], ['archivos', tx('Archivos privados')]] as Array<[Tab, string]>).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-full border px-4 py-1.5 text-sm ${tab === k ? 'border-brand-primary bg-brand-primary text-white' : 'border-gray-300 text-gray-700'}`}>{l}</button>
        ))}
      </div>
      {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-600'}`}>{msg.text}</p>}

      {tab === 'grupos' && (
        <section className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
          <p className="text-sm text-gray-600"><T>Crea grupos (p. ej. Docentes, Estudiantes) y agrega los correos de sus integrantes. En el Constructor, «Quién puede verla» → «Solo ciertos grupos».</T></p>
          {canEdit && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (await call('/api/admin/portal/groups', 'POST', { name: newGroup }, tx('Grupo creado.'))) setNewGroup('') }}>
              <label className="block flex-1 text-xs font-medium text-gray-600"><T>Nombre del grupo</T><input className={input} value={newGroup} maxLength={60} onChange={(e) => setNewGroup(e.target.value)} /></label>
              <button type="submit" disabled={busy || newGroup.trim().length < 2} className={primary}><T>Crear</T></button>
            </form>
          )}
          {!groups.length && <p className="text-sm text-gray-500"><T>Aún no hay grupos.</T></p>}
          <ul className="divide-y divide-gray-100 text-sm">
            {groups.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="flex-1 text-gray-800">{g.name} <span className="text-xs text-gray-500">· {tx('{n} integrante(s)', { n: g.members })}</span></span>
                <button type="button" className={btn} onClick={() => setEditing(g)}>{canEdit ? tx('Integrantes') : tx('Ver integrantes')}</button>
                {canEdit && <button type="button" className={`${btn} text-red-700`} disabled={busy} onClick={() => { if (confirm(tx('¿Eliminar el grupo «{n}»? Las páginas y archivos limitados a él dejarán de verse para sus integrantes.', { n: g.name }))) void call(`/api/admin/portal/groups/${g.id}`, 'DELETE', undefined, tx('Grupo eliminado.')) }}><T>Eliminar</T></button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === 'archivos' && (
        <section className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
          <p className="text-sm text-gray-600"><T>Los archivos privados no tienen una dirección pública: se descargan desde «/archivos/…» solo si la persona tiene acceso. Copia el enlace y úsalo en botones o textos de tus páginas.</T></p>
          {canEdit && (
            <form className="space-y-3" onSubmit={async (e) => {
              e.preventDefault()
              const fd = new FormData(e.currentTarget)
              fd.set('access', upAccess)
              fd.set('groups', upGroups.join(','))
              if (await call('/api/admin/portal/files', 'POST', fd, tx('Archivo subido.'))) (e.target as HTMLFormElement).reset()
            }}>
              <div className="flex flex-wrap items-end gap-2">
                <label className="block flex-1 text-xs font-medium text-gray-600"><T>Archivo (PDF, imagen, Word, Excel, PowerPoint, TXT o CSV · máx. 20 MB)</T>
                  <input name="file" type="file" required className="mt-1 block w-full text-sm" accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,.pptx,.txt,.csv" />
                </label>
                <AccessSelect value={upAccess} onChange={setUpAccess} />
                <button type="submit" disabled={busy || (upAccess === 'groups' && !upGroups.length)} className={primary}><T>Subir</T></button>
              </div>
              {upAccess === 'groups' && <GroupChecks groups={groups} value={upGroups} onChange={setUpGroups} />}
            </form>
          )}
          {!files.length && <p className="text-sm text-gray-500"><T>Aún no hay archivos privados.</T></p>}
          <ul className="divide-y divide-gray-100 text-sm">
            {files.map((f) => <FileRow key={f.id} f={f} groups={groups} canEdit={canEdit} busy={busy} label={accessLabel(f)} size={kb(f.size_bytes)}
              onCopy={() => { void navigator.clipboard?.writeText(`/archivos/${f.id}`); setMsg({ ok: true, text: tx('Enlace copiado: /archivos/{id}', { id: f.id }) }) }}
              onAccess={(access, groupsSel) => void call(`/api/admin/portal/files/${f.id}`, 'PATCH', { access, groups: groupsSel }, tx('Acceso actualizado.'))}
              onDelete={() => { if (confirm(tx('¿Eliminar «{n}»? Los enlaces a este archivo dejarán de funcionar.', { n: f.name }))) void call(`/api/admin/portal/files/${f.id}`, 'DELETE', undefined, tx('Archivo eliminado.')) }} />)}
          </ul>
        </section>
      )}

      {editing && <MembersModal group={editing} canEdit={canEdit} onClose={() => setEditing(null)} onSaved={(text) => { setMsg({ ok: true, text }); setEditing(null); void load() }} />}
    </div>
  )
}

function AccessSelect({ value, onChange }: { value: PFile['access']; onChange: (v: PFile['access']) => void }) {
  const tx = useTx()
  return (
    <label className="block text-xs font-medium text-gray-600"><T>Quién puede descargarlo</T>
      <select className={input} value={value} onChange={(e) => onChange(e.target.value as PFile['access'])}>
        <option value="authenticated">{tx('Usuarios con sesión')}</option>
        <option value="members">{tx('Miembros con membresía activa')}</option>
        <option value="groups">{tx('Solo ciertos grupos')}</option>
      </select>
    </label>
  )
}

function GroupChecks({ groups, value, onChange }: { groups: Group[]; value: number[]; onChange: (v: number[]) => void }) {
  if (!groups.length) return <p className="text-xs text-amber-700"><T>Primero crea un grupo en la pestaña Grupos.</T></p>
  return (
    <fieldset className="flex flex-wrap gap-3">
      <legend className="sr-only"><T>Grupos</T></legend>
      {groups.map((g) => (
        <label key={g.id} className="flex items-center gap-1.5 text-sm text-gray-700">
          <input type="checkbox" checked={value.includes(g.id)} onChange={(e) => onChange(e.target.checked ? [...value, g.id] : value.filter((x) => x !== g.id))} /> {g.name}
        </label>
      ))}
    </fieldset>
  )
}

function FileRow({ f, groups, canEdit, busy, label, size, onCopy, onAccess, onDelete }: { f: PFile; groups: Group[]; canEdit: boolean; busy: boolean; label: string; size: string; onCopy: () => void; onAccess: (a: PFile['access'], g: number[]) => void; onDelete: () => void }) {
  const tx = useTx()
  const [editing, setEditing] = useState(false)
  const [access, setAccess] = useState<PFile['access']>(f.access)
  const [sel, setSel] = useState<number[]>(f.access_groups ?? [])
  return (
    <li className="space-y-2 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-gray-800"><span className="break-all">{f.name}</span>
          <span className="block text-xs text-gray-500">{size} · {label} · {formatDate(f.created_at)}</span>
        </span>
        <button type="button" className={btn} onClick={onCopy}><T>Copiar enlace</T></button>
        {canEdit && <button type="button" className={btn} onClick={() => setEditing(!editing)}><T>Acceso</T></button>}
        {canEdit && <button type="button" className={`${btn} text-red-700`} disabled={busy} onClick={onDelete}><T>Eliminar</T></button>}
      </div>
      {editing && (
        <div className="flex flex-wrap items-end gap-2 rounded-lg bg-gray-50 p-3">
          <AccessSelect value={access} onChange={setAccess} />
          {access === 'groups' && <GroupChecks groups={groups} value={sel} onChange={setSel} />}
          <button type="button" className={primary} disabled={busy || (access === 'groups' && !sel.length)} onClick={() => { onAccess(access, sel); setEditing(false) }}>{tx('Guardar')}</button>
        </div>
      )}
    </li>
  )
}

function MembersModal({ group, canEdit, onClose, onSaved }: { group: Group; canEdit: boolean; onClose: () => void; onSaved: (msg: string) => void }) {
  const tx = useTx()
  const [text, setText] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { void fetch(`/api/admin/portal/groups/${group.id}`).then((r) => r.json()).then((d) => { setText((d.members ?? []).join('\n')); setLoaded(true) }) }, [group.id])
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])
  const save = async () => {
    setBusy(true); setError('')
    const r = await fetch(`/api/admin/portal/groups/${group.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ emails: text }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) { setError(d.error ?? tx('Error al guardar')); return }
    onSaved(d.invalid?.length ? tx('Guardados {n} correos; se ignoraron {m} inválidos.', { n: d.saved, m: d.invalid.length }) : tx('Guardados {n} correos.', { n: d.saved }))
  }
  return (
    <div role="dialog" aria-modal="true" aria-label={tx('Integrantes de {g}', { g: group.name })} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="w-full max-w-lg space-y-3 rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-semibold text-gray-900">{tx('Integrantes de {g}', { g: group.name })}</h2>
        <p className="text-xs text-gray-500"><T>Un correo por línea (también separados por coma). Deben coincidir con el correo con el que la persona inicia sesión en el sitio.</T></p>
        <label className="sr-only" htmlFor="members-text"><T>Correos</T></label>
        <textarea id="members-text" className={`${input} h-64 font-mono`} value={text} readOnly={!canEdit} disabled={!loaded} onChange={(e) => setText(e.target.value)} />
        {error && <p className="text-xs text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={btn} onClick={onClose}>{canEdit ? tx('Cancelar') : tx('Cerrar')}</button>
          {canEdit && <button type="button" className={primary} disabled={busy || !loaded} onClick={() => void save()}><T>Guardar</T></button>}
        </div>
      </div>
    </div>
  )
}

'use client'

/**
 * ColeccionesClient — gestor de colecciones (HU-353).
 * Dos planos: editor del TIPO (campos del esquema) + CRUD de REGISTROS, con el
 * formulario de registro generado a partir del esquema. Persiste vía el API
 * scoped (`/api/admin/cms/collections` y `/collection-items`). Genérico.
 */
import { useCallback, useEffect, useState } from 'react'
import type { Collection, CollectionField, CollectionFieldType, CollectionItem } from '@merkiai/database'
import { COLLECTION_FIELD_TYPES } from '@merkiai/database'
import { ConfirmDialog, PromptModal } from '@merkiai/ui'
import { T } from '@merkiai/ui'
import { useTx } from '@merkiai/ui'

const TYPE_LABELS: Record<CollectionFieldType, string> = {
  text: 'Texto', textarea: 'Texto largo', richtext: 'Texto enriquecido', number: 'Número',
  boolean: 'Sí/No', date: 'Fecha', image: 'Imagen', file: 'Archivo', url: 'URL',
  select: 'Selección', relation: 'Relación',
}

type PortalTemplate = { key: string; label: string; label_plural: string; description: string; icon: string; fields: CollectionField[] }

export default function ColeccionesClient({ initialCollections, templatesByType = true, portalTemplates = [] }: { initialCollections: Collection[]; /** HU-359 · plantilla por tipo según el plan. */ templatesByType?: boolean; /** E23 · HU-340 · tipos de contenido de portal listos para usar. */ portalTemplates?: PortalTemplate[] }) {
  const tx = useTx()
  const [collections, setCollections] = useState<Collection[]>(initialCollections)
  const [sel, setSel] = useState<string | null>(initialCollections[0]?.key ?? null)
  const [tab, setTab] = useState<'campos' | 'registros'>('campos')
  const [msg, setMsg] = useState('')
  const [newOpen, setNewOpen] = useState(false)         // HU-364 · modal nueva colección
  const [confirmDel, setConfirmDel] = useState(false)   // HU-364 · confirmar eliminar colección
  const current = collections.find((c) => c.key === sel) ?? null

  // ── Colecciones ──────────────────────────────────────────────────────────
  async function createCollection(label: string, key: string) {
    const res = await fetch('/api/admin/cms/collections', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, label, fields: [] }),
    })
    const data = await res.json()
    if (!res.ok) { setMsg(data.error || 'No se pudo crear'); return }
    setCollections((cs) => [...cs, data]); setSel(data.key); setTab('campos'); setMsg(tx("Colección creada ✓"))
  }

  // E23 · HU-340 · crear un tipo de contenido de portal (noticias, eventos, directorio…) con sus campos.
  async function createFromTemplate(tpl: PortalTemplate) {
    const res = await fetch('/api/admin/cms/collections', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: tpl.key, label: tpl.label_plural, label_plural: tpl.label_plural, description: tpl.description, icon: tpl.icon, fields: tpl.fields }),
    })
    const data = await res.json()
    if (!res.ok) { setMsg(data.error || tx('No se pudo crear')); return }
    setCollections((cs) => [...cs, data]); setSel(data.key); setTab('campos'); setMsg(tx('Colección creada ✓'))
  }

  async function saveFields(fields: CollectionField[]) {
    if (!current) return
    const res = await fetch('/api/admin/cms/collections', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: current.key, fields }),
    })
    const data = await res.json()
    if (!res.ok) { setMsg(data.error || 'No se pudo guardar'); return }
    setCollections((cs) => cs.map((c) => (c.key === current.key ? data : c))); setMsg(tx("Campos guardados ✓"))
  }

  async function saveTemplate(template_page_key: string | null) {
    if (!current) return
    const res = await fetch('/api/admin/cms/collections', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: current.key, template_page_key }),
    })
    const data = await res.json()
    if (!res.ok) { setMsg(data.error || 'No se pudo guardar la plantilla'); return }
    setCollections((cs) => cs.map((c) => (c.key === current.key ? data : c))); setMsg(tx("Plantilla de registro actualizada ✓"))
  }

  async function removeCollection() {
    if (!current) return
    const res = await fetch(`/api/admin/cms/collections?key=${encodeURIComponent(current.key)}`, { method: 'DELETE' })
    if (!res.ok) { setMsg(tx("No se pudo eliminar")); return }
    setCollections((cs) => cs.filter((c) => c.key !== current.key)); setSel(null); setMsg(tx("Colección eliminada ✓"))
  }

  return (
    <div className="flex flex-1 min-h-0">
      <aside className="w-64 flex-shrink-0 border-r border-gray-100 overflow-y-auto p-4">
        <div className="flex items-center justify-between mb-3">
          <p className="font-brand text-xs font-semibold text-brand-primary/50 uppercase tracking-wide"><T>Tipos</T></p>
          <button onClick={() => setNewOpen(true)} className="text-xs text-indigo-600 hover:text-indigo-800"><T>+ Nueva</T></button>
        </div>
        <div className="space-y-1">
          {collections.map((c) => (
            <button key={c.key} onClick={() => { setSel(c.key); setTab('campos') }}
              className={`w-full text-left px-3 py-2 rounded-xl text-sm ${sel === c.key ? 'bg-brand-primary text-brand-cream' : 'hover:bg-gray-50 text-brand-primary/70'}`}>
              {c.label}
              <span className="block text-[11px] opacity-60">/{c.key} · {c.fields.length} <T>campos</T></span>
            </button>
          ))}
          {collections.length === 0 && <p className="text-xs text-slate-400 py-6 text-center"><T>Sin colecciones aún.</T></p>}
        </div>
        {portalTemplates.some((tpl) => !collections.some((c) => c.key === tpl.key)) && (
          <div className="mt-6">
            <p className="font-brand text-xs font-semibold text-brand-primary/50 uppercase tracking-wide mb-2"><T>Plantillas de portal</T></p>
            <div className="space-y-1">
              {portalTemplates.filter((tpl) => !collections.some((c) => c.key === tpl.key)).map((tpl) => (
                <button key={tpl.key} type="button" onClick={() => void createFromTemplate(tpl)} title={tpl.description}
                  className="w-full text-left px-3 py-2 rounded-xl text-sm border border-dashed border-slate-300 text-brand-primary/70 hover:bg-white">
                  + {tx(tpl.label_plural)}
                  <span className="block text-[11px] opacity-60">{tx(tpl.description)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </aside>

      <main className="flex-1 overflow-y-auto p-6">
        {msg && <div className="mb-4 text-sm text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">{msg}</div>}
        {!current ? (
          <p className="text-slate-400 text-sm"><T>Selecciona o crea una colección.</T></p>
        ) : (
          <div className="max-w-3xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-lg text-brand-primary">{current.label}</h2>
              <div className="flex items-center gap-2">
                <div className="rounded-lg border border-slate-200 overflow-hidden text-sm">
                  <button onClick={() => setTab('campos')} className={`px-3 py-1.5 ${tab === 'campos' ? 'bg-brand-primary text-brand-cream' : 'text-slate-600'}`}><T>Campos</T></button>
                  <button onClick={() => setTab('registros')} className={`px-3 py-1.5 ${tab === 'registros' ? 'bg-brand-primary text-brand-cream' : 'text-slate-600'}`}><T>Registros</T></button>
                </div>
                <button onClick={() => setConfirmDel(true)} className="text-xs text-red-400 hover:text-red-600"><T>Eliminar</T></button>
              </div>
            </div>
            {/* HU-354 AC-1 · plantilla de registro (página CMS con placeholders {{campo}}) */}
            {templatesByType && <div className="mb-4 flex items-center gap-2 text-xs text-slate-600">
              <span title="Página del Constructor que se usa como plantilla; sus bloques pueden usar {{clave_de_campo}}. Vacío = plantilla automática.">Plantilla (clave de página)</span>
              <input
                defaultValue={current.template_page_key ?? ''}
                onBlur={(e) => { const v = e.target.value.trim(); if (v !== (current.template_page_key ?? '')) saveTemplate(v || null) }}
                placeholder={tx("(automática)")}
                className="h-7 rounded border border-slate-300 px-2 text-xs font-mono w-56"
                aria-label={tx("Clave de la página plantilla")}
              />
            </div>}
            {tab === 'campos'
              ? <FieldsEditor key={current.key} fields={current.fields} onSave={saveFields} />
              : <RecordsManager key={current.key} collection={current} onError={setMsg} />}
          </div>
        )}
      </main>

      {/* HU-364 · modales de marca */}
      <PromptModal
        open={newOpen}
        title={tx("Nueva colección")}
        submitLabel="Crear"
        fields={[
          { key: 'label', label: 'Nombre (p. ej. Noticias)', required: true },
          { key: 'key', label: 'Clave (slug)', required: true, help: 'a-z, 0-9 y guiones. Ej: noticias' },
        ]}
        validate={(v) => collections.some((c) => c.key === (v.key || '').trim().toLowerCase()) ? tx("Ya existe una colección con esa clave.") : null}
        onSubmit={(v) => { setNewOpen(false); void createCollection(v.label.trim(), v.key.trim().toLowerCase()) }}
        onClose={() => setNewOpen(false)}
      />
      <ConfirmDialog
        open={confirmDel}
        title={tx("Eliminar colección")}
        message={current ? tx("¿Eliminar la colección \"{currentName}\" y todos sus registros? Esta acción no se puede deshacer.", { currentName: current.label }) : ''}
        danger confirmLabel="Eliminar"
        onConfirm={() => { setConfirmDel(false); void removeCollection() }}
        onCancel={() => setConfirmDel(false)}
      />
    </div>
  )
}

// ── Editor del esquema de campos ─────────────────────────────────────────────
function FieldsEditor({ fields, onSave }: { fields: CollectionField[]; onSave: (f: CollectionField[]) => void }) {
  const tx = useTx()
  const [list, setList] = useState<CollectionField[]>(fields)
  const update = (i: number, patch: Partial<CollectionField>) => setList((l) => l.map((f, j) => (j === i ? { ...f, ...patch } : f)))
  const add = () => setList((l) => [...l, { key: `campo_${l.length + 1}`, label: `Campo ${l.length + 1}`, type: 'text' }])
  const remove = (i: number) => setList((l) => l.filter((_, j) => j !== i))

  return (
    <div className="space-y-3">
      {list.map((f, i) => (
        <div key={i} className="bg-white border border-gray-200 rounded-xl p-3 flex flex-wrap items-center gap-2">
          <input value={f.label} onChange={(e) => update(i, { label: e.target.value })} placeholder={tx("Etiqueta")}
            className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm flex-1 min-w-[140px]" />
          <input value={f.key} onChange={(e) => update(i, { key: e.target.value })} placeholder="clave"
            className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm w-32 font-mono text-xs" />
          <select value={f.type} onChange={(e) => update(i, { type: e.target.value as CollectionFieldType })}
            className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm">
            {COLLECTION_FIELD_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
          </select>
          <label className="flex items-center gap-1 text-xs text-slate-600">
            <input type="checkbox" checked={!!f.required} onChange={(e) => update(i, { required: e.target.checked })} /> <T>Obligatorio</T>
          </label>
          {f.type === 'select' && (
            <input
              value={(f.options ?? []).map((o) => o.value).join(', ')}
              onChange={(e) => update(i, { options: e.target.value.split(',').map((s) => s.trim()).filter(Boolean).map((v) => ({ value: v, label: v })) })}
              placeholder={tx("opciones separadas por coma")}
              className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm w-full" />
          )}
          {f.type === 'relation' && (
            <input value={f.relationTo ?? ''} onChange={(e) => update(i, { relationTo: e.target.value })}
              placeholder={tx("colección relacionada (clave)")} className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm w-56" />
          )}
          <button onClick={() => remove(i)} className="text-slate-300 hover:text-red-500 ml-auto">✕</button>
        </div>
      ))}
      <div className="flex gap-2">
        <button onClick={add} className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"><T>+ Agregar campo</T></button>
        <button onClick={() => onSave(list)} className="rounded-lg bg-brand-primary text-brand-cream px-4 py-2 text-sm hover:bg-brand-dark"><T>Guardar esquema</T></button>
      </div>
    </div>
  )
}

// ── Gestor de registros ──────────────────────────────────────────────────────
function RecordsManager({ collection, onError }: { collection: Collection; onError: (m: string) => void }) {
  const tx = useTx()
  const [items, setItems] = useState<CollectionItem[]>([])
  const [editing, setEditing] = useState<CollectionItem | 'new' | null>(null)
  const [importing, setImporting] = useState(false) // HU-340

  const load = useCallback(async () => {
    const res = await fetch(`/api/admin/cms/collection-items?collection_key=${encodeURIComponent(collection.key)}`)
    if (res.ok) setItems(await res.json())
  }, [collection.key])
  useEffect(() => { void load() }, [load])

  async function save(form: Record<string, unknown>, status: 'draft' | 'published', id?: number) {
    const method = id ? 'PATCH' : 'POST'
    const body = id
      ? { id, collection_key: collection.key, data: form, status }
      : { collection_key: collection.key, data: form, status }
    const res = await fetch('/api/admin/cms/collection-items', {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const data = await res.json()
    if (!res.ok) { onError((data.details?.[0]) || data.error || 'No se pudo guardar'); return }
    setEditing(null); onError(''); await load()
  }
  const [delId, setDelId] = useState<number | null>(null) // HU-364 · confirmar eliminar registro
  async function doRemove(id: number) {
    await fetch(`/api/admin/cms/collection-items?id=${id}`, { method: 'DELETE' }); await load()
  }

  if (collection.fields.length === 0) {
    return <p className="text-sm text-slate-400"><T>Define primero los campos de esta colección en la pestaña «Campos».</T></p>
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end gap-2">
        <button onClick={() => setImporting(true)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50"><T>Importar CSV</T></button>
        <button onClick={() => setEditing('new')} className="rounded-lg bg-brand-primary text-brand-cream px-4 py-2 text-sm hover:bg-brand-dark"><T>+ Nuevo registro</T></button>
      </div>
      {importing && <CsvImport collection={collection} onClose={() => setImporting(false)} onDone={() => { setImporting(false); void load() }} />}
      {editing !== null && (
        <RecordForm
          fields={collection.fields}
          initial={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSave={(form, status) => save(form, status, editing === 'new' ? undefined : editing.id)}
        />
      )}
      <div className="space-y-1">
        {items.map((it) => (
          <div key={it.id} className="flex items-center gap-2 bg-white border border-gray-200 rounded-xl px-3 py-2">
            <span className={`w-2 h-2 rounded-full ${it.status === 'published' ? 'bg-green-400' : 'bg-amber-400'}`} />
            <span className="text-sm flex-1 truncate">{it.title || it.slug}</span>
            <span className="text-[11px] text-slate-400">/{it.slug}</span>
            <button onClick={() => setEditing(it)} className="text-xs text-indigo-600 hover:text-indigo-800"><T>Editar</T></button>
            <button onClick={() => setDelId(it.id)} className="text-slate-300 hover:text-red-500">✕</button>
          </div>
        ))}
        {items.length === 0 && <p className="text-sm text-slate-400 py-4 text-center"><T>Sin registros aún.</T></p>}
      </div>
      <ConfirmDialog
        open={delId !== null}
        title={tx("Eliminar registro")}
        message="¿Eliminar este registro? Esta acción no se puede deshacer."
        danger confirmLabel="Eliminar"
        onConfirm={() => { const id = delId; setDelId(null); if (id != null) void doRemove(id) }}
        onCancel={() => setDelId(null)}
      />
    </div>
  )
}

function RecordForm({ fields, initial, onCancel, onSave }: {
  fields: CollectionField[]; initial: CollectionItem | null
  onCancel: () => void; onSave: (form: Record<string, unknown>, status: 'draft' | 'published') => void
}) {
  const tx = useTx()
  const [form, setForm] = useState<Record<string, unknown>>(() => ({ ...(initial?.data ?? {}) }))
  const set = (k: string, v: unknown) => setForm((f) => ({ ...f, [k]: v }))

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-3">
      {fields.map((f) => (
        <div key={f.key}>
          <label className="block text-xs font-semibold text-brand-primary/50 mb-1">{f.label}{f.required ? ' *' : ''}</label>
          {f.type === 'textarea' || f.type === 'richtext' ? (
            <textarea value={String(form[f.key] ?? '')} onChange={(e) => set(f.key, e.target.value)} rows={3}
              className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm resize-none" />
          ) : f.type === 'boolean' ? (
            <input type="checkbox" checked={form[f.key] === true} onChange={(e) => set(f.key, e.target.checked)} />
          ) : f.type === 'number' ? (
            <input type="number" value={String(form[f.key] ?? '')} onChange={(e) => set(f.key, e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm" />
          ) : f.type === 'date' ? (
            <input type="date" value={String(form[f.key] ?? '')} onChange={(e) => set(f.key, e.target.value)}
              className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm" />
          ) : f.type === 'select' ? (
            <select value={String(form[f.key] ?? '')} onChange={(e) => set(f.key, e.target.value)}
              className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm">
              <option value="">—</option>
              {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : (
            <input type="text" value={String(form[f.key] ?? '')} onChange={(e) => set(f.key, e.target.value)}
              placeholder={f.type === 'image' || f.type === 'file' ? tx("URL del archivo") : f.type === 'relation' ? 'slug relacionado' : ''}
              className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm" />
          )}
          {f.help && <p className="text-[11px] text-slate-400 mt-0.5">{f.help}</p>}
        </div>
      ))}
      <div className="flex gap-2 pt-1">
        <button onClick={() => onSave(form, 'published')} className="rounded-lg bg-brand-primary text-brand-cream px-4 py-2 text-sm hover:bg-brand-dark"><T>Publicar</T></button>
        <button onClick={() => onSave(form, 'draft')} className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50"><T>Guardar borrador</T></button>
        <button onClick={onCancel} className="text-sm text-slate-400 hover:text-slate-600 px-2"><T>Cancelar</T></button>
      </div>
    </div>
  )
}

// ── HU-340 · importación masiva por CSV ──────────────────────────────────────
function CsvImport({ collection, onClose, onDone }: { collection: Collection; onClose: () => void; onDone: () => void }) {
  const tx = useTx()
  const [csv, setCsv] = useState('')
  const [name, setName] = useState('')
  const [publish, setPublish] = useState(true)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ created: number; errors: Array<{ line: number; message: string }>; unknown: string[]; missingRequired: string[] } | null>(null)
  const [error, setError] = useState('')
  const headers = collection.fields.map((f) => f.label).join(',')
  const template = () => {
    const blob = new Blob([`\uFEFF${headers}\n`], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${collection.key}-plantilla.csv`; a.click(); URL.revokeObjectURL(a.href)
  }
  const run = async () => {
    setBusy(true); setError(''); setResult(null)
    const r = await fetch('/api/admin/cms/collection-items/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ collection_key: collection.key, csv, publish }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) { setError(d.error ?? tx('No se pudo importar')); return }
    setResult(d)
  }
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-800"><T>Importar registros desde CSV</T></h3>
        <button type="button" onClick={template} className="text-xs text-brand-primary underline"><T>Descargar plantilla</T></button>
      </div>
      <p className="text-xs text-slate-500">{tx('La primera fila son los encabezados (nombre del campo o su clave): {h}. Acepta separador coma o punto y coma, fechas AAAA-MM-DD o DD/MM/AAAA y, en relaciones, el nombre del registro relacionado. Máximo 2000 filas.', { h: headers })}</p>
      <label className="block text-xs font-medium text-slate-600"><T>Archivo CSV</T>
        <input type="file" accept=".csv,text/csv" className="mt-1 block text-sm" onChange={(e) => { const f = e.target.files?.[0]; if (!f) return; setName(f.name); void f.text().then(setCsv) }} />
      </label>
      <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} /> <T>Publicar los registros importados</T></label>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {result && (
        <div className="space-y-1 text-xs" role="status">
          <p className="text-emerald-700">{tx('{n} registro(s) creados.', { n: result.created })}</p>
          {result.missingRequired.length > 0 && <p className="text-red-600">{tx('Faltan columnas obligatorias: {c}', { c: result.missingRequired.join(', ') })}</p>}
          {result.unknown.length > 0 && <p className="text-amber-700">{tx('Columnas ignoradas: {c}', { c: result.unknown.join(', ') })}</p>}
          {result.errors.length > 0 && <ul className="max-h-40 overflow-auto text-red-600">{result.errors.map((e) => <li key={`${e.line}-${e.message}`}>{tx('Línea {l}: {m}', { l: e.line, m: e.message })}</li>)}</ul>}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={result?.created ? onDone : onClose} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700">{result ? tx('Cerrar') : tx('Cancelar')}</button>
        {!result && <button type="button" disabled={busy || !csv} onClick={() => void run()} className="rounded-lg bg-brand-primary px-4 py-1.5 text-sm text-brand-cream disabled:opacity-50">{busy ? tx('Importando…') : name ? tx('Importar «{f}»', { f: name }) : tx('Importar')}</button>}
      </div>
    </div>
  )
}

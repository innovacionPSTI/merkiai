'use client'

/**
 * HU-133 + HU-123 v2 · Respaldos del sitio y los datos: frecuencia automática,
 * retención, respaldo manual, descarga y restauración con previsualización.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { T, useTx, useFormat } from '@merkiai/ui'

type Schedule = 'off' | 'daily' | 'weekly'
interface Backup { id: number; created_at: string; size_bytes: number; trigger: 'manual' | 'scheduled'; summary: Record<string, number> }
type Action = 'create' | 'update' | 'skip'
interface Plan {
  pages: { key: string; label: string; action: Action }[]
  collections: { key: string; action: Action }[]
  savedBlocks: { label: string; action: Action }[]
  nav: Action
  theme: Action
  storeConfig: Action
}
type Source = { backupId: number } | { package: unknown }

const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const btn = 'font-brand text-xs rounded-lg px-3 py-1.5 border transition-colors disabled:opacity-50'

export default function SiteBackupsWidget() {
  const tx = useTx()
  const f = useFormat()
  const [schedule, setSchedule] = useState<Schedule>('off')
  const [retention, setRetention] = useState(7)
  const [backups, setBackups] = useState<Backup[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null)
  const [source, setSource] = useState<Source | null>(null)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [opts, setOpts] = useState({ update: false, theme: false, storeConfig: false })
  const fileRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    const r = await fetch('/api/admin/site-backups', { cache: 'no-store' })
    if (!r.ok) return
    const d = await r.json()
    setSchedule(d.settings?.schedule ?? 'off')
    setRetention(d.settings?.retention ?? 7)
    setBackups(d.backups ?? [])
  }, [])
  useEffect(() => { void load() }, [load])

  async function call(label: string, fn: () => Promise<Response>, okText: string) {
    setBusy(label); setMsg(null)
    try {
      const r = await fn()
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setMsg({ ok: false, text: d.error ?? tx('No se pudo completar la acción.') }); return null }
      if (okText) setMsg({ ok: true, text: okText })
      return d
    } finally { setBusy(null) }
  }

  const saveSettings = () => call('settings', () => fetch('/api/admin/site-backups', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ schedule, retention }) }), tx('Configuración de respaldos guardada.'))
  const backupNow = async () => { if (await call('create', () => fetch('/api/admin/site-backups', { method: 'POST' }), tx('Respaldo creado.'))) await load() }
  const remove = async (id: number) => { setConfirmDelete(null); if (await call(`del-${id}`, () => fetch(`/api/admin/site-backups/${id}`, { method: 'DELETE' }), tx('Respaldo eliminado.'))) await load() }

  const preview = async (src: Source, o = opts) => {
    setSource(src)
    const d = await call('preview', () => fetch('/api/admin/site-import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...src, strategy: o.update ? 'update' : 'skip', theme: o.theme, storeConfig: o.storeConfig, dryRun: true }) }), '')
    setPlan(d?.plan ?? null)
    if (!d) setSource(null)
  }
  const changeOpt = (k: keyof typeof opts, v: boolean) => { const o = { ...opts, [k]: v }; setOpts(o); if (source) void preview(source, o) }
  const restore = async () => {
    if (!source) return
    const d = await call('restore', () => fetch('/api/admin/site-import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...source, strategy: opts.update ? 'update' : 'skip', theme: opts.theme, storeConfig: opts.storeConfig }) }), '')
    if (!d) return
    setMsg(d.errors?.length
      ? { ok: false, text: tx('Restauración aplicada con {n} errores: {detail}', { n: d.errors.length, detail: d.errors.slice(0, 3).join(' · ') }) }
      : { ok: true, text: tx('Restauración aplicada: {n} piezas.', { n: d.applied }) })
    setPlan(null); setSource(null)
  }
  const onFile = async (file: File | undefined) => {
    if (!file) return
    try { await preview({ package: JSON.parse(await file.text()) }) }
    catch { setMsg({ ok: false, text: tx('El archivo no es un JSON válido.') }) }
    if (fileRef.current) fileRef.current.value = ''
  }

  const count = (a: { action: Action }[], act: Action) => a.filter((x) => x.action === act).length

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <label className="font-brand text-xs text-brand-primary/70">
          <span className="block mb-1"><T>Respaldo automático</T></span>
          <select value={schedule} onChange={(e) => setSchedule(e.target.value as Schedule)} className="rounded-lg border border-gray-200 px-3 py-2 text-sm">
            <option value="off">{tx('Desactivado')}</option>
            <option value="daily">{tx('Diario')}</option>
            <option value="weekly">{tx('Semanal')}</option>
          </select>
        </label>
        <label className="font-brand text-xs text-brand-primary/70">
          <span className="block mb-1"><T>Conservar los últimos</T></span>
          <input type="number" min={1} max={60} value={retention} onChange={(e) => setRetention(Number(e.target.value))} className="w-24 rounded-lg border border-gray-200 px-3 py-2 text-sm" />
        </label>
        <button type="button" onClick={saveSettings} disabled={!!busy} className={`${btn} border-brand-primary/20 text-brand-primary hover:bg-brand-cream`}><T>Guardar</T></button>
        <span className="flex-1" />
        <button type="button" onClick={backupNow} disabled={!!busy} className={`${btn} border-brand-primary bg-brand-primary text-white`}>
          {busy === 'create' ? <T>Creando…</T> : <T>Crear respaldo ahora</T>}
        </button>
        <button type="button" onClick={() => fileRef.current?.click()} disabled={!!busy} className={`${btn} border-brand-primary/20 text-brand-primary hover:bg-brand-cream`}><T>Restaurar desde archivo</T></button>
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" aria-label={tx('Restaurar desde archivo')} onChange={(e) => void onFile(e.target.files?.[0])} />
      </div>

      {msg && <p role="status" className={`font-brand text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}

      {plan && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 space-y-3">
          <p className="font-brand text-sm text-brand-primary font-medium"><T>Vista previa de la restauración</T></p>
          <ul className="font-brand text-sm text-brand-primary/80 space-y-1">
            <li><T values={{ c: count(plan.pages, 'create'), u: count(plan.pages, 'update'), s: count(plan.pages, 'skip') }}>{'Páginas: {c} nuevas (como borrador), {u} se actualizan, {s} se omiten'}</T></li>
            <li><T values={{ c: count(plan.collections, 'create'), s: count(plan.collections, 'skip') }}>{'Colecciones: {c} nuevas, {s} ya existen'}</T></li>
            <li><T values={{ c: count(plan.savedBlocks, 'create'), s: count(plan.savedBlocks, 'skip') }}>{'Bloques guardados: {c} nuevos, {s} ya existen'}</T></li>
            <li>{plan.nav === 'create' ? <T>El menú se restaura (la tienda no tiene menú).</T> : <T>El menú no se toca.</T>}</li>
          </ul>
          <div className="flex flex-wrap gap-4 font-brand text-sm text-brand-primary/80">
            <label className="flex items-center gap-2"><input type="checkbox" checked={opts.update} onChange={(e) => changeOpt('update', e.target.checked)} /><T>Actualizar las páginas que ya existen</T></label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={opts.theme} onChange={(e) => changeOpt('theme', e.target.checked)} /><T>Agregar la plantilla como borrador</T></label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={opts.storeConfig} onChange={(e) => changeOpt('storeConfig', e.target.checked)} /><T>Aplicar la configuración de la tienda</T></label>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={restore} disabled={!!busy} className={`${btn} border-brand-primary bg-brand-primary text-white`}>{busy === 'restore' ? <T>Restaurando…</T> : <T>Restaurar</T>}</button>
            <button type="button" onClick={() => { setPlan(null); setSource(null) }} className={`${btn} border-gray-200 text-brand-primary/70`}><T>Cancelar</T></button>
          </div>
        </div>
      )}

      {backups.length === 0
        ? <p className="font-brand text-sm text-brand-primary/50"><T>Aún no hay respaldos guardados.</T></p>
        : (
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
            {backups.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="flex-1 min-w-[12rem]">
                  <p className="font-brand text-sm text-brand-primary">{f.date(b.created_at, { dateStyle: 'medium', timeStyle: 'short' })} · {b.trigger === 'scheduled' ? tx('Automático') : tx('Manual')} · {kb(b.size_bytes)}</p>
                  <p className="font-brand text-xs text-brand-primary/50">
                    <T values={{ p: b.summary?.pages ?? 0, pr: b.summary?.products ?? 0, o: b.summary?.orders ?? 0, c: b.summary?.customers ?? 0 }}>{'{p} páginas · {pr} productos · {o} pedidos · {c} clientes'}</T>
                  </p>
                </div>
                <a href={`/api/admin/site-backups/${b.id}`} className={`${btn} border-brand-primary/20 text-brand-primary hover:bg-brand-cream`}><T>Descargar</T></a>
                <button type="button" onClick={() => preview({ backupId: b.id })} disabled={!!busy} className={`${btn} border-brand-primary/20 text-brand-primary hover:bg-brand-cream`}><T>Restaurar</T></button>
                {confirmDelete === b.id
                  ? <button type="button" onClick={() => remove(b.id)} disabled={!!busy} className={`${btn} border-red-300 bg-red-50 text-red-700`}><T>Confirmar eliminación</T></button>
                  : <button type="button" onClick={() => setConfirmDelete(b.id)} className={`${btn} border-gray-200 text-brand-primary/60`}><T>Eliminar</T></button>}
              </li>
            ))}
          </ul>
        )}
      <p className="font-brand text-xs text-brand-primary/40">
        <T>Cada respaldo guarda el sitio (páginas, menú, colecciones, plantilla y configuración sin claves) y los productos, pedidos y clientes. Restaurar aplica la parte del sitio; los datos de negocio se recuperan con las cargas masivas.</T>
      </p>
    </div>
  )
}

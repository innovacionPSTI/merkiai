'use client'
/**
 * HU-166 · Facturación electrónica: datos fiscales, numeración (resoluciones),
 * proveedor tecnológico y documentos (estado, reintentos). Agnóstico al
 * proveedor: hoy solo existe el «simulado» para pruebas.
 */
import { useEffect, useState } from 'react'
import { T, useTx } from '@merkiai/ui'
import { formatDate } from '@merkiai/i18n'

type DocType = 'invoice' | 'pos_ticket' | 'credit_note'
interface Settings {
  enabled: boolean; autoEmit: boolean; legalName: string; taxId: string; taxIdDv: string; taxRegime: string; taxResponsibilities: string[]
  address: string; city: string; cityCode: string; email: string; phone: string; defaultTaxRate: number; pricesIncludeTax: boolean; uvtValue: number | null; posMaxUvt: number
}
interface Range {
  id: number; docType: DocType; prefix: string; resolutionNumber: string | null; rangeFrom: number; rangeTo: number; nextNumber: number
  validFrom: string | null; validTo: string | null; active: boolean; hasTechnicalKey: boolean
  status: { remaining: number; pctUsed: number; alert: string | null }
}
interface Doc { id: number; order_number?: string | null; doc_type: DocType; full_number: string | null; status: string; provider: string | null; cufe: string | null; attempts: number; last_error: string | null; created_at: string; issued_at: string | null }
interface Data {
  settings: Settings; ranges: Range[]; overview: { counts: Record<string, number>; hasInvoiceRange: boolean } | null
  provider: { provider: string } | null; providers: Array<{ provider: string; label: string; description: string }>; production: boolean
}

const input = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm'
const btn = 'rounded-lg border border-gray-300 px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-50'
const DOC: Record<DocType, string> = { invoice: 'Factura electrónica', pos_ticket: 'Tiquete POS', credit_note: 'Nota crédito' }
const STATUS: Record<string, string> = { pending: 'Pendiente', issued: 'Emitido', rejected: 'Rechazado', error: 'Con error', voided: 'Anulado' }
const ALERT: Record<string, string> = { expired: 'Vencida', not_started: 'Aún no vigente', exhausted: 'Agotada', low: 'Por agotarse', expiring: 'Vence pronto' }

export default function FacturacionClient() {
  const tx = useTx()
  const [d, setD] = useState<Data | null>(null)
  const [s, setS] = useState<Settings | null>(null)
  const [docs, setDocs] = useState<Doc[]>([])
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [range, setRange] = useState({ docType: 'invoice' as DocType, prefix: '', resolutionNumber: '', rangeFrom: '', rangeTo: '', validFrom: '', validTo: '', technicalKey: '' })

  async function load() {
    const [a, b] = await Promise.all([fetch('/api/admin/einvoicing').then((r) => r.json()), fetch('/api/admin/einvoicing/documents').then((r) => r.json())])
    setD(a); setS(a.settings); setDocs(b.documents ?? [])
  }
  useEffect(() => { void load() }, [])

  async function call(path: string, method: string, body?: unknown, ok?: string) {
    setBusy(true); setMsg(null)
    try {
      const r = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
      const x = await r.json().catch(() => ({}))
      if (!r.ok) { setMsg({ ok: false, text: x.error ?? tx('Error al guardar') }); return false }
      if (ok) setMsg({ ok: true, text: ok })
      await load()
      return true
    } finally { setBusy(false) }
  }

  if (!d || !s) return <p className="text-sm text-gray-500"><T>Cargando…</T></p>
  const set = (k: keyof Settings, v: unknown) => setS({ ...s, [k]: v } as Settings)

  return (
    <div className="space-y-6">
      {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}

      {d.overview && (
        <section className="grid gap-3 sm:grid-cols-4">
          {(['issued', 'pending', 'rejected', 'error'] as const).map((k) => (
            <div key={k} className="rounded-2xl bg-white p-4 shadow-sm">
              <p className="text-xs text-gray-500">{tx(STATUS[k])}</p>
              <p className="mt-1 text-xl font-semibold text-gray-800">{d.overview!.counts[k] ?? 0}</p>
            </div>
          ))}
        </section>
      )}
      {s.enabled && (!d.provider || !d.overview?.hasInvoiceRange) && (
        <p role="alert" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {!d.provider ? tx('La facturación está activa pero no hay proveedor: los documentos quedan pendientes hasta conectar uno.') : tx('No hay numeración vigente para facturas: los documentos quedan pendientes hasta registrar una resolución.')}
        </p>
      )}

      <form onSubmit={(e) => { e.preventDefault(); void call('/api/admin/einvoicing', 'PUT', s, tx('Datos fiscales guardados.')) }} className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold text-gray-800"><T>Datos fiscales del emisor</T></h2>
          <div className="flex gap-4 text-sm text-gray-700">
            <label className="flex items-center gap-2"><input type="checkbox" checked={s.enabled} onChange={(e) => set('enabled', e.target.checked)} /> <T>Facturación activa</T></label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={s.autoEmit} onChange={(e) => set('autoEmit', e.target.checked)} /> <T>Emitir al aprobarse el pago</T></label>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-xs font-medium text-gray-600 sm:col-span-2"><T>Razón social</T><input className={input} value={s.legalName} onChange={(e) => set('legalName', e.target.value)} /></label>
          <div className="grid grid-cols-[1fr_4rem] gap-2">
            <label className="block text-xs font-medium text-gray-600"><T>NIT</T><input className={input} inputMode="numeric" value={s.taxId} onChange={(e) => set('taxId', e.target.value)} /></label>
            <label className="block text-xs font-medium text-gray-600"><T>DV</T><input className={input} maxLength={1} value={s.taxIdDv} onChange={(e) => set('taxIdDv', e.target.value)} /></label>
          </div>
          <label className="block text-xs font-medium text-gray-600"><T>Régimen</T><input className={input} placeholder={tx('Ej.: Responsable de IVA')} value={s.taxRegime} onChange={(e) => set('taxRegime', e.target.value)} /></label>
          <label className="block text-xs font-medium text-gray-600 sm:col-span-2"><T>Responsabilidades fiscales (códigos separados por coma)</T>
            <input className={input} placeholder="O-13, O-15" value={s.taxResponsibilities.join(', ')} onChange={(e) => set('taxResponsibilities', e.target.value.split(',').map((x) => x.trim()).filter(Boolean))} />
          </label>
          <label className="block text-xs font-medium text-gray-600 sm:col-span-2"><T>Dirección</T><input className={input} value={s.address} onChange={(e) => set('address', e.target.value)} /></label>
          <div className="grid grid-cols-[1fr_6rem] gap-2">
            <label className="block text-xs font-medium text-gray-600"><T>Ciudad</T><input className={input} value={s.city} onChange={(e) => set('city', e.target.value)} /></label>
            <label className="block text-xs font-medium text-gray-600"><T>Código</T><input className={input} placeholder="76001" value={s.cityCode} onChange={(e) => set('cityCode', e.target.value)} /></label>
          </div>
          <label className="block text-xs font-medium text-gray-600"><T>Correo de facturación</T><input type="email" className={input} value={s.email} onChange={(e) => set('email', e.target.value)} /></label>
          <label className="block text-xs font-medium text-gray-600"><T>Teléfono</T><input className={input} value={s.phone} onChange={(e) => set('phone', e.target.value)} /></label>
          <label className="block text-xs font-medium text-gray-600"><T>Tarifa de impuesto por defecto (%)</T><input type="number" min={0} max={100} step="0.01" className={input} value={s.defaultTaxRate} onChange={(e) => set('defaultTaxRate', Number(e.target.value))} /></label>
          <label className="flex items-center gap-2 text-xs font-medium text-gray-600"><input type="checkbox" checked={s.pricesIncludeTax} onChange={(e) => set('pricesIncludeTax', e.target.checked)} /> <T>Los precios ya incluyen el impuesto</T></label>
          <label className="block text-xs font-medium text-gray-600"><T>Valor de la UVT (para el tope del tiquete POS)</T><input type="number" min={1} step={1} className={input} value={s.uvtValue ?? ''} onChange={(e) => set('uvtValue', e.target.value === '' ? null : Number(e.target.value))} /></label>
          <label className="block text-xs font-medium text-gray-600"><T>Tope del tiquete POS (UVT)</T><input type="number" min={0.01} step="0.01" className={input} value={s.posMaxUvt} onChange={(e) => set('posMaxUvt', Number(e.target.value))} /></label>
        </div>
        <p className="text-xs text-gray-500"><T>Mientras no exista el impuesto por producto, todas las líneas usan la tarifa por defecto. Confirma estos datos con tu contador.</T></p>
        <button type="submit" disabled={busy} className="rounded-lg bg-brand-primary px-4 py-2 text-sm text-white disabled:opacity-50"><T>Guardar</T></button>
      </form>

      <section className="space-y-3 rounded-2xl bg-white p-6 shadow-sm">
        <h2 className="font-semibold text-gray-800"><T>Proveedor tecnológico</T></h2>
        <p className="text-xs text-gray-500"><T>Merkiai arma el documento y el proveedor lo firma, lo valida y lo envía a la autoridad fiscal. Los proveedores se irán conectando; mientras tanto puedes probar el flujo con el simulado (no disponible en producción).</T></p>
        <div className="flex flex-wrap items-center gap-2">
          {d.providers.map((p) => (
            <button key={p.provider} type="button" disabled={busy || (d.production && p.provider === 'simulado')} title={p.description}
              onClick={() => void call('/api/admin/einvoicing/provider', 'PUT', { provider: p.provider }, tx('Proveedor activado.'))}
              className={`${btn} ${d.provider?.provider === p.provider ? 'border-brand-primary bg-brand-primary/5 font-semibold' : ''}`}>{p.label}</button>
          ))}
          {d.provider && <button type="button" className={btn} disabled={busy} onClick={() => void call('/api/admin/einvoicing/provider', 'PUT', { provider: null }, tx('Proveedor desactivado.'))}><T>Desactivar</T></button>}
        </div>
      </section>

      <section className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
        <h2 className="font-semibold text-gray-800"><T>Numeración autorizada</T></h2>
        <form onSubmit={async (e) => { e.preventDefault(); if (await call('/api/admin/einvoicing/ranges', 'POST', range, tx('Numeración registrada.'))) setRange({ ...range, prefix: '', resolutionNumber: '', rangeFrom: '', rangeTo: '', validFrom: '', validTo: '', technicalKey: '' }) }}
          className="grid gap-2 rounded-xl border border-dashed border-gray-200 p-4 sm:grid-cols-4">
          <label className="block text-xs font-medium text-gray-600"><T>Tipo</T>
            <select className={input} value={range.docType} onChange={(e) => setRange({ ...range, docType: e.target.value as DocType })}>
              {(Object.keys(DOC) as DocType[]).map((k) => <option key={k} value={k}>{tx(DOC[k])}</option>)}
            </select>
          </label>
          <label className="block text-xs font-medium text-gray-600"><T>Prefijo</T><input className={input} value={range.prefix} onChange={(e) => setRange({ ...range, prefix: e.target.value })} /></label>
          <label className="block text-xs font-medium text-gray-600"><T>N.º de resolución</T><input className={input} value={range.resolutionNumber} onChange={(e) => setRange({ ...range, resolutionNumber: e.target.value })} /></label>
          <label className="block text-xs font-medium text-gray-600"><T>Clave técnica (opcional)</T><input type="password" autoComplete="off" className={input} value={range.technicalKey} onChange={(e) => setRange({ ...range, technicalKey: e.target.value })} /></label>
          <label className="block text-xs font-medium text-gray-600"><T>Desde</T><input type="number" min={1} className={input} required value={range.rangeFrom} onChange={(e) => setRange({ ...range, rangeFrom: e.target.value })} /></label>
          <label className="block text-xs font-medium text-gray-600"><T>Hasta</T><input type="number" min={1} className={input} required value={range.rangeTo} onChange={(e) => setRange({ ...range, rangeTo: e.target.value })} /></label>
          <label className="block text-xs font-medium text-gray-600"><T>Vigente desde</T><input type="date" className={input} value={range.validFrom} onChange={(e) => setRange({ ...range, validFrom: e.target.value })} /></label>
          <label className="block text-xs font-medium text-gray-600"><T>Vigente hasta</T><input type="date" className={input} value={range.validTo} onChange={(e) => setRange({ ...range, validTo: e.target.value })} /></label>
          <div className="sm:col-span-4"><button type="submit" disabled={busy} className="rounded-lg bg-brand-primary px-4 py-2 text-sm text-white disabled:opacity-50"><T>Registrar numeración</T></button></div>
        </form>
        <ul className="divide-y divide-gray-100 text-sm">
          {d.ranges.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-gray-800">{tx(DOC[r.docType])} · {r.prefix}{r.rangeFrom}–{r.prefix}{r.rangeTo}{r.resolutionNumber ? ` · Res. ${r.resolutionNumber}` : ''}</p>
                <p className="text-xs text-gray-500">{tx('Siguiente: {n} · usados {p} % · restan {r}', { n: `${r.prefix}${r.nextNumber}`, p: r.status.pctUsed, r: r.status.remaining })}{r.validTo ? ` · ${tx('vence {d}', { d: formatDate(r.validTo) })}` : ''}</p>
              </div>
              {r.status.alert && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{tx(ALERT[r.status.alert] ?? r.status.alert)}</span>}
              <button type="button" className={btn} disabled={busy} onClick={() => void call(`/api/admin/einvoicing/ranges/${r.id}`, 'PATCH', { active: !r.active })}>{r.active ? tx('Desactivar') : tx('Activar')}</button>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3 rounded-2xl bg-white p-6 shadow-sm">
        <h2 className="font-semibold text-gray-800"><T>Documentos</T></h2>
        {!docs.length ? <p className="text-sm text-gray-500"><T>Aún no hay documentos. Se crean solos cuando un pedido queda pagado y la facturación está activa.</T></p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
            <thead><tr className="text-left text-gray-500"><th className="py-1"><T>Pedido</T></th><th><T>Documento</T></th><th><T>Estado</T></th><th><T>Detalle</T></th><th><T>Fecha</T></th><th /></tr></thead>
            <tbody>
              {docs.map((x) => (
                <tr key={x.id} className="border-t border-gray-100 align-top">
                  <td className="py-1.5">{x.order_number ?? '—'}</td>
                  <td>{tx(DOC[x.doc_type])}{x.full_number ? ` ${x.full_number}` : ''}</td>
                  <td>{tx(STATUS[x.status] ?? x.status)}{x.provider ? ` · ${x.provider}` : ''}</td>
                  <td className="max-w-xs text-gray-500">{x.status === 'issued' && x.cufe ? `${x.cufe.slice(0, 20)}…` : x.last_error ?? ''}</td>
                  <td className="text-gray-500">{formatDate(x.issued_at ?? x.created_at)}</td>
                  <td>{(x.status === 'error' || x.status === 'rejected') && <button type="button" className={btn} disabled={busy} onClick={() => void call(`/api/admin/einvoicing/documents/${x.id}`, 'POST', undefined, tx('Documento en cola para reintentar.'))}><T>Reintentar</T></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </section>
    </div>
  )
}

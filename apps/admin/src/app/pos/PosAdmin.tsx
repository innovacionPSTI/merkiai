'use client'
/**
 * E25 · Panel del POS: tablero y alertas (HU-426), cajas con emparejamiento y
 * periféricos (HU-428/425), cajeros con PIN (HU-428), sesiones de caja con
 * arqueo (HU-420) y mesas (HU-424).
 */
import { useEffect, useState } from 'react'
import { T, useTx } from '@merkiai/ui'
import { formatMoney, formatDate, formatDateTime } from '@merkiai/i18n'
import PosConfig from './PosConfig'
import PosLabels from './PosLabels'
import PosGoals from './PosGoals'
import PosTrace from './PosTrace'
import PosReport from './PosReport'
import SessionDetail from './SessionDetail'

type Tab = 'tablero' | 'reportes' | 'metas' | 'trazabilidad' | 'cajas' | 'cajeros' | 'sesiones' | 'mesas' | 'etiquetas' | 'config'
interface Device { id: number; location_id: number; location_name?: string | null; name: string; prefix: string; status: string; peripherals: Peripherals; app_version: string | null; pending_events: number; last_seen_at: string | null }
interface Peripherals { printer?: { adapter?: string; width?: number; agentUrl?: string }; drawer?: { adapter?: string; agentUrl?: string }; scanner?: { adapter?: string }; scale?: { adapter?: string; baudRate?: number; command?: string }; terminal?: { adapter?: string; agentUrl?: string } }
interface Operator { id: number; name: string; role: 'cashier' | 'supervisor' | 'seller'; active: boolean; location_ids: number[] | null; email?: string | null }
interface Session { id: number; device_id: number; opened_at: string; closed_at: string | null; opening_float: number; expected: Record<string, number> | null; counted: Record<string, number> | null; difference: number | null; status: string }
interface Dashboard { sales: number; tickets: number; avgTicket: number; openSessions: number; byDevice: Array<{ deviceId: number; name: string; sales: number; tickets: number }>; byOperator: Array<{ operatorId: number; name: string; sales: number; tickets: number }>; bySalesperson?: Array<{ operatorId: number; name: string; sales: number; tickets: number }>; alerts: Array<{ kind: string; severity: string; message: string }> }

const input = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm'
const btn = 'rounded-lg border border-gray-300 px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-50'
/** PIN del operador: solo dígitos, 4 a 8 (mismo criterio que la API). */
const PIN_RE = /^\d{4,8}$/
const pinDigits = (v: string) => v.replace(/\D/g, '').slice(0, 8)

const METHOD: Record<string, string> = { cash: 'Efectivo', card_terminal: 'Datáfono', transfer: 'Transferencia', other: 'Otro', exchange_credit: 'Crédito por cambio', credit: 'A crédito', gift_card: 'Tarjeta de regalo', store_credit: 'Saldo a favor' }

export default function PosAdmin({ canEdit, posUrl, canEditGoals = canEdit }: { canEdit: boolean; posUrl: string; canEditGoals?: boolean }) {
  const tx = useTx()
  const [tab, setTab] = useState<Tab>('tablero')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [devices, setDevices] = useState<Device[]>([])
  const [locations, setLocations] = useState<Array<{ id: number; name: string }>>([])
  const [limits, setLimits] = useState<{ maxDevices: number | null; maxLocations: number | null }>({ maxDevices: null, maxLocations: null })
  const [dineIn, setDineIn] = useState(false)
  const [operators, setOperators] = useState<Operator[]>([])
  const [sessions, setSessions] = useState<Session[]>([])
  const [tables, setTables] = useState<Array<{ id: number; label: string; seats: number; location_id: number }>>([])
  const [dash, setDash] = useState<Dashboard | null>(null)
  const [days, setDays] = useState(1)
  const [code, setCode] = useState<{ device: string; code: string; expiresAt: string } | null>(null)
  const [newDev, setNewDev] = useState({ name: '', locationId: '' })
  const [newOp, setNewOp] = useState({ name: '', role: 'cashier', pin: '' })
  const [newTable, setNewTable] = useState({ label: '', seats: '4', locationId: '' })
  const [editing, setEditing] = useState<Device | null>(null)
  const [detail, setDetail] = useState<number | null>(null)
  const [pinFor, setPinFor] = useState<Operator | null>(null)
  const [editOp, setEditOp] = useState<Operator | null>(null)

  const get = (u: string) => fetch(u).then((r) => (r.ok ? r.json() : null))
  async function load() {
    const [d, o, s, db] = await Promise.all([get('/api/admin/pos/devices'), get('/api/admin/pos/operators'), get('/api/admin/pos/sessions'), get(`/api/admin/pos/dashboard?days=${days}`)])
    if (d) { setDevices(d.devices); setLocations(d.locations); setLimits(d.limits); setDineIn(!!d.dineIn) }
    if (o) setOperators(o.operators)
    if (s) setSessions(s.sessions)
    if (db) setDash(db)
    const tb = await get('/api/admin/pos/tables')
    if (tb) setTables(tb.tables)
  }
  useEffect(() => { void load() }, [days])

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

  // HU-493 · desemparejar: la caja queda «Sin emparejar» y se puede emparejar de nuevo.
  async function unpair(d: Device) {
    if (!confirm(tx('¿Desemparejar «{n}»? El equipo actual borrará sus datos al conectarse; la caja conserva nombre, sede y numeración y podrás emparejarla con un código nuevo.', { n: d.name }))) return
    const go = async (force: boolean) => {
      const r = await fetch(`/api/admin/pos/devices/${d.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'unpair', force }) })
      return { status: r.status, body: (await r.json().catch(() => ({}))) as { error?: string; blocked?: string } }
    }
    setBusy(true); setMsg(null)
    try {
      let r = await go(false)
      if (r.status === 409) {
        const why = r.body.blocked === 'open_session' ? tx('La caja tiene un turno abierto sin arqueo.') : tx('La caja tiene ventas sin sincronizar que se perderían si el equipo no vuelve a conectarse.')
        if (!confirm(tx('{w} ¿Desemparejar de todas formas? Úsalo solo si el equipo no está disponible.', { w: why }))) return
        r = await go(true)
      }
      if (r.status >= 400) { setMsg({ ok: false, text: r.body.error ?? tx('Error al guardar') }); return }
      setMsg({ ok: true, text: tx('Caja desemparejada. Genera un código para emparejarla en un equipo.') })
      await load()
    } finally { setBusy(false) }
  }

  const devName = (id: number) => devices.find((d) => d.id === id)?.name ?? `#${id}`
  const money = (n: number | null | undefined) => formatMoney(Number(n ?? 0))
  const tabs: Array<[Tab, string]> = [['tablero', tx('Tablero')], ['reportes', tx('Reportes')], ['metas', tx('Metas y comisiones')], ['trazabilidad', tx('Trazabilidad')], ['cajas', tx('Cajas')], ['cajeros', tx('Cajeros')], ['sesiones', tx('Arqueos')], ...(dineIn ? [['mesas', tx('Mesas')] as [Tab, string]] : []), ['etiquetas', tx('Etiquetas')], ['config', tx('Configuración')]]

  return (
    <div className="space-y-5">
      <nav className="flex flex-wrap gap-2" aria-label={tx('Secciones del POS')}>
        {tabs.map(([k, l]) => (
          <button key={k} type="button" onClick={() => setTab(k)} aria-current={tab === k ? 'page' : undefined}
            className={`rounded-full px-4 py-1.5 text-sm ${tab === k ? 'bg-brand-primary text-white' : 'border border-gray-300 text-gray-700'}`}>{l}</button>
        ))}
      </nav>
      {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}

      {code && (
        <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2">
          <p className="text-sm font-semibold text-amber-900">{tx('Código para emparejar «{d}» (vence a las {h}, un solo uso)', { d: code.device, h: new Date(code.expiresAt).toLocaleTimeString() })}</p>
          <code className="block break-all rounded bg-white px-3 py-2 text-xs">{code.code}</code>
          <p className="text-xs text-amber-900">{tx('En la caja abre {u}, elige «Emparejar» y pega el código. También puedes abrir este enlace en la caja:', { u: posUrl })}</p>
          <code className="block break-all rounded bg-white px-3 py-2 text-xs">{`${posUrl}/?pair=${encodeURIComponent(code.code)}`}</code>
          <div className="flex gap-2">
            <button type="button" className={btn} onClick={() => navigator.clipboard?.writeText(code.code)}><T>Copiar código</T></button>
            <button type="button" className={btn} onClick={() => setCode(null)}><T>Listo</T></button>
          </div>
        </div>
      )}

      {tab === 'tablero' && dash && (
        <section className="space-y-4">
          <div className="flex gap-2">
            {[1, 7, 30].map((d) => <button key={d} type="button" className={`${btn} ${days === d ? 'border-brand-primary font-semibold' : ''}`} onClick={() => setDays(d)}>{d === 1 ? tx('Hoy') : tx('{n} días', { n: d })}</button>)}
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            {[[tx('Ventas'), money(dash.sales)], [tx('Tiquetes'), String(dash.tickets)], [tx('Ticket promedio'), money(dash.avgTicket)], [tx('Cajas abiertas'), String(dash.openSessions)]].map(([k, v]) => (
              <div key={k} className="rounded-2xl bg-white p-4 shadow-sm"><p className="text-xs text-gray-500">{k}</p><p className="mt-1 text-xl font-semibold text-gray-800">{v}</p></div>
            ))}
          </div>
          <div className="rounded-2xl bg-white p-5 shadow-sm">
            <h2 className="mb-2 font-semibold text-gray-800"><T>Alertas</T></h2>
            {!dash.alerts.length ? <p className="text-sm text-gray-500"><T>Sin alertas.</T></p> : (
              <ul className="space-y-1 text-sm">{dash.alerts.map((a, i) => <li key={i} className={a.severity === 'critical' ? 'text-red-700' : 'text-amber-700'}>• {a.message}</li>)}</ul>
            )}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            {([[tx('Por caja'), dash.byDevice.map((x) => [x.name, x.sales, x.tickets])], [tx('Por cajero'), dash.byOperator.map((x) => [x.name, x.sales, x.tickets])], [tx('Por asesor'), (dash.bySalesperson ?? []).map((x) => [x.name, x.sales, x.tickets])]] as Array<[string, Array<[string, number, number]>]>).map(([title, rows]) => (
              <div key={title} className="rounded-2xl bg-white p-5 shadow-sm">
                <h2 className="mb-2 font-semibold text-gray-800">{title}</h2>
                <ul className="divide-y divide-gray-100 text-sm">{rows.map(([n, s, c]) => <li key={n} className="flex justify-between py-1.5"><span>{n}</span><span className="tabular-nums">{money(s)} · {c}</span></li>)}</ul>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'cajas' && (
        <section className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
          <p className="text-xs text-gray-500">{tx('Plan: {d} caja(s) y {l} sede(s) con POS.', { d: limits.maxDevices ?? '∞', l: limits.maxLocations ?? '∞' })}</p>
          {canEdit && (
            <form onSubmit={async (e) => { e.preventDefault(); if (await call('/api/admin/pos/devices', 'POST', { name: newDev.name, locationId: Number(newDev.locationId) }, tx('Caja creada. Genera su código para emparejarla.'))) setNewDev({ name: '', locationId: '' }) }} className="flex flex-wrap items-end gap-2">
              <label className="block flex-1 text-xs font-medium text-gray-600"><T>Nombre de la caja</T><input className={input} required value={newDev.name} placeholder={tx('Ej.: Caja principal')} onChange={(e) => setNewDev({ ...newDev, name: e.target.value })} /></label>
              <label className="block text-xs font-medium text-gray-600"><T>Sede</T>
                <select className={input} required value={newDev.locationId} onChange={(e) => setNewDev({ ...newDev, locationId: e.target.value })}>
                  <option value="">—</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </label>
              <button type="submit" disabled={busy} className="rounded-lg bg-brand-primary px-4 py-2 text-sm text-white disabled:opacity-50"><T>Crear caja</T></button>
            </form>
          )}
          {!locations.length && <p className="text-sm text-amber-700"><T>Primero crea al menos una sede en Ubicaciones.</T></p>}
          <ul className="divide-y divide-gray-100 text-sm">
            {devices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-gray-800"><strong>{d.prefix}</strong> · {d.name} · {d.location_name ?? `#${d.location_id}`}</p>
                  <p className="text-xs text-gray-500">{tx({ pending: 'Sin emparejar', awaiting_approval: 'Pendiente de aprobación', active: 'Activa', revoked: 'Revocada', blocked: 'Bloqueada' }[d.status] ?? d.status)}{d.last_seen_at ? ` · ${tx('último contacto {d}', { d: formatDateTime(d.last_seen_at, { dateStyle: 'short', timeStyle: 'short' }) })}` : ''}{d.pending_events ? ` · ${tx('{n} eventos pendientes', { n: d.pending_events })}` : ''}{d.app_version ? ` · v${d.app_version}` : ''}</p>
                </div>
                {canEdit && d.status !== 'revoked' && (
                  <>
                    {d.status === 'awaiting_approval' && <button type="button" className={`${btn} border-emerald-600 text-emerald-700`} disabled={busy} onClick={() => void call(`/api/admin/pos/devices/${d.id}`, 'POST', { action: 'approve' }, tx('Caja aprobada.'))}><T>Aprobar</T></button>}
                    {d.status === 'pending' && <button type="button" className={btn} disabled={busy} onClick={async () => { const r = await call(`/api/admin/pos/devices/${d.id}`, 'POST', { action: 'pairing_code' }); if (r?.code) setCode({ device: d.name, code: r.code, expiresAt: r.expiresAt }) }}><T>Código de emparejamiento</T></button>}
                    <button type="button" className={btn} onClick={() => setEditing(d)}><T>Periféricos</T></button>
                    {(d.status === 'active' || d.status === 'awaiting_approval') && <button type="button" className={btn} disabled={busy} onClick={() => void unpair(d)}><T>Desemparejar</T></button>}
                    <button type="button" className={`${btn} text-red-700`} disabled={busy} onClick={() => { if (confirm(tx('¿Revocar la caja? Es definitivo: úsalo solo si el equipo se perdió o está comprometido. Dejará de vender y borrará sus datos al conectarse.'))) void call(`/api/admin/pos/devices/${d.id}`, 'POST', { action: 'revoke' }, tx('Caja revocada.')) }}><T>Revocar</T></button>
                  </>
                )}
              </li>
            ))}
          </ul>
          {editing && (
            <form onSubmit={async (e) => { e.preventDefault(); if (await call(`/api/admin/pos/devices/${editing.id}`, 'PATCH', { peripherals: editing.peripherals }, tx('Periféricos guardados.'))) setEditing(null) }} className="space-y-2 rounded-xl border border-dashed border-gray-200 p-4">
              <p className="text-sm font-semibold text-gray-800">{tx('Periféricos de {d}', { d: editing.name })}</p>
              <div className="grid gap-2 sm:grid-cols-3">
                <label className="block text-xs font-medium text-gray-600"><T>Impresora</T>
                  <select className={input} value={editing.peripherals.printer?.adapter ?? 'browser'} onChange={(e) => setEditing({ ...editing, peripherals: { ...editing.peripherals, printer: { ...editing.peripherals.printer, adapter: e.target.value } } })}>
                    <option value="browser">{tx('Impresión del navegador')}</option><option value="agent">{tx('Agente local (ESC/POS)')}</option><option value="none">{tx('Sin impresora')}</option>
                  </select>
                </label>
                <label className="block text-xs font-medium text-gray-600"><T>Ancho (caracteres)</T>
                  <select className={input} value={editing.peripherals.printer?.width ?? 42} onChange={(e) => setEditing({ ...editing, peripherals: { ...editing.peripherals, printer: { ...editing.peripherals.printer, width: Number(e.target.value) } } })}>
                    <option value={32}>32 (58 mm)</option><option value={42}>42 (80 mm)</option><option value={48}>48 (80 mm)</option>
                  </select>
                </label>
                <label className="block text-xs font-medium text-gray-600"><T>Dirección del agente local</T><input className={input} placeholder="http://localhost:9100/print" value={editing.peripherals.printer?.agentUrl ?? ''} onChange={(e) => setEditing({ ...editing, peripherals: { ...editing.peripherals, printer: { ...editing.peripherals.printer, agentUrl: e.target.value }, drawer: { ...editing.peripherals.drawer, agentUrl: e.target.value } } })} /></label>
                <label className="block text-xs font-medium text-gray-600"><T>Cajón monedero</T>
                  <select className={input} value={editing.peripherals.drawer?.adapter ?? 'none'} onChange={(e) => setEditing({ ...editing, peripherals: { ...editing.peripherals, drawer: { ...editing.peripherals.drawer, adapter: e.target.value } } })}>
                    <option value="none">{tx('Sin cajón / apertura manual')}</option><option value="agent">{tx('Conectado a la impresora (agente local)')}</option>
                  </select>
                </label>
                <label className="block text-xs font-medium text-gray-600"><T>Lector de código de barras</T>
                  <select className={input} value={editing.peripherals.scanner?.adapter ?? 'keyboard'} onChange={(e) => setEditing({ ...editing, peripherals: { ...editing.peripherals, scanner: { adapter: e.target.value } } })}>
                    <option value="keyboard">{tx('Lector USB/Bluetooth (como teclado)')}</option><option value="camera">{tx('Cámara del dispositivo')}</option><option value="none">{tx('Sin lector')}</option>
                  </select>
                </label>
                <label className="block text-xs font-medium text-gray-600"><T>Datáfono</T>
                  <select className={input} value={editing.peripherals.terminal?.adapter ?? 'none'} onChange={(e) => setEditing({ ...editing, peripherals: { ...editing.peripherals, terminal: { ...editing.peripherals.terminal, adapter: e.target.value } } })}>
                    <option value="none">{tx('Sin integrar (el cajero digita la aprobación)')}</option><option value="agent">{tx('Integrado por el agente local')}</option>
                  </select>
                </label>
                {editing.peripherals.terminal?.adapter === 'agent' && (
                  <label className="block text-xs font-medium text-gray-600"><T>Dirección del agente del datáfono</T><input className={input} placeholder="http://localhost:9100/terminal" value={editing.peripherals.terminal?.agentUrl ?? ''} onChange={(e) => setEditing({ ...editing, peripherals: { ...editing.peripherals, terminal: { ...editing.peripherals.terminal, agentUrl: e.target.value } } })} /></label>
                )}
                <label className="block text-xs font-medium text-gray-600"><T>Báscula</T>
                  <select className={input} value={editing.peripherals.scale?.adapter ?? 'none'} onChange={(e) => setEditing({ ...editing, peripherals: { ...editing.peripherals, scale: { ...editing.peripherals.scale, adapter: e.target.value } } })}>
                    <option value="none">{tx('Sin báscula (peso digitado)')}</option><option value="serial">{tx('Báscula por puerto serie / USB')}</option>
                  </select>
                </label>
                {editing.peripherals.scale?.adapter === 'serial' && (
                  <label className="block text-xs font-medium text-gray-600"><T>Velocidad y comando de la báscula</T>
                    <span className="mt-1 flex gap-2">
                      <select className={input} value={editing.peripherals.scale?.baudRate ?? 9600} onChange={(e) => setEditing({ ...editing, peripherals: { ...editing.peripherals, scale: { ...editing.peripherals.scale, baudRate: Number(e.target.value) } } })}>
                        {[1200, 2400, 4800, 9600, 19200, 38400].map((b) => <option key={b} value={b}>{b}</option>)}
                      </select>
                      <input className={input} maxLength={4} placeholder="W" aria-label={tx('Comando para pedir el peso')} value={editing.peripherals.scale?.command ?? ''} onChange={(e) => setEditing({ ...editing, peripherals: { ...editing.peripherals, scale: { ...editing.peripherals.scale, command: e.target.value } } })} />
                    </span>
                  </label>
                )}
              </div>
              <p className="text-xs text-gray-500"><T>La caja toma esta configuración en su siguiente sincronización y desde ahí puedes probar la impresora, el cajón y el lector.</T></p>
              <div className="flex gap-2"><button type="submit" disabled={busy} className="rounded-lg bg-brand-primary px-4 py-2 text-sm text-white disabled:opacity-50"><T>Guardar</T></button><button type="button" className={btn} onClick={() => setEditing(null)}><T>Cancelar</T></button></div>
            </form>
          )}
        </section>
      )}

      {tab === 'cajeros' && (
        <section className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
          {canEdit && (
            <form onSubmit={async (e) => { e.preventDefault(); if (await call('/api/admin/pos/operators', 'POST', newOp, tx('Cajero creado. Comunícale su PIN en persona.'))) setNewOp({ name: '', role: 'cashier', pin: '' }) }} className="flex flex-wrap items-end gap-2">
              <label className="block flex-1 text-xs font-medium text-gray-600"><T>Nombre</T><input className={input} required value={newOp.name} onChange={(e) => setNewOp({ ...newOp, name: e.target.value })} /></label>
              <label className="block text-xs font-medium text-gray-600"><T>Rol</T>
                <select className={input} value={newOp.role} onChange={(e) => setNewOp({ ...newOp, role: e.target.value })}><option value="cashier">{tx('Cajero')}</option><option value="supervisor">{tx('Supervisor')}</option><option value="seller">{tx('Asesor (sin acceso a la caja)')}</option></select>
              </label>
              <label className="block text-xs font-medium text-gray-600"><T>PIN (4 a 8 dígitos)</T><input className={input} type="password" inputMode="numeric" autoComplete="off" maxLength={8} required={newOp.role !== 'seller'} disabled={newOp.role === 'seller'} pattern="\d{4,8}" value={newOp.role === 'seller' ? '' : newOp.pin} onChange={(e) => setNewOp({ ...newOp, pin: pinDigits(e.target.value) })} /></label>
              <button type="submit" disabled={busy || !newOp.name.trim() || (newOp.role !== 'seller' && !PIN_RE.test(newOp.pin))} className="rounded-lg bg-brand-primary px-4 py-2 text-sm text-white disabled:opacity-50"><T>Crear</T></button>
            </form>
          )}
          <p className="text-xs text-gray-500"><T>El supervisor autoriza descuentos altos, precios distintos, anulaciones, devoluciones y abrir el cajón sin venta. Las cajas reciben los cambios en su siguiente sincronización.</T></p>
          <ul className="divide-y divide-gray-100 text-sm">
            {operators.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="flex-1 text-gray-800">{o.name} · {o.role === 'supervisor' ? tx('Supervisor') : o.role === 'seller' ? tx('Asesor') : tx('Cajero')}{!o.active ? ` · ${tx('inactivo')}` : ''}
                  <span className="block text-xs text-gray-500">{o.location_ids?.length ? tx('Sedes: {s}', { s: o.location_ids.map((id) => locations.find((l) => l.id === id)?.name ?? `#${id}`).join(', ') }) : tx('Todas las sedes')}</span>
                </span>
                {canEdit && <button type="button" className={btn} disabled={busy} onClick={() => setEditOp(o)}><T>Editar</T></button>}
                {canEdit && o.role !== 'seller' && <button type="button" className={btn} disabled={busy} onClick={() => setPinFor(o)}><T>Restablecer PIN</T></button>}
                {canEdit && <button type="button" className={btn} disabled={busy} onClick={() => void call(`/api/admin/pos/operators/${o.id}`, 'PATCH', { active: !o.active })}>{o.active ? tx('Desactivar') : tx('Activar')}</button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === 'sesiones' && (
        <section className="rounded-2xl bg-white p-6 shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
            <thead><tr className="text-left text-gray-500"><th className="py-1"><T>Caja</T></th><th><T>Apertura</T></th><th><T>Cierre</T></th><th><T>Base</T></th><th><T>Esperado</T></th><th><T>Contado</T></th><th><T>Diferencia</T></th><th><span className="sr-only"><T>Detalle</T></span></th></tr></thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id} className="border-t border-gray-100 align-top">
                  <td className="py-1.5">{devName(s.device_id)}</td>
                  <td>{formatDate(s.opened_at)}</td>
                  <td>{s.closed_at ? formatDate(s.closed_at) : <span className="text-amber-700"><T>Abierta</T></span>}</td>
                  <td>{money(s.opening_float)}</td>
                  <td>{s.expected ? Object.entries(s.expected).map(([k, v]) => `${tx(METHOD[k] ?? k)} ${money(v)}`).join(' · ') : '—'}</td>
                  <td>{s.counted ? Object.entries(s.counted).map(([k, v]) => `${tx(METHOD[k] ?? k)} ${money(v)}`).join(' · ') : '—'}</td>
                  <td className={s.difference ? 'text-red-700' : 'text-green-700'}>{s.difference == null ? '—' : money(s.difference)}</td>
                  <td><button type="button" className={btn} onClick={() => setDetail(s.id)}><T>Ver detalle</T></button></td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </section>
      )}

      {detail !== null && <SessionDetail id={detail} methods={METHOD} canFixSalesperson={canEditGoals} onClose={() => setDetail(null)} />}
      {editOp && <OperatorEditModal op={editOp} locations={locations} busy={busy} onClose={() => setEditOp(null)} onSave={async (patch) => { if (await call(`/api/admin/pos/operators/${editOp.id}`, 'PATCH', patch, tx('Cajero actualizado.'))) setEditOp(null) }} />}
      {pinFor && <PinResetModal name={pinFor.name} busy={busy} onClose={() => setPinFor(null)} onSave={async (pin) => { if (await call(`/api/admin/pos/operators/${pinFor.id}`, 'PATCH', { pin }, tx('PIN restablecido.'))) setPinFor(null) }} />}
      {tab === 'reportes' && <PosReport methods={METHOD} />}
      {tab === 'config' && <PosConfig canEdit={canEdit} />}
      {tab === 'metas' && <PosGoals canEdit={canEdit} locations={locations} />}
      {tab === 'trazabilidad' && <PosTrace />}
      {tab === 'etiquetas' && <PosLabels />}

      {tab === 'mesas' && dineIn && (
        <section className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
          {canEdit && (
            <form onSubmit={async (e) => { e.preventDefault(); if (await call('/api/admin/pos/tables', 'POST', { label: newTable.label, seats: Number(newTable.seats), locationId: Number(newTable.locationId) }, tx('Mesa creada.'))) setNewTable({ ...newTable, label: '' }) }} className="flex flex-wrap items-end gap-2">
              <label className="block text-xs font-medium text-gray-600"><T>Sede</T>
                <select className={input} required value={newTable.locationId} onChange={(e) => setNewTable({ ...newTable, locationId: e.target.value })}><option value="">—</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
              </label>
              <label className="block text-xs font-medium text-gray-600"><T>Mesa</T><input className={input} required value={newTable.label} placeholder="Mesa 1" onChange={(e) => setNewTable({ ...newTable, label: e.target.value })} /></label>
              <label className="block w-24 text-xs font-medium text-gray-600"><T>Puestos</T><input className={input} type="number" min={1} value={newTable.seats} onChange={(e) => setNewTable({ ...newTable, seats: e.target.value })} /></label>
              <button type="submit" disabled={busy} className="rounded-lg bg-brand-primary px-4 py-2 text-sm text-white disabled:opacity-50"><T>Agregar</T></button>
            </form>
          )}
          <ul className="grid gap-2 sm:grid-cols-4">
            {tables.map((x) => (
              <li key={x.id} className="flex items-center justify-between rounded-xl border border-gray-200 px-3 py-2 text-sm">
                <span>{x.label} · {x.seats} · {locations.find((l) => l.id === x.location_id)?.name ?? ''}</span>
                {canEdit && <button type="button" className="text-xs text-red-700" onClick={() => void call(`/api/admin/pos/tables/${x.id}`, 'DELETE')}><T>Quitar</T></button>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/** Restablece el PIN de un operador: solo dígitos, 4 a 8, con confirmación (reemplaza window.prompt). */
function PinResetModal({ name, busy, onClose, onSave }: { name: string; busy: boolean; onClose: () => void; onSave: (pin: string) => void }) {
  const tx = useTx()
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const valid = PIN_RE.test(pin)
  const match = pin === again
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div role="dialog" aria-modal="true" aria-label={tx('Restablecer PIN')} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <form className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-6 shadow-xl" onSubmit={(e) => { e.preventDefault(); if (valid && match && !busy) onSave(pin) }}>
        <h2 className="text-lg font-semibold text-gray-900">{tx('Restablecer PIN')}</h2>
        <p className="text-sm text-gray-600">{tx('Operador: {name}', { name })}</p>
        <label className="block text-xs font-medium text-gray-600"><T>Nuevo PIN (4 a 8 dígitos)</T>
          <input className={input} type="password" inputMode="numeric" autoComplete="new-password" autoFocus maxLength={8} value={pin} onChange={(e) => setPin(pinDigits(e.target.value))} />
        </label>
        <label className="block text-xs font-medium text-gray-600"><T>Confirmar PIN</T>
          <input className={input} type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={again} onChange={(e) => setAgain(pinDigits(e.target.value))} />
        </label>
        {pin.length > 0 && !valid && <p className="text-xs text-red-600"><T>El PIN debe tener entre 4 y 8 dígitos.</T></p>}
        {valid && again.length > 0 && !match && <p className="text-xs text-red-600"><T>Los PIN no coinciden.</T></p>}
        <p className="text-xs text-gray-500"><T>Comunícale el nuevo PIN en persona. Las cajas lo reciben en su siguiente sincronización.</T></p>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={btn} onClick={onClose}><T>Cancelar</T></button>
          <button type="submit" disabled={!valid || !match || busy} className="rounded-lg bg-brand-primary px-4 py-2 text-sm text-white disabled:opacity-50"><T>Guardar PIN</T></button>
        </div>
      </form>
    </div>
  )
}

/** HU-495 · editar cajero: nombre, rol y sedes (vacío = todas). Pasar de asesor a otro rol exige PIN. */
function OperatorEditModal({ op, locations, busy, onClose, onSave }: { op: Operator; locations: Array<{ id: number; name: string }>; busy: boolean; onClose: () => void; onSave: (patch: Record<string, unknown>) => void }) {
  const tx = useTx()
  const [name, setName] = useState(op.name)
  const [role, setRole] = useState<Operator['role']>(op.role)
  const [pin, setPin] = useState('')
  const [sedes, setSedes] = useState<number[]>(op.location_ids ?? [])
  const [email, setEmail] = useState(op.email ?? '')
  const needsPin = op.role === 'seller' && role !== 'seller'
  const valid = name.trim().length >= 2 && (!needsPin || PIN_RE.test(pin))
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const submit = () => {
    if (!valid || busy) return
    const patch: Record<string, unknown> = {}
    if (name.trim() !== op.name) patch.name = name.trim()
    if (role !== op.role) patch.role = role
    if (needsPin) patch.pin = pin
    const before = [...(op.location_ids ?? [])].sort().join(',')
    if ([...sedes].sort().join(',') !== before) patch.locationIds = sedes
    if (email.trim().toLowerCase() !== (op.email ?? '')) patch.email = email.trim()
    if (!Object.keys(patch).length) { onClose(); return }
    onSave(patch)
  }
  return (
    <div role="dialog" aria-modal="true" aria-label={tx('Editar cajero')} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <form className="w-full max-w-md space-y-3 rounded-2xl bg-white p-6 shadow-xl" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <h2 className="text-lg font-semibold text-gray-900">{tx('Editar cajero')}</h2>
        <label className="block text-xs font-medium text-gray-600"><T>Nombre</T>
          <input className={input} value={name} autoFocus maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block text-xs font-medium text-gray-600"><T>Rol</T>
          <select className={input} value={role} onChange={(e) => setRole(e.target.value as Operator['role'])}>
            <option value="cashier">{tx('Cajero')}</option><option value="supervisor">{tx('Supervisor')}</option><option value="seller">{tx('Asesor (sin acceso a la caja)')}</option>
          </select>
        </label>
        {role === 'seller' && op.role !== 'seller' && <p className="text-xs text-amber-700"><T>Como asesor ya no entra a la caja: su PIN se elimina.</T></p>}
        {needsPin && (
          <label className="block text-xs font-medium text-gray-600"><T>PIN (4 a 8 dígitos)</T>
            <input className={input} type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={pin} onChange={(e) => setPin(pinDigits(e.target.value))} />
          </label>
        )}
        <label className="block text-xs font-medium text-gray-600"><T>Correo (opcional)</T>
          <input className={input} type="email" autoComplete="off" maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} />
          <span className="mt-1 block font-normal text-gray-500"><T>Para enviarle el resumen de su meta. No se guarda en las cajas.</T></span>
        </label>
        <fieldset className="space-y-1">
          <legend className="text-xs font-medium text-gray-600"><T>Sedes donde puede entrar</T></legend>
          {locations.map((l) => (
            <label key={l.id} className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={sedes.includes(l.id)} onChange={(e) => setSedes(e.target.checked ? [...sedes, l.id] : sedes.filter((x) => x !== l.id))} /> {l.name}
            </label>
          ))}
          <p className="text-xs text-gray-500"><T>Sin ninguna marcada puede entrar en todas las sedes.</T></p>
        </fieldset>
        <p className="text-xs text-gray-500"><T>Las cajas reciben los cambios en su siguiente sincronización.</T></p>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={btn} onClick={onClose}><T>Cancelar</T></button>
          <button type="submit" disabled={!valid || busy} className="rounded-lg bg-brand-primary px-4 py-2 text-sm text-white disabled:opacity-50"><T>Guardar</T></button>
        </div>
      </form>
    </div>
  )
}

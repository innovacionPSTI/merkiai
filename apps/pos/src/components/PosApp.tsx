'use client'
/**
 * E25 · App de la caja (ADR-015): emparejamiento, bloqueo por PIN, venta,
 * caja, devoluciones, clientes, sala y ajustes. La interfaz trabaja contra la
 * réplica local y la cola; la red solo sincroniza.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { canLogIn, isPairingCode, normalizePairingCode, type PosOperator } from '@merkiai/database/pos'
import { PosEngine, APP_VERSION } from '@/lib/client/engine'
import { startPwa, usePwa, applyUpdate } from '@/lib/client/pwa'
import { kv } from '@/lib/client/kv'
import { unlockDataKey, type DataKeys } from '@/lib/client/crypto'
import { peripheralsFor } from '@/lib/client/peripherals'
import { Ctx, PinPad, SupervisorModal, checkPin, moneyFormatter, type PosCtx, type ExchangeDraft } from './ui'
import Sell from './Sell'
import Tables from './Tables'
import Returns from './Returns'
import Pickups from './Pickups'
import Inventory from './Inventory'
import Customers from './Customers'
import CashPanel from './CashPanel'
import Settings from './Settings'
import { tx, setLocale } from '@/lib/client/i18n'

const SYNC_MS = 30_000
const REFRESH_MS = 5 * 60_000
type Phase = 'loading' | 'pair' | 'revoked' | 'awaiting' | 'lock' | 'main'
type Toast = { msg: string; kind: 'ok' | 'error' } | null

export default function PosApp() {
  const engine = useMemo(() => new PosEngine(kv()), [])
  const [phase, setPhase] = useState<Phase>('loading')
  const [, setTick] = useState(0)
  const bump = useCallback(() => setTick((t) => t + 1), [])
  const [operator, setOperator] = useState<PosOperator | null>(null)
  const [keys, setKeys] = useState<DataKeys | null>(null)
  const [online, setOnline] = useState(true)
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'update' | 'error'>('idle')
  const [toast, setToast] = useState<Toast>(null)
  const [tab, setTab] = useState('sell')
  const [sup, setSup] = useState<{ reason: string; resolve: (o: PosOperator | null) => void } | null>(null)
  const syncing = useRef(false)
  const pwa = usePwa()
  const [salesperson, setSalesperson] = useState<PosOperator | null>(null)
  const [exchange, setExchange] = useState<ExchangeDraft | null>(null)

  const decide = useCallback(() => {
    if (engine.paired) setPhase(engine.awaiting ? 'awaiting' : operator && keys ? 'main' : 'lock')
    else setPhase(engine.pending > 0 ? 'revoked' : 'pair')
  }, [engine, operator, keys])

  const lock = useCallback(() => { setOperator(null); setKeys(null); setTab('sell'); setSalesperson(null); setExchange(null); setPhase(engine.paired ? 'lock' : engine.pending ? 'revoked' : 'pair') }, [engine])

  const notify = useCallback((msg: string, kind: 'ok' | 'error' = 'ok') => { setToast({ msg, kind }); setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), 3500) }, [])

  const sync = useCallback(() => {
    if (syncing.current || !engine.paired) return
    syncing.current = true
    setSyncState('syncing')
    void engine.syncNow().then((r) => {
      syncing.current = false
      if (r.ok) { setOnline(true); setSyncState('idle') }
      else if (r.reason === 'offline') { setOnline(false); setSyncState('idle') }
      else if (r.reason === 'update_required') setSyncState('update')
      else if (r.reason === 'revoked') { lock(); notify(tx("Esta caja fue revocada desde el panel."), 'error') }
      else if (r.reason === 'unpaired') { lock(); notify(tx("Esta caja se desemparejó desde el panel."), 'error') }
      else setSyncState('error')
      bump()
    })
  }, [engine, bump, lock, notify])

  const refresh = useCallback(async () => {
    const r = await engine.refresh()
    if (r === 'revoked') { lock(); notify(tx("Esta caja fue revocada desde el panel."), 'error') }
    else if (r === 'unpaired') { lock(); notify(tx("Esta caja se desemparejó desde el panel."), 'error') }
    else if (r === 'awaiting') setPhase('awaiting')
    else if (r === 'offline') setOnline(false)
    else if (r === 'ok') { setOnline(true); setPhase((p) => (p === 'awaiting' ? 'lock' : p)) }
    bump()
  }, [engine, bump, lock, notify])

  // Arranque: cargar estado local, registrar el service worker.
  useEffect(() => {
    void engine.load().then(async () => { setLocale((await engine.deviceLocale()) ?? engine.replica?.config.locale); decide(); if (engine.paired) { void refresh(); sync() } })
    startPwa(APP_VERSION)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine])

  // Sincronización periódica, al recuperar conexión y refresco de la réplica.
  useEffect(() => {
    if (!engine.paired) return
    const a = setInterval(sync, SYNC_MS)
    const b = setInterval(() => void refresh(), REFRESH_MS)
    const up = () => { setOnline(true); sync() }
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => { clearInterval(a); clearInterval(b); window.removeEventListener('online', up); window.removeEventListener('offline', down) }
  }, [engine, engine.paired, sync, refresh])

  // Bloqueo por inactividad.
  useEffect(() => {
    if (phase !== 'main') return
    const mins = engine.replica?.config.lockAfterMinutes ?? 5
    let h = setTimeout(lock, mins * 60_000)
    const reset = () => { clearTimeout(h); h = setTimeout(lock, mins * 60_000) }
    const evs = ['pointerdown', 'keydown'] as const
    evs.forEach((e) => window.addEventListener(e, reset))
    return () => { clearTimeout(h); evs.forEach((e) => window.removeEventListener(e, reset)) }
  }, [phase, engine, lock])

  const supervisor = useCallback((reason: string) => new Promise<PosOperator | null>((resolve) => setSup({ reason, resolve })), [])

  if (phase === 'loading') return <div className="center"><p className="muted">{tx("Cargando caja…")}</p></div>
  if (phase === 'pair') return <PairScreen engine={engine} onPaired={() => { decide(); sync() }} />
  if (phase === 'awaiting') return <AwaitingScreen onRetry={refresh} />
  if (phase === 'revoked') return <RevokedScreen engine={engine} onDone={() => setPhase('pair')} />
  if (phase === 'lock' || !operator || !keys) {
    return <LockScreen engine={engine} onUnlock={(op, k) => { setOperator(op); setKeys(k); setPhase('main') }} />
  }

  const config = engine.replica!.config
  const ctx: PosCtx = {
    engine, operator, keys, money: moneyFormatter(config.currency, config.decimals), decimals: config.decimals, devices: peripheralsFor(config.peripherals),
    bump, sync, notify, supervisor, goTo: setTab, lock, salesperson, setSalesperson, exchange, setExchange,
  }
  const tabs: Array<[string, string]> = [['sell', tx('Vender')], ...(config.dineIn ? [['tables', tx('Mesas')] as [string, string]] : []), ['returns', tx('Devoluciones')], ['pickups', tx('Pedidos web')], ['inventory', tx('Inventario')], ['customers', tx('Clientes')], ['cash', tx('Caja')], ['settings', tx('Ajustes')]]

  return (
    <Ctx.Provider value={ctx}>
      <div className="app">
        <header className="topbar">
          <strong>{config.storeName}</strong>
          <span className="muted">{config.locationName} · {engine.device?.name}</span>
          <span className="grow" />
          <span className={`badge ${online ? 'ok' : 'warn'}`} role="status">{online ? tx('● En línea') : tx('● Sin conexión')}{engine.pending ? ' ' + tx(`· ${engine.pending} pendiente(s)`) : ''}{syncState === 'syncing' ? ' ' + tx('· sincronizando') : ''}</span>
          {syncState === 'update' && <span className="badge bad">{tx("Actualiza la app (recarga al cerrar caja)")}</span>}
          {pwa.updateReady && (engine.session
            ? <span className="badge warn" title={tx("Se instala al cerrar la caja")}>{tx("Actualización lista")}</span>
            : <button className="btn" onClick={() => applyUpdate()}>{tx("Actualizar app")}</button>)}
          {pwa.persisted === false && <span className="badge warn" title={tx("Instala la app o revisa Ajustes")}>{tx("Datos sin protección")}</span>}
          {syncState === 'error' && <span className="badge bad">{tx("Error al sincronizar")}</span>}
          <span className={`badge ${engine.session ? 'ok' : 'warn'}`}>{engine.session ? tx('Caja abierta') : tx('Caja cerrada')}</span>
          <span>{operator.name}</span>
          <button className="btn" onClick={lock}>{tx("Bloquear")}</button>
        </header>
        <nav className="tabs" aria-label={tx("Secciones")}>
          {tabs.map(([id, label]) => <button key={id} className="tab" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{label}</button>)}
        </nav>
        <main className="main">
          {tab === 'sell' && <Sell />}
          {tab === 'tables' && <Tables />}
          {tab === 'returns' && <Returns />}
          {tab === 'pickups' && <Pickups />}
          {tab === 'inventory' && <Inventory />}
          {tab === 'customers' && <Customers />}
          {tab === 'cash' && <CashPanel />}
          {tab === 'settings' && <Settings online={online} onRefresh={refresh} />}
        </main>
        {toast && <div role="status" aria-live="polite" className="card" style={{ position: 'fixed', bottom: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 60, color: toast.kind === 'error' ? 'var(--danger)' : 'var(--accent)' }}>{toast.msg}</div>}
        {sup && <SupervisorModal reason={sup.reason} operators={engine.replica?.operators ?? []} onDone={(op) => { sup.resolve(op); setSup(null) }} />}
      </div>
    </Ctx.Provider>
  )
}

function PairScreen({ engine, onPaired }: { engine: PosEngine; onPaired: () => void }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('pair')
    if (p) { setCode(p); window.history.replaceState(null, '', window.location.pathname) }
  }, [])
  const valid = isPairingCode(code)
  const pair = async () => {
    if (!valid || busy) return
    setBusy(true); setError('')
    const r = await engine.pair(normalizePairingCode(code))
    setBusy(false)
    if (r.ok) onPaired()
    else setError(tx(r.message))
  }
  return (
    <div className="center">
      <div className="card narrow col">
        <h1 style={{ margin: 0, fontSize: 24 }}>{tx("Emparejar esta caja")}</h1>
        <p className="muted" style={{ margin: 0 }}>{tx("Ingresa el código de emparejamiento que genera un administrador en el panel de la tienda.")}</p>
        <label className="field">{tx("Código de emparejamiento")}<input className="input" autoComplete="off" autoCapitalize="none" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void pair() }} aria-describedby="pair-help" /></label>
        <p id="pair-help" className="muted" style={{ margin: 0, fontSize: 13 }}>{tx("No es el PIN del cajero.")}</p>
        {code.trim().length > 0 && !valid && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{tx("Revisa el código.")}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary big" disabled={busy || !valid} onClick={() => void pair()}>{busy ? tx('Emparejando…') : tx('Emparejar')}</button>
      </div>
    </div>
  )
}

function LockScreen({ engine, onUnlock }: { engine: PosEngine; onUnlock: (op: PosOperator, keys: DataKeys) => void }) {
  const operators = (engine.replica?.operators ?? []).filter(canLogIn)
  const max = engine.replica?.config.maxPinAttempts ?? 5
  const [who, setWho] = useState<PosOperator | null>(null)
  const [error, setError] = useState('')
  const [fails, setFails] = useState(0)
  const [until, setUntil] = useState(0)
  const [busy, setBusy] = useState(false)
  const [, force] = useState(0)
  useEffect(() => { if (until > Date.now()) { const h = setTimeout(() => force((n) => n + 1), until - Date.now() + 50); return () => clearTimeout(h) } }, [until])
  const blocked = until > Date.now()
  const submit = async (pin: string) => {
    if (!who || blocked) return
    setBusy(true)
    const ok = await checkPin(who, pin)
    if (!ok) {
      setBusy(false)
      const n = fails + 1
      setFails(n)
      if (n >= max) { setUntil(Date.now() + 60_000 * Math.min(15, 2 ** Math.floor(n / max - 1))); setError(tx(`Demasiados intentos. Espera ${Math.min(15, 2 ** Math.floor(n / max - 1))} min o pide ayuda a un supervisor.`)) }
      else setError(tx(`PIN incorrecto. Te quedan ${max - n} intento(s).`))
      return
    }
    const keys = await unlockDataKey(kv())
    setBusy(false)
    if (!keys) return setError(tx("No se pudo abrir la clave de la caja. Vuelve a emparejarla."))
    setFails(0); onUnlock(who, keys)
  }
  if (!operators.length) {
    return <div className="center"><div className="card narrow col"><h1 style={{ margin: 0, fontSize: 22 }}>{tx("Sin cajeros")}</h1><p className="muted">{tx("Crea cajeros con PIN en el panel (Punto de venta → Cajeros) para esta sede y conecta la caja a internet para recibirlos.")}</p></div></div>
  }
  return (
    <div className="center">
      <div className="card narrow col">
        <h1 style={{ margin: 0, fontSize: 22 }}>{engine.replica?.config.storeName}</h1>
        {!who ? (
          <>
            <p className="muted" style={{ margin: 0 }}>{tx("¿Quién atiende?")}</p>
            <div className="list">{operators.map((o) => <button key={o.id} className="btn big" onClick={() => { setWho(o); setError('') }}>{o.name}{o.role === 'supervisor' ? ' ' + tx('· supervisor') : ''}</button>)}</div>
          </>
        ) : (
          <>
            <div className="row"><strong style={{ flex: 1 }}>{who.name}</strong><button className="btn" onClick={() => setWho(null)}>{tx("Cambiar")}</button></div>
            <PinPad onSubmit={(p) => void submit(p)} disabled={busy || blocked} />
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </div>
  )
}

function RevokedScreen({ engine, onDone }: { engine: PosEngine; onDone: () => void }) {
  const [sups, setSups] = useState<PosOperator[]>([])
  const [authorized, setAuthorized] = useState(false)
  const [asking, setAsking] = useState(false)
  useEffect(() => { void engine.revokedOperators().then(setSups) }, [engine])
  const download = () => {
    const blob = new Blob([engine.exportPending()], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `pos-pendientes-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }
  return (
    <div className="center">
      <div className="card narrow col">
        <h1 style={{ margin: 0, fontSize: 22 }}>{tx("Caja revocada")}</h1>
        <p className="muted" style={{ margin: 0 }}>{tx('Esta caja fue revocada desde el panel. Se borraron catálogo, clientes e historial. Quedan {n} evento(s) sin sincronizar, guardados cifrados.', { n: engine.pending })}</p>
        {!authorized ? (
          <button className="btn primary" onClick={() => setAsking(true)} disabled={!sups.some((s) => s.role === 'supervisor')}>{tx("Exportar pendientes (supervisor)")}</button>
        ) : (
          <>
            <button className="btn primary" onClick={download}>{tx("Descargar archivo")}</button>
            <p className="muted" style={{ margin: 0 }}>{tx("Entrega el archivo al administrador de la tienda. Después puedes borrar los pendientes y emparejar de nuevo.")}</p>
            <button className="btn danger" onClick={() => void engine.discardPending().then(onDone)}>{tx("Borrar pendientes y emparejar")}</button>
          </>
        )}
        {!sups.some((s) => s.role === 'supervisor') && <p className="muted">No hay supervisores guardados en el equipo; contacta al administrador.</p>}
      </div>
      {asking && <SupervisorModal reason="Exportar eventos pendientes de una caja revocada." operators={sups} onDone={(op) => { setAsking(false); if (op) setAuthorized(true) }} />}
    </div>
  )
}

/** HU-494 · la caja quedó emparejada, pero un administrador debe aprobarla en el panel. */
function AwaitingScreen({ onRetry }: { onRetry: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const retry = useCallback(async () => { setBusy(true); try { await onRetry() } finally { setBusy(false) } }, [onRetry])
  useEffect(() => { const h = setInterval(() => void onRetry(), 20_000); return () => clearInterval(h) }, [onRetry])
  return (
    <div className="center">
      <div className="card narrow col">
        <h1 style={{ margin: 0, fontSize: 24 }}>{tx("Caja pendiente de aprobación")}</h1>
        <p className="muted" style={{ margin: 0 }}>{tx("Un administrador debe aprobar esta caja en el panel de la tienda. La pantalla se actualiza sola.")}</p>
        <button className="btn primary big" disabled={busy} onClick={() => void retry()}>{busy ? tx('Comprobando…') : tx('Comprobar ahora')}</button>
      </div>
    </div>
  )
}

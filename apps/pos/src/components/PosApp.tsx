'use client'
/**
 * E25 · App de la caja (ADR-015): emparejamiento, bloqueo por PIN, venta,
 * caja, devoluciones, clientes, sala y ajustes. La interfaz trabaja contra la
 * réplica local y la cola; la red solo sincroniza.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { canLogIn, type PosOperator } from '@merkiai/database/pos'
import { PosEngine, APP_VERSION } from '@/lib/client/engine'
import { startPwa, usePwa, applyUpdate } from '@/lib/client/pwa'
import { kv } from '@/lib/client/kv'
import { unlockDataKey, type DataKeys } from '@/lib/client/crypto'
import { peripheralsFor } from '@/lib/client/peripherals'
import { Ctx, PinPad, SupervisorModal, checkPin, moneyFormatter, type PosCtx, type ExchangeDraft } from './ui'
import Sell from './Sell'
import Tables from './Tables'
import Returns from './Returns'
import Customers from './Customers'
import CashPanel from './CashPanel'
import Settings from './Settings'

const SYNC_MS = 30_000
const REFRESH_MS = 5 * 60_000
type Phase = 'loading' | 'pair' | 'revoked' | 'lock' | 'main'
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
    if (engine.paired) setPhase(operator && keys ? 'main' : 'lock')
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
      else if (r.reason === 'revoked') { lock(); notify('Esta caja fue revocada desde el panel.', 'error') }
      else setSyncState('error')
      bump()
    })
  }, [engine, bump, lock, notify])

  const refresh = useCallback(async () => {
    const r = await engine.refresh()
    if (r === 'revoked') { lock(); notify('Esta caja fue revocada desde el panel.', 'error') }
    else if (r === 'offline') setOnline(false)
    else if (r === 'ok') setOnline(true)
    bump()
  }, [engine, bump, lock, notify])

  // Arranque: cargar estado local, registrar el service worker.
  useEffect(() => {
    void engine.load().then(() => { decide(); if (engine.paired) { void refresh(); sync() } })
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

  if (phase === 'loading') return <div className="center"><p className="muted">Cargando caja…</p></div>
  if (phase === 'pair') return <PairScreen engine={engine} onPaired={() => { decide(); sync() }} />
  if (phase === 'revoked') return <RevokedScreen engine={engine} onDone={() => setPhase('pair')} />
  if (phase === 'lock' || !operator || !keys) {
    return <LockScreen engine={engine} onUnlock={(op, k) => { setOperator(op); setKeys(k); setPhase('main') }} />
  }

  const config = engine.replica!.config
  const ctx: PosCtx = {
    engine, operator, keys, money: moneyFormatter(config.currency, config.decimals), decimals: config.decimals, devices: peripheralsFor(config.peripherals),
    bump, sync, notify, supervisor, goTo: setTab, lock, salesperson, setSalesperson, exchange, setExchange,
  }
  const tabs: Array<[string, string]> = [['sell', 'Vender'], ...(config.dineIn ? [['tables', 'Mesas'] as [string, string]] : []), ['returns', 'Devoluciones'], ['customers', 'Clientes'], ['cash', 'Caja'], ['settings', 'Ajustes']]

  return (
    <Ctx.Provider value={ctx}>
      <div className="app">
        <header className="topbar">
          <strong>{config.storeName}</strong>
          <span className="muted">{config.locationName} · {engine.device?.name}</span>
          <span className="grow" />
          <span className={`badge ${online ? 'ok' : 'warn'}`} role="status">{online ? '● En línea' : '● Sin conexión'}{engine.pending ? ` · ${engine.pending} pendiente(s)` : ''}{syncState === 'syncing' ? ' · sincronizando' : ''}</span>
          {syncState === 'update' && <span className="badge bad">Actualiza la app (recarga al cerrar caja)</span>}
          {pwa.updateReady && (engine.session
            ? <span className="badge warn" title="Se instala al cerrar la caja">Actualización lista</span>
            : <button className="btn" onClick={() => applyUpdate()}>Actualizar app</button>)}
          {pwa.persisted === false && <span className="badge warn" title="Instala la app o revisa Ajustes">Datos sin protección</span>}
          {syncState === 'error' && <span className="badge bad">Error al sincronizar</span>}
          <span className={`badge ${engine.session ? 'ok' : 'warn'}`}>{engine.session ? 'Caja abierta' : 'Caja cerrada'}</span>
          <span>{operator.name}</span>
          <button className="btn" onClick={lock}>Bloquear</button>
        </header>
        <nav className="tabs" aria-label="Secciones">
          {tabs.map(([id, label]) => <button key={id} className="tab" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{label}</button>)}
        </nav>
        <main className="main">
          {tab === 'sell' && <Sell />}
          {tab === 'tables' && <Tables />}
          {tab === 'returns' && <Returns />}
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
  const pair = async () => {
    setBusy(true); setError('')
    const r = await engine.pair(code.trim())
    setBusy(false)
    if (r.ok) onPaired()
    else setError(r.message)
  }
  return (
    <div className="center">
      <div className="card narrow col">
        <h1 style={{ margin: 0, fontSize: 24 }}>Emparejar esta caja</h1>
        <p className="muted" style={{ margin: 0 }}>En el panel de la tienda ve a Punto de venta → Cajas, genera un código de emparejamiento y escríbelo aquí (o abre el enlace en este equipo).</p>
        <label className="field">Código<input className="input" autoComplete="off" autoCapitalize="characters" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void pair() }} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary big" disabled={busy || code.trim().length < 10} onClick={() => void pair()}>{busy ? 'Emparejando…' : 'Emparejar'}</button>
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
      if (n >= max) { setUntil(Date.now() + 60_000 * Math.min(15, 2 ** Math.floor(n / max - 1))); setError(`Demasiados intentos. Espera ${Math.min(15, 2 ** Math.floor(n / max - 1))} min o pide ayuda a un supervisor.`) }
      else setError(`PIN incorrecto. Te quedan ${max - n} intento(s).`)
      return
    }
    const keys = await unlockDataKey(kv())
    setBusy(false)
    if (!keys) return setError('No se pudo abrir la clave de la caja. Vuelve a emparejarla.')
    setFails(0); onUnlock(who, keys)
  }
  if (!operators.length) {
    return <div className="center"><div className="card narrow col"><h1 style={{ margin: 0, fontSize: 22 }}>Sin cajeros</h1><p className="muted">Crea cajeros con PIN en el panel (Punto de venta → Cajeros) para esta sede y conecta la caja a internet para recibirlos.</p></div></div>
  }
  return (
    <div className="center">
      <div className="card narrow col">
        <h1 style={{ margin: 0, fontSize: 22 }}>{engine.replica?.config.storeName}</h1>
        {!who ? (
          <>
            <p className="muted" style={{ margin: 0 }}>¿Quién atiende?</p>
            <div className="list">{operators.map((o) => <button key={o.id} className="btn big" onClick={() => { setWho(o); setError('') }}>{o.name}{o.role === 'supervisor' ? ' · supervisor' : ''}</button>)}</div>
          </>
        ) : (
          <>
            <div className="row"><strong style={{ flex: 1 }}>{who.name}</strong><button className="btn" onClick={() => setWho(null)}>Cambiar</button></div>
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
        <h1 style={{ margin: 0, fontSize: 22 }}>Caja revocada</h1>
        <p className="muted" style={{ margin: 0 }}>Esta caja fue revocada desde el panel. Se borraron catálogo, clientes e historial. Quedan {engine.pending} evento(s) sin sincronizar, guardados cifrados.</p>
        {!authorized ? (
          <button className="btn primary" onClick={() => setAsking(true)} disabled={!sups.some((s) => s.role === 'supervisor')}>Exportar pendientes (supervisor)</button>
        ) : (
          <>
            <button className="btn primary" onClick={download}>Descargar archivo</button>
            <p className="muted" style={{ margin: 0 }}>Entrega el archivo al administrador de la tienda. Después puedes borrar los pendientes y emparejar de nuevo.</p>
            <button className="btn danger" onClick={() => void engine.discardPending().then(onDone)}>Borrar pendientes y emparejar</button>
          </>
        )}
        {!sups.some((s) => s.role === 'supervisor') && <p className="muted">No hay supervisores guardados en el equipo; contacta al administrador.</p>}
      </div>
      {asking && <SupervisorModal reason="Exportar eventos pendientes de una caja revocada." operators={sups} onDone={(op) => { setAsking(false); if (op) setAuthorized(true) }} />}
    </div>
  )
}

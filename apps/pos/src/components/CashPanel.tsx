'use client'
/**
 * E25 · HU-422 · Caja: apertura con base, entradas/salidas de efectivo,
 * apertura del cajón auditada y cierre con arqueo por medio de pago.
 */
import { useEffect, useState } from 'react'
import { TENDER_METHODS, NON_CASH_TENDERS, expectedByMethod, cashDifference, roundMoney, goalPeriodOf, type TenderMethod, type PosGoalRow, type CashSessionSummary } from '@merkiai/database/pos'
import type { PosEngine } from '@/lib/client/engine'
import { uuid } from '@/lib/client/crypto'
import { Modal, num, usePos } from './ui'
import { applyUpdate } from '@/lib/client/pwa'
import { tx, getLocale } from '@/lib/client/i18n'

/** Resumen local de la sesión (ventas y movimientos de este equipo). */
export function sessionSummary(engine: PosEngine, decimals: number): CashSessionSummary & { sales: number; count: number } {
  const s = engine.session!
  const sales = engine.history.filter((h) => h.sessionRef === s.ref)
  const byMethod: Partial<Record<TenderMethod, number>> = {}
  let cashSales = 0, changeGiven = 0, total = 0
  for (const h of sales) {
    total += h.total
    changeGiven += h.change
    for (const t of h.tenders) {
      if (NON_CASH_TENDERS.includes(t.method as TenderMethod)) continue
      if (t.method === 'cash') cashSales += t.amount
      else byMethod[t.method as TenderMethod] = roundMoney((byMethod[t.method as TenderMethod] ?? 0) + t.amount, decimals)
    }
  }
  const moves = engine.movements.filter((m) => m.sessionRef === s.ref)
  // HU-457 · abonos/anticipos con datáfono o transferencia suman al esperado de su medio.
  for (const m of moves) if (m.kind === 'in' && m.method && m.method !== 'cash') byMethod[m.method] = roundMoney((byMethod[m.method] ?? 0) + m.amount, decimals)
  const cashIn = moves.filter((m) => m.kind === 'in' && (!m.method || m.method === 'cash')).reduce((n, m) => n + m.amount, 0)
  const cashOut = moves.filter((m) => m.kind === 'out').reduce((n, m) => n + m.amount, 0)
  return { openingFloat: s.openingFloat, cashSales, changeGiven, cashIn, cashOut, cashRefunds: 0, byMethod, sales: roundMoney(total, decimals), count: sales.length }
}

export default function CashPanel() {
  const { engine, operator, money, decimals, supervisor, sync, notify, bump, devices } = usePos()
  const [float, setFloat] = useState('')
  const [move, setMove] = useState<'in' | 'out' | null>(null)
  const [closing, setClosing] = useState<null | 'close' | 'shift'>(null)
  const blind = !!engine.replica?.config.blindCount

  const open = async () => {
    const amount = Math.max(0, num(float))
    const ref = uuid()
    await engine.enqueue('cash_open', { sessionRef: ref, operatorId: operator.id, openingFloat: amount })
    await engine.setSession({ ref, openedAt: new Date().toISOString(), operatorId: operator.id, openingFloat: amount })
    setFloat(''); sync(); bump(); notify(tx("Caja abierta"))
  }

  const drawer = async () => {
    const sup = operator.role === 'supervisor' ? operator : await supervisor(tx("Abrir el cajón sin venta."))
    if (!sup) return
    await engine.enqueue('drawer_open', { operatorId: operator.id, supervisorId: sup.id, reason: tx('Apertura manual') })
    const ok = await devices.drawer.open()
    sync(); notify(ok ? tx('Cajón abierto') : tx('No hay cajón conectado (quedó registrado).'), ok ? 'ok' : 'error')
  }

  if (!engine.session) {
    return (
      <div className="center" style={{ minHeight: 'auto', width: '100%' }}>
        <div className="card narrow col">
          <h2 className="h-section">{tx("Abrir caja")}</h2>
          <label className="field">{tx("Base de efectivo")}<input className="input" inputMode="decimal" placeholder={money(0)} value={float} onChange={(e) => setFloat(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void open() }} /></label>
          <button className="btn primary big" onClick={() => void open()}>{tx("Abrir caja")}</button>
        </div>
      </div>
    )
  }

  const sum = sessionSummary(engine, decimals)
  const expected = expectedByMethod(sum, decimals)
  return (
    <div className="page">
      <div className="page-inner">
        <MyGoal />
        <div className="card col">
          <div className="row"><strong style={{ flex: 1 }}>{tx("Caja abierta")}</strong><span className="muted">{new Date(engine.session.openedAt).toLocaleString(getLocale())}</span></div>
          <div className="totals" style={{ padding: 0, border: 0 }}>
            <div className="line"><span>{tx('Ventas ({n})', { n: sum.count })}</span><strong>{money(sum.sales)}</strong></div>
            <div className="line"><span>{tx("Base")}</span><span>{money(sum.openingFloat)}</span></div>
            <div className="line"><span>{tx("Entradas / salidas")}</span><span>{money(sum.cashIn)} / −{money(sum.cashOut)}</span></div>
            {/* HU-489 · con conteo a ciegas el cajero no ve el esperado antes de contar. */}
            {!blind && <div className="line"><span>{tx("Efectivo esperado")}</span><strong>{money(expected.cash ?? 0)}</strong></div>}
            {!blind && (Object.keys(sum.byMethod) as TenderMethod[]).map((m) => <div key={m} className="line"><span>{tx(TENDER_METHODS[m])}</span><span>{money(sum.byMethod[m] ?? 0)}</span></div>)}
            {blind && <p className="muted" style={{ margin: 0 }}>{tx("Conteo a ciegas: el esperado se muestra al cerrar.")}</p>}
          </div>
        </div>
        <div className="row">
          <button className="btn big" style={{ flex: 1 }} onClick={() => setMove('in')}>{tx("Entrada de efectivo")}</button>
          <button className="btn big" style={{ flex: 1 }} onClick={() => setMove('out')}>{tx("Salida de efectivo")}</button>
        </div>
        <button className="btn" onClick={() => void drawer()}>{tx("Abrir cajón")}</button>
        <div className="row">
          <button className="btn big" style={{ flex: 1 }} onClick={() => setClosing('shift')}>{tx("Cambio de turno")}</button>
          <button className="btn danger big" style={{ flex: 1 }} onClick={() => setClosing('close')}>{tx("Cerrar caja (arqueo)")}</button>
        </div>
        <h2 style={{ fontSize: 16, margin: '8px 0 0' }}>{tx("Movimientos")}</h2>
        <div className="list">
          {engine.movements.filter((m) => m.sessionRef === engine.session!.ref).map((m, i) => (
            <div key={i} className="row"><span style={{ flex: 1 }}>{m.reason} <span className="muted">· {new Date(m.at).toLocaleTimeString(getLocale())}</span></span><strong>{m.kind === 'out' ? '−' : '+'}{money(m.amount)}</strong></div>
          ))}
        </div>
      </div>
      {move && <MoveModal kind={move} onClose={() => setMove(null)} />}
      {closing && <CloseModal expected={expected} shift={closing === 'shift'} blind={blind} onClose={() => setClosing(null)} />}
    </div>
  )
}

function MoveModal({ kind, onClose }: { kind: 'in' | 'out'; onClose: () => void }) {
  const { engine, operator, supervisor, sync, notify, bump, devices } = usePos()
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const save = async () => {
    const v = num(amount)
    if (!(v > 0)) return setError(tx("Monto inválido."))
    if (reason.trim().length < 3) return setError(tx("Escribe el motivo."))
    let supervisorId: number | null = null
    if (kind === 'out' && operator.role !== 'supervisor') {
      const sup = await supervisor(tx("Las salidas de efectivo requieren supervisor."))
      if (!sup) return setError(tx("Salida no autorizada."))
      supervisorId = sup.id
    }
    const s = engine.session!
    await engine.enqueue('cash_movement', { sessionRef: s.ref, operatorId: operator.id, supervisorId, kind, amount: v, reason: reason.trim().slice(0, 200) })
    await engine.addMovement({ sessionRef: s.ref, kind, amount: v, reason: reason.trim().slice(0, 200), at: new Date().toISOString() })
    void devices.drawer.open()
    sync(); bump(); notify(tx("Movimiento registrado")); onClose()
  }
  return (
    <Modal title={kind === 'in' ? tx('Entrada de efectivo') : tx('Salida de efectivo')} onClose={onClose}>
      <label className="field">{tx("Monto")}<input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label className="field">{tx("Motivo")}<input className="input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" onClick={() => void save()}>{tx("Registrar")}</button>
    </Modal>
  )
}

/**
 * Cierre con arqueo (HU-420/489). `shift` = cambio de turno: cierra este arqueo y
 * abre otro para el siguiente cajero (la base sugerida es el efectivo contado) y
 * bloquea la caja. Con conteo a ciegas el esperado se ve solo después de registrar.
 */
function CloseModal({ expected, shift, blind, onClose }: { expected: Partial<Record<TenderMethod, number>>; shift: boolean; blind: boolean; onClose: () => void }) {
  const { engine, operator, money, decimals, sync, notify, bump, devices, supervisor, lock, setSalesperson } = usePos()
  const methods: TenderMethod[] = ['cash', ...(Object.keys(expected) as TenderMethod[]).filter((m) => m !== 'cash')]
  const [counted, setCounted] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const [nextFloat, setNextFloat] = useState('')
  const [result, setResult] = useState<{ total: number; byMethod: Partial<Record<TenderMethod, number>> } | null>(null)
  const [error, setError] = useState('')
  const values = Object.fromEntries(methods.map((m) => [m, num(counted[m] ?? '')])) as Partial<Record<TenderMethod, number>>
  const diff = cashDifference(expected, values, decimals)
  const show = !blind || !!result
  const close = async () => {
    const cfg = engine.replica!.config
    let supervisorId: number | null = null
    if (cfg.closeRequiresSupervisor && operator.role !== 'supervisor') {
      const sup = await supervisor(shift ? tx('El cambio de turno requiere supervisor.') : tx('El cierre de caja requiere supervisor.'))
      if (!sup) return setError(tx("Cierre no autorizado."))
      supervisorId = sup.id
    } else if (cfg.closeRequiresSupervisor) supervisorId = operator.id
    const s = engine.session!
    await engine.enqueue('cash_close', { sessionRef: s.ref, operatorId: operator.id, counted: values, supervisorId, ...(note.trim() ? { note: `${shift ? 'Cambio de turno. ' : ''}${note.trim()}`.slice(0, 300) } : shift ? { note: tx('Cambio de turno') } : {}) })
    // HU-522 · el siguiente turno empieza sin el asesor del anterior.
    setSalesperson(null)
    const lines = [cfg.storeName, cfg.locationName, shift ? tx('CAMBIO DE TURNO') : tx('CIERRE DE CAJA'), tx(`Cajero: ${operator.name}`), new Date().toLocaleString(getLocale()), '-'.repeat(devices.width),
      ...methods.map((m) => tx(`${tx(TENDER_METHODS[m])}: esperado ${money(expected[m] ?? 0)} / contado ${money(values[m] ?? 0)} / dif ${money(diff.byMethod[m] ?? 0)}`)),
      '-'.repeat(devices.width), tx(`Diferencia total: ${money(diff.total)}`), ...(note.trim() ? [tx(`Nota: ${note.trim()}`)] : [])]
    void devices.printer.print(lines)
    await engine.setSession(null)
    if (shift) {
      // Nuevo arqueo con la base que queda en caja; lo recibe el siguiente cajero.
      const base = Math.max(0, nextFloat.trim() ? num(nextFloat) : values.cash ?? 0)
      const ref = uuid()
      await engine.enqueue('cash_open', { sessionRef: ref, operatorId: operator.id, openingFloat: base })
      await engine.setSession({ ref, openedAt: new Date().toISOString(), operatorId: operator.id, openingFloat: base })
    }
    sync(); bump()
    notify(diff.total === 0 ? (shift ? tx('Turno cerrado y cuadrado') : tx('Caja cerrada y cuadrada')) : tx(`${shift ? 'Turno cerrado' : 'Caja cerrada'} con diferencia de ${money(diff.total)}`), diff.total === 0 ? 'ok' : 'error')
    if (blind) { setResult(diff); return }
    finish()
  }
  const finish = () => {
    onClose()
    if (shift) lock()
    // ADR-015 §2.11 · una versión nueva en espera se activa al cerrar caja (la cola queda guardada).
    else setTimeout(() => { if (!engine.session) applyUpdate() }, 2500)
  }
  if (result) {
    return (
      <Modal title={shift ? tx('Turno cerrado') : tx('Caja cerrada')} onClose={finish}>
        {methods.map((m) => <div key={m} className="line row"><span style={{ flex: 1 }}>{tx(TENDER_METHODS[m])}</span><span className="muted">{tx('esperado {e} · contado {c}', { e: money(expected[m] ?? 0), c: money(values[m] ?? 0) })}</span><strong className={result.byMethod[m] ? 'error' : 'success'} style={{ minWidth: 110, textAlign: 'right' }}>{money(result.byMethod[m] ?? 0)}</strong></div>)}
        <div className="line row"><strong style={{ flex: 1 }}>{tx("Diferencia total")}</strong><strong className={result.total ? 'error' : 'success'}>{money(result.total)}</strong></div>
        <button className="btn primary big" onClick={finish}>{shift ? tx('Entregar la caja') : tx('Listo')}</button>
      </Modal>
    )
  }
  return (
    <Modal title={shift ? tx('Cambio de turno') : tx('Cerrar caja')} onClose={onClose}>
      <p className="muted" style={{ margin: 0 }}>{shift ? tx('Cuenta la caja para cerrar tu turno; el siguiente cajero recibe la base que quede.') : tx('Cuenta lo que hay en caja por cada medio de pago.')}</p>
      {methods.map((m) => (
        <div key={m} className="row">
          <label className="field" style={{ flex: 1 }}>{tx(TENDER_METHODS[m])}<input className="input" inputMode="decimal" value={counted[m] ?? ''} onChange={(e) => setCounted({ ...counted, [m]: e.target.value })} /></label>
          {show && counted[m] !== undefined && counted[m] !== '' && <span className={diff.byMethod[m] ? 'error' : 'success'} style={{ minWidth: 140, textAlign: 'right' }}>{tx('esperado {e}', { e: money(expected[m] ?? 0) })}<br />{tx('dif {d}', { d: money(diff.byMethod[m] ?? 0) })}</span>}
        </div>
      ))}
      {shift && <label className="field">{tx("Base para el siguiente turno")}<input className="input" inputMode="decimal" placeholder={money(values.cash ?? 0)} value={nextFloat} onChange={(e) => setNextFloat(e.target.value)} /></label>}
      <label className="field">{tx("Nota (opcional)")}<input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {show && <div className="line row"><strong style={{ flex: 1 }}>{tx("Diferencia total")}</strong><strong className={diff.total ? 'error' : 'success'}>{money(diff.total)}</strong></div>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn danger big" onClick={() => void close()}>{shift ? tx('Cerrar turno') : tx('Cerrar caja')}</button>
    </Modal>
  )
}

/** HU-512 · meta del mes del asesor que tiene la sesión (en línea; sin meta o sin red no se muestra). */
function MyGoal() {
  const { engine, operator, money } = usePos()
  const [goal, setGoal] = useState<PosGoalRow | null>(null)
  useEffect(() => {
    let alive = true
    const period = goalPeriodOf(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone)
    void engine.request(`/api/pos/goal?operator=${operator.id}&period=${period}`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive) setGoal((d?.goal as PosGoalRow | null) ?? null) }).catch(() => undefined)
    return () => { alive = false }
  }, [engine, operator.id])
  if (!goal || !goal.hasGoal || !(goal.target > 0)) return null
  const pct = Math.min(100, goal.progressPct)
  return (
    <div className="card col" aria-live="polite">
      <div className="row"><strong style={{ flex: 1 }}>{tx('Mi meta del mes')}</strong><span className="muted">{goal.progressPct}%</span></div>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={tx('Avance de la meta')} style={{ height: 10, borderRadius: 6, background: 'var(--line)' }}>
        <div style={{ width: `${pct}%`, height: 10, borderRadius: 6, background: 'var(--accent)' }} />
      </div>
      <p className="muted" style={{ margin: 0 }}>{tx('{v} de {m}', { v: money(goal.net), m: money(goal.target) })}{goal.achieved ? ' · ' + tx('¡Meta cumplida!') : ' · ' + tx('faltan {f}', { f: money(Math.max(0, goal.target - goal.net)) })}</p>
      {goal.earned > 0 && <p style={{ margin: 0 }}>{tx('Comisión estimada: {c}', { c: money(goal.earned) })}</p>}
    </div>
  )
}

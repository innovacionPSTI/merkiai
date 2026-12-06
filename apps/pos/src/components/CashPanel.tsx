'use client'
/**
 * E25 · HU-422 · Caja: apertura con base, entradas/salidas de efectivo,
 * apertura del cajón auditada y cierre con arqueo por medio de pago.
 */
import { useState } from 'react'
import { TENDER_METHODS, NON_CASH_TENDERS, expectedByMethod, cashDifference, roundMoney, type TenderMethod, type CashSessionSummary } from '@merkiai/database/pos'
import type { PosEngine } from '@/lib/client/engine'
import { uuid } from '@/lib/client/crypto'
import { Modal, num, usePos } from './ui'
import { applyUpdate } from '@/lib/client/pwa'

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
  const [closing, setClosing] = useState(false)

  const open = async () => {
    const amount = Math.max(0, num(float))
    const ref = uuid()
    await engine.enqueue('cash_open', { sessionRef: ref, operatorId: operator.id, openingFloat: amount })
    await engine.setSession({ ref, openedAt: new Date().toISOString(), operatorId: operator.id, openingFloat: amount })
    setFloat(''); sync(); bump(); notify('Caja abierta')
  }

  const drawer = async () => {
    const sup = operator.role === 'supervisor' ? operator : await supervisor('Abrir el cajón sin venta.')
    if (!sup) return
    await engine.enqueue('drawer_open', { operatorId: operator.id, supervisorId: sup.id, reason: 'Apertura manual' })
    const ok = await devices.drawer.open()
    sync(); notify(ok ? 'Cajón abierto' : 'No hay cajón conectado (quedó registrado).', ok ? 'ok' : 'error')
  }

  if (!engine.session) {
    return (
      <div className="center" style={{ minHeight: 'auto', width: '100%' }}>
        <div className="card narrow col">
          <h2 style={{ margin: 0 }}>Abrir caja</h2>
          <label className="field">Base de efectivo<input className="input" inputMode="decimal" placeholder={money(0)} value={float} onChange={(e) => setFloat(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void open() }} /></label>
          <button className="btn primary big" onClick={() => void open()}>Abrir caja</button>
        </div>
      </div>
    )
  }

  const sum = sessionSummary(engine, decimals)
  const expected = expectedByMethod(sum, decimals)
  return (
    <div className="scroll" style={{ padding: 14, width: '100%' }}>
      <div className="col" style={{ width: 'min(720px, 100%)' }}>
        <div className="card col">
          <div className="row"><strong style={{ flex: 1 }}>Caja abierta</strong><span className="muted">{new Date(engine.session.openedAt).toLocaleString('es-CO')}</span></div>
          <div className="totals" style={{ padding: 0, border: 0 }}>
            <div className="line"><span>Ventas ({sum.count})</span><strong>{money(sum.sales)}</strong></div>
            <div className="line"><span>Base</span><span>{money(sum.openingFloat)}</span></div>
            <div className="line"><span>Entradas / salidas</span><span>{money(sum.cashIn)} / −{money(sum.cashOut)}</span></div>
            <div className="line"><span>Efectivo esperado</span><strong>{money(expected.cash ?? 0)}</strong></div>
            {(Object.keys(sum.byMethod) as TenderMethod[]).map((m) => <div key={m} className="line"><span>{TENDER_METHODS[m]}</span><span>{money(sum.byMethod[m] ?? 0)}</span></div>)}
          </div>
        </div>
        <div className="row">
          <button className="btn big" style={{ flex: 1 }} onClick={() => setMove('in')}>Entrada de efectivo</button>
          <button className="btn big" style={{ flex: 1 }} onClick={() => setMove('out')}>Salida de efectivo</button>
        </div>
        <button className="btn" onClick={() => void drawer()}>Abrir cajón</button>
        <button className="btn danger big" onClick={() => setClosing(true)}>Cerrar caja (arqueo)</button>
        <h2 style={{ fontSize: 16, margin: '8px 0 0' }}>Movimientos</h2>
        <div className="list">
          {engine.movements.filter((m) => m.sessionRef === engine.session!.ref).map((m, i) => (
            <div key={i} className="row"><span style={{ flex: 1 }}>{m.reason} <span className="muted">· {new Date(m.at).toLocaleTimeString('es-CO')}</span></span><strong>{m.kind === 'out' ? '−' : '+'}{money(m.amount)}</strong></div>
          ))}
        </div>
      </div>
      {move && <MoveModal kind={move} onClose={() => setMove(null)} />}
      {closing && <CloseModal expected={expected} onClose={() => setClosing(false)} />}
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
    if (!(v > 0)) return setError('Monto inválido.')
    if (reason.trim().length < 3) return setError('Escribe el motivo.')
    let supervisorId: number | null = null
    if (kind === 'out' && operator.role !== 'supervisor') {
      const sup = await supervisor('Las salidas de efectivo requieren supervisor.')
      if (!sup) return setError('Salida no autorizada.')
      supervisorId = sup.id
    }
    const s = engine.session!
    await engine.enqueue('cash_movement', { sessionRef: s.ref, operatorId: operator.id, supervisorId, kind, amount: v, reason: reason.trim().slice(0, 200) })
    await engine.addMovement({ sessionRef: s.ref, kind, amount: v, reason: reason.trim().slice(0, 200), at: new Date().toISOString() })
    void devices.drawer.open()
    sync(); bump(); notify('Movimiento registrado'); onClose()
  }
  return (
    <Modal title={kind === 'in' ? 'Entrada de efectivo' : 'Salida de efectivo'} onClose={onClose}>
      <label className="field">Monto<input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label className="field">Motivo<input className="input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" onClick={() => void save()}>Registrar</button>
    </Modal>
  )
}

function CloseModal({ expected, onClose }: { expected: Partial<Record<TenderMethod, number>>; onClose: () => void }) {
  const { engine, operator, money, decimals, sync, notify, bump, devices } = usePos()
  const methods: TenderMethod[] = ['cash', ...(Object.keys(expected) as TenderMethod[]).filter((m) => m !== 'cash')]
  const [counted, setCounted] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const values = Object.fromEntries(methods.map((m) => [m, num(counted[m] ?? '')])) as Partial<Record<TenderMethod, number>>
  const diff = cashDifference(expected, values, decimals)
  const close = async () => {
    const s = engine.session!
    await engine.enqueue('cash_close', { sessionRef: s.ref, operatorId: operator.id, counted: values, ...(note.trim() ? { note: note.trim().slice(0, 300) } : {}) })
    const r = engine.replica!.config
    const lines = [r.storeName, r.locationName, 'CIERRE DE CAJA', `Cajero: ${operator.name}`, new Date().toLocaleString('es-CO'), '-'.repeat(devices.width),
      ...methods.map((m) => `${TENDER_METHODS[m]}: esperado ${money(expected[m] ?? 0)} / contado ${money(values[m] ?? 0)} / dif ${money(diff.byMethod[m] ?? 0)}`),
      '-'.repeat(devices.width), `Diferencia total: ${money(diff.total)}`, ...(note.trim() ? [`Nota: ${note.trim()}`] : [])]
    void devices.printer.print(lines)
    await engine.setSession(null)
    sync(); bump()
    // ADR-015 §2.11 · una versión nueva en espera se activa al cerrar caja (la cola queda guardada).
    setTimeout(() => { if (!engine.session) applyUpdate() }, 2500)
    notify(diff.total === 0 ? 'Caja cerrada y cuadrada' : `Caja cerrada con diferencia de ${money(diff.total)}`, diff.total === 0 ? 'ok' : 'error')
    onClose()
  }
  return (
    <Modal title="Cerrar caja" onClose={onClose}>
      <p className="muted" style={{ margin: 0 }}>Cuenta lo que hay en caja por cada medio de pago.</p>
      {methods.map((m) => (
        <div key={m} className="row">
          <label className="field" style={{ flex: 1 }}>{TENDER_METHODS[m]}<input className="input" inputMode="decimal" value={counted[m] ?? ''} onChange={(e) => setCounted({ ...counted, [m]: e.target.value })} /></label>
          {counted[m] !== undefined && counted[m] !== '' && <span className={diff.byMethod[m] ? 'error' : 'success'} style={{ minWidth: 140, textAlign: 'right' }}>esperado {money(expected[m] ?? 0)}<br />dif {money(diff.byMethod[m] ?? 0)}</span>}
        </div>
      ))}
      <label className="field">Nota (opcional)<input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <div className="line row"><strong style={{ flex: 1 }}>Diferencia total</strong><strong className={diff.total ? 'error' : 'success'}>{money(diff.total)}</strong></div>
      <button className="btn danger big" onClick={() => void close()}>Cerrar caja</button>
    </Modal>
  )
}

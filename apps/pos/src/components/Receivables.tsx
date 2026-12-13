'use client'
/**
 * E25 · HU-457 · Cartera en la caja: abonos a la cuenta de un cliente y
 * apartados con anticipo. Funcionan sin conexión (eventos idempotentes); el
 * dinero recibido entra al arqueo por su medio de pago.
 */
import { useState } from 'react'
import type { CashInMethod, PosCustomer, LayawayPayload, ReceivablePaymentPayload } from '@merkiai/database/pos'
import { Modal, num, usePos } from './ui'
import { tx, getLocale } from '@/lib/client/i18n'

const METHODS: Array<[CashInMethod, string]> = [['cash', tx('Efectivo')], ['card_terminal', tx('Datáfono')], ['transfer', tx('Transferencia')]]

export function MethodPicker({ value, onChange }: { value: CashInMethod; onChange: (m: CashInMethod) => void }) {
  return (
    <div className="row" role="radiogroup" aria-label={tx("Medio de pago")}>
      {METHODS.map(([m, l]) => <button key={m} role="radio" aria-checked={value === m} className={`btn ${value === m ? 'primary' : ''}`} onClick={() => onChange(m)}>{l}</button>)}
    </div>
  )
}

/** Comprobante simple (abono o apartado). */
function slip(title: string, lines: string[], ctx: ReturnType<typeof usePos>) {
  const cfg = ctx.engine.replica!.config
  const hr = '-'.repeat(ctx.devices.width)
  return [cfg.storeName, cfg.locationName, hr, title, new Date().toLocaleString(getLocale()), tx(`Cajero: ${ctx.operator.name}`), hr, ...lines]
}

export function PaymentModal({ customer, onClose, onDone }: { customer: PosCustomer; onClose: () => void; onDone: () => void }) {
  const ctx = usePos()
  const { engine, operator, keys, money, sync, notify, bump, devices } = ctx
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<CashInMethod>('cash')
  const [reference, setReference] = useState('')
  const [error, setError] = useState('')
  const debt = customer.debt ?? 0
  const save = async () => {
    const v = num(amount)
    if (!(v > 0)) return setError(tx("Monto inválido."))
    if (!engine.session) return setError(tx("Abre la caja para recibir abonos."))
    const p: ReceivablePaymentPayload = { customerId: customer.id.replace(/^local:/, ''), amount: v, method, reference: reference.trim() || null, sessionRef: engine.session.ref, operatorId: operator.id }
    await engine.enqueue('receivable_payment', p)
    await engine.addMovement({ sessionRef: p.sessionRef, kind: 'in', method, amount: v, reason: tx(`Abono · ${customer.name ?? 'cliente'}`), at: new Date().toISOString() })
    await engine.adjustCustomerDebt(keys, customer.id, -v)
    const after = Math.max(0, debt - v)
    void devices.printer.print(slip(tx('ABONO A CARTERA'), [tx(`Cliente: ${customer.name ?? ''}`), tx(`Abono: ${money(v)}`), tx(`Saldo anterior: ${money(debt)}`), tx(`Saldo: ${money(after)}`), ...(v > debt ? [tx(`Saldo a favor: ${money(v - debt)}`)] : [])], ctx), { openDrawer: method === 'cash' })
    if (method === 'cash') void devices.drawer.open()
    sync(); bump(); notify(tx(`Abono de ${money(v)} registrado`)); onDone()
  }
  return (
    <Modal title={tx(`Abono · ${customer.name ?? 'cliente'}`)} onClose={onClose}>
      <p style={{ margin: 0 }}>{tx("Deuda según la última sincronización:")} <strong>{money(debt)}</strong></p>
      <div className="row">
        <input className="input" style={{ flex: 1 }} inputMode="decimal" placeholder={money(debt)} aria-label={tx("Monto del abono")} value={amount} onChange={(e) => setAmount(e.target.value)} />
        {debt > 0 && <button className="btn" onClick={() => setAmount(String(debt))}>{tx("Total")}</button>}
      </div>
      <MethodPicker value={method} onChange={setMethod} />
      {method !== 'cash' && <input className="input" placeholder={tx("Referencia / aprobación (opcional)")} aria-label={tx("Referencia")} value={reference} onChange={(e) => setReference(e.target.value)} />}
      <p className="muted" style={{ margin: 0 }}>Se aplica a las deudas más antiguas; si sobra, queda como saldo a favor.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary big" onClick={() => void save()}>{tx("Registrar abono")}</button>
    </Modal>
  )
}

export function LayawayModal({ customer, lines, total, onClose, onDone }: { customer: PosCustomer; lines: LayawayPayload['lines']; total: number; onClose: () => void; onDone: () => void }) {
  const ctx = usePos()
  const { engine, operator, keys, money, sync, notify, bump, devices } = ctx
  const [advance, setAdvance] = useState('')
  const [method, setMethod] = useState<CashInMethod>('cash')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const save = async () => {
    const v = Math.max(0, num(advance))
    if (v > total) return setError(tx("El anticipo no puede superar el total."))
    if (!engine.session) return setError(tx("Abre la caja para apartar."))
    const p: LayawayPayload = { customerId: customer.id.replace(/^local:/, ''), lines, advance: v, method, sessionRef: engine.session.ref, operatorId: operator.id, note: note.trim() || null }
    await engine.enqueue('layaway', p)
    if (v > 0) await engine.addMovement({ sessionRef: p.sessionRef, kind: 'in', method, amount: v, reason: tx(`Anticipo apartado · ${customer.name ?? 'cliente'}`), at: new Date().toISOString() })
    await engine.adjustCustomerDebt(keys, customer.id, total - v)
    void devices.printer.print(slip(tx('APARTADO'), [tx(`Cliente: ${customer.name ?? ''}`), ...lines.map((l) => `${l.qty} x ${l.name}  ${money(l.qty * l.unitPrice)}`), tx(`Total: ${money(total)}`), tx(`Anticipo: ${money(v)}`), tx(`Saldo: ${money(total - v)}`), tx('Los productos se entregan al completar el pago.')], ctx), { openDrawer: v > 0 && method === 'cash' })
    if (v > 0 && method === 'cash') void devices.drawer.open()
    sync(); bump(); notify(tx("Apartado registrado")); onDone()
  }
  return (
    <Modal title={tx(`Apartar · ${customer.name ?? 'cliente'}`)} onClose={onClose}>
      <p style={{ margin: 0 }}>{tx("Total")} <strong>{money(total)}</strong>{tx(". Los productos quedan reservados y se entregan al completar el pago (abonos en Clientes).")}</p>
      <label className="field">{tx("Anticipo")}<input className="input" inputMode="decimal" placeholder={money(0)} value={advance} onChange={(e) => setAdvance(e.target.value)} /></label>
      <MethodPicker value={method} onChange={setMethod} />
      <label className="field">{tx("Nota (opcional)")}<input className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary big" onClick={() => void save()}>{tx("Registrar apartado")}</button>
    </Modal>
  )
}

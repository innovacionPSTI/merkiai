'use client'
/**
 * E25 · HU-421 / HU-480…484 · Venta: catálogo agrupado por producto con matriz de
 * tallas y colores, lector, carrito, descuentos con umbral de supervisor, cliente,
 * asesor, cobro mixto, cambio en un solo paso y recibo (normal o de regalo).
 * Todo funciona sin conexión: la venta se encola y se sincroniza después.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  TENDER_METHODS, CASHIER_TENDERS, thumbUrlFor, productInitials, computeSaleTotals, saleNeedsSupervisor, validateSalePayload, searchCatalog, receiptLines, giftReceiptLines,
  ticketNumber, splitEvenly, groupByProduct, variantMatrix, exchangeSettlement, creditCheck, applyModifierSelection, modifiersKey,
  computePosBenefits, loyaltyBase, posPointsEarned, pointsToCover, whatsappReceiptLink, customerDisplayCart, parseScaleBarcode, normalizePlu, weightQty, weightFromLabelPrice, parseScaleReading, qtyLabel, aisleSources, validateAisle, validateLineTrace, normalizeTraceCode, expiryStatus, duplicateSerials, qrSvg, qrTenderReference, terminalTenderReference,
  type PosBenefits, type PosCoupon, type PosCatalogItem, type PosCustomer, type PosSaleLine, type SalePayload, type SaleTender, type TenderMethod, type PosOperator, type ExchangePayload, type PosModifierGroup, type WeightUnit, type AisleOrder, type LineTrace,
} from '@merkiai/database/pos'
import { PosEngine, type LocalSale } from '@/lib/client/engine'
import { uuid } from '@/lib/client/crypto'
import { listenKeyboardScanner } from '@/lib/client/peripherals'
import { Modal, num, usePos, type PosCtx, type ExchangeDraft } from './ui'
import { Icon } from './icon'
import { CustomerPicker, CustomerHistoryPanel } from './Customers'
import { CameraScan } from './CameraScan'
import { LayawayModal } from './Receivables'
import { tx, getLocale } from '@/lib/client/i18n'
import { publishDisplay, showQrOnDisplay, restoreDisplay } from '@/lib/client/customer-display'

export type CartLine = PosSaleLine & { stock: number | null; allowBackorder: boolean; byWeight?: WeightUnit | null }
export interface Printable {
  receipt: string[]; gift: string[]
  /** HU-507 · datos para enviar el recibo digital (correo / WhatsApp). */
  meta?: { ticket: string; customerName: string | null; email: string | null; phone: string | null }
}

export type Modifiers = Array<{ id?: number; name: string; priceDelta: number }>
export const lineFromItem = (i: PosCatalogItem, modifiers?: Modifiers, qty = 1): CartLine => ({ variantId: i.variantId, name: i.name, variantLabel: i.variantLabel, qty, unitPrice: i.price, listPrice: i.price, stock: i.stock, allowBackorder: i.allowBackorder, ...(i.byWeight ? { byWeight: i.byWeight } : {}), ...(modifiers?.length ? { modifiers } : {}) })

/** Agrega una unidad; une con una línea igual (misma variante, precio y modificadores, sin nota). */
export function addToCart(lines: CartLine[], item: PosCatalogItem, modifiers?: Modifiers, weight?: number, trace?: LineTrace & { qty?: number }): CartLine[] {
  // HU-511 · lo que lleva serial o lote va en su propia línea con lo capturado.
  if (trace) {
    const qty = trace.serials?.length ? trace.serials.length : Math.max(1, Math.round(trace.qty ?? 1))
    const { qty: _q, ...t } = trace
    return [...lines, { ...lineFromItem(item, modifiers, qty), trace: t }]
  }
  // HU-510 · cada pesada es una línea aparte con su peso como cantidad.
  if (item.byWeight) { const q = weightQty(weight ?? 0); return q ? [...lines, lineFromItem(item, modifiers, q)] : lines }
  const key = modifiersKey(modifiers)
  const idx = lines.findIndex((l) => l.variantId === item.variantId && l.unitPrice === item.price && !l.note && modifiersKey(l.modifiers) === key)
  if (idx >= 0) return lines.map((l, i) => (i === idx ? { ...l, qty: l.qty + 1 } : l))
  return [...lines, lineFromItem(item, modifiers)]
}

const modsLabel = (m?: Modifiers) => (m?.length ? ` (${m.map((x) => x.name).join(', ')})` : '')
const modsDelta = (m?: Modifiers) => (m ?? []).reduce((n, x) => n + x.priceDelta, 0)

/** HU-511 · serial o lote en el recibo (garantía). */
const traceLabel = (t?: LineTrace | null) => (t?.serials?.length ? ` · S/N ${t.serials.join(', ')}` : t?.lot ? ` · ${tx('Lote')} ${t.lot}${t.expiresOn ? ` (${tx('vence')} ${t.expiresOn})` : ''}` : '')
const labelOf = (l: { name: string; variantLabel?: string }) => (l.variantLabel ? `${l.name} ${l.variantLabel}` : l.name)

/** HU-499 · promociones vigentes (+ cupón) sobre el carrito; corre en la caja, sin conexión. */
export function useBenefits(lines: CartLine[], coupon: PosCoupon | null = null): PosBenefits {
  const { engine, decimals } = usePos()
  const catalog = engine.replica?.catalog
  const promotions = engine.replica?.config.promotions
  const byVariant = useMemo(() => new Map((catalog ?? []).map((c) => [c.variantId, c])), [catalog])
  return useMemo(() => computePosBenefits(lines, (id) => byVariant.get(id), promotions ?? [], coupon, decimals), [lines, byVariant, promotions, coupon, decimals])
}

/** Etiquetas del desglose de beneficios (recibo y carrito). */
export const benefitLabels = (b: Pick<PosBenefits, 'promotions' | 'coupon'>) => [
  ...b.promotions.map((p) => ({ label: p.name, amount: p.amount })),
  ...(b.coupon ? [{ label: tx('Cupón {c}', { c: b.coupon.code }), amount: b.coupon.amount }] : []),
]

interface FinalizeInput {
  /** `discount` es solo el descuento manual; `benefits` trae promociones y cupón (HU-499). */
  benefits?: PosBenefits
  lines: CartLine[]; discount: number; tip: number; tenders: SaleTender[]; customer: PosCustomer | null; tableLabel?: string | null
  /** HU-480 · cambio: crédito del tiquete original y qué hacer con el saldo que sobre. */
  exchange?: { draft: ExchangeDraft; leftoverMethod: 'cash' | 'card_terminal' | 'store_credit' | null }
  /** HU-503 · pedido a otra sede. */
  aisle?: AisleOrder | null
}

/** Registra la venta (o el cambio): valida, autoriza, numera, encola, imprime. */
export async function finalizeSale(ctx: PosCtx, input: FinalizeInput): Promise<{ ok: true; sale: LocalSale; print: Printable } | { ok: false; message: string }> {
  const { engine, operator } = ctx
  const replica = engine.replica!
  if (!engine.session) return { ok: false, message: tx('Abre la caja antes de vender.') }
  const lines: PosSaleLine[] = input.lines.map((l) => ({
    variantId: l.variantId, name: l.byWeight ? `${l.name} (${l.byWeight})` : l.name, qty: l.qty, unitPrice: l.unitPrice, listPrice: l.listPrice,
    ...(l.variantLabel ? { variantLabel: l.variantLabel } : {}), ...(l.modifiers?.length ? { modifiers: l.modifiers } : {}), ...(l.note ? { note: l.note } : {}),
    ...(l.trace ? { trace: l.trace } : {}),
  }))
  // HU-511 · un mismo serial no puede salir dos veces en la venta.
  const dupSerials = duplicateSerials(lines)
  if (dupSerials.length) return { ok: false, message: tx('Serial repetido: {s}', { s: dupSerials.join(', ') }) }
  const auto = input.benefits?.total ?? 0
  const discount = input.discount + auto
  const gross = computeSaleTotals(lines, discount, input.tip, [], ctx.decimals)
  const settle = input.exchange ? exchangeSettlement(input.exchange.draft.credit, gross.total, ctx.decimals) : null
  const tenders: SaleTender[] = [...input.tenders.filter((t) => t.amount > 0), ...(settle && settle.applied > 0 ? [{ method: 'exchange_credit' as TenderMethod, amount: settle.applied }] : [])]
  const draft: SalePayload = {
    ticket: ticketNumber(engine.device!.prefix, 1), sessionRef: engine.session.ref, operatorId: operator.id, lines,
    discount, tip: input.tip, tenders,
    ...(input.benefits?.promotions.length ? { promotions: input.benefits.promotions } : {}), ...(input.benefits?.coupon ? { coupon: input.benefits.coupon } : {}),
    customerId: PosEngine.customerRef(input.customer?.id ?? input.exchange?.draft.customerId),
    tableLabel: input.tableLabel ?? null, catalogVersion: replica.catalogVersion, salespersonId: ctx.salesperson?.id ?? null,
  }
  const invalid = validateSalePayload(draft, ctx.decimals)
  if (invalid) return { ok: false, message: tx('No se puede registrar: {r}.', { r: tx(invalid) }) }
  // HU-522 · la tienda exige asesor: no se cobra sin elegirlo (con un solo usuario en la sede, es él).
  if (replica.config.requireSalesperson && !ctx.salesperson && (replica.operators ?? []).length > 1) return { ok: false, message: tx('Elige el asesor que atendió esta venta.') }
  const reasons = saleNeedsSupervisor(draft, replica.config.maxDiscountPct)
  // HU-457 · parte a crédito: requiere cliente; si supera el cupo, pide supervisor.
  const creditPart = tenders.filter((t) => t.method === 'credit').reduce((n, t) => n + t.amount, 0)
  if (creditPart > 0) {
    if (!input.customer) return { ok: false, message: tx('Elige el cliente para vender a crédito.') }
    if (!creditCheck(input.customer.debt ?? 0, creditPart, input.customer.creditLimit).ok) reasons.push('credit_limit')
  }
  const moneyOut = !!settle && settle.leftover > 0 && input.exchange?.leftoverMethod !== 'store_credit'
  if (moneyOut) reasons.push('refund')
  let supervisor: PosOperator | null = null
  if (reasons.length && operator.role !== 'supervisor') {
    const why = reasons.includes('credit_limit') ? tx(`La venta a crédito supera el cupo de ${input.customer?.name ?? 'el cliente'}.`) : reasons.includes('refund') ? tx(`Devolver ${ctx.money(settle!.leftover)} al cliente en el cambio.`) : reasons.includes('discount') ? tx(`El descuento supera el ${replica.config.maxDiscountPct}% permitido.`) : tx('Hay precios por debajo del precio de lista.')
    supervisor = await ctx.supervisor(why)
    if (!supervisor) return { ok: false, message: tx('Operación no autorizada.') }
  }
  if (input.aisle) {
    const bad = validateAisle(input.aisle, { deviceLocationId: replica.config.locationId, hasCustomer: !!input.customer, hasCredit: creditPart > 0 })
    if (bad) return { ok: false, message: tx('No se puede registrar: {r}.', { r: tx(bad) }) }
  }
  const payload: SalePayload = { ...draft, ticket: await engine.nextTicket(), supervisorId: supervisor?.id ?? (reasons.length ? operator.id : null), ...(input.aisle ? { aisle: input.aisle } : {}) }
  const totals = computeSaleTotals(lines, payload.discount, payload.tip, payload.tenders, ctx.decimals)
  const eventId = uuid()
  let occurredAt: string
  if (input.exchange && settle) {
    const x = input.exchange.draft
    const ev = await engine.enqueue<ExchangePayload>('exchange', {
      sale: payload, originalRef: x.originalRef, originalTicket: x.originalTicket, returnLines: x.lines.map((l) => ({ variantId: l.variantId, qty: l.qty })),
      credit: x.credit, leftover: settle.leftover, leftoverMethod: settle.leftover > 0 ? input.exchange.leftoverMethod ?? 'cash' : null, reason: x.reason,
    }, eventId)
    occurredAt = ev.occurredAt
    if (x.local) await engine.markReturned(x.originalRef, settle.applied + settle.leftover)
    if (settle.leftover > 0 && (input.exchange.leftoverMethod ?? 'cash') === 'cash') await engine.addMovement({ sessionRef: payload.sessionRef, kind: 'out', amount: settle.leftover, reason: tx(`Cambio ${x.originalTicket}`), at: occurredAt })
  } else {
    occurredAt = (await engine.enqueue('sale', payload, eventId)).occurredAt
  }
  const sale: LocalSale = {
    eventId, ticket: payload.ticket, sessionRef: payload.sessionRef, at: occurredAt, total: totals.total, change: totals.change, tip: totals.tip,
    lines: lines.map((l) => ({ variantId: l.variantId, name: labelOf(l) + modsLabel(l.modifiers) + traceLabel(l.trace), qty: l.qty, price: l.unitPrice + modsDelta(l.modifiers) })),
    tenders: payload.tenders.map((t) => ({ method: t.method, amount: t.amount })), customerId: payload.customerId, returned: 0, salesperson: ctx.salesperson?.name ?? null,
    ...(input.benefits && input.benefits.total > 0 ? { benefits: benefitLabels(input.benefits) } : {}),
    // HU-500 · puntos estimados (el servidor los registra al sincronizar con la misma regla).
    ...(input.customer && replica.config.loyalty ? { points: posPointsEarned(loyaltyBase(totals.total, totals.tip, payload.tenders), replica.config.loyalty) } : {}),
  }
  await engine.addHistory(sale)
  if (creditPart > 0 && input.customer) await engine.adjustCustomerDebt(ctx.keys, input.customer.id, creditPart)
  const print = printableFor(ctx, sale, input.customer?.name ?? null)
  print.meta = { ticket: sale.ticket, customerName: input.customer?.name ?? null, email: input.customer?.email ?? null, phone: input.customer?.phone ?? null }
  if (input.aisle) print.receipt.push(input.aisle.method === 'pickup' ? tx('Pedido a otra sede · retiro en esta tienda cuando llegue') : tx('Pedido a otra sede · envío a domicilio'))
  if (settle && settle.leftover > 0) print.receipt.push(tx(`Saldo a favor (${input.exchange!.leftoverMethod === 'store_credit' ? 'saldo en la tienda' : input.exchange!.leftoverMethod === 'card_terminal' ? 'datáfono' : 'efectivo'}): ${ctx.money(settle.leftover)}`))
  if (input.exchange) print.receipt.push(tx(`Cambio del tiquete ${input.exchange.draft.originalTicket}`))
  const cashOut = payload.tenders.some((t) => t.method === 'cash') || (!!settle && settle.leftover > 0 && input.exchange?.leftoverMethod === 'cash')
  void ctx.devices.printer.print(print.receipt, { openDrawer: cashOut })
  if (cashOut) void ctx.devices.drawer.open()
  if (input.exchange) ctx.setExchange(null)
  ctx.sync()
  return { ok: true, sale, print }
}

/** Recibo normal y de regalo de una venta guardada en la caja. */
export function printableFor(ctx: PosCtx, sale: LocalSale, customer: string | null): Printable {
  const cfg = ctx.engine.replica!.config
  const date = new Date(sale.at).toLocaleString(getLocale())
  const totals = computeSaleTotals(sale.lines.map((l) => ({ qty: l.qty, unitPrice: l.price })), Math.max(0, sale.lines.reduce((n, l) => n + l.qty * l.price, 0) + (sale.tip ?? 0) - sale.total), sale.tip ?? 0, sale.tenders as SaleTender[], ctx.decimals)
  return {
    receipt: receiptLines({
      storeName: cfg.storeName, t: tx, header: cfg.receiptHeader ?? null, locationName: cfg.locationName, ticket: sale.ticket, date, operator: ctx.operator.name, salesperson: sale.salesperson ?? null, customer,
      lines: sale.lines.map((l) => ({ name: l.name, qty: l.qty, amount: l.qty * l.price })), totals, tenders: sale.tenders as SaleTender[], footer: cfg.receiptFooter, money: ctx.money,
      benefits: sale.benefits, pointsEarned: sale.points,
      fiscalNote: tx('Documento equivalente POS. Si necesitas factura electrónica, solicítala con este tiquete.'),
    }, ctx.devices.width),
    gift: giftReceiptLines({ t: tx, storeName: cfg.storeName, locationName: cfg.locationName, ticket: sale.ticket, date, lines: sale.lines, footer: cfg.receiptFooter }, ctx.devices.width),
  }
}

export function PayModal({ total, allowTip, title, credit, customer, onClose, onPay }: { total: number; allowTip?: boolean; title?: string; credit?: { available: number | null } | null; customer?: PosCustomer | null; onClose: () => void; onPay: (tenders: SaleTender[], tip: number) => Promise<string | null> }) {
  const { money, decimals, engine, operator, notify, sync, devices } = usePos()
  // HU-505 / HU-506 · QR del comercio y datáfono integrado.
  const qr = engine.replica?.config.qrPayment
  const [qrOpen, setQrOpen] = useState<number | null>(null)
  const [terminalBusy, setTerminalBusy] = useState<AbortController | null>(null)
  const [redeemed, setRedeemed] = useState<Array<{ key: string; giftCardId: number | null; gift: number; credit: number }>>([])
  const [tip, setTip] = useState(0)
  const [tenders, setTenders] = useState<SaleTender[]>([])
  const [method, setMethod] = useState<TenderMethod>('cash')
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  const [split, setSplit] = useState(1)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const t = computeSaleTotals([{ qty: 1, unitPrice: total }], 0, tip, tenders, decimals)
  const parts = split > 1 ? splitEvenly(t.total, split, decimals) : null
  const add = (value?: number) => {
    const v = value ?? (num(amount) || t.due)
    if (!(v > 0)) return
    setTenders([...tenders, { method, amount: v, ...(reference.trim() ? { reference: reference.trim().slice(0, 60) } : {}) }])
    setAmount(''); setReference(''); setError('')
  }
  const pay = async () => {
    setBusy(true); setError('')
    const msg = await onPay(tenders, tip)
    setBusy(false)
    if (msg) setError(msg)
  }
  // HU-485 · anula canjes cuya venta no se completa (evento idempotente; funciona sin conexión).
  const voidRedemption = async (key: string) => {
    const r = redeemed.find((x) => x.key === key)
    if (!r) return
    await engine.enqueue('value_void', { key, giftCardId: r.giftCardId, giftAmount: r.gift, customerId: PosEngine.customerRef(customer?.id), creditAmount: r.credit, operatorId: operator.id })
    setRedeemed((all) => all.filter((x) => x.key !== key))
    sync()
  }
  const cancel = () => { void Promise.all(redeemed.map((r) => voidRedemption(r.key))).finally(onClose) }
  const removeTender = (i: number) => {
    const x = tenders[i]
    if ((x.method === 'gift_card' || x.method === 'store_credit') && x.reference) void voidRedemption(x.reference)
    setTenders(tenders.filter((_, j) => j !== i))
  }
  const onRedeemed = (r: { key: string; giftCardId: number | null; gift: number; credit: number }) => {
    setRedeemed((all) => [...all, r])
    setTenders((all) => [...all, ...(r.gift > 0 ? [{ method: 'gift_card' as TenderMethod, amount: r.gift, reference: r.key }] : []), ...(r.credit > 0 ? [{ method: 'store_credit' as TenderMethod, amount: r.credit, reference: r.key }] : [])])
    notify(tx(`Aplicado ${money(r.gift + r.credit)}`))
  }
  const quick = [t.due, ...[10000, 20000, 50000, 100000].filter((q) => q > t.due)].slice(0, 4)
  const target = () => (parts ? parts[tenders.length] ?? t.due : Math.min(num(amount) || t.due, t.due))
  const chargeTerminal = async () => {
    const value = target()
    if (!(value > 0)) return
    const ctrl = new AbortController()
    setTerminalBusy(ctrl); setError('')
    const reference = uuid()
    const r = await devices.terminal.charge({ amount: value, currency: engine.replica?.config.currency ?? 'COP', reference }, { signal: ctrl.signal })
    setTerminalBusy(null)
    if (r.status === 'approved') {
      setTenders((all) => [...all, { method: 'card_terminal', amount: value, reference: terminalTenderReference(r) }])
      setAmount(''); notify(tx('Aprobado {a}', { a: r.authCode }))
    } else {
      if (ctrl.signal.aborted) void devices.terminal.cancel(reference)
      setError(r.status === 'declined' || r.status === 'error' ? tx(r.message) : tx('El datáfono no respondió.'))
    }
  }
  return (
    <Modal title={title ?? tx(`Cobrar ${money(t.total)}`)} onClose={cancel}>
      {allowTip && (
        <div className="row">
          <span className="muted">{tx("Propina")}</span>
          {(engine.replica?.config.tipPercents ?? [0, 5, 10]).map((pc) => <button key={pc} className="btn" aria-pressed={tip === Math.round(total * pc / 100)} onClick={() => setTip(Math.round(total * pc / 100))}>{pc ? `${pc}%` : tx('Sin')}</button>)}
          <input className="input" style={{ width: 120 }} inputMode="decimal" aria-label={tx("Propina")} value={tip || ''} onChange={(e) => setTip(num(e.target.value))} />
        </div>
      )}
      {allowTip && (
        <div className="row">
          <span className="muted">{tx("Dividir cuenta")}</span>
          <button className="btn" onClick={() => setSplit(Math.max(1, split - 1))} aria-label={tx("Menos partes")}>−</button>
          <strong>{split}</strong>
          <button className="btn" onClick={() => setSplit(Math.min(20, split + 1))} aria-label={tx("Más partes")}>+</button>
          {parts && <span className="muted">{parts.map(money).join(' · ')}</span>}
        </div>
      )}
      <div className="row" role="radiogroup" aria-label={tx("Medio de pago")}>
        {[...CASHIER_TENDERS, ...(credit ? ['credit' as TenderMethod] : [])].map((m) => <button key={m} role="radio" aria-checked={method === m} className={`btn ${method === m ? 'primary' : ''}`} onClick={() => setMethod(m)}>{tx(TENDER_METHODS[m])}</button>)}
      </div>
      {method === 'credit' && credit && <p className="muted" style={{ margin: 0 }}>{tx('Queda en la cartera del cliente.')}{credit.available != null ? ' ' + tx(`Cupo disponible: ${money(credit.available)} (si lo supera, pide supervisor).`) : ''}</p>}
      <div className="row">
        <input className="input" style={{ flex: 1 }} inputMode="decimal" placeholder={money(parts ? parts[tenders.length] ?? t.due : t.due)} aria-label={tx("Monto recibido")} value={amount} onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
        <button className="btn" onClick={() => add(parts ? parts[tenders.length] ?? t.due : undefined)}>{tx("Agregar")}</button>
      </div>
      {method === 'card_terminal' && devices.terminal.available && t.due > 0 && (
        terminalBusy
          ? <div className="row" role="status"><span style={{ flex: 1 }}>{tx('Esperando el datáfono…')}</span><button className="btn" onClick={() => terminalBusy.abort()}>{tx('Cancelar')}</button></div>
          : <button className="btn primary" onClick={() => void chargeTerminal()}>{tx('Cobrar {m} en el datáfono', { m: money(target()) })}</button>
      )}
      {qr?.enabled && t.due > 0 && <button className="btn" onClick={() => setQrOpen(target())}>{tx('Cobrar {m} con QR {l}', { m: money(target()), l: qr.label })}</button>}
      {qrOpen != null && qr && (
        <QrPayModal amount={qrOpen} label={qr.label} payload={qr.payload} instructions={qr.instructions} onClose={() => { setQrOpen(null); restoreDisplay() }}
          onPaid={(ref) => { setTenders((all) => [...all, { method: 'transfer', amount: qrOpen, reference: ref }]); setQrOpen(null); restoreDisplay(); setAmount('') }} />
      )}
      {method !== 'cash' && <input className="input" placeholder={tx("Referencia / aprobación (opcional)")} aria-label={tx("Referencia")} value={reference} onChange={(e) => setReference(e.target.value)} />}
      {method === 'cash' && t.due > 0 && <div className="row">{quick.map((q) => <button key={q} className="btn" onClick={() => add(q)}>{money(q)}</button>)}</div>}
      {tenders.length > 0 && (
        <div className="list">
          {tenders.map((x, i) => (
            <div key={i} className="row"><span style={{ flex: 1 }}>{tx(TENDER_METHODS[x.method])}{x.reference && x.method !== 'gift_card' && x.method !== 'store_credit' ? ` · ${x.reference}` : ''}</span><strong>{money(x.amount)}</strong><button className="btn" aria-label={tx("Quitar pago")} onClick={() => removeTender(i)}>✕</button></div>
          ))}
        </div>
      )}
      {t.due > 0 && <StoreValuePanel due={t.due} customer={customer ?? null} onRedeemed={onRedeemed} />}
      <div className="totals" style={{ padding: 0, border: 0 }}>
        <div className="line"><span>{tx("Pagado")}</span><strong>{money(t.paid)}</strong></div>
        {t.due > 0 && <div className="line"><span>{tx("Falta")}</span><strong className="error">{money(t.due)}</strong></div>}
        {t.change > 0 && <div className="line grand"><span>{tx("Cambio")}</span><span className="success">{money(t.change)}</span></div>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary big block" disabled={busy || t.due > 0 || !tenders.length} onClick={pay}>{tx("Registrar venta")}</button>
    </Modal>
  )
}

/** HU-485 · Saldo a favor del cliente y tarjeta de regalo (consulta y canje en línea). */
function StoreValuePanel({ due, customer, onRedeemed }: { due: number; customer: PosCustomer | null; onRedeemed: (r: { key: string; giftCardId: number | null; gift: number; credit: number }) => void }) {
  const { engine, money } = usePos()
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const [info, setInfo] = useState<{ storeCredit: number | null; giftCard: { id: number; balance: number; redeemable: boolean; reason: string | null } | null; points?: { balance: number; pointValue: number; minRedeemPoints: number } | null } | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const cur = engine.replica?.config.currency ?? ''
  const lookup = async () => {
    setBusy(true); setMsg('')
    try {
      const q = new URLSearchParams({ currency: cur, ...(customer ? { customer: PosEngine.customerRef(customer.id)! } : {}), ...(code.trim() ? { code: code.trim() } : {}) })
      const r = await engine.request(`/api/pos/value?${q}`)
      const d = await r.json()
      if (!r.ok) setMsg(d.error?.message ?? tx('No se pudo consultar.'))
      else { setInfo(d); if (code.trim() && !d.giftCard) setMsg(tx("Tarjeta no encontrada.")) }
    } catch { setMsg(tx("Sin conexión: el saldo y las tarjetas solo se usan en línea.")) }
    setBusy(false)
  }
  const redeem = async (kind: 'gift' | 'credit') => {
    const available = kind === 'gift' ? info?.giftCard?.balance ?? 0 : info?.storeCredit ?? 0
    const amount = Math.min(available, due)
    if (!(amount > 0)) return
    setBusy(true); setMsg('')
    const key = uuid()
    try {
      const r = await engine.request('/api/pos/value/redeem', { method: 'POST', body: JSON.stringify({ key, customerId: kind === 'credit' ? PosEngine.customerRef(customer?.id) : null, giftCardId: kind === 'gift' ? info?.giftCard?.id : null, giftAmount: kind === 'gift' ? amount : 0, creditAmount: kind === 'credit' ? amount : 0 }) })
      const d = await r.json()
      if (!r.ok) setMsg(d.error?.message ?? tx('No se pudo aplicar.'))
      else {
        const gift = Number(d.giftCardApplied ?? 0), credit = Number(d.storeCreditApplied ?? 0)
        if (gift + credit > 0) onRedeemed({ key, giftCardId: kind === 'gift' ? info?.giftCard?.id ?? null : null, gift, credit })
        else setMsg(tx("No había saldo disponible."))
        setInfo(null)
      }
    } catch { setMsg(tx("Sin conexión: no se aplicó nada.")) }
    setBusy(false)
  }
  // HU-500 · puntos → saldo a favor aplicado a esta venta (en línea, idempotente por clave).
  const redeemPoints = async () => {
    const pts = info?.points
    if (!pts || !customer) return
    const points = pointsToCover(due, pts.balance, { spendPerPoint: 1, pointValue: pts.pointValue, minRedeemPoints: pts.minRedeemPoints })
    if (!(points > 0)) return
    setBusy(true); setMsg('')
    const key = uuid()
    try {
      const r = await engine.request('/api/pos/value/points', { method: 'POST', body: JSON.stringify({ key, customerId: PosEngine.customerRef(customer.id), points, due }) })
      const d = await r.json()
      if (!r.ok) setMsg(d.error?.message ?? tx('No se pudo canjear los puntos.'))
      else {
        const credit = Number(d.storeCreditApplied ?? 0)
        if (credit > 0) onRedeemed({ key, giftCardId: null, gift: 0, credit })
        setInfo(null)
      }
    } catch { setMsg(tx("Sin conexión: no se aplicó nada.")) }
    setBusy(false)
  }
  if (!open) return <button className="btn" onClick={() => setOpen(true)}>{engine.replica?.config.loyalty ? tx("Saldo a favor, puntos o tarjeta de regalo") : tx("Saldo a favor o tarjeta de regalo")}</button>
  return (
    <div className="card col" style={{ padding: 10 }}>
      <div className="row">
        <input className="input" style={{ flex: 1 }} placeholder={tx("Código de tarjeta de regalo (opcional)")} aria-label={tx("Código de tarjeta de regalo")} autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
        <button className="btn" disabled={busy || (!customer && !code.trim())} onClick={() => void lookup()}>{tx("Consultar")}</button>
      </div>
      {!customer && <p className="muted" style={{ margin: 0 }}>{tx("Para usar saldo a favor, elige primero el cliente de la venta.")}</p>}
      {info?.storeCredit != null && (
        <div className="row"><span style={{ flex: 1 }}>{tx("Saldo a favor:")} <strong>{money(info.storeCredit)}</strong></span><button className="btn primary" disabled={busy || !(info.storeCredit > 0)} onClick={() => void redeem('credit')}>{tx('Usar {m}', { m: money(Math.min(info.storeCredit, due)) })}</button></div>
      )}
      {info?.points && (() => {
        const p = info.points
        const pts = pointsToCover(due, p.balance, { spendPerPoint: 1, pointValue: p.pointValue, minRedeemPoints: p.minRedeemPoints })
        return (
          <div className="row">
            <span style={{ flex: 1 }}>{tx("Puntos:")} <strong>{p.balance}</strong> <span className="muted">({money(p.balance * p.pointValue)})</span>{pts === 0 && <span className="muted"> · {tx('mínimo {n} para canjear', { n: p.minRedeemPoints })}</span>}</span>
            <button className="btn primary" disabled={busy || pts === 0} onClick={() => void redeemPoints()}>{tx('Canjear {n} puntos', { n: pts })}</button>
          </div>
        )
      })()}
      {info?.giftCard && (
        <div className="row"><span style={{ flex: 1 }}>{tx("Tarjeta:")} <strong>{money(info.giftCard.balance)}</strong>{!info.giftCard.redeemable && <span className="error"> · {tx(info.giftCard.reason ?? '')}</span>}</span><button className="btn primary" disabled={busy || !info.giftCard.redeemable} onClick={() => void redeem('gift')}>{tx('Usar {m}', { m: money(Math.min(info.giftCard.balance, due)) })}</button></div>
      )}
      {msg && <p className="error" role="alert" style={{ margin: 0 }}>{msg}</p>}
    </div>
  )
}

/**
 * HU-507 · recibo digital: por correo (lo envía el servidor con la plantilla de
 * la tienda) o por WhatsApp (abre WhatsApp con el recibo; no requiere conexión
 * a ningún proveedor). Funciona con o sin cliente asignado.
 */
function DigitalReceipt({ print, meta }: { print: Printable; meta: NonNullable<Printable['meta']> }) {
  const { engine } = usePos()
  const [email, setEmail] = useState(meta.email ?? '')
  const [phone, setPhone] = useState(meta.phone ?? '')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const cc = engine.replica?.config.currency === 'COP' ? '57' : ''
  const send = async () => {
    setBusy(true); setMsg(null)
    try {
      const r = await engine.request('/api/pos/receipt/email', { method: 'POST', body: JSON.stringify({ to: email.trim(), ticket: meta.ticket, customerName: meta.customerName, receipt: print.receipt, locale: getLocale() }) })
      const d = await r.json().catch(() => ({}))
      setMsg(r.ok ? { ok: true, text: tx('Recibo enviado a {e}', { e: email.trim() }) } : { ok: false, text: d.error?.message ?? tx('No se pudo enviar el correo.') })
    } catch { setMsg({ ok: false, text: tx('Sin conexión: el correo se envía solo en línea.') }) }
    setBusy(false)
  }
  const wa = phone.trim() ? whatsappReceiptLink(phone, '```\n' + print.receipt.join('\n') + '\n```', cc) : null
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row">
        <input className="input" style={{ flex: 1 }} type="email" inputMode="email" placeholder={tx('Correo del cliente')} aria-label={tx('Correo para el recibo')} value={email} onChange={(e) => setEmail(e.target.value)} />
        <button className="btn" disabled={busy || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())} onClick={() => void send()}>{tx('Enviar por correo')}</button>
      </div>
      <div className="row">
        <input className="input" style={{ flex: 1 }} type="tel" inputMode="tel" placeholder={tx('Celular (WhatsApp)')} aria-label={tx('Celular para el recibo')} value={phone} onChange={(e) => setPhone(e.target.value)} />
        {wa ? <a className="btn" href={wa} target="_blank" rel="noopener noreferrer">{tx('Enviar por WhatsApp')}</a> : <button className="btn" disabled>{tx('Enviar por WhatsApp')}</button>}
      </div>
      {msg && <p className={msg.ok ? 'success' : 'error'} role="status" style={{ margin: 0 }}>{msg.text}</p>}
    </div>
  )
}

/** HU-499 · cupón: se valida en línea y la caja recalcula su monto si cambia el carrito. */
function CouponRow({ coupon, applied, belowMin, subtotal, onChange }: { coupon: PosCoupon | null; applied: number; belowMin: boolean; subtotal: number; onChange: (c: PosCoupon | null) => void }) {
  const { engine, money } = usePos()
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const check = async () => {
    if (!code.trim()) return
    setBusy(true); setMsg('')
    try {
      const q = new URLSearchParams({ code: code.trim(), subtotal: String(subtotal), currency: engine.replica?.config.currency ?? '' })
      const r = await engine.request(`/api/pos/coupon?${q}`)
      const d = await r.json()
      if (!r.ok) setMsg(d.error?.message ?? tx('No se pudo validar el cupón.'))
      else if (!d.ok) setMsg(tx(d.reason ?? 'Cupón no válido.'))
      else { onChange(d.coupon as PosCoupon); setOpen(false); setCode('') }
    } catch { setMsg(tx('Sin conexión: el cupón solo se valida en línea.')) }
    setBusy(false)
  }
  if (coupon) {
    return (
      <div className="line">
        <span>{tx('Cupón {c}', { c: coupon.code })}{belowMin ? <span className="error"> · {tx('mínimo {m}', { m: money(coupon.minOrderAmount) })}</span> : null}</span>
        <span className="row" style={{ gap: 6 }}>−{money(applied)}<button className="btn" aria-label={tx('Quitar cupón')} onClick={() => onChange(null)}>✕</button></span>
      </div>
    )
  }
  if (!open) return <button className="btn" onClick={() => setOpen(true)} disabled={!(subtotal > 0)}>{tx('Cupón')}</button>
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row">
        <input className="input" style={{ flex: 1 }} placeholder={tx('Código del cupón')} aria-label={tx('Código del cupón')} autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void check() }} />
        <button className="btn" disabled={busy || !code.trim()} onClick={() => void check()}>{tx('Validar')}</button>
        <button className="btn" aria-label={tx('Cerrar')} onClick={() => { setOpen(false); setMsg('') }}>✕</button>
      </div>
      {msg && <p className="error" role="alert" style={{ margin: 0 }}>{msg}</p>}
    </div>
  )
}

export function ReceiptModal({ print, onClose }: { print: Printable; onClose: () => void }) {
  const { devices } = usePos()
  return (
    <Modal title={tx("Venta registrada")} onClose={onClose}>
      <pre className="receipt">{print.receipt.join('\n')}</pre>
      {print.meta && <DigitalReceipt print={print} meta={print.meta} />}
      <div className="row">
        <button className="btn" onClick={() => void devices.printer.print(print.receipt)}>{tx("Reimprimir")}</button>
        <button className="btn" onClick={() => void devices.printer.print(print.gift)}>{tx("Recibo de regalo")}</button>
        <button className="btn primary" style={{ flex: 1 }} onClick={onClose}>{tx("Nueva venta")}</button>
      </div>
    </Modal>
  )
}

/** HU-481 / HU-482 · Matriz de tallas y colores con disponibilidad (y en otras sedes, en línea). */
function VariantPicker({ variants, onPick, onClose }: { variants: PosCatalogItem[]; onPick: (i: PosCatalogItem) => void; onClose: () => void }) {
  const { engine, money } = usePos()
  const m = useMemo(() => variantMatrix(variants), [variants])
  const [others, setOthers] = useState<Map<number, Array<{ name: string; available: number }>> | 'loading' | 'offline' | null>(null)
  const here = engine.replica?.config.locationId
  const lookup = async () => {
    setOthers('loading')
    try {
      const r = await engine.request(`/api/pos/stock?variants=${variants.slice(0, 50).map((v) => v.variantId).join(',')}`)
      const d = await r.json() as { stock?: Array<{ variantId: number; byLocation: Array<{ locationId: number; name: string; available: number }> }> }
      setOthers(new Map((d.stock ?? []).map((s) => [s.variantId, s.byLocation.filter((x) => x.locationId !== here && x.available > 0)])))
    } catch { setOthers('offline') }
  }
  const cellBtn = (v: PosCatalogItem | undefined, label: string) => {
    if (!v) return <span className="muted" aria-label={tx(`${label}: no existe`)}>—</span>
    const out = v.stock !== null && v.stock <= 0
    return (
      <button className={`btn ${out ? '' : 'primary'}`} style={{ minWidth: 64, opacity: out && !v.allowBackorder ? 0.45 : 1 }} disabled={out && !v.allowBackorder}
        onClick={() => onPick(v)} aria-label={`${label}${v.stock !== null ? `, ${out ? 'agotado' : tx(`${v.stock} disponibles`)}` : ''}`}>
        {v.stock === null ? '✓' : out ? '0' : v.stock}
      </button>
    )
  }
  return (
    <Modal title={variants[0]?.name ?? tx('Variantes')} onClose={onClose}>
      <p className="muted" style={{ margin: 0 }}>{money(Math.min(...variants.map((v) => v.price)))}{new Set(variants.map((v) => v.price)).size > 1 ? ` – ${money(Math.max(...variants.map((v) => v.price)))}` : ''} · el número es lo disponible en esta sede</p>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'separate', borderSpacing: 6 }}>
          {m.colKey && <thead><tr><th scope="col" className="muted" style={{ textAlign: 'left' }}>{m.rowKey}</th>{m.cols.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>}
          <tbody>
            {m.rows.map((r) => (
              <tr key={r}>
                <th scope="row" style={{ textAlign: 'left', paddingRight: 8 }}>{r}</th>
                {m.cols.map((c) => <td key={c}>{cellBtn(m.cell.get(`${r}||${c}`), [r, c].filter(Boolean).join(' / '))}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button className="btn" onClick={() => void lookup()} disabled={others === 'loading'}>{tx("Ver en otras sedes")}</button>
      {others === 'offline' && <p className="muted">{tx("Sin conexión: no se puede consultar otras sedes.")}</p>}
      {others instanceof Map && (
        <div className="list" aria-live="polite">
          {[...others].filter(([, l]) => l.length).map(([vid, l]) => {
            const v = variants.find((x) => x.variantId === vid)
            return <div key={vid}><strong>{v?.variantLabel || v?.name}</strong> <span className="muted">· {l.map((x) => `${x.name}: ${x.available}`).join(' · ')}</span></div>
          })}
          {![...others].some(([, l]) => l.length) && <p className="muted">{tx("No hay unidades en otras sedes (o el producto no lleva inventario por sede).")}</p>}
        </div>
      )}
    </Modal>
  )
}

export function CatalogPicker({ onPick: emitRaw, footer, receiving = false, noTrace = false }: { onPick: (i: PosCatalogItem, modifiers?: Modifiers, weight?: number, trace?: LineTrace & { qty?: number }) => void; footer?: ReactNode; receiving?: boolean; noTrace?: boolean }) {
  const { engine, money, notify, devices } = usePos()
  const [q, setQ] = useState('')
  const [camera, setCamera] = useState(false)
  // HU-510 · los productos por peso piden el peso (o lo leen de la báscula) antes de agregarse.
  const [weighFor, setWeighFor] = useState<PosCatalogItem | null>(null)
  // HU-511 · lo que lleva serial o lote pide el código antes de agregarse.
  const [traceFor, setTraceFor] = useState<{ item: PosCatalogItem; mods?: Modifiers } | null>(null)
  const emit = useCallback((i: PosCatalogItem, m?: Modifiers) => { if (i.byWeight) setWeighFor(i); else if (!noTrace && i.tracking && i.tracking !== 'none') setTraceFor({ item: i, mods: m }); else emitRaw(i, m) }, [emitRaw, noTrace])
  const [picking, setPicking] = useState<PosCatalogItem[] | null>(null)
  const [modFor, setModFor] = useState<PosCatalogItem | null>(null)
  // HU-491 · productos con modificadores abren la selección antes de agregarse.
  const onPick = useCallback((i: PosCatalogItem) => { if (engine.replica?.config.modifierGroups?.[i.productId]?.length) setModFor(i); else emit(i) }, [engine, emit])
  const catalog = engine.replica?.catalog ?? []
  // HU-497 · imágenes en el catálogo (preferencia de este equipo).
  const [showImages, setShowImages] = useState(false)
  useEffect(() => { void engine.showImages().then(setShowImages) }, [engine])
  const results = useMemo(() => searchCatalog(catalog, q, 400), [catalog, q])
  const groups = useMemo(() => {
    const exact = q.trim() && results.length === 1 && (results[0].barcode === q.trim() || results[0].sku === q.trim())
    if (exact) return [{ productId: results[0].productId, name: results[0].name, variants: results }]
    // Al tocar un producto se muestran TODAS sus variantes, no solo las que coinciden.
    return groupByProduct(results).slice(0, 80).map((g) => ({ ...g, variants: catalog.filter((c) => c.productId === g.productId) }))
  }, [catalog, results, q])
  const byCode = useCallback((code: string) => {
    // HU-510 · etiqueta de báscula: PLU + peso o precio embebidos.
    const scale = engine.replica?.config.scaleBarcode
    const label = scale ? parseScaleBarcode(code, scale) : null
    if (label) {
      const item = catalog.find((c) => c.plu && normalizePlu(c.plu) === normalizePlu(label.plu))
      if (!item) return notify(tx(`Etiqueta de báscula con PLU ${label.plu} sin producto`), 'error')
      const w = label.weight != null ? weightQty(label.weight) : weightFromLabelPrice(label.price ?? 0, item.price)
      if (item.byWeight && w) { emitRaw(item, undefined, w); return notify(tx(`${labelOf(item)} · ${qtyLabel(w, item.byWeight)} agregado`)) }
      if (!item.byWeight) { emitRaw(item); return notify(tx(`${labelOf(item)} agregado`)) }
      return notify(tx('No se pudo leer el peso de la etiqueta.'), 'error')
    }
    const hit = searchCatalog(catalog, code, 2)
    if (hit.length === 1 && (hit[0].barcode === code || hit[0].sku === code)) { onPick(hit[0]); notify(tx(`${labelOf(hit[0])} agregado`)) }
    else notify(tx(`Código ${code} no encontrado`), 'error')
  }, [catalog, onPick, notify, engine, emitRaw])
  useEffect(() => (devices.scanner === 'keyboard' ? listenKeyboardScanner(byCode) : undefined), [byCode, devices.scanner])
  const open = (vs: PosCatalogItem[]) => (vs.length === 1 ? onPick(vs[0]) : setPicking(vs))
  return (
    <div className="catalog">
      <div className="row">
        <div className="search"><Icon name="search" /><input className="input" type="search" placeholder={tx("Buscar producto, referencia o código")} aria-label={tx("Buscar producto")} value={q} data-scanner="1"
          onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && groups.length === 1) { open(groups[0].variants.length > 1 && results.length === 1 ? results : groups[0].variants); setQ('') } }} /></div>
        {devices.scanner === 'camera' && <button className="btn icon-btn" style={{ width: 48, height: 48 }} onClick={() => setCamera(true)} aria-label={tx("Escanear con cámara")}><Icon name="camera" /></button>}
      </div>
      <div className="grid" role="list">
        {groups.map((g) => {
          const prices = g.variants.map((v) => v.price)
          const tracked = g.variants.filter((v) => v.stock !== null)
          const stock = tracked.length ? tracked.reduce((n, v) => n + Math.max(0, v.stock ?? 0), 0) : null
          return (
            <button key={g.productId} role="listitem" className={`product${showImages ? ' with-thumb' : ''}`} onClick={() => open(g.variants)}>
              {showImages && <Thumb src={g.variants.find((v) => v.image)?.image ?? null} name={g.name} />}
              <span className="name">{g.name}{g.variants.length === 1 && g.variants[0].variantLabel ? <span className="muted"> · {g.variants[0].variantLabel}</span> : g.variants.length > 1 ? <span className="muted"> · {g.variants.length} opciones</span> : null}</span>
              <span className="row" style={{ justifyContent: 'space-between' }}>
                <span className="price">{money(Math.min(...prices))}{new Set(prices).size > 1 ? '+' : ''}</span>
                {stock !== null && <span className={stock <= 0 ? 'error muted' : 'muted'}>{stock <= 0 ? tx('Agotado') : tx(`${stock} disp.`)}</span>}
              </span>
            </button>
          )
        })}
        {!groups.length && <p className="muted">{tx("Sin resultados.")}</p>}
      </div>
      {footer}
      {picking && <VariantPicker variants={picking} onClose={() => setPicking(null)} onPick={(v) => { onPick(v); setPicking(null) }} />}
      {camera && <CameraScan onCode={(c) => { setCamera(false); byCode(c) }} onClose={() => setCamera(false)} />}
      {traceFor && <TraceModal item={traceFor.item} receiving={receiving} onClose={() => setTraceFor(null)} onDone={(t) => { emitRaw(traceFor.item, traceFor.mods, undefined, t); setTraceFor(null) }} />}
      {weighFor && <WeightModal item={weighFor} onClose={() => setWeighFor(null)} onDone={(w) => { emitRaw(weighFor, undefined, w); setWeighFor(null) }} />}
      {modFor && <ModifierPicker item={modFor} groups={engine.replica?.config.modifierGroups?.[modFor.productId] ?? []} onClose={() => setModFor(null)} onDone={(m) => { emit(modFor, m); setModFor(null) }} />}
    </div>
  )
}

/** HU-491 · Elegir modificadores (reglas mín./máx./obligatorio del grupo). */
function ModifierPicker({ item, groups, onClose, onDone }: { item: PosCatalogItem; groups: PosModifierGroup[]; onClose: () => void; onDone: (m: Modifiers) => void }) {
  const { money } = usePos()
  const [sel, setSel] = useState<number[]>(() => groups.filter((g) => g.required && g.max === 1 && g.options.length === 1).map((g) => g.options[0].id))
  const [error, setError] = useState('')
  const toggle = (g: PosModifierGroup, id: number) => {
    const inGroup = g.options.map((o) => o.id)
    if (g.max === 1) setSel([...sel.filter((x) => !inGroup.includes(x)), ...(sel.includes(id) ? [] : [id])])
    else setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id])
  }
  const r = applyModifierSelection(groups, sel)
  const total = item.price + modsDelta(r.modifiers)
  return (
    <Modal title={labelOf(item)} onClose={onClose}>
      {groups.map((g) => (
        <fieldset key={g.id} style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="muted">{g.name}{g.required ? ' ' + tx('· obligatorio') : ''}{g.max > 1 ? ' ' + tx(`· hasta ${g.max}`) : ''}</legend>
          <div className="row" style={{ marginTop: 6 }}>
            {g.options.map((o) => <button key={o.id} className={`btn ${sel.includes(o.id) ? 'primary' : ''}`} aria-pressed={sel.includes(o.id)} onClick={() => toggle(g, o.id)}>{o.name}{o.priceDelta ? ` ${o.priceDelta > 0 ? '+' : ''}${money(o.priceDelta)}` : ''}</button>)}
          </div>
        </fieldset>
      ))}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary big" onClick={() => { const x = applyModifierSelection(groups, sel); if (x.error) setError(tx(x.error)); else onDone(x.modifiers) }}>{tx('Agregar · {m}', { m: money(total) })}</button>
    </Modal>
  )
}

export function CartLines({ lines, onChange, editable = true }: { lines: CartLine[]; onChange: (l: CartLine[]) => void; editable?: boolean }) {
  const { money } = usePos()
  const [edit, setEdit] = useState<number | null>(null)
  const set = (i: number, patch: Partial<CartLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  return (
    <div className="cart-lines" aria-label={tx("Carrito")}>
      {!lines.length && <p className="muted">{tx("Agrega productos tocándolos o escaneando su código.")}</p>}
      {lines.map((l, i) => {
        const oversold = l.stock !== null && !l.allowBackorder && l.qty > l.stock
        return (
          <div key={i} className="cart-line">
            <div>
              <div>{l.name}{l.variantLabel ? <span className="muted"> · {l.variantLabel}</span> : null}</div>
              <button className="muted" style={{ background: 'none', border: 0, padding: 0, textDecoration: l.unitPrice !== l.listPrice ? 'underline' : 'none' }} onClick={() => editable && setEdit(i)} aria-label={tx(`Cambiar precio de ${l.name}`)}>
                {tx('{m} c/u', { m: money(l.unitPrice) })}{l.unitPrice !== l.listPrice ? ' ' + tx(`(lista ${money(l.listPrice)})`) : ''}
              </button>
              {l.modifiers?.length ? <div className="muted">{l.modifiers.map((m) => `${m.name}${m.priceDelta ? ` ${m.priceDelta > 0 ? '+' : ''}${money(m.priceDelta)}` : ''}`).join(' · ')}</div> : null}
              {l.note && <div className="muted">{tx('Nota: {n}', { n: l.note })}</div>}
              {l.trace && <div className="muted">{traceLabel(l.trace).replace(/^ · /, '')}</div>}
              {oversold && <div className="muted" style={{ color: 'var(--warn)' }}>{tx('Supera lo disponible en la sede ({n}).', { n: l.stock ?? 0 })}</div>}
            </div>
            <div className="col" style={{ alignItems: 'flex-end', gap: 4 }}>
              <strong>{money(l.qty * (l.unitPrice + modsDelta(l.modifiers)))}</strong>
              {editable && l.byWeight && (
                <div className="qty">
                  <span>{qtyLabel(l.qty, l.byWeight)}</span>
                  <button onClick={() => onChange(lines.filter((_, j) => j !== i))} aria-label={tx(`Quitar ${l.name}`)}>✕</button>
                </div>
              )}
              {editable && !l.byWeight && l.trace?.serials?.length ? (
                <div className="qty">
                  <span>{l.qty}</span>
                  <button onClick={() => onChange(lines.filter((_, j) => j !== i))} aria-label={tx(`Quitar ${l.name}`)}>✕</button>
                </div>
              ) : null}
              {editable && !l.byWeight && !l.trace?.serials?.length && (
                <div className="qty">
                  <button onClick={() => (l.qty <= 1 ? onChange(lines.filter((_, j) => j !== i)) : set(i, { qty: l.qty - 1 }))} aria-label={tx(`Quitar uno de ${l.name}`)}>−</button>
                  <span aria-label={tx("Cantidad")}>{l.qty}</span>
                  <button onClick={() => set(i, { qty: l.qty + 1 })} aria-label={tx(`Agregar uno de ${l.name}`)}>+</button>
                </div>
              )}
            </div>
          </div>
        )
      })}
      {edit !== null && lines[edit] && <LineEditor line={lines[edit]} onClose={() => setEdit(null)} onSave={(p) => { set(edit, p); setEdit(null) }} />}
    </div>
  )
}

function LineEditor({ line, onClose, onSave }: { line: CartLine; onClose: () => void; onSave: (p: Partial<CartLine>) => void }) {
  const [price, setPrice] = useState(String(line.unitPrice))
  const [note, setNote] = useState(line.note ?? '')
  return (
    <Modal title={line.name} onClose={onClose}>
      <label className="field">{tx("Precio unitario")}<input className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
      <p className="muted" style={{ margin: 0 }}>{tx("Un precio menor al de lista requiere autorización de supervisor al cobrar.")}</p>
      <label className="field">{tx("Nota (cocina o recibo)")}<input className="input" maxLength={120} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <button className="btn primary" onClick={() => onSave({ unitPrice: Math.max(0, num(price)), note: note.trim() || undefined })}>{tx("Guardar")}</button>
    </Modal>
  )
}

/** HU-483 · Asesor de la venta (se conserva entre ventas). */
function SalespersonSelect() {
  const { engine, operator, salesperson, setSalesperson } = usePos()
  // HU-490 · incluye asesores (sin acceso a la caja)
  const ops = engine.replica?.operators ?? []
  if (ops.length < 2) return null
  // HU-522 · si la tienda exige asesor, hay que elegirlo explícitamente (también puede ser quien cobra).
  const required = !!engine.replica?.config.requireSalesperson
  const missing = required && !salesperson
  return (
    <label className="row" style={{ gap: 6, padding: '0 14px 10px', borderBottom: '1px solid var(--line)' }}>
      <span className="muted" style={missing ? { color: 'var(--warn)', fontWeight: 600 } : undefined}>{tx("Asesor")}{required ? ' *' : ''}</span>
      <select className="input" style={{ flex: 1, minHeight: 40, ...(missing ? { borderColor: 'var(--warn)' } : {}) }} aria-required={required} aria-invalid={missing}
        value={salesperson?.id ?? ''} onChange={(e) => setSalesperson(ops.find((o) => o.id === Number(e.target.value)) ?? null)}>
        {required
          ? <><option value="">{tx('Elige el asesor…')}</option><option value={operator.id}>{tx('{n} (quien cobra)', { n: operator.name })}</option></>
          : <option value="">{tx('{n} (quien cobra)', { n: operator.name })}</option>}
        {ops.filter((o) => o.id !== operator.id).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </label>
  )
}

/** HU-480 · Cierre de un cambio sin diferencia a cobrar: qué hacer con el saldo. */
function ExchangeSettleModal({ leftover, canStoreCredit, onClose, onConfirm }: { leftover: number; canStoreCredit: boolean; onClose: () => void; onConfirm: (m: 'cash' | 'card_terminal' | 'store_credit' | null) => Promise<string | null> }) {
  const { money } = usePos()
  const [method, setMethod] = useState<'cash' | 'card_terminal' | 'store_credit'>(canStoreCredit ? 'store_credit' : 'cash')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async () => { setBusy(true); const m = await onConfirm(leftover > 0 ? method : null); setBusy(false); if (m) setError(m) }
  return (
    <Modal title={tx("Confirmar cambio")} onClose={onClose}>
      {leftover > 0 ? (
        <>
          <p style={{ margin: 0 }}>{tx("Al cliente le quedan")} <strong>{money(leftover)}</strong> {tx("a favor.")}</p>
          <div className="row" role="radiogroup" aria-label={tx("Cómo se entrega el saldo")}>
            {([['store_credit', tx('Saldo en la tienda')], ['cash', tx('Efectivo')], ['card_terminal', tx('Reverso en datáfono')]] as const).map(([m, l]) => (
              <button key={m} role="radio" aria-checked={method === m} className={`btn ${method === m ? 'primary' : ''}`} disabled={m === 'store_credit' && !canStoreCredit} onClick={() => setMethod(m)}>{l}</button>
            ))}
          </div>
          {!canStoreCredit && <p className="muted" style={{ margin: 0 }}>{tx("El saldo en la tienda requiere que la venta original tenga cliente.")}</p>}
          {method !== 'store_credit' && <p className="muted" style={{ margin: 0 }}>{tx("Devolver dinero requiere autorización de supervisor.")}</p>}
        </>
      ) : <p style={{ margin: 0 }}>{tx("El crédito cubre exactamente lo nuevo: no hay nada que cobrar ni devolver.")}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary big" disabled={busy} onClick={() => void go()}>{tx("Registrar cambio")}</button>
    </Modal>
  )
}

export default function Sell() {
  // HU-498 · en pantallas angostas el carrito se abre como vista aparte.
  const [mobileCart, setMobileCart] = useState(false)
  const ctx = usePos()
  const { engine, money, decimals, goTo, exchange, setExchange } = ctx
  const [lines, setLines] = useState<CartLine[]>([])
  const [discount, setDiscount] = useState(0)
  const [discountInput, setDiscountInput] = useState('')
  const [customer, setCustomer] = useState<PosCustomer | null>(null)
  const [picking, setPicking] = useState(false)
  const [paying, setPaying] = useState(false)
  const [print, setPrint] = useState<Printable | null>(null)
  const [layaway, setLayaway] = useState(false)
  const [coupon, setCoupon] = useState<PosCoupon | null>(null)
  const [history, setHistory] = useState(false)
  // HU-503 · pedido a otra sede (pasillo infinito).
  const [aisle, setAisle] = useState<(AisleOrder & { sourceName: string }) | null>(null)
  const [aisleOpen, setAisleOpen] = useState(false)
  const creditOn = !!engine.replica?.config.credit
  const loyalty = engine.replica?.config.loyalty ?? null
  // HU-499 · promociones y cupón (los cambios de un cambio/devolución no los llevan).
  const benefits = useBenefits(exchange ? [] : lines, exchange ? null : coupon)
  const manualMax = Math.max(0, computeSaleTotals(lines, 0, 0, [], decimals).subtotal - benefits.total)
  const manual = Math.min(discount, manualMax)
  const totals = computeSaleTotals(lines, manual + benefits.total, 0, [], decimals)
  const settle = exchange ? exchangeSettlement(exchange.credit, totals.total, decimals) : null
  const applyDiscount = () => {
    const raw = discountInput.trim()
    const v = raw.endsWith('%') ? Math.round(totals.subtotal * num(raw) / 100) : num(raw)
    setDiscount(Math.max(0, Math.min(v, manualMax)))
  }
  const clear = () => { setLines([]); setDiscount(0); setDiscountInput(''); setCustomer(null); setCoupon(null); setMobileCart(false); setAisle(null) }
  const done = (p: Printable) => { setPaying(false); setPrint(p); clear(); ctx.bump() }
  const finish = async (tenders: SaleTender[], leftoverMethod: 'cash' | 'card_terminal' | 'store_credit' | null = null) => {
    const r = await finalizeSale(ctx, { lines, discount: manual, benefits, tip: 0, tenders, customer, ...(exchange ? { exchange: { draft: exchange, leftoverMethod } } : {}), ...(aisle && !exchange ? { aisle: { sourceLocationId: aisle.sourceLocationId, method: aisle.method, address: aisle.address ?? null, phone: aisle.phone ?? null } } : {}) })
    if (!r.ok) return r.message
    // HU-513 · la pantalla del cliente muestra el total y el vuelto.
    const cfg = engine.replica?.config
    if (cfg) publishDisplay({ phase: 'thanks', storeName: cfg.storeName, currency: cfg.currency, decimals: cfg.decimals, locale: getLocale(), total: r.sale.total, paid: r.sale.tenders.reduce((n, t) => n + t.amount, 0), change: r.sale.change, points: r.sale.points ?? null })
    done(r.print)
    return null
  }

  // HU-513 · cada cambio del carrito se refleja en la pantalla del cliente (canal local).
  useEffect(() => {
    const cfg = engine.replica?.config
    if (!cfg) return
    publishDisplay(customerDisplayCart({
      storeName: cfg.storeName, currency: cfg.currency, decimals: cfg.decimals, locale: getLocale(),
      lines: lines.map((l) => ({ name: labelOf(l) + modsLabel(l.modifiers), qty: l.qty, unitPrice: l.unitPrice + modsDelta(l.modifiers) })),
      promotions: benefits.promotions, coupon: benefits.coupon, manualDiscount: manual, credit: settle?.applied ?? null,
    }))
  }, [engine, lines, benefits, manual, settle?.applied])

  if (!engine.session) {
    return (
      <div className="center" style={{ minHeight: 'auto', width: '100%' }}>
        <div className="card narrow col"><h2 className="h-section">{tx("Caja cerrada")}</h2><p className="muted">{tx("Abre la caja con la base de efectivo para empezar a vender.")}</p><button className="btn primary big" onClick={() => goTo('cash')}>{tx("Abrir caja")}</button></div>
      </div>
    )
  }

  const itemCount = lines.reduce((n, l) => n + l.qty, 0)
  // HU-522 · la tienda exige asesor y no se ha elegido.
  const needsSalesperson = !!engine.replica?.config.requireSalesperson && !ctx.salesperson && (engine.replica?.operators ?? []).length > 1
  return (
    <div className={`sell${mobileCart ? ' cart-open' : ''}`}>
      <CatalogPicker onPick={(i, m, w, t) => setLines((l) => addToCart(l, i, m, w, t))}
        footer={<div className="cart-bar"><button className="btn primary" onClick={() => setMobileCart(true)} disabled={!lines.length}>{tx('Ver carrito ({n}) · {t}', { n: itemCount, t: money(settle ? settle.due : totals.total) })}</button></div>} />
      <aside className="cart" aria-label={tx('Carrito')}>
        <div className="cart-back" style={{ padding: '10px 14px 0' }}><button className="btn block" onClick={() => setMobileCart(false)}><Icon name="chevron-left" />{tx('Seguir vendiendo')}</button></div>
        <div className="cart-head">
          <h2>{tx('Venta actual')} <span className="count" aria-label={tx('{n} artículos', { n: itemCount })}>{itemCount}</span></h2>
          <button className="btn danger" disabled={!lines.length} onClick={clear}><Icon name="trash" size={18} />{tx("Vaciar")}</button>
        </div>
        {exchange && (
          <div className="row notice" role="status">
            <Icon name="refresh" /><span style={{ flex: 1 }}>{tx("Cambio del tiquete")} <strong>{exchange.originalTicket}</strong>: {tx('devuelve {d}', { d: exchange.lines.map((l) => `${l.qty} × ${l.name}`).join(', ') })} · {tx('crédito')} <strong>{money(exchange.credit)}</strong></span>
            <button className="btn" onClick={() => setExchange(null)}>{tx("Cancelar cambio")}</button>
          </div>
        )}
        <div className="row" style={{ padding: '10px 14px' }}>
          <button className="btn" style={{ flex: 1, justifyContent: 'flex-start' }} onClick={() => setPicking(true)}><Icon name="customer" />{customer ? (customer.name ?? customer.documentNumber) : tx('Cliente (opcional)')}</button>
          {customer && <button className="btn icon-btn" aria-label={tx("Historial del cliente")} title={tx("Historial del cliente")} onClick={() => setHistory(true)}><Icon name="clock" /></button>}
          {customer && <button className="btn" aria-label={tx("Quitar cliente")} onClick={() => setCustomer(null)}>✕</button>}
        </div>
        <SalespersonSelect />
        <CartLines lines={lines} onChange={setLines} />
        {aisle && (
          <div className="row notice" role="status">
            <Icon name="truck" /><span style={{ flex: 1 }}>{tx('Pedido a otra sede: despacha {s} · {m}', { s: aisle.sourceName, m: aisle.method === 'pickup' ? tx('retiro en esta tienda') : tx('envío a domicilio') })}</span>
            <button className="btn" onClick={() => setAisle(null)}>{tx('Quitar')}</button>
          </div>
        )}
        {!aisle && !exchange && lines.some((l) => l.stock !== null && l.qty > Math.max(0, l.stock)) && (
          <button className="btn" style={{ margin: '0 14px 10px' }} onClick={() => (customer ? setAisleOpen(true) : (ctx.notify(tx('Elige el cliente para pedir a otra sede.'), 'error'), setPicking(true)))}><Icon name="truck" />{tx('Pedir a otra sede')}</button>
        )}
        <div className="totals">
          <div className="line"><span>{tx("Subtotal")}</span><span>{money(totals.subtotal)}</span></div>
          <div className="row">
            <input className="input" style={{ flex: 1 }} placeholder={tx("Descuento (monto o %)")} aria-label={tx("Descuento")} value={discountInput} onChange={(e) => setDiscountInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') applyDiscount() }} />
            <button className="btn" onClick={applyDiscount} disabled={!lines.length}>{tx("Aplicar")}</button>
          </div>
          {benefits.promotions.map((p) => <div key={p.promotionId} className="line success"><span>{p.name}</span><span>−{money(p.amount)}</span></div>)}
          {!exchange && <CouponRow coupon={coupon} applied={benefits.coupon?.amount ?? 0} belowMin={benefits.couponBelowMin} subtotal={totals.subtotal} onChange={setCoupon} />}
          {manual > 0 && <div className="line"><span>{tx("Descuento")}</span><span>−{money(manual)}</span></div>}
          {settle && <div className="line"><span>{tx("Crédito por cambio")}</span><span>−{money(settle.applied)}</span></div>}
          <div className="line grand"><span>{settle ? (settle.due > 0 ? tx('A cobrar') : tx('Saldo a favor')) : tx('Total')}</span><span>{money(settle ? (settle.due > 0 ? settle.due : settle.leftover) : totals.total)}</span></div>
          {customer && loyalty && !exchange && totals.total > 0 && <p className="muted" style={{ margin: 0 }}>{tx('Esta compra suma {n} puntos.', { n: posPointsEarned(totals.total, loyalty) })}</p>}
          {needsSalesperson && lines.length > 0 && <p className="muted" style={{ margin: 0, color: 'var(--warn)' }}>{tx('Elige el asesor antes de cobrar.')}</p>}
          <button className="btn primary big block" disabled={!lines.length} onClick={() => (needsSalesperson ? ctx.notify(tx('Elige el asesor que atendió esta venta.'), 'error') : setPaying(true))}>{settle ? (settle.due > 0 ? tx('Cobrar diferencia') : tx('Registrar cambio')) : tx('Cobrar')}</button>
          {creditOn && !exchange && (
            <button className="btn block" disabled={!lines.length} onClick={() => (customer ? setLayaway(true) : (ctx.notify(tx("Elige el cliente para apartar."), 'error'), setPicking(true)))}>{tx("Apartar con anticipo")}</button>
          )}
        </div>
      </aside>
      {aisleOpen && customer && <AisleModal lines={lines} customer={customer} onClose={() => setAisleOpen(false)} onDone={(a) => { setAisle(a); setAisleOpen(false) }} />}
      {picking && <CustomerPicker onClose={() => setPicking(false)} onPick={(c) => { setCustomer(c); setPicking(false) }} />}
      {paying && (!settle || settle.due > 0) && (
        <PayModal total={settle ? settle.due : totals.total} title={settle ? tx(`Cobrar diferencia ${money(settle.due)}`) : undefined}
          credit={creditOn && customer && !exchange ? { available: creditCheck(customer.debt ?? 0, 0, customer.creditLimit).available } : null} customer={customer} onClose={() => setPaying(false)} onPay={(tenders) => finish(tenders)} />
      )}
      {paying && settle && settle.due === 0 && (
        <ExchangeSettleModal leftover={settle.leftover} canStoreCredit={!!exchange?.customerId} onClose={() => setPaying(false)} onConfirm={(m) => finish([], m)} />
      )}
      {layaway && customer && (
        <LayawayModal customer={customer} total={totals.total} onClose={() => setLayaway(false)} onDone={() => { setLayaway(false); clear(); ctx.bump() }}
          lines={lines.map((l) => {
            // El descuento global se prorratea en el precio de cada línea del apartado.
            const f = totals.subtotal > 0 ? totals.total / totals.subtotal : 1
            return { variantId: l.variantId, name: labelOf(l), qty: l.qty, unitPrice: Math.round(l.unitPrice * f * 10 ** decimals) / 10 ** decimals }
          })} />
      )}
      {history && customer && <Modal title={tx('Historial de {n}', { n: customer.name ?? tx('cliente') })} onClose={() => setHistory(false)}><CustomerHistoryPanel customer={customer} /></Modal>}
      {print && <ReceiptModal print={print} onClose={() => setPrint(null)} />}
    </div>
  )
}

/** Miniaturas que fallaron en esta sesión (no se reintentan en cada render). */
const brokenThumbs = new Set<string>()

/**
 * HU-497 · miniatura del producto (160 px, caché HTTP de un año): si no existe o
 * no hay red, muestra las iniciales con un color estable por nombre.
 */
function Thumb({ src, name }: { src: string | null; name: string }) {
  const url = thumbUrlFor(src)
  const [broken, setBroken] = useState(() => !url || brokenThumbs.has(url))
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
  if (broken || !url) return <span className="thumb initials" aria-hidden="true" style={{ background: `hsl(${hue} 35% 28%)` }}>{productInitials(name)}</span>
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="thumb" src={url} alt="" loading="lazy" decoding="async" width={64} height={64} crossOrigin="anonymous" onError={() => { brokenThumbs.add(url); setBroken(true) }} />
}

/** HU-510 · peso de un producto a granel: digitado o leído de la báscula. */
function WeightModal({ item, onClose, onDone }: { item: PosCatalogItem; onClose: () => void; onDone: (weight: number) => void }) {
  const { money, devices, decimals } = usePos()
  const unit = item.byWeight ?? 'kg'
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const w = weightQty(num(value))
  const read = async () => {
    setReading(true); setError('')
    const text = await devices.scale.read()
    const n = text ? parseScaleReading(text, unit) : null
    if (n) setValue(String(n)); else setError(tx('No se pudo leer la báscula: digita el peso.'))
    setReading(false)
  }
  return (
    <Modal title={labelOf(item)} onClose={onClose}>
      <p className="muted" style={{ margin: 0 }}>{tx('{p} por {u}', { p: money(item.price), u: unit })}</p>
      <label className="field">{tx('Peso ({u})', { u: unit })}<input className="input" autoFocus inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && w) onDone(w) }} /></label>
      {devices.scale.available && <button className="btn" disabled={reading} onClick={() => void read()}>{reading ? tx('Leyendo…') : tx('Leer báscula')}</button>}
      {w && <p style={{ margin: 0 }}><strong>{qtyLabel(w, unit)}</strong> · {money(Math.round(w * item.price * 10 ** decimals) / 10 ** decimals)}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary big" disabled={!w} onClick={() => w && onDone(w)}>{tx('Agregar')}</button>
    </Modal>
  )
}

/**
 * HU-503 · pedir a otra sede: consulta (en línea) qué sedes tienen todo el
 * carrito, elige cómo lo recibe el cliente y lo deja listo para cobrar aquí.
 */
function AisleModal({ lines, customer, onClose, onDone }: { lines: CartLine[]; customer: PosCustomer; onClose: () => void; onDone: (a: AisleOrder & { sourceName: string }) => void }) {
  const { engine } = usePos()
  const [sources, setSources] = useState<ReturnType<typeof aisleSources> | null>(null)
  const [error, setError] = useState('')
  const [source, setSource] = useState<number | null>(null)
  const [method, setMethod] = useState<'pickup' | 'shipping'>('pickup')
  const [address, setAddress] = useState('')
  const [city, setCity] = useState('')
  const [department, setDepartment] = useState('')
  const [phone, setPhone] = useState(customer.phone ?? '')
  const here = engine.replica?.config.locationId ?? 0
  useEffect(() => {
    const ids = [...new Set(lines.map((l) => l.variantId))].join(',')
    void engine.request(`/api/pos/stock?variants=${ids}`).then((r) => r.json()).then((d: { stock?: Array<{ variantId: number; byLocation: Array<{ locationId: number; name: string; available: number }> }> }) => {
      const list = aisleSources(lines, d.stock ?? [], here)
      setSources(list)
      const first = list.find((x) => x.covers)
      if (first) setSource(first.locationId)
    }).catch(() => setError(tx('Pedir a otra sede necesita conexión.')))
  }, [engine, lines, here])
  const chosen = sources?.find((x) => x.locationId === source) ?? null
  const draft: AisleOrder = { sourceLocationId: source ?? 0, method, ...(method === 'shipping' ? { address: { address, city, department }, phone } : { phone: phone || null }) }
  const bad = source ? validateAisle(draft, { deviceLocationId: here, hasCustomer: true }) : tx('Elige la sede que despacha.')
  return (
    <Modal title={tx('Pedir a otra sede')} onClose={onClose}>
      <p className="muted" style={{ margin: 0 }}>{tx('Se cobra aquí y la otra sede lo despacha. Cliente: {c}', { c: customer.name ?? tx('sin nombre') })}</p>
      {!sources && !error && <p className="muted">{tx('Consultando existencias…')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {sources && !sources.length && <p className="muted">{tx('Ninguna otra sede tiene estos productos.')}</p>}
      {sources && sources.length > 0 && (
        <div className="list" role="radiogroup" aria-label={tx('Sede que despacha')}>
          {sources.map((x) => (
            <button key={x.locationId} role="radio" aria-checked={source === x.locationId} disabled={!x.covers} className={`btn ${source === x.locationId ? 'primary' : ''}`} style={{ textAlign: 'left' }} onClick={() => setSource(x.locationId)}>
              {x.name} <span className="muted">· {x.covers ? tx('tiene todo') : tx('le faltan {n}', { n: x.short })}</span>
            </button>
          ))}
        </div>
      )}
      <div className="row" role="radiogroup" aria-label={tx('Cómo lo recibe')}>
        <button role="radio" aria-checked={method === 'pickup'} className={`btn ${method === 'pickup' ? 'primary' : ''}`} onClick={() => setMethod('pickup')}>{tx('Retira en esta tienda')}</button>
        <button role="radio" aria-checked={method === 'shipping'} className={`btn ${method === 'shipping' ? 'primary' : ''}`} onClick={() => setMethod('shipping')}>{tx('Envío a domicilio')}</button>
      </div>
      {method === 'shipping' && (
        <>
          <label className="field">{tx('Dirección')}<input className="input" maxLength={200} value={address} onChange={(e) => setAddress(e.target.value)} /></label>
          <div className="row">
            <label className="field" style={{ flex: 1 }}>{tx('Ciudad')}<input className="input" maxLength={80} value={city} onChange={(e) => setCity(e.target.value)} /></label>
            <label className="field" style={{ flex: 1 }}>{tx('Departamento')}<input className="input" maxLength={80} value={department} onChange={(e) => setDepartment(e.target.value)} /></label>
          </div>
        </>
      )}
      <label className="field">{tx('Teléfono de contacto')}<input className="input" inputMode="tel" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
      {bad && source && <p className="muted" role="status" style={{ margin: 0 }}>{tx(bad)}</p>}
      <button className="btn primary big" disabled={!!bad || !chosen?.covers} onClick={() => chosen && onDone({ ...draft, sourceName: chosen.name })}>{tx('Usar esta sede')}</button>
    </Modal>
  )
}

/** HU-511 · captura de seriales (uno por unidad, escaneando) o del lote y su vencimiento. */
function TraceModal({ item, receiving, onClose, onDone }: { item: PosCatalogItem; receiving: boolean; onClose: () => void; onDone: (t: LineTrace & { qty?: number }) => void }) {
  const mode = item.tracking === 'serial' ? 'serial' : 'lot'
  const [serials, setSerials] = useState<string[]>([])
  const [code, setCode] = useState('')
  const [lot, setLot] = useState('')
  const [expiresOn, setExpiresOn] = useState('')
  const [qty, setQty] = useState('1')
  const [error, setError] = useState('')
  const addSerial = () => {
    const c = normalizeTraceCode(code)
    if (!c) return
    if (serials.includes(c)) { setError(tx('Ese serial ya está en la lista.')); return }
    setSerials([...serials, c]); setCode(''); setError('')
  }
  const status = expiryStatus(expiresOn || null, new Date().toISOString().slice(0, 10))
  const submit = () => {
    const t: LineTrace & { qty?: number } = mode === 'serial' ? { serials } : { lot: normalizeTraceCode(lot, 60), expiresOn: expiresOn || null, qty: Math.max(1, Math.round(num(qty))) }
    const bad = validateLineTrace(mode === 'serial' ? serials.length || 1 : t.qty ?? 1, mode, t)
    if (bad) return setError(tx(bad))
    if (!receiving && status === 'expired') return setError(tx('Ese lote está vencido: no se puede vender.'))
    onDone(t)
  }
  return (
    <Modal title={labelOf(item)} onClose={onClose}>
      {mode === 'serial' ? (
        <>
          <p className="muted" style={{ margin: 0 }}>{tx('Escanea o escribe el serial de cada unidad.')}</p>
          <div className="row">
            <input className="input" style={{ flex: 1 }} autoFocus data-scanner="1" aria-label={tx('Serial')} placeholder={tx('Serial')} maxLength={80} value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addSerial() }} />
            <button className="btn" onClick={addSerial}>{tx('Agregar')}</button>
          </div>
          <div className="list" aria-live="polite">
            {serials.map((x) => <div key={x} className="row"><span style={{ flex: 1 }}>{x}</span><button className="btn" aria-label={tx('Quitar {n}', { n: x })} onClick={() => setSerials(serials.filter((y) => y !== x))}>✕</button></div>)}
          </div>
        </>
      ) : (
        <>
          <label className="field">{tx('Lote')}<input className="input" autoFocus maxLength={60} value={lot} onChange={(e) => setLot(e.target.value)} /></label>
          <label className="field">{tx('Vencimiento (opcional)')}<input className="input" type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} /></label>
          {status === 'expired' && <p className="error" role="alert" style={{ margin: 0 }}>{tx('Lote vencido.')}</p>}
          {status === 'soon' && <p className="muted" role="status" style={{ margin: 0 }}>{tx('Vence en menos de 30 días.')}</p>}
          <label className="field">{tx('Cantidad')}<input className="input" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} /></label>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary big" disabled={mode === 'serial' ? !serials.length : !lot.trim()} onClick={submit}>{mode === 'serial' ? tx('Agregar {n} unidad(es)', { n: serials.length }) : tx('Agregar')}</button>
    </Modal>
  )
}

/**
 * HU-505 · Cobro con el QR del comercio: se muestra aquí y en la pantalla del
 * cliente con el monto; el cajero confirma cuando ve el pago en su banco o
 * billetera y anota la referencia (queda como transferencia en el arqueo).
 */
function QrPayModal({ amount, label, payload, instructions, onClose, onPaid }: { amount: number; label: string; payload: string; instructions: string; onClose: () => void; onPaid: (reference: string) => void }) {
  const { money, engine } = usePos()
  const [ref, setRef] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    const cfg = engine.replica?.config
    if (cfg) showQrOnDisplay({ phase: 'qr', storeName: cfg.storeName, currency: cfg.currency, decimals: cfg.decimals, locale: getLocale(), label, payload, amount, instructions: instructions || null })
  }, [engine, label, payload, amount, instructions])
  const svg = useMemo(() => { try { return qrSvg(payload, { size: 220 }) } catch { return null } }, [payload])
  const confirm = () => {
    const r = qrTenderReference(label, ref)
    if (!r) return setError(tx('Escribe la referencia del pago (mínimo 4 caracteres).'))
    onPaid(r)
  }
  return (
    <Modal title={tx('Cobrar con QR {l}', { l: label })} onClose={onClose}>
      <div className="center" style={{ minHeight: 'auto', padding: 0 }}>
        {svg ? <div style={{ background: '#fff', padding: 8, borderRadius: 8 }} dangerouslySetInnerHTML={{ __html: svg }} /> : <p className="error">{tx('El contenido del QR es demasiado largo.')}</p>}
      </div>
      <p style={{ margin: 0, textAlign: 'center' }}><strong>{money(amount)}</strong></p>
      {instructions && <p className="muted" style={{ margin: 0 }}>{instructions}</p>}
      <p className="muted" style={{ margin: 0 }}>{tx('El cliente escanea el QR (también se ve en su pantalla). Confirma solo cuando veas el pago recibido.')}</p>
      <label className="field">{tx('Referencia del pago')}<input className="input" autoFocus maxLength={40} value={ref} onChange={(e) => setRef(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') confirm() }} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary big" onClick={confirm}>{tx('Pago recibido')}</button>
    </Modal>
  )
}

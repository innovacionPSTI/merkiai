'use client'
/**
 * E25 · HU-421 · Venta: catálogo (búsqueda o lector), carrito, descuentos con
 * umbral de supervisor, cliente, cobro mixto y recibo. Todo funciona sin
 * conexión: la venta se encola y se sincroniza después (ADR-015 §2.4).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  TENDER_METHODS, computeSaleTotals, saleNeedsSupervisor, validateSalePayload, searchCatalog, receiptLines, ticketNumber, splitEvenly,
  type PosCatalogItem, type PosCustomer, type PosSaleLine, type SalePayload, type SaleTender, type TenderMethod, type PosOperator,
} from '@merkiai/database/pos'
import { PosEngine, type LocalSale } from '@/lib/client/engine'
import { uuid } from '@/lib/client/crypto'
import { listenKeyboardScanner } from '@/lib/client/peripherals'
import { Modal, num, usePos, type PosCtx } from './ui'
import { CustomerPicker } from './Customers'
import { CameraScan } from './CameraScan'

export type CartLine = PosSaleLine & { stock: number | null; allowBackorder: boolean }

export const lineFromItem = (i: PosCatalogItem): CartLine => ({ variantId: i.variantId, name: i.name, variantLabel: i.variantLabel, qty: 1, unitPrice: i.price, listPrice: i.price, stock: i.stock, allowBackorder: i.allowBackorder })

export function addToCart(lines: CartLine[], item: PosCatalogItem): CartLine[] {
  const idx = lines.findIndex((l) => l.variantId === item.variantId && l.unitPrice === item.price && !l.note)
  if (idx >= 0) return lines.map((l, i) => (i === idx ? { ...l, qty: l.qty + 1 } : l))
  return [...lines, lineFromItem(item)]
}

/** Registra la venta: valida, autoriza, numera, encola, imprime. */
export async function finalizeSale(ctx: PosCtx, input: { lines: CartLine[]; discount: number; tip: number; tenders: SaleTender[]; customer: PosCustomer | null; tableLabel?: string | null }): Promise<{ ok: true; sale: LocalSale; receipt: string[] } | { ok: false; message: string }> {
  const { engine, operator } = ctx
  const replica = engine.replica!
  if (!engine.session) return { ok: false, message: 'Abre la caja antes de vender.' }
  const lines: PosSaleLine[] = input.lines.map((l) => ({
    variantId: l.variantId, name: l.name, qty: l.qty, unitPrice: l.unitPrice, listPrice: l.listPrice,
    ...(l.variantLabel ? { variantLabel: l.variantLabel } : {}), ...(l.modifiers?.length ? { modifiers: l.modifiers } : {}), ...(l.note ? { note: l.note } : {}),
  }))
  const draft: SalePayload = {
    ticket: ticketNumber(engine.device!.prefix, 1), sessionRef: engine.session.ref, operatorId: operator.id, lines,
    discount: input.discount, tip: input.tip, tenders: input.tenders.filter((t) => t.amount > 0), customerId: PosEngine.customerRef(input.customer?.id),
    tableLabel: input.tableLabel ?? null, catalogVersion: replica.catalogVersion,
  }
  const invalid = validateSalePayload(draft, ctx.decimals)
  if (invalid) return { ok: false, message: `No se puede registrar: ${invalid}.` }
  const reasons = saleNeedsSupervisor(draft, replica.config.maxDiscountPct)
  let supervisor: PosOperator | null = null
  if (reasons.length && operator.role !== 'supervisor') {
    supervisor = await ctx.supervisor(reasons.includes('discount') ? `El descuento supera el ${replica.config.maxDiscountPct}% permitido.` : 'Hay precios por debajo del precio de lista.')
    if (!supervisor) return { ok: false, message: 'Venta no autorizada.' }
  }
  const payload: SalePayload = { ...draft, ticket: await engine.nextTicket(), supervisorId: supervisor?.id ?? (reasons.length ? operator.id : null) }
  const totals = computeSaleTotals(lines, payload.discount, payload.tip, payload.tenders, ctx.decimals)
  const ev = await engine.enqueue('sale', payload, uuid())
  const sale: LocalSale = {
    eventId: ev.eventId, ticket: payload.ticket, sessionRef: payload.sessionRef, at: ev.occurredAt, total: totals.total, change: totals.change,
    lines: lines.map((l) => ({ variantId: l.variantId, name: l.variantLabel ? `${l.name} ${l.variantLabel}` : l.name, qty: l.qty, price: l.unitPrice })),
    tenders: payload.tenders.map((t) => ({ method: t.method, amount: t.amount })), customerId: payload.customerId, returned: 0,
  }
  await engine.addHistory(sale)
  const receipt = receiptLines({
    storeName: replica.config.storeName, locationName: replica.config.locationName, ticket: payload.ticket, date: new Date(ev.occurredAt).toLocaleString('es-CO'),
    operator: operator.name, customer: input.customer?.name ?? null, lines: sale.lines.map((l) => ({ name: l.name, qty: l.qty, amount: l.qty * l.price })),
    totals, tenders: payload.tenders, footer: replica.config.receiptFooter, money: ctx.money,
    fiscalNote: 'Documento equivalente POS. Si necesitas factura electrónica, solicítala con este tiquete.',
  }, ctx.devices.width)
  const hasCash = payload.tenders.some((t) => t.method === 'cash')
  void ctx.devices.printer.print(receipt, { openDrawer: hasCash })
  if (hasCash) void ctx.devices.drawer.open()
  ctx.sync()
  return { ok: true, sale, receipt }
}

export function PayModal({ total, allowTip, onClose, onPay }: { total: number; allowTip?: boolean; onClose: () => void; onPay: (tenders: SaleTender[], tip: number) => Promise<string | null> }) {
  const { money, decimals } = usePos()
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
  const quick = [t.due, ...[10000, 20000, 50000, 100000].filter((q) => q > t.due)].slice(0, 4)
  return (
    <Modal title={`Cobrar ${money(t.total)}`} onClose={onClose}>
      {allowTip && (
        <div className="row">
          <span className="muted">Propina</span>
          {[0, 0.05, 0.1].map((p) => <button key={p} className="btn" aria-pressed={tip === Math.round(total * p)} onClick={() => setTip(Math.round(total * p))}>{p ? `${p * 100}%` : 'Sin'}</button>)}
          <input className="input" style={{ width: 120 }} inputMode="decimal" aria-label="Propina" value={tip || ''} onChange={(e) => setTip(num(e.target.value))} />
        </div>
      )}
      {allowTip && (
        <div className="row">
          <span className="muted">Dividir cuenta</span>
          <button className="btn" onClick={() => setSplit(Math.max(1, split - 1))} aria-label="Menos partes">−</button>
          <strong>{split}</strong>
          <button className="btn" onClick={() => setSplit(Math.min(20, split + 1))} aria-label="Más partes">+</button>
          {parts && <span className="muted">{parts.map(money).join(' · ')}</span>}
        </div>
      )}
      <div className="row" role="radiogroup" aria-label="Medio de pago">
        {(Object.keys(TENDER_METHODS) as TenderMethod[]).map((m) => <button key={m} role="radio" aria-checked={method === m} className={`btn ${method === m ? 'primary' : ''}`} onClick={() => setMethod(m)}>{TENDER_METHODS[m]}</button>)}
      </div>
      <div className="row">
        <input className="input" style={{ flex: 1 }} inputMode="decimal" placeholder={money(parts ? parts[tenders.length] ?? t.due : t.due)} aria-label="Monto recibido" value={amount} onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
        <button className="btn" onClick={() => add(parts ? parts[tenders.length] ?? t.due : undefined)}>Agregar</button>
      </div>
      {method !== 'cash' && <input className="input" placeholder="Referencia / aprobación (opcional)" aria-label="Referencia" value={reference} onChange={(e) => setReference(e.target.value)} />}
      {method === 'cash' && t.due > 0 && <div className="row">{quick.map((q) => <button key={q} className="btn" onClick={() => add(q)}>{money(q)}</button>)}</div>}
      {tenders.length > 0 && (
        <div className="list">
          {tenders.map((x, i) => (
            <div key={i} className="row"><span style={{ flex: 1 }}>{TENDER_METHODS[x.method]}{x.reference ? ` · ${x.reference}` : ''}</span><strong>{money(x.amount)}</strong><button className="btn" aria-label="Quitar pago" onClick={() => setTenders(tenders.filter((_, j) => j !== i))}>✕</button></div>
          ))}
        </div>
      )}
      <div className="totals" style={{ padding: 0, border: 0 }}>
        <div className="line"><span>Pagado</span><strong>{money(t.paid)}</strong></div>
        {t.due > 0 && <div className="line"><span>Falta</span><strong className="error">{money(t.due)}</strong></div>}
        {t.change > 0 && <div className="line grand"><span>Cambio</span><span className="success">{money(t.change)}</span></div>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary big block" disabled={busy || t.due > 0 || !tenders.length} onClick={pay}>Registrar venta</button>
    </Modal>
  )
}

export function ReceiptModal({ receipt, onClose }: { receipt: string[]; onClose: () => void }) {
  const { devices } = usePos()
  return (
    <Modal title="Venta registrada" onClose={onClose}>
      <pre className="receipt">{receipt.join('\n')}</pre>
      <div className="row"><button className="btn" onClick={() => void devices.printer.print(receipt)}>Reimprimir</button><button className="btn primary" style={{ flex: 1 }} onClick={onClose}>Nueva venta</button></div>
    </Modal>
  )
}

export function CatalogPicker({ onPick }: { onPick: (i: PosCatalogItem) => void }) {
  const { engine, money, notify, devices } = usePos()
  const [q, setQ] = useState('')
  const [camera, setCamera] = useState(false)
  const catalog = engine.replica?.catalog ?? []
  const results = useMemo(() => searchCatalog(catalog, q, 60), [catalog, q])
  const byCode = useCallback((code: string) => {
    const hit = searchCatalog(catalog, code, 2)
    if (hit.length === 1 && (hit[0].barcode === code || hit[0].sku === code)) { onPick(hit[0]); notify(`${hit[0].name} agregado`) }
    else notify(`Código ${code} no encontrado`, 'error')
  }, [catalog, onPick, notify])
  useEffect(() => (devices.scanner === 'keyboard' ? listenKeyboardScanner(byCode) : undefined), [byCode, devices.scanner])
  return (
    <div className="catalog">
      <div className="row">
        <input className="input" style={{ flex: 1 }} type="search" placeholder="Buscar producto, SKU o código" aria-label="Buscar producto" value={q} data-scanner="1"
          onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && results.length === 1) { onPick(results[0]); setQ('') } }} />
        {devices.scanner === 'camera' && <button className="btn" onClick={() => setCamera(true)} aria-label="Escanear con cámara">📷</button>}
      </div>
      <div className="grid" role="list">
        {results.map((i) => (
          <button key={i.variantId} role="listitem" className="product" onClick={() => onPick(i)}>
            <span className="name">{i.name}{i.variantLabel ? <span className="muted"> · {i.variantLabel}</span> : null}</span>
            <span className="row" style={{ justifyContent: 'space-between' }}>
              <span className="price">{money(i.price)}</span>
              {i.stock !== null && <span className={i.stock <= 0 ? 'error muted' : 'muted'}>{i.stock <= 0 ? 'Agotado' : `${i.stock} disp.`}</span>}
            </span>
          </button>
        ))}
        {!results.length && <p className="muted">Sin resultados.</p>}
      </div>
      {camera && <CameraScan onCode={(c) => { setCamera(false); byCode(c) }} onClose={() => setCamera(false)} />}
    </div>
  )
}

export function CartLines({ lines, onChange, editable = true }: { lines: CartLine[]; onChange: (l: CartLine[]) => void; editable?: boolean }) {
  const { money } = usePos()
  const [edit, setEdit] = useState<number | null>(null)
  const set = (i: number, patch: Partial<CartLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  return (
    <div className="cart-lines" aria-label="Carrito">
      {!lines.length && <p className="muted">Agrega productos tocándolos o escaneando su código.</p>}
      {lines.map((l, i) => {
        const oversold = l.stock !== null && !l.allowBackorder && l.qty > l.stock
        return (
          <div key={i} className="cart-line">
            <div>
              <div>{l.name}{l.variantLabel ? <span className="muted"> · {l.variantLabel}</span> : null}</div>
              <button className="muted" style={{ background: 'none', border: 0, padding: 0, textDecoration: l.unitPrice !== l.listPrice ? 'underline' : 'none' }} onClick={() => editable && setEdit(i)} aria-label={`Cambiar precio de ${l.name}`}>
                {money(l.unitPrice)} c/u{l.unitPrice !== l.listPrice ? ` (lista ${money(l.listPrice)})` : ''}
              </button>
              {l.note && <div className="muted">Nota: {l.note}</div>}
              {oversold && <div className="muted" style={{ color: 'var(--warn)' }}>Supera el stock de la réplica ({l.stock}).</div>}
            </div>
            <div className="col" style={{ alignItems: 'flex-end', gap: 4 }}>
              <strong>{money(l.qty * l.unitPrice)}</strong>
              {editable && (
                <div className="qty">
                  <button onClick={() => (l.qty <= 1 ? onChange(lines.filter((_, j) => j !== i)) : set(i, { qty: l.qty - 1 }))} aria-label={`Quitar uno de ${l.name}`}>−</button>
                  <span aria-label="Cantidad">{l.qty}</span>
                  <button onClick={() => set(i, { qty: l.qty + 1 })} aria-label={`Agregar uno de ${l.name}`}>+</button>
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
      <label className="field">Precio unitario<input className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
      <p className="muted" style={{ margin: 0 }}>Un precio menor al de lista requiere autorización de supervisor al cobrar.</p>
      <label className="field">Nota (cocina o recibo)<input className="input" maxLength={120} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <button className="btn primary" onClick={() => onSave({ unitPrice: Math.max(0, num(price)), note: note.trim() || undefined })}>Guardar</button>
    </Modal>
  )
}

export default function Sell() {
  const ctx = usePos()
  const { engine, money, decimals, goTo } = ctx
  const [lines, setLines] = useState<CartLine[]>([])
  const [discount, setDiscount] = useState(0)
  const [discountInput, setDiscountInput] = useState('')
  const [customer, setCustomer] = useState<PosCustomer | null>(null)
  const [picking, setPicking] = useState(false)
  const [paying, setPaying] = useState(false)
  const [receipt, setReceipt] = useState<string[] | null>(null)
  const totals = computeSaleTotals(lines, discount, 0, [], decimals)
  const applyDiscount = () => {
    const raw = discountInput.trim()
    const v = raw.endsWith('%') ? Math.round(totals.subtotal * num(raw) / 100) : num(raw)
    setDiscount(Math.max(0, Math.min(v, totals.subtotal)))
  }
  const clear = () => { setLines([]); setDiscount(0); setDiscountInput(''); setCustomer(null) }

  if (!engine.session) {
    return (
      <div className="center" style={{ minHeight: 'auto', width: '100%' }}>
        <div className="card narrow col"><h2 style={{ margin: 0 }}>Caja cerrada</h2><p className="muted">Abre la caja con la base de efectivo para empezar a vender.</p><button className="btn primary big" onClick={() => goTo('cash')}>Abrir caja</button></div>
      </div>
    )
  }

  return (
    <div className="sell">
      <CatalogPicker onPick={(i) => setLines((l) => addToCart(l, i))} />
      <aside className="cart">
        <div className="row" style={{ padding: 10, borderBottom: '1px solid var(--line)' }}>
          <button className="btn" style={{ flex: 1, textAlign: 'left' }} onClick={() => setPicking(true)}>{customer ? `👤 ${customer.name ?? customer.documentNumber}` : '👤 Cliente (opcional)'}</button>
          {customer && <button className="btn" aria-label="Quitar cliente" onClick={() => setCustomer(null)}>✕</button>}
          <button className="btn danger" disabled={!lines.length} onClick={clear}>Vaciar</button>
        </div>
        <CartLines lines={lines} onChange={setLines} />
        <div className="totals">
          <div className="line"><span>Subtotal</span><span>{money(totals.subtotal)}</span></div>
          <div className="row">
            <input className="input" style={{ flex: 1 }} placeholder="Descuento (monto o %)" aria-label="Descuento" value={discountInput} onChange={(e) => setDiscountInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') applyDiscount() }} />
            <button className="btn" onClick={applyDiscount} disabled={!lines.length}>Aplicar</button>
          </div>
          {totals.discount > 0 && <div className="line"><span>Descuento</span><span>−{money(totals.discount)}</span></div>}
          <div className="line grand"><span>Total</span><span>{money(totals.total)}</span></div>
          <button className="btn primary big block" disabled={!lines.length} onClick={() => setPaying(true)}>Cobrar</button>
        </div>
      </aside>
      {picking && <CustomerPicker onClose={() => setPicking(false)} onPick={(c) => { setCustomer(c); setPicking(false) }} />}
      {paying && (
        <PayModal total={totals.total} onClose={() => setPaying(false)} onPay={async (tenders) => {
          const r = await finalizeSale(ctx, { lines, discount: totals.discount, tip: 0, tenders, customer })
          if (!r.ok) return r.message
          setPaying(false); setReceipt(r.receipt); clear(); ctx.bump()
          return null
        }} />
      )}
      {receipt && <ReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />}
    </div>
  )
}

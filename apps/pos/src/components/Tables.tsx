'use client'
/**
 * E25 · HU-424 · Servicio en sala: cuentas abiertas por mesa (guardadas en el
 * equipo), envío de comandas a cocina (solo lo nuevo), cuenta dividida y
 * propina al cobrar.
 */
import { useState } from 'react'
import { computeSaleTotals, computePosBenefits, type PosCustomer } from '@merkiai/database/pos'
import type { Tab } from '@/lib/client/engine'
import { usePos } from './ui'
import { Icon } from './icon'
import { CatalogPicker, CartLines, PayModal, ReceiptModal, addToCart, finalizeSale, type CartLine, type Printable } from './Sell'
import { CustomerPicker } from './Customers'
import { tx } from '@/lib/client/i18n'

type TabCartLine = CartLine & { sentQty?: number }
const toCart = (t: Tab): TabCartLine[] => t.lines.map((l) => ({ ...l, stock: null, allowBackorder: true }))
const fromCart = (lines: TabCartLine[]): Tab['lines'] =>
  lines.map((l) => ({ variantId: l.variantId, name: l.name, variantLabel: l.variantLabel ?? '', qty: l.qty, unitPrice: l.unitPrice, listPrice: l.listPrice, ...(l.note ? { note: l.note } : {}), ...(l.modifiers?.length ? { modifiers: l.modifiers } : {}), ...(l.sentQty ? { sentQty: Math.min(l.sentQty, l.qty) } : {}) }))
const unsentQty = (l: Tab['lines'][number]) => Math.max(0, l.qty - (l.sentQty ?? 0))

export default function Tables() {
  const ctx = usePos()
  const { engine, money, decimals, sync, notify, bump, goTo } = ctx
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [mobileCart, setMobileCart] = useState(false) // HU-498 · cuenta como vista aparte en pantallas angostas
  const [paying, setPaying] = useState(false)
  const [customer, setCustomer] = useState<PosCustomer | null>(null)
  const [picking, setPicking] = useState(false)
  const [receipt, setReceipt] = useState<Printable | null>(null)
  const tables = engine.replica?.tables ?? []
  const tabs = engine.tabs
  const tab: Tab | null = open ? tabs[open] ?? { tableLabel: open, lines: [], openedAt: new Date().toISOString() } : null

  const save = async (label: string, t: Tab | null) => {
    const next = { ...engine.tabs }
    if (t && t.lines.length) next[label] = t
    else delete next[label]
    await engine.saveTabs(next); bump()
  }

  const sendToKitchen = async (t: Tab) => {
    const pending = t.lines.filter((l) => unsentQty(l) > 0)
    if (!pending.length) return notify(tx("No hay productos nuevos para cocina."), 'error')
    await engine.enqueue('kitchen_ticket', { tableLabel: t.tableLabel, items: pending.map((l) => ({ name: l.variantLabel ? `${l.name} ${l.variantLabel}` : l.name, qty: unsentQty(l), ...(l.modifiers?.length ? { modifiers: l.modifiers.map((m) => m.name) } : {}), ...(l.note ? { note: l.note } : {}) })), note: null })
    await save(t.tableLabel, { ...t, lines: t.lines.map((l) => ({ ...l, sentQty: l.qty })) })
    sync(); notify(tx("Comanda enviada a cocina"))
  }

  const receiptModal = receipt && <ReceiptModal print={receipt} onClose={() => setReceipt(null)} />

  if (!tables.length) return <div className="center" style={{ minHeight: 'auto', width: '100%' }}><p className="muted">{tx("No hay mesas configuradas. Créalas en el panel: Punto de venta → Mesas.")}</p></div>

  if (!tab) {
    return (
      <div className="page">
        <div className="table-grid">
          {tables.map((t) => {
            const busy = tabs[t.label]
            const total = busy ? busy.lines.reduce((n, l) => n + l.qty * (l.unitPrice + (l.modifiers ?? []).reduce((m, x) => m + x.priceDelta, 0)), 0) : 0
            return (
              <button key={t.id} className={`table-btn ${busy ? 'busy' : ''}`} onClick={() => setOpen(t.label)} aria-label={`Mesa ${t.label}${busy ? `, cuenta abierta ${money(total)}` : ', libre'}`}>
                <div>{t.label}</div>
                <div className="muted">{busy ? money(total) : tx(`${t.seats} puestos`)}</div>
              </button>
            )
          })}
        </div>
        {receiptModal}
      </div>
    )
  }

  const cart = toCart(tab)
  // HU-499 · promociones vigentes también en la cuenta de la mesa.
  const catalog = engine.replica?.catalog ?? []
  const benefits = computePosBenefits(cart, (id) => catalog.find((c) => c.variantId === id), engine.replica?.config.promotions ?? [], null, decimals)
  const totals = computeSaleTotals(cart, benefits.total, 0, [], decimals)
  const unsent = tab.lines.some((l) => unsentQty(l) > 0)
  const itemCount = cart.reduce((n, l) => n + l.qty, 0)
  return (
    <div className={`sell${mobileCart ? ' cart-open' : ''}`}>
      <div className="catalog">
        <div className="row"><button className="btn" onClick={() => { setOpen(null); setAdding(false) }}><Icon name="chevron-left" />{tx("Mesas")}</button><h2 className="h-section">{tx('Mesa {l}', { l: tab.tableLabel })}</h2></div>
        {adding ? (
          <>
            <button className="btn" onClick={() => setAdding(false)}>{tx("Listo")}</button>
            <CatalogPicker onPick={(i, m, w, t) => void save(tab.tableLabel, { ...tab, lines: fromCart(addToCart(cart, i, m, w, t)) })} />
          </>
        ) : (
          <div className="col">
            <button className="btn big" onClick={() => setAdding(true)}><Icon name="plus" />{tx("Agregar productos")}</button>
            <button className="btn big" disabled={!unsent} onClick={() => void sendToKitchen(tab)}>{tx('Enviar a cocina')}{unsent ? ' ' + tx('(nuevos)') : ''}</button>
            <button className="btn" onClick={() => setPicking(true)}><Icon name="customer" />{customer ? customer.name : tx('Cliente (opcional)')}</button>
          </div>
        )}
        <div className="cart-bar"><button className="btn primary" onClick={() => setMobileCart(true)}>{tx('Ver cuenta ({n}) · {t}', { n: itemCount, t: money(totals.total) })}</button></div>
      </div>
      <aside className="cart" aria-label={tx('Cuenta')}>
        <div className="cart-back" style={{ padding: '10px 14px 0' }}><button className="btn block" onClick={() => setMobileCart(false)}><Icon name="chevron-left" />{tx('Volver a la mesa')}</button></div>
        <CartLines lines={cart} onChange={(l) => void save(tab.tableLabel, { ...tab, lines: fromCart(l) })} />
        <div className="totals">
          {benefits.promotions.map((p) => <div key={p.promotionId} className="line success"><span>{p.name}</span><span>−{money(p.amount)}</span></div>)}
          <div className="line grand"><span>{tx("Cuenta")}</span><span>{money(totals.total)}</span></div>
          <button className="btn primary big block" disabled={!cart.length} onClick={() => (engine.session ? setPaying(true) : goTo('cash'))}>{engine.session ? tx('Cobrar') : tx('Abre la caja para cobrar')}</button>
        </div>
      </aside>
      {picking && <CustomerPicker onClose={() => setPicking(false)} onPick={(c) => { setCustomer(c); setPicking(false) }} />}
      {paying && (
        <PayModal total={totals.total} allowTip customer={customer} onClose={() => setPaying(false)} onPay={async (tenders, tip) => {
          const r = await finalizeSale(ctx, { lines: cart, discount: 0, benefits, tip, tenders, customer, tableLabel: tab.tableLabel })
          if (!r.ok) return r.message
          await save(tab.tableLabel, null)
          setPaying(false); setReceipt(r.print); setCustomer(null); setOpen(null); setMobileCart(false)
          return null
        }} />
      )}
      {receiptModal}
    </div>
  )
}

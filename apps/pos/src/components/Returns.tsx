'use client'
/**
 * E25 · HU-423 / HU-480 / HU-484 · Devoluciones y cambios: desde el historial de
 * esta caja (sin conexión) o buscando el tiquete de cualquier caja (en línea).
 * La devolución de dinero siempre pide supervisor; el cambio se termina en Vender.
 * HU-502 · también devuelve compras en línea (por número de pedido, en línea).
 */
import { useState } from 'react'
import { roundMoney, exchangeCredit, webReturnCredit, type PosWebReturnOrder, type WebReturnMethod, type WebReturnPayload } from '@merkiai/database/pos'
import { Modal, usePos } from './ui'
import { printableFor } from './Sell'
import { tx, getLocale } from '@/lib/client/i18n'

interface Sale { ref: string; ticket: string; total: number; tip: number; refunded: number; customerId: string | null; lines: Array<{ variantId: number; name: string; qty: number; price: number }>; local: boolean }
const METHODS: Array<['cash' | 'store_credit' | 'card_terminal', string]> = [['cash', tx('Efectivo')], ['store_credit', tx('Saldo a favor')], ['card_terminal', tx('Reverso en datáfono')]]

export default function Returns() {
  const ctx = usePos()
  const { engine, money, notify, goTo } = ctx
  const [q, setQ] = useState('')
  const [sale, setSale] = useState<Sale | null>(null)
  const [busy, setBusy] = useState(false)
  const [webQ, setWebQ] = useState('')
  const [web, setWeb] = useState<PosWebReturnOrder | null>(null)
  const local = engine.history.filter((h) => !q.trim() || h.ticket.includes(q.trim().toUpperCase())).slice(0, 50)

  const lookup = async () => {
    const t = q.trim().toUpperCase()
    if (!/^[A-Z0-9]{1,6}-\d{1,9}$/.test(t)) return notify(tx("Escribe el tiquete completo, por ejemplo C01-000123."), 'error')
    const mine = engine.history.find((h) => h.ticket === t)
    if (mine) return setSale({ ref: mine.eventId, ticket: mine.ticket, total: mine.total, tip: mine.tip ?? 0, refunded: mine.returned, customerId: mine.customerId ?? null, lines: mine.lines, local: true })
    setBusy(true)
    try {
      const r = await engine.request(`/api/pos/sales?ticket=${encodeURIComponent(t)}`)
      const d = await r.json().catch(() => ({})) as { sale?: Omit<Sale, 'local' | 'tip'> & { tip?: number }; error?: { message?: string } }
      if (!r.ok || !d.sale) notify(d.error?.message ?? tx('No encontramos esa venta.'), 'error')
      else setSale({ ...d.sale, tip: d.sale.tip ?? 0, local: false })
    } catch { notify(tx("Sin conexión: solo puedes devolver ventas de esta caja."), 'error') }
    setBusy(false)
  }

  const lookupWeb = async () => {
    const n = webQ.trim().toUpperCase()
    if (!/^[A-Z0-9-]{3,30}$/.test(n)) return notify(tx("Escribe el número del pedido en línea."), 'error')
    setBusy(true)
    try {
      const r = await engine.request(`/api/pos/web-orders?number=${encodeURIComponent(n)}`)
      const d = await r.json().catch(() => ({})) as { order?: PosWebReturnOrder; error?: { message?: string } }
      if (!r.ok || !d.order) notify(d.error?.message ?? tx('No encontramos ese pedido en línea.'), 'error')
      else if (d.order.blocked) notify(tx('No se puede devolver: {r}.', { r: d.order.blocked }), 'error')
      else setWeb(d.order)
    } catch { notify(tx("Las compras en línea se devuelven con conexión."), 'error') }
    setBusy(false)
  }

  if (!engine.session) return <div className="center" style={{ minHeight: 'auto', width: '100%' }}><div className="card narrow col"><p>{tx("Abre la caja para registrar devoluciones.")}</p><button className="btn primary" onClick={() => goTo('cash')}>{tx("Ir a Caja")}</button></div></div>

  return (
    <div className="scroll" style={{ padding: 14, width: '100%' }}>
      <div className="col" style={{ width: 'min(720px, 100%)' }}>
        <div className="row">
          <input className="input" style={{ flex: 1 }} placeholder={tx("Número de tiquete")} aria-label={tx("Número de tiquete")} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void lookup() }} />
          <button className="btn primary" disabled={busy} onClick={() => void lookup()}>{tx("Buscar")}</button>
        </div>
        <h2 style={{ fontSize: 16, margin: '8px 0 0' }}>{tx("Compra en línea")}</h2>
        <div className="row">
          <input className="input" style={{ flex: 1 }} placeholder={tx("Número del pedido en línea")} aria-label={tx("Número del pedido en línea")} value={webQ} onChange={(e) => setWebQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void lookupWeb() }} />
          <button className="btn" disabled={busy} onClick={() => void lookupWeb()}>{tx("Buscar pedido")}</button>
        </div>
        <h2 style={{ fontSize: 16, margin: '8px 0 0' }}>{tx("Ventas recientes de esta caja")}</h2>
        <div className="list">
          {local.map((h) => (
            <button key={h.eventId} className="btn" style={{ textAlign: 'left', display: 'flex', justifyContent: 'space-between' }} onClick={() => setSale({ ref: h.eventId, ticket: h.ticket, total: h.total, tip: h.tip ?? 0, refunded: h.returned, customerId: h.customerId ?? null, lines: h.lines, local: true })}>
              <span>{h.ticket} <span className="muted">· {new Date(h.at).toLocaleString(getLocale())}</span></span>
              <span>{money(h.total)}{h.returned > 0 && <span className="muted"> (devuelto {money(h.returned)})</span>}</span>
            </button>
          ))}
          {!local.length && <p className="muted">{tx("Sin ventas.")}</p>}
        </div>
      </div>
      {web && <WebReturnModal order={web} onClose={() => setWeb(null)} onDone={() => { setWeb(null); setWebQ(''); ctx.bump() }} />}
      {sale && <ReturnModal sale={sale} onClose={() => setSale(null)} onDone={() => { setSale(null); ctx.bump() }} />}
    </div>
  )
}

function ReturnModal({ sale, onClose, onDone }: { sale: Sale; onClose: () => void; onDone: () => void }) {
  const ctx = usePos()
  const { engine, operator, money, decimals, supervisor, sync, notify, devices, setExchange, goTo } = ctx
  const [qty, setQty] = useState<Record<number, number>>({})
  const [method, setMethod] = useState<'cash' | 'store_credit' | 'card_terminal'>('cash')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const available = roundMoney(sale.total - sale.refunded, decimals)
  const picked = sale.lines.map((l, i) => ({ variantId: l.variantId, qty: qty[i] ?? 0 })).filter((l) => l.qty > 0)
  // Lo que se devuelve vale lo pagado: prorratea el descuento global (igual que el servidor).
  const amount = exchangeCredit({ lines: sale.lines, total: sale.total, tip: sale.tip, refunded: sale.refunded }, picked, decimals)
  const local = engine.history.find((h) => h.eventId === sale.ref)
  const startExchange = () => {
    if (!(amount > 0)) return setError(tx("Elige lo que el cliente devuelve."))
    if (reason.trim().length < 3) return setError(tx("Escribe el motivo (p. ej. «talla»)."))
    setExchange({ originalRef: sale.ref, originalTicket: sale.ticket, local: sale.local, customerId: sale.customerId, credit: amount, reason: reason.trim().slice(0, 200),
      lines: sale.lines.map((l, i) => ({ ...l, qty: qty[i] ?? 0 })).filter((l) => l.qty > 0) })
    onClose(); goTo('sell'); notify(tx("Agrega lo que se lleva el cliente"))
  }
  const submit = async () => {
    if (!(amount > 0)) return setError(tx("Elige los productos a devolver."))
    if (reason.trim().length < 3) return setError(tx("Escribe el motivo."))
    const sup = await supervisor(tx(`Devolución de ${money(amount)} del tiquete ${sale.ticket}.`))
    if (!sup) return setError(tx("Devolución no autorizada."))
    const session = engine.session!
    await engine.enqueue('return', {
      saleRef: sale.ref, ticket: sale.ticket, sessionRef: session.ref, operatorId: operator.id, supervisorId: sup.id, amount, method, reason: reason.trim().slice(0, 200),
      lines: sale.lines.map((l, i) => ({ variantId: l.variantId, qty: qty[i] ?? 0 })).filter((l) => l.qty > 0),
    })
    if (sale.local) await engine.markReturned(sale.ref, amount)
    if (method === 'cash') { await engine.addMovement({ sessionRef: session.ref, kind: 'out', amount, reason: tx(`Devolución ${sale.ticket}`), at: new Date().toISOString() }); void devices.drawer.open() }
    sync(); notify(tx(`Devolución de ${money(amount)} registrada`)); onDone()
  }
  return (
    <Modal title={tx(`Devolver · ${sale.ticket}`)} onClose={onClose}>
      <p className="muted" style={{ margin: 0 }}>{tx('Total {t} · disponible para devolver {a}', { t: money(sale.total), a: money(available) })}</p>
      <div className="list">
        {sale.lines.map((l, i) => (
          <div key={i} className="row">
            <span style={{ flex: 1 }}>{l.name} <span className="muted">· {l.qty} × {money(l.price)}</span></span>
            <div className="qty">
              <button onClick={() => setQty({ ...qty, [i]: Math.max(0, (qty[i] ?? 0) - 1) })} aria-label={tx(`Menos ${l.name}`)}>−</button>
              <span>{qty[i] ?? 0}</span>
              <button onClick={() => setQty({ ...qty, [i]: Math.min(l.qty, (qty[i] ?? 0) + 1) })} aria-label={tx(`Más ${l.name}`)}>+</button>
            </div>
          </div>
        ))}
      </div>
      <div className="row" role="radiogroup" aria-label={tx("Cómo se reembolsa")}>
        {METHODS.map(([m, label]) => <button key={m} role="radio" aria-checked={method === m} className={`btn ${method === m ? 'primary' : ''}`} onClick={() => setMethod(m)}>{label}</button>)}
      </div>
      <label className="field">{tx("Motivo")}<input className="input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="btn primary big" style={{ flex: 1 }} disabled={!(amount > 0)} onClick={startExchange}>{tx("Cambiar por otro producto")}</button>
        <button className="btn big" style={{ flex: 1 }} disabled={!(amount > 0)} onClick={() => void submit()}>{tx('Devolver {m}', { m: money(amount) })}</button>
      </div>
      {local && <button className="btn" onClick={() => void devices.printer.print(printableFor(ctx, local, null).gift)}>{tx("Imprimir recibo de regalo")}</button>}
    </Modal>
  )
}

const WEB_METHODS: Record<WebReturnMethod, string> = { original: tx('Medio de pago original'), store_credit: tx('Saldo a favor'), cash: tx('Efectivo') }

/** HU-502 · devolución en tienda de una compra en línea: reingresa a esta sede. */
function WebReturnModal({ order, onClose, onDone }: { order: PosWebReturnOrder; onClose: () => void; onDone: () => void }) {
  const { engine, operator, money, decimals, supervisor, sync, notify, devices } = usePos()
  const [qty, setQty] = useState<Record<number, number>>({})
  const [method, setMethod] = useState<WebReturnMethod>(order.methods[0] ?? 'cash')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const picked = order.lines.map((l, i) => ({ variantId: l.variantId, qty: qty[i] ?? 0 })).filter((l) => l.qty > 0)
  const amount = webReturnCredit({ lines: order.lines, total: order.total, shipping: order.shipping, refunded: order.refunded }, picked, decimals)
  const submit = async () => {
    if (!(amount > 0)) return setError(tx("Elige los productos a devolver."))
    if (reason.trim().length < 3) return setError(tx("Escribe el motivo."))
    const sup = await supervisor(tx('Devolución de {m} del pedido en línea {n}.', { m: money(amount), n: order.orderNumber }))
    if (!sup) return setError(tx("Devolución no autorizada."))
    setBusy(true)
    const session = engine.session!
    await engine.enqueue<WebReturnPayload>('web_return', {
      orderId: order.id, orderNumber: order.orderNumber, sessionRef: session.ref, operatorId: operator.id, supervisorId: sup.id,
      amount, method, reason: reason.trim().slice(0, 200), lines: picked,
    })
    if (method === 'cash') { await engine.addMovement({ sessionRef: session.ref, kind: 'out', amount, reason: tx('Devolución pedido {n}', { n: order.orderNumber }), at: new Date().toISOString() }); void devices.drawer.open() }
    sync(); setBusy(false)
    notify(method === 'original' ? tx('Devolución registrada: el reembolso de {m} se envía a la pasarela', { m: money(amount) }) : tx('Devolución de {m} registrada', { m: money(amount) }))
    onDone()
  }
  return (
    <Modal title={tx('Devolver pedido en línea · {n}', { n: order.orderNumber })} onClose={onClose}>
      <p className="muted" style={{ margin: 0 }}>{tx('{c} · total {t} · disponible {a}', { c: order.customerName, t: money(order.total), a: money(roundMoney(order.total - order.refunded, decimals)) })}</p>
      {order.shipping > 0 && <p className="muted" style={{ margin: 0 }}>{tx('El envío ({s}) no se devuelve en tienda.', { s: money(order.shipping) })}</p>}
      <div className="list">
        {order.lines.map((l, i) => (
          <div key={i} className="row">
            <span style={{ flex: 1 }}>{l.name} <span className="muted">· {l.qty} × {money(l.price)}</span></span>
            <div className="qty">
              <button onClick={() => setQty({ ...qty, [i]: Math.max(0, (qty[i] ?? 0) - 1) })} aria-label={tx(`Menos ${l.name}`)}>−</button>
              <span>{qty[i] ?? 0}</span>
              <button onClick={() => setQty({ ...qty, [i]: Math.min(l.qty, (qty[i] ?? 0) + 1) })} aria-label={tx(`Más ${l.name}`)}>+</button>
            </div>
          </div>
        ))}
      </div>
      <div className="row" role="radiogroup" aria-label={tx("Cómo se reembolsa")}>
        {order.methods.map((m) => <button key={m} role="radio" aria-checked={method === m} className={`btn ${method === m ? 'primary' : ''}`} onClick={() => setMethod(m)}>{WEB_METHODS[m]}</button>)}
      </div>
      <p className="muted" style={{ margin: 0 }}>{tx("Las unidades vuelven al inventario de esta sede.")}</p>
      <label className="field">{tx("Motivo")}<input className="input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary big" disabled={busy || !(amount > 0)} onClick={() => void submit()}>{tx('Devolver {m}', { m: money(amount) })}</button>
    </Modal>
  )
}

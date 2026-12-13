'use client'
/**
 * E25 · HU-501 · Pedidos web con retiro en esta sede: buscar por número o
 * cliente, verificar y entregar. Si el pedido no estaba pagado se cobra aquí
 * (entra al arqueo por su medio de pago). La consulta es en línea; la entrega
 * se encola como evento idempotente.
 */
import { useCallback, useEffect, useState } from 'react'
import type { CashInMethod, PickupDeliverPayload, PosPickupOrder } from '@merkiai/database/pos'
import { Modal, usePos } from './ui'
import { MethodPicker } from './Receivables'
import { tx, getLocale } from '@/lib/client/i18n'

export default function Pickups() {
  const { engine, money, notify } = usePos()
  const [q, setQ] = useState('')
  const [orders, setOrders] = useState<PosPickupOrder[] | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<PosPickupOrder | null>(null)
  const load = useCallback(async (term = '') => {
    setBusy(true); setMsg('')
    try {
      const r = await engine.request(`/api/pos/pickups?${new URLSearchParams({ q: term.trim() })}`)
      const d = await r.json()
      if (!r.ok) setMsg(d.error?.message ?? tx('No se pudieron consultar los pedidos.'))
      else setOrders(d.orders as PosPickupOrder[])
    } catch { setMsg(tx('Sin conexión: los pedidos web solo se consultan en línea.')) }
    setBusy(false)
  }, [engine])
  useEffect(() => { void load() }, [load])
  return (
    <div className="col" style={{ padding: 12, width: '100%', maxWidth: 900, margin: '0 auto' }}>
      <h2 style={{ margin: 0 }}>{tx('Pedidos web para recoger')}</h2>
      <div className="row">
        <input className="input" style={{ flex: 1 }} type="search" placeholder={tx('Número de pedido o nombre del cliente')} aria-label={tx('Buscar pedido')} value={q}
          onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void load(q) }} />
        <button className="btn" disabled={busy} onClick={() => void load(q)}>{tx('Buscar')}</button>
      </div>
      {msg && <p className="error" role="alert">{msg}</p>}
      {orders && !orders.length && <p className="muted">{tx('No hay pedidos por entregar en esta sede.')}</p>}
      <div className="list" aria-live="polite">
        {(orders ?? []).map((o) => (
          <button key={o.id} className="card row" style={{ textAlign: 'left', justifyContent: 'space-between' }} onClick={() => setOpen(o)}>
            <span className="col" style={{ gap: 2 }}>
              <strong>{o.orderNumber} · {o.customerName}</strong>
              <span className="muted">{new Date(o.createdAt).toLocaleString(getLocale())} · {tx('{n} productos', { n: o.items.reduce((n, i) => n + i.qty, 0) })}{o.status === 'shipped' ? ' · ' + tx('Listo para retiro') : ''}</span>
            </span>
            <span className="col" style={{ alignItems: 'flex-end', gap: 2 }}>
              <strong>{money(o.total)}</strong>
              <span className={o.paid ? 'success' : 'error'}>{o.paid ? tx('Pagado') : tx('Por cobrar')}</span>
            </span>
          </button>
        ))}
      </div>
      {open && <DeliverModal order={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); notify(tx('Pedido {n} entregado', { n: open.orderNumber })); setOrders((all) => (all ?? []).filter((x) => x.id !== open.id)) }} />}
    </div>
  )
}

function DeliverModal({ order, onClose, onDone }: { order: PosPickupOrder; onClose: () => void; onDone: () => void }) {
  const ctx = usePos()
  const { engine, money, operator, sync, devices } = ctx
  const [method, setMethod] = useState<CashInMethod>('cash')
  const [reference, setReference] = useState('')
  const [checked, setChecked] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const deliver = async () => {
    if (!engine.session) { setError(tx('Abre la caja antes de entregar pedidos.')); return }
    setBusy(true); setError('')
    await engine.enqueue<PickupDeliverPayload>('pickup_deliver', {
      orderId: order.id, orderNumber: order.orderNumber, sessionRef: engine.session.ref, operatorId: operator.id,
      collected: order.paid ? null : { amount: order.total, method, reference: reference.trim().slice(0, 60) || null },
    })
    if (!order.paid) {
      await engine.addMovement({ sessionRef: engine.session.ref, kind: 'in', amount: order.total, reason: tx('Pedido web {n}', { n: order.orderNumber }), at: new Date().toISOString(), method })
      if (method === 'cash') void devices.drawer.open()
    }
    sync()
    setBusy(false)
    onDone()
  }
  return (
    <Modal title={tx('Entregar pedido {n}', { n: order.orderNumber })} onClose={onClose}>
      <p style={{ margin: 0 }}><strong>{order.customerName}</strong>{order.phoneTail ? <span className="muted"> · {tx('teléfono terminado en {d}', { d: order.phoneTail })}</span> : null}</p>
      <div className="list">
        {order.items.map((i, k) => <div key={k} className="row" style={{ justifyContent: 'space-between' }}><span>{i.qty} × {i.name}</span></div>)}
      </div>
      <div className="line" style={{ display: 'flex', justifyContent: 'space-between' }}><span>{tx('Total')}</span><strong>{money(order.total)}</strong></div>
      {order.paid ? (
        <p className="success" style={{ margin: 0 }}>{tx('Pagado en línea: solo se entrega.')}</p>
      ) : (
        <>
          <p className="muted" style={{ margin: 0 }}>{tx('El pedido no está pagado: cobra {m} antes de entregar.', { m: money(order.total) })}</p>
          <MethodPicker value={method} onChange={setMethod} />
          {method !== 'cash' && <input className="input" placeholder={tx('Referencia / aprobación (opcional)')} aria-label={tx('Referencia')} value={reference} onChange={(e) => setReference(e.target.value)} />}
        </>
      )}
      <label className="row"><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> {tx('Verifiqué la identidad de quien recoge y los productos')}</label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary big" disabled={busy || !checked} onClick={() => void deliver()}>{order.paid ? tx('Entregar') : tx('Cobrar {m} y entregar', { m: money(order.total) })}</button>
    </Modal>
  )
}

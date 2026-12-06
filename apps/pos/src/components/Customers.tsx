'use client'
/**
 * E25 · HU-429 · Clientes en la caja: búsqueda sobre la réplica cifrada (índice
 * ciego por documento/teléfono), alta con consentimiento explícito y registro de
 * consulta (auditoría). Los datos nunca se guardan en claro en el equipo.
 */
import { useEffect, useState } from 'react'
import type { PosCustomer } from '@merkiai/database/pos'
import { Modal, usePos } from './ui'
import { PaymentModal } from './Receivables'
import { tx } from '@/lib/client/i18n'

const DOC_TYPES: Array<[string, string]> = [['CC', tx('Cédula de ciudadanía')], ['NIT', 'NIT'], ['CE', tx('Cédula de extranjería')], ['PAS', tx('Pasaporte')], ['TI', tx('Tarjeta de identidad')]]
const mask = (s: string | null) => (s ? s.replace(/.(?=.{3})/g, '•') : '—')

function useCustomerSearch(q: string) {
  const { engine, keys } = usePos()
  const [results, setResults] = useState<PosCustomer[]>([])
  useEffect(() => {
    let alive = true
    const h = setTimeout(() => { void engine.searchCustomers(keys, q).then((r) => { if (alive) setResults(r) }) }, 200)
    return () => { alive = false; clearTimeout(h) }
  }, [engine, keys, q])
  return results
}

export function NewCustomerForm({ initial, onCreated }: { initial?: string; onCreated: (c: PosCustomer) => void }) {
  const { engine, keys, operator, sync, notify } = usePos()
  const digits = initial && /\d{5,}/.test(initial) ? initial.replace(/\D/g, '') : ''
  const [f, setF] = useState({ name: digits ? '' : initial ?? '', documentType: 'CC', documentNumber: digits, email: '', phone: '', consent: false })
  const [error, setError] = useState('')
  const save = async () => {
    if (f.name.trim().length < 2) return setError(tx("Escribe el nombre."))
    if (!/^[A-Za-z0-9-]{4,20}$/.test(f.documentNumber.trim())) return setError(tx("Documento inválido."))
    if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) return setError(tx("Correo inválido."))
    if (!f.consent) return setError(tx("El cliente debe autorizar el tratamiento de sus datos."))
    const c = await engine.createCustomer(keys, { name: f.name.trim().slice(0, 120), documentType: f.documentType, documentNumber: f.documentNumber.trim(), email: f.email.trim() || null, phone: f.phone.trim() || null, operatorId: operator.id })
    sync(); notify(tx("Cliente registrado")); onCreated(c)
  }
  return (
    <div className="col">
      <label className="field">{tx("Nombre completo")}<input className="input" autoComplete="off" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <div className="row">
        <label className="field" style={{ width: 150 }}>{tx("Tipo")}<select className="input" value={f.documentType} onChange={(e) => setF({ ...f, documentType: e.target.value })}>{DOC_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="field" style={{ flex: 1 }}>{tx("Número")}<input className="input" autoComplete="off" inputMode="text" value={f.documentNumber} onChange={(e) => setF({ ...f, documentNumber: e.target.value })} /></label>
      </div>
      <label className="field">{tx("Correo (para la factura electrónica)")}<input className="input" type="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
      <label className="field">{tx("Teléfono")}<input className="input" type="tel" autoComplete="off" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
      <label className="row" style={{ alignItems: 'flex-start' }}>
        <input type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} style={{ width: 22, height: 22 }} />
        <span className="muted">{tx("El cliente autoriza el tratamiento de sus datos personales según la política de la tienda (Ley 1581 de 2012).")}</span>
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" onClick={save}>{tx("Registrar cliente")}</button>
    </div>
  )
}

export function CustomerPicker({ onPick, onClose }: { onPick: (c: PosCustomer) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const results = useCustomerSearch(q)
  return (
    <Modal title={creating ? tx('Nuevo cliente') : tx('Cliente')} onClose={onClose}>
      {creating ? <NewCustomerForm initial={q} onCreated={onPick} /> : (
        <>
          <input className="input" type="search" autoComplete="off" placeholder={tx("Documento, teléfono o nombre")} aria-label={tx("Buscar cliente")} value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="list">
            {results.map((c) => <button key={c.id} className="btn" style={{ textAlign: 'left' }} onClick={() => onPick(c)}>{c.name ?? tx('Sin nombre')} <span className="muted">· {c.documentType} {mask(c.documentNumber)}</span></button>)}
            {q.trim() && !results.length && <p className="muted">{tx("No está en esta caja.")}</p>}
          </div>
          <button className="btn" onClick={() => setCreating(true)}>{tx("+ Registrar cliente nuevo")}</button>
        </>
      )}
    </Modal>
  )
}

/** Pestaña Clientes: buscar, ver (auditado) y registrar. */
export default function Customers() {
  const { engine, operator, sync, money } = usePos()
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const [open, setOpen] = useState<PosCustomer | null>(null)
  const [paying, setPaying] = useState<PosCustomer | null>(null)
  const results = useCustomerSearch(q)
  const view = async (c: PosCustomer) => {
    setOpen(c)
    if (!c.id.startsWith('local:')) { await engine.enqueue('customer_lookup', { customerId: c.id, operatorId: operator.id }); sync() }
  }
  return (
    <div className="scroll" style={{ padding: 14, width: '100%' }}>
      <div className="col narrow" style={{ width: 'min(720px, 100%)' }}>
        <div className="row">
          <input className="input" style={{ flex: 1 }} type="search" autoComplete="off" placeholder={tx("Documento, teléfono o nombre")} aria-label={tx("Buscar cliente")} value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn primary" onClick={() => setCreating(true)}>{tx("Nuevo")}</button>
        </div>
        <p className="muted" style={{ margin: 0 }}>{tx("Los datos están cifrados en este equipo. Cada consulta queda registrada.")}</p>
        <div className="list">
          {results.map((c) => <button key={c.id} className="btn" style={{ textAlign: 'left' }} onClick={() => void view(c)}>{c.name ?? tx('Sin nombre')} <span className="muted">· {c.documentType} {mask(c.documentNumber)}</span></button>)}
        </div>
      </div>
      {creating && <Modal title={tx("Nuevo cliente")} onClose={() => setCreating(false)}><NewCustomerForm initial={q} onCreated={() => setCreating(false)} /></Modal>}
      {paying && <PaymentModal customer={paying} onClose={() => setPaying(null)} onDone={() => setPaying(null)} />}
      {open && (
        <Modal title={open.name ?? tx('Cliente')} onClose={() => setOpen(null)}>
          <dl className="col" style={{ margin: 0 }}>
            <div><dt className="muted">{tx("Documento")}</dt><dd style={{ margin: 0 }}>{open.documentType} {open.documentNumber}</dd></div>
            <div><dt className="muted">{tx("Correo")}</dt><dd style={{ margin: 0 }}>{open.email ?? '—'}</dd></div>
            <div><dt className="muted">{tx("Teléfono")}</dt><dd style={{ margin: 0 }}>{open.phone ?? '—'}</dd></div>
            <div><dt className="muted">{tx("Saldo a favor")}</dt><dd style={{ margin: 0 }}>{money(open.storeCredit)}</dd></div>
            <div><dt className="muted">{tx("Puntos")}</dt><dd style={{ margin: 0 }}>{open.points}</dd></div>
            {engine.replica?.config.credit && <div><dt className="muted">{tx("Deuda en cartera")}</dt><dd style={{ margin: 0 }}>{money(open.debt ?? 0)}{open.creditLimit != null ? ' ' + tx(`· cupo ${money(open.creditLimit)}`) : ''}</dd></div>}
          </dl>
          {engine.replica?.config.credit && <button className="btn primary" disabled={!engine.session} onClick={() => { setPaying(open); setOpen(null) }}>{engine.session ? tx('Registrar abono') : tx('Abre la caja para recibir abonos')}</button>}
        </Modal>
      )}
    </div>
  )
}

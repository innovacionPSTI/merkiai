'use client'
/**
 * E25 · HU-508 · Recepción de mercancía y conteos cíclicos desde la caja, con el
 * mismo buscador y lector de códigos que Vender. Todo queda en la sede de esta
 * caja y requiere supervisor. La recepción funciona sin conexión (evento en
 * cola); el conteo consulta en línea lo esperado y el servidor recalcula la
 * diferencia al aplicarlo.
 */
import { useState } from 'react'
import { countAdjustments, MAX_STOCK_LINES, type PosCatalogItem, type PosExpectedStock, type StockCountPayload, type StockReceivePayload, type LineTrace } from '@merkiai/database/pos'
import { usePos } from './ui'
import { Icon } from './icon'
import { CatalogPicker } from './Sell'
import { tx } from '@/lib/client/i18n'

type Mode = 'receive' | 'count'
interface Line { variantId: number; name: string; qty: number; trace?: LineTrace | null }

export default function Inventory() {
  const { engine, operator, supervisor, sync, notify } = usePos()
  const [mode, setMode] = useState<Mode>('receive')
  const [lines, setLines] = useState<Line[]>([])
  const [reference, setReference] = useState('')
  const [expected, setExpected] = useState<PosExpectedStock[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [mobileList, setMobileList] = useState(false)

  const add = (i: PosCatalogItem, weight?: number, trace?: LineTrace & { qty?: number }) => {
    setExpected(null)
    const step = weight ?? 1
    // HU-511 · lo recibido con lote o seriales va en su propia línea.
    if (trace) {
      const { qty: tq, ...t } = trace
      const qty = t.serials?.length ? t.serials.length : Math.max(1, tq ?? 1)
      const label = t.serials?.length ? ` · S/N ${t.serials.join(', ')}` : t.lot ? ` · ${tx('Lote')} ${t.lot}${t.expiresOn ? ` (${tx('vence')} ${t.expiresOn})` : ''}` : ''
      setLines((ls) => [...ls, { variantId: i.variantId, name: (i.variantLabel ? `${i.name} · ${i.variantLabel}` : i.name) + label, qty, trace: t }])
      return
    }
    setLines((ls) => {
      const at = ls.findIndex((l) => l.variantId === i.variantId && !l.trace)
      if (at >= 0) return ls.map((l, j) => (j === at ? { ...l, qty: Math.round((l.qty + step) * 1000) / 1000 } : l))
      if (ls.length >= MAX_STOCK_LINES) { notify(tx('Máximo {n} productos por registro.', { n: MAX_STOCK_LINES }), 'error'); return ls }
      return [...ls, { variantId: i.variantId, name: (i.variantLabel ? `${i.name} · ${i.variantLabel}` : i.name) + (i.byWeight ? ` (${i.byWeight})` : ''), qty: step }]
    })
  }
  const setQty = (i: number, qty: number) => { setExpected(null); setLines((ls) => ls.map((l, j) => (j === i ? { ...l, qty: Math.max(0, Math.min(100000, Math.round(qty * 1000) / 1000 || 0)) } : l))) }
  const remove = (i: number) => { setExpected(null); setLines((ls) => ls.filter((_, j) => j !== i)) }
  const switchMode = (m: Mode) => { setMode(m); setLines([]); setExpected(null); setError('') }

  const review = async () => {
    setBusy(true); setError('')
    try {
      const r = await engine.request(`/api/pos/inventory?variants=${lines.map((l) => l.variantId).join(',')}`)
      const d = await r.json().catch(() => ({})) as { expected?: PosExpectedStock[]; error?: { message?: string } }
      if (!r.ok || !d.expected) setError(d.error?.message ?? tx('No se pudo consultar el inventario de la sede.'))
      else setExpected(d.expected)
    } catch { setError(tx('El conteo necesita conexión para comparar con lo esperado.')) }
    setBusy(false)
  }

  const submit = async () => {
    setError('')
    const units = lines.reduce((n, l) => n + l.qty, 0)
    if (!lines.length) return setError(tx('Escanea o busca los productos.'))
    if (mode === 'receive' && lines.some((l) => l.qty <= 0)) return setError(tx('Cada producto recibido debe tener al menos 1 unidad.'))
    if (mode === 'count' && !expected) return setError(tx('Revisa las diferencias antes de registrar el conteo.'))
    const sup = operator.role === 'supervisor' ? operator : await supervisor(mode === 'receive' ? tx('Recepción de {n} unidad(es).', { n: units }) : tx('Conteo de {n} producto(s).', { n: lines.length }))
    if (!sup) return setError(tx('No autorizado.'))
    setBusy(true)
    if (mode === 'receive') {
      await engine.enqueue<StockReceivePayload>('stock_receive', { operatorId: operator.id, supervisorId: sup.id, reference: reference.trim().slice(0, 80) || null, lines: lines.map((l) => ({ variantId: l.variantId, qty: l.qty, ...(l.trace ? { trace: l.trace } : {}) })) })
      notify(tx('Recepción de {n} unidad(es) registrada', { n: units }))
    } else {
      await engine.enqueue<StockCountPayload>('stock_count', { operatorId: operator.id, supervisorId: sup.id, note: reference.trim().slice(0, 120) || null, lines: lines.map((l) => ({ variantId: l.variantId, counted: l.qty })) })
      notify(tx('Conteo registrado'))
    }
    sync(); setBusy(false); setLines([]); setReference(''); setExpected(null); setMobileList(false)
  }

  const adj = expected ? countAdjustments(lines.map((l) => ({ variantId: l.variantId, counted: l.qty })), expected) : null
  const adjOf = (variantId: number) => adj?.find((a) => a.variantId === variantId)
  const diffs = adj?.filter((a) => !a.skipped && a.diff !== 0).length ?? 0
  const itemCount = lines.reduce((n, l) => n + l.qty, 0)

  return (
    <div className={`sell${mobileList ? ' cart-open' : ''}`}>
      <CatalogPicker receiving={mode === 'receive'} noTrace={mode === 'count'} onPick={(i, _m, w, t) => add(i, w, t)}
        footer={<div className="cart-bar"><button className="btn primary" onClick={() => setMobileList(true)} disabled={!lines.length}>{tx('Ver lista ({n})', { n: itemCount })}</button></div>} />
      <aside className="cart" aria-label={mode === 'receive' ? tx('Recepción') : tx('Conteo')}>
        <div className="cart-back" style={{ padding: '10px 14px 0' }}><button className="btn block" onClick={() => setMobileList(false)}><Icon name="chevron-left" />{tx('Seguir escaneando')}</button></div>
        <div className="row" role="radiogroup" aria-label={tx('Tipo de registro')} style={{ padding: 10 }}>
          <button role="radio" aria-checked={mode === 'receive'} className={`btn ${mode === 'receive' ? 'primary' : ''}`} style={{ flex: 1 }} onClick={() => switchMode('receive')}>{tx('Recibir mercancía')}</button>
          <button role="radio" aria-checked={mode === 'count'} className={`btn ${mode === 'count' ? 'primary' : ''}`} style={{ flex: 1 }} onClick={() => switchMode('count')}>{tx('Conteo cíclico')}</button>
        </div>
        <p className="muted" style={{ margin: '0 10px' }}>
          {mode === 'receive' ? tx('Escanea lo que llegó: entra al inventario de esta sede.') : tx('Escanea y escribe lo que hay en el estante: se ajusta la diferencia en esta sede.')}
        </p>
        <div className="cart-lines" aria-live="polite">
          {!lines.length && <p className="muted">{tx('Agrega productos tocándolos o escaneando su código.')}</p>}
          {lines.map((l, i) => {
            const a = adjOf(l.variantId)
            return (
              <div key={`${l.variantId}-${i}`} className="cart-line">
                <div>
                  <div>{l.name}</div>
                  {a && (a.skipped
                    ? <div className="muted">{tx('Sin inventario por sede: no se ajusta.')}</div>
                    : <div className={a.diff === 0 ? 'muted' : 'error'}>{tx('Esperado {e} · diferencia {d}', { e: a.expected ?? 0, d: a.diff > 0 ? `+${a.diff}` : String(a.diff) })}</div>)}
                </div>
                <div className="col" style={{ alignItems: 'flex-end', gap: 4 }}>
                  <input className="input" style={{ width: 90, textAlign: 'right' }} type="number" inputMode="decimal" step="any" min={0} max={100000} aria-label={tx('Cantidad de {n}', { n: l.name })} value={l.qty} onChange={(e) => setQty(i, Number(e.target.value))} />
                  <button className="btn" onClick={() => remove(i)} aria-label={tx('Quitar {n}', { n: l.name })}>✕</button>
                </div>
              </div>
            )
          })}
        </div>
        <div className="col" style={{ padding: 10 }}>
          <label className="field">{mode === 'receive' ? tx('Proveedor o factura (opcional)') : tx('Nota (opcional)')}<input className="input" maxLength={mode === 'receive' ? 80 : 120} value={reference} onChange={(e) => setReference(e.target.value)} /></label>
          {error && <p className="error" role="alert">{error}</p>}
          {mode === 'count' && <button className="btn" disabled={busy || !lines.length} onClick={() => void review()}>{expected ? tx('Actualizar diferencias') : tx('Revisar diferencias')}</button>}
          {mode === 'count' && adj && <p className="muted" role="status" style={{ margin: 0 }}>{tx('{n} producto(s) con diferencia.', { n: diffs })}</p>}
          <button className="btn primary big" disabled={busy || !lines.length || (mode === 'count' && !expected)} onClick={() => void submit()}>
            {mode === 'receive' ? tx('Registrar recepción ({n})', { n: itemCount }) : tx('Registrar conteo')}
          </button>
        </div>
      </aside>
    </div>
  )
}

'use client'
/**
 * E25 · HU-513 · Pantalla para el cliente: muestra lo que registra la caja de
 * este mismo equipo (carrito, descuentos, total y vuelto). Solo escucha el canal
 * local; no consulta el servidor ni guarda nada.
 */
import { useEffect, useRef, useState } from 'react'
import { qrSvg, type CustomerDisplayState } from '@merkiai/database/pos'
import { subscribeDisplay } from '@/lib/client/customer-display'
import { moneyFormatter } from './ui'
import { tx, setLocale } from '@/lib/client/i18n'

const THANKS_MS = 10_000

export default function CustomerDisplay() {
  const [state, setState] = useState<CustomerDisplayState | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => subscribeDisplay((s) => {
    if (s.locale) setLocale(s.locale)
    setState(s)
    if (timer.current) clearTimeout(timer.current)
    // Tras el agradecimiento vuelve a la pantalla de espera.
    if (s.phase === 'thanks') timer.current = setTimeout(() => setState({ phase: 'idle', storeName: s.storeName, currency: s.currency, decimals: s.decimals, locale: s.locale }), THANKS_MS)
  }), [])
  const listEnd = useRef<HTMLLIElement | null>(null)
  useEffect(() => { listEnd.current?.scrollIntoView({ block: 'end' }) }, [state])

  if (!state) return <main className="display center"><p className="muted">{tx('Esperando la caja… Abre esta pantalla desde Ajustes de la caja en este mismo equipo.')}</p></main>
  const money = moneyFormatter(state.currency, state.decimals)
  if (state.phase === 'idle') return <main className="display center"><h1>{state.storeName}</h1><p className="muted">{tx('¡Bienvenido!')}</p></main>
  if (state.phase === 'qr') {
    return (
      <main className="display center" aria-live="polite">
        <h1>{tx('Paga con {l}', { l: state.label })}</h1>
        {/* El SVG lo genera qrSvg (solo rectángulos); el contenido del QR no se inserta como marcado. */}
        <div style={{ background: '#fff', padding: 12, borderRadius: 12 }} dangerouslySetInnerHTML={{ __html: qrSvg(state.payload, { size: 320 }) }} />
        <p className="display-total">{money(state.amount)}</p>
        {state.instructions && <p className="muted">{state.instructions}</p>}
      </main>
    )
  }
  if (state.phase === 'thanks') {
    return (
      <main className="display center" aria-live="polite">
        <h1>{tx('¡Gracias por tu compra!')}</h1>
        <p className="display-total">{money(state.total)}</p>
        {state.change > 0 && <p className="display-change">{tx('Tu cambio: {c}', { c: money(state.change) })}</p>}
        {state.points ? <p className="muted">{tx('Sumaste {n} puntos', { n: state.points })}</p> : null}
        <p className="muted">{state.storeName}</p>
      </main>
    )
  }
  return (
    <main className="display">
      <header className="display-head"><strong>{state.storeName}</strong></header>
      <ul className="display-lines" aria-label={tx('Tu compra')}>
        {state.lines.map((l, i) => (
          <li key={i}><span>{l.qty !== 1 ? `${l.qty} × ` : ''}{l.name}</span><span>{money(l.total)}</span></li>
        ))}
        <li ref={listEnd} aria-hidden="true" style={{ border: 0, padding: 0 }} />
      </ul>
      <footer className="display-foot" aria-live="polite">
        <div className="line"><span>{tx('Subtotal')}</span><span>{money(state.subtotal)}</span></div>
        {state.discounts.map((d, i) => <div key={i} className="line"><span>{d.label === 'Descuento' ? tx('Descuento') : d.label}</span><span>−{money(d.amount)}</span></div>)}
        {state.credit ? <div className="line"><span>{tx('Crédito por cambio')}</span><span>−{money(state.credit)}</span></div> : null}
        <div className="line display-total"><span>{tx('Total a pagar')}</span><span>{money(state.due)}</span></div>
      </footer>
    </main>
  )
}

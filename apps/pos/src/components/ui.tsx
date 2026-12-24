'use client'
/**
 * E25 · Piezas compartidas de la caja: contexto de sesión, modal, teclado de
 * PIN y autorización de supervisor (ADR-015 §2.8).
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { PosOperator } from '@merkiai/database/pos'
import type { PosEngine } from '@/lib/client/engine'
import type { DataKeys } from '@/lib/client/crypto'
import { verifyPin } from '@/lib/client/crypto'
import type { peripheralsFor } from '@/lib/client/peripherals'
import { tx, getLocale } from '@/lib/client/i18n'
import { Icon } from './icon'

export interface PosCtx {
  engine: PosEngine
  operator: PosOperator
  keys: DataKeys
  money: (n: number) => string
  decimals: number
  devices: ReturnType<typeof peripheralsFor>
  /** Vuelve a pintar tras cambiar el estado del motor. */
  bump: () => void
  /** Intenta sincronizar ya (no bloquea la venta). */
  sync: () => void
  notify: (msg: string, kind?: 'ok' | 'error') => void
  /** Pide PIN de un supervisor; null si se cancela. */
  supervisor: (reason: string) => Promise<PosOperator | null>
  goTo: (tab: string) => void
  /** Bloquea la caja (vuelve a pedir PIN). */
  lock: () => void
  /** HU-483 · asesor elegido (se conserva entre ventas hasta bloquear). */
  salesperson: PosOperator | null
  setSalesperson: (op: PosOperator | null) => void
  /** HU-480 · cambio en curso (lo inicia Devoluciones y lo termina Vender). */
  exchange: ExchangeDraft | null
  setExchange: (x: ExchangeDraft | null) => void
}

export interface ExchangeDraft {
  originalRef: string
  originalTicket: string
  local: boolean
  customerId: string | null
  lines: Array<{ variantId: number; name: string; qty: number; price: number }>
  credit: number
  reason: string
}

export const Ctx = createContext<PosCtx | null>(null)
export const usePos = () => {
  const c = useContext(Ctx)
  if (!c) throw new Error('Fuera de la sesión de caja')
  return c
}

export const moneyFormatter = (currency: string, decimals: number) => {
  const f = new Intl.NumberFormat(getLocale(), { style: 'currency', currency, minimumFractionDigits: decimals, maximumFractionDigits: decimals })
  return (n: number) => f.format(n)
}

export const num = (s: string) => { const n = Number(String(s).replace(/[^\d.,-]/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0 }

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  // onClose suele ser una función nueva en cada render: se guarda en un ref para que
  // el efecto corra SOLO al abrir (si dependiera de onClose, cada tecla devolvía el
  // foco al primer control y el campo que se estaba escribiendo lo perdía).
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const root = ref.current
    // Foco inicial: el primer campo de texto; si no hay, el primer control.
    const first = root?.querySelector<HTMLElement>('input:not([type=hidden]):not([disabled]), select, textarea')
      ?? root?.querySelector<HTMLElement>('button:not([disabled])')
    first?.focus()
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current() }
    window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('keydown', esc); prev?.focus?.() }
  }, [])
  return (
    <div className="modal-bg" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="modal-head"><h2>{title}</h2><button className="btn icon-btn" onClick={onClose} aria-label={tx("Cerrar")}><Icon name="close" /></button></div>
        {children}
      </div>
    </div>
  )
}

/** Teclado de PIN: acepta 4 a 8 dígitos (mismo rango que valida el panel al crear el PIN). */
export function PinPad({ onSubmit, disabled, length = 8 }: { onSubmit: (pin: string) => void; disabled?: boolean; length?: number }) {
  const [pin, setPin] = useState('')
  const pinRef = useRef('')
  pinRef.current = pin
  const press = (d: string) => { if (!disabled && pin.length < length) setPin(pin + d) }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (disabled) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      if (/^\d$/.test(e.key)) setPin((p) => (p.length < length ? p + e.key : p))
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1))
      else if (e.key === 'Enter') { const p = pinRef.current; setPin(''); if (p.length >= 4) onSubmit(p) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [disabled, length, onSubmit])
  return (
    <div className="col">
      <div className="dots" aria-live="polite" aria-label={tx(`${pin.length} dígitos`)}>{'•'.repeat(pin.length) || ' '}</div>
      <div className="pinpad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} onClick={() => press(d)} disabled={disabled}>{d}</button>)}
        <button onClick={() => setPin(pin.slice(0, -1))} disabled={disabled} aria-label={tx("Borrar")}><Icon name="chevron-left" size={26} /></button>
        <button onClick={() => press('0')} disabled={disabled}>0</button>
        <button onClick={() => { if (pin.length >= 4) { onSubmit(pin); setPin('') } }} disabled={disabled || pin.length < 4} aria-label={tx("Entrar")}><Icon name="check" size={26} /></button>
      </div>
    </div>
  )
}

/** Verifica un PIN contra la lista de operadores permitidos (réplica local). */
export async function checkPin(op: PosOperator, pin: string) {
  return verifyPin(pin, op.pinSalt, op.pinHash, op.pinIterations)
}

export function SupervisorModal({ reason, operators, onDone }: { reason: string; operators: PosOperator[]; onDone: (op: PosOperator | null) => void }) {
  const sups = operators.filter((o) => o.role === 'supervisor')
  const [who, setWho] = useState<PosOperator | null>(sups.length === 1 ? sups[0] : null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [tries, setTries] = useState(0)
  const submit = async (pin: string) => {
    if (!who) return
    setBusy(true)
    const ok = await checkPin(who, pin)
    setBusy(false)
    if (ok) onDone(who)
    else { setTries(tries + 1); setError(tx("PIN incorrecto.")); if (tries + 1 >= 5) onDone(null) }
  }
  return (
    <Modal title={tx("Autorización de supervisor")} onClose={() => onDone(null)}>
      <p className="muted" style={{ margin: 0 }}>{reason}</p>
      {!sups.length && <p className="error">{tx("No hay supervisores configurados para esta sede.")}</p>}
      {!who ? (
        <div className="operator-list">{sups.map((s) => <button key={s.id} className="operator" onClick={() => setWho(s)}><span className="avatar" aria-hidden="true">{initialsOf(s.name)}</span>{s.name}</button>)}</div>
      ) : (
        <>
          <p style={{ margin: 0 }}>{tx("Supervisor:")} <strong>{who.name}</strong>{sups.length > 1 && <button className="btn" style={{ marginLeft: 8 }} onClick={() => setWho(null)}>{tx("Cambiar")}</button>}</p>
          <PinPad onSubmit={submit} disabled={busy} />
          {error && <p className="error" role="alert">{error}</p>}
        </>
      )}
    </Modal>
  )
}

/** Inicial de la marca de la tienda (logo tipográfico de la barra). */
export const initialOf = (name: string | null | undefined) => (String(name ?? '').trim()[0] ?? 'M').toUpperCase()

/** Iniciales de una persona (máx. 2) para el avatar. */
export function initialsOf(name: string | null | undefined): string {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '·'
}

/**
 * Pantallas de acceso (emparejar, PIN, estados de la caja) con la misma composición
 * del inicio de sesión del panel: franja de marca oscura + tarjeta clara.
 */
export function AuthShell({ title, subtitle, storeName, children }: { title: string; subtitle?: string; storeName?: string | null; children: ReactNode }) {
  return (
    <div className="auth">
      <aside className="auth-side">
        <div>
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">{initialOf(storeName ?? 'Merkiai')}</span>
            <span className="brand-name" style={{ color: '#fff' }}>{storeName || 'Merkiai'}</span>
          </div>
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <p className="auth-foot">{tx('Merkiai · Punto de venta')}</p>
      </aside>
      <main className="auth-main"><div className="card col">{children}</div></main>
    </div>
  )
}

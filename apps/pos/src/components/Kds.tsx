'use client'
/**
 * E25 · HU-424 · Pantalla de cocina (KDS): usa la credencial de una caja
 * emparejada de la sede, consulta las comandas abiertas y avanza su estado.
 * Requiere conexión (la cocina no vende).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { PosEngine, APP_VERSION } from '@/lib/client/engine'
import { startPwa } from '@/lib/client/pwa'
import { kv } from '@/lib/client/kv'
import { tx, setLocale } from '@/lib/client/i18n'
import { initialOf } from './ui'

interface Ticket { ref: string; table_label: string | null; items: Array<{ name: string; qty: number; note?: string; modifiers?: string[] }>; note: string | null; status: 'new' | 'preparing' | 'ready'; created_at: string }
const NEXT: Record<Ticket['status'], { status: 'preparing' | 'ready' | 'served'; label: string }> = {
  new: { status: 'preparing', label: tx('Preparar') },
  preparing: { status: 'ready', label: tx('Listo') },
  ready: { status: 'served', label: tx('Entregado') },
}
const STATUS_LABEL: Record<Ticket['status'], string> = { new: tx('Nueva'), preparing: tx('En preparación'), ready: tx('Lista') }

export default function Kds() {
  const engine = useMemo(() => new PosEngine(kv()), [])
  const [ready, setReady] = useState(false)
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [error, setError] = useState('')
  const [, tick] = useState(0)

  const load = useCallback(async () => {
    try {
      const r = await engine.request('/api/pos/kitchen')
      const d = await r.json().catch(() => ({})) as { tickets?: Ticket[]; error?: { message?: string } }
      if (!r.ok) return setError(d.error?.message ?? tx('No se pudieron cargar las comandas.'))
      setTickets(d.tickets ?? []); setError('')
    } catch { setError(tx("Sin conexión: reintentando…")) }
  }, [engine])

  useEffect(() => { startPwa(APP_VERSION); void engine.load().then(async () => { setLocale((await engine.deviceLocale()) ?? engine.replica?.config.locale); setReady(true); if (engine.paired) void load() }) }, [engine, load])
  useEffect(() => {
    if (!ready || !engine.paired) return
    const a = setInterval(() => void load(), 5000)
    const b = setInterval(() => tick((n) => n + 1), 30_000)
    return () => { clearInterval(a); clearInterval(b) }
  }, [ready, engine, load])

  const advance = async (t: Ticket) => {
    const next = NEXT[t.status]
    setTickets((all) => (next.status === 'served' ? all.filter((x) => x.ref !== t.ref) : all.map((x) => (x.ref === t.ref ? { ...x, status: next.status as Ticket['status'] } : x))))
    try { await engine.request(`/api/pos/kitchen/${t.ref}`, { method: 'POST', body: JSON.stringify({ status: next.status }) }) } catch { setError(tx("Sin conexión: el cambio no se guardó.")) }
    void load()
  }

  if (!ready) return <div className="center"><p className="muted">{tx("Cargando…")}</p></div>
  if (!engine.paired) return <div className="center"><div className="card narrow col"><h1 className="h-title">{tx("Pantalla de cocina")}</h1><p className="muted">{tx("Empareja primero este equipo como caja de la sede (abre la página principal con el código del panel) y vuelve a /kds.")}</p><a className="btn primary" href="/">{tx("Emparejar")}</a></div></div>

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="brand-mark" aria-hidden="true">{initialOf(engine.replica?.config.storeName)}</span><span className="col" style={{ gap: 0 }}><span className="brand-name">{tx('Cocina · {l}', { l: engine.replica?.config.locationName ?? '' })}</span><span className="brand-sub">{engine.replica?.config.storeName}</span></span></div>
        <span className="grow" />
        {error ? <span className="badge warn" role="status">{error}</span> : <span className="badge ok">{tx("En línea")}</span>}
        <span className="badge">{tx('{n} comanda(s)', { n: tickets.length })}</span>
      </header>
      <main className="scroll" style={{ flex: 1 }}>
        <div className="kds" aria-live="polite">
          {tickets.map((t) => {
            const mins = Math.floor((Date.now() - Date.parse(t.created_at)) / 60_000)
            return (
              <article key={t.ref} className={`ticket ${t.status}`} aria-label={`Comanda ${t.table_label ? `mesa ${t.table_label}` : ''}`}>
                <div className="row"><strong style={{ flex: 1, fontSize: 20 }}>{t.table_label ? tx(`Mesa ${t.table_label}`) : tx('Para llevar')}</strong><span className={mins >= 15 ? 'error' : 'muted'}>{mins} min</span></div>
                <div className="muted">{STATUS_LABEL[t.status]}</div>
                <ul style={{ paddingLeft: 18, margin: '8px 0', fontSize: 18 }}>
                  {t.items.map((i, k) => <li key={k}><strong>{i.qty}×</strong> {i.name}{i.modifiers?.length ? ` (${i.modifiers.join(', ')})` : ''}{i.note && <div className="muted">{i.note}</div>}</li>)}
                </ul>
                {t.note && <p className="muted">{t.note}</p>}
                <button className="btn primary block" onClick={() => void advance(t)}>{NEXT[t.status].label}</button>
              </article>
            )
          })}
          {!tickets.length && <p className="muted">{tx("Sin comandas pendientes.")}</p>}
        </div>
      </main>
    </div>
  )
}

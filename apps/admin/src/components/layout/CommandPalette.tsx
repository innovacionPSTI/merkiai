'use client'

/**
 * E29 · HU-530 · Buscador de comandos del panel (Ctrl/Cmd+K). Busca en las
 * opciones del menú que el usuario ve (mismo filtro de rol y plan), acciones
 * rápidas y registros (pedidos, clientes, productos) vía /api/admin/search.
 * Accesible: diálogo modal, combobox con lista navegable por teclado.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Icon, useTx } from '@merkiai/ui'
import { matchCommands, isPaletteShortcut, type CommandEntry } from '@/lib/command-search'

interface Hit { id: string; label: string; hint: string; href: string; section: string }
interface SearchResponse {
  orders?: Array<{ id: number; order_number: string; customer_name: string | null }>
  customers?: Array<{ email: string; name: string | null }>
  products?: Array<{ id: string; name: string }>
}

export default function CommandPalette({ entries }: { entries: CommandEntry[] }) {
  const tx = useTx()
  const router = useRouter()
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [records, setRecords] = useState<Hit[]>([])
  const [loading, setLoading] = useState(false)
  const [active, setActive] = useState(0)

  // Atajo global.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isPaletteShortcut(e)) { e.preventDefault(); setOpen((v) => !v) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (open) { setQ(''); setRecords([]); setActive(0); setTimeout(() => inputRef.current?.focus(), 0) }
  }, [open])

  // Registros (pedidos, clientes, productos) con espera corta.
  useEffect(() => {
    const term = q.trim()
    if (!open || term.length < 2) { setRecords([]); return }
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      setLoading(true)
      try {
        const r = await fetch(`/api/admin/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal })
        const d = (r.ok ? await r.json() : {}) as SearchResponse
        setRecords([
          ...(d.orders ?? []).map((o) => ({ id: `o${o.id}`, label: `#${o.order_number}`, hint: o.customer_name ?? '', href: `/pedidos/${o.id}`, section: tx('Pedidos') })),
          ...(d.customers ?? []).map((c) => ({ id: `c${c.email}`, label: c.name || c.email, hint: c.name ? c.email : '', href: `/clientes/${encodeURIComponent(c.email)}`, section: tx('Clientes') })),
          ...(d.products ?? []).map((p) => ({ id: `p${p.id}`, label: p.name, hint: '', href: `/productos/${p.id}`, section: tx('Productos') })),
        ])
      } catch { /* abortado o sin red: solo comandos */ } finally { setLoading(false) }
    }, 250)
    return () => { clearTimeout(timer); ctrl.abort() }
  }, [q, open, tx])

  const commands = useMemo(() => matchCommands(entries, q), [entries, q])
  const items: Hit[] = useMemo(() => [
    ...commands.map((c) => ({ id: c.id, label: c.label, hint: c.group, href: c.href, section: c.kind === 'action' ? tx('Acciones') : tx('Ir a') })),
    ...records,
  ], [commands, records, tx])

  useEffect(() => { setActive(0) }, [q])

  const go = useCallback((h: Hit | undefined) => {
    if (!h) return
    setOpen(false)
    router.push(h.href)
  }, [router])

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(items.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); go(items[active]) }
  }

  return (
    <>
      <button
        type="button" onClick={() => setOpen(true)} aria-keyshortcuts="Control+K Meta+K"
        className="w-full flex items-center gap-2 rounded-xl border border-brand-cream/15 px-3 py-2 font-brand text-xs text-brand-cream/60 hover:text-brand-cream hover:bg-brand-cream/10"
      >
        <Icon name="search" />
        <span className="flex-1 text-left">{tx('Buscar…')}</span>
        <kbd className="rounded border border-brand-cream/20 px-1.5 py-0.5 text-[10px]">Ctrl K</kbd>
      </button>

      {open && (
        <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/50 p-4 pt-[12vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false) }}>
          <div role="dialog" aria-modal="true" aria-label={tx('Buscar en el panel')} className="w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl" onKeyDown={onKeyDown}>
            <div className="flex items-center gap-2 border-b border-slate-200 px-4">
              <span className="text-slate-400"><Icon name="search" /></span>
              <input
                ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)}
                role="combobox" aria-expanded={items.length > 0} aria-controls={listId} aria-autocomplete="list"
                aria-activedescendant={items[active] ? `${listId}-${active}` : undefined}
                aria-label={tx('Buscar opciones, pedidos, clientes o productos')}
                placeholder={tx('Opciones del menú, nº de pedido, cliente o producto…')}
                className="h-12 flex-1 bg-transparent font-brand text-sm text-slate-800 outline-none placeholder:text-slate-400"
              />
              <kbd className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-400">Esc</kbd>
            </div>
            <ul id={listId} role="listbox" aria-label={tx('Resultados')} className="max-h-[50vh] overflow-y-auto py-2">
              {items.length === 0 && (
                <li className="px-4 py-6 text-center font-brand text-sm text-slate-400" role="presentation">
                  {loading ? tx('Buscando…') : q.trim() ? tx('Sin resultados') : tx('Escribe para buscar')}
                </li>
              )}
              {items.map((h, i) => {
                const header = i === 0 || items[i - 1].section !== h.section
                return (
                  <li key={h.id} role="presentation">
                    {header && <p className="px-4 pt-2 pb-1 font-brand text-[11px] font-semibold uppercase tracking-wide text-slate-400">{h.section}</p>}
                    <div
                      id={`${listId}-${i}`} role="option" aria-selected={i === active}
                      onMouseEnter={() => setActive(i)} onClick={() => go(h)}
                      className={`mx-2 flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 font-brand text-sm ${i === active ? 'bg-slate-100 text-slate-900' : 'text-slate-700'}`}
                    >
                      <span className="truncate">{h.label}</span>
                      {h.hint && <span className="shrink-0 truncate text-xs text-slate-400">{h.hint}</span>}
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      )}
    </>
  )
}

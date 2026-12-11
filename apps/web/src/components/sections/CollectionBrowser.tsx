'use client'
/**
 * E23 · HU-340 · listado de colección con filtros para el visitante (facetas) y
 * calendario mensual. Recibe los registros ya resueltos en el servidor (publicados
 * y por RLS del tenant); aquí solo se filtra y se navega por meses.
 */
import Link from 'next/link'
import { useMemo, useState } from 'react'
import { useT, useLocale } from '@merkiai/ui'
import { applyFacets, monthGrid, itemsInMonth, type CollectionViewItem, type CollectionFacet } from '@merkiai/database/blocks'

export default function CollectionBrowser({ title, collectionKey, items, facets, layout }: {
  title: string; collectionKey: string; items: CollectionViewItem[]; facets: CollectionFacet[]; layout: 'grid' | 'list' | 'calendar'
}) {
  const t = useT('web.collections')
  const locale = useLocale()
  const [sel, setSel] = useState<Record<string, string>>({})
  const filtered = useMemo(() => applyFacets(items, sel), [items, sel])
  // El calendario abre en el mes actual o, si no hay nada este mes, en el del próximo evento.
  const [ym, setYm] = useState(() => {
    const today = new Date().toISOString().slice(0, 10)
    if (items.some((i) => (i.date ?? '').slice(0, 7) === today.slice(0, 7))) return today.slice(0, 7)
    const next = items.map((i) => i.date).filter((d): d is string => !!d && d >= today).sort()[0]
    return (next ?? today).slice(0, 7)
  })
  const [y, m] = ym.split('-').map(Number)
  const move = (d: number) => { const dt = new Date(Date.UTC(y, m - 1 + d, 1)); setYm(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`) }
  const monthLabel = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const fmtDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const weekdays = t('weekdays').split(',')

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
      <h2 className="font-display text-brand-primary text-section mb-6">{title}</h2>

      {facets.length > 0 && (
        <div className="mb-6 flex flex-wrap items-end gap-3">
          {facets.map((f) => (
            <label key={f.key} className="font-brand text-xs text-brand-primary/70">
              {t('filter', { f: f.label })}
              <select className="mt-1 block rounded-lg border border-brand-primary/20 bg-white px-3 py-2 text-sm text-brand-primary" value={sel[f.key] ?? ''} onChange={(e) => setSel({ ...sel, [f.key]: e.target.value })}>
                <option value="">{t('all')}</option>
                {f.options.map((o) => <option key={o.value} value={o.value}>{o.label} ({o.count})</option>)}
              </select>
            </label>
          ))}
          {Object.values(sel).some(Boolean) && <button type="button" className="font-brand text-sm text-brand-primary underline" onClick={() => setSel({})}>{t('clear')}</button>}
          <p className="font-brand text-xs text-brand-primary/60" aria-live="polite">{t('results', { n: filtered.length })}</p>
        </div>
      )}

      {layout === 'calendar' ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <button type="button" className="rounded-full border border-brand-primary/20 px-3 py-1 font-brand text-sm text-brand-primary" onClick={() => move(-1)} aria-label={t('prev_month')}>‹</button>
            <p className="font-display text-brand-primary text-xl capitalize" aria-live="polite">{monthLabel}</p>
            <button type="button" className="rounded-full border border-brand-primary/20 px-3 py-1 font-brand text-sm text-brand-primary" onClick={() => move(1)} aria-label={t('next_month')}>›</button>
          </div>
          <table className="hidden md:table w-full table-fixed border-collapse bg-white rounded-2xl overflow-hidden shadow-card">
            <thead><tr>{weekdays.map((d) => <th key={d} scope="col" className="py-2 font-brand text-xs text-brand-primary/60">{d}</th>)}</tr></thead>
            <tbody>
              {monthGrid(y, m - 1, filtered).map((w, i) => (
                <tr key={i}>
                  {w.map((c, j) => (
                    <td key={j} className="h-24 align-top border border-brand-primary/10 p-1">
                      {c.date && <span className="font-brand text-[11px] text-brand-primary/50">{Number(c.date.slice(8))}</span>}
                      {c.items.slice(0, 3).map((it) => <Link key={it.id} href={`/${collectionKey}/${it.slug}`} className="mt-0.5 block truncate rounded bg-brand-primary/10 px-1 font-brand text-[11px] text-brand-primary hover:bg-brand-primary/20">{it.title ?? it.slug}</Link>)}
                      {c.items.length > 3 && <span className="font-brand text-[10px] text-brand-primary/50">+{c.items.length - 3}</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {/* Lista del mes: en móvil reemplaza la cuadrícula y sirve a lectores de pantalla. */}
          <ul className="space-y-2">
            {itemsInMonth(y, m - 1, filtered).map((it) => (
              <li key={it.id}>
                <Link href={`/${collectionKey}/${it.slug}`} className="flex gap-3 rounded-2xl bg-white p-3 shadow-card hover:shadow-card-hover">
                  <span className="w-20 shrink-0 font-brand text-sm text-brand-primary/70">{it.date ? fmtDay(it.date) : ''}{it.endDate && it.endDate !== it.date ? ` – ${fmtDay(it.endDate)}` : ''}</span>
                  <span className="font-display text-brand-primary">{it.title ?? it.slug}</span>
                </Link>
              </li>
            ))}
            {!itemsInMonth(y, m - 1, filtered).length && <li className="font-brand text-sm text-brand-primary/60">{t('no_events')}</li>}
          </ul>
        </div>
      ) : filtered.length === 0 ? (
        <p className="font-brand text-sm text-brand-primary/60">{t('empty')}</p>
      ) : (
        <div className={layout === 'list' ? 'space-y-4' : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6'}>
          {filtered.map((it) => (
            <Link key={it.id} href={`/${collectionKey}/${it.slug}`} className={`group bg-white rounded-2xl overflow-hidden shadow-card hover:shadow-card-hover transition-shadow ${layout === 'list' ? 'flex gap-4 items-center' : ''}`}>
              {it.image && (
                <div className={layout === 'list' ? 'w-32 h-24 shrink-0 bg-brand-cream overflow-hidden' : 'h-44 bg-brand-cream overflow-hidden'}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={it.image} alt={it.title ?? ''} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                </div>
              )}
              <div className="p-4">
                <p className="font-display text-brand-primary text-lg leading-tight">{it.title ?? it.slug}</p>
                {it.excerpt && <p className="font-brand text-sm text-brand-text/70 mt-1 line-clamp-2">{it.excerpt}</p>}
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  )
}

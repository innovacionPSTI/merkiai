'use client'
/**
 * HU-140 · «Recomendado para ti»: productos según lo que el visitante vio, agregó
 * o compró (con consentimiento), con el porqué de cada uno. Sin historial o sin
 * consentimiento: populares. El clic se registra con su grupo A/B.
 */
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useT, useFormat } from '@/components/i18n/I18nProvider'
import { trackBehavior } from '@/lib/behavior'

interface Item { id: number; slug: string; name: string; image_url: string | null; min_price: number | null; in_stock: boolean; reason?: { kind: string; productName?: string } }

export default function Recommendations({ productId }: { productId?: number }) {
  const t = useT('web.recs')
  const { money } = useFormat()
  const [data, setData] = useState<{ arm: 'personal' | 'popular'; items: Item[] } | null>(null)

  useEffect(() => {
    fetch(`/api/recommendations${productId ? `?productId=${productId}` : ''}`).then((r) => r.json()).then(setData).catch(() => setData(null))
  }, [productId])

  if (!data || data.items.length === 0) return null
  const why = (r?: Item['reason']) => {
    if (!r) return ''
    if (r.kind === 'bought_together' && r.productName) return t('bought_together', { name: r.productName })
    if (r.kind === 'similar' && r.productName) return t('similar', { name: r.productName })
    if (r.kind === 'same_category' && r.productName) return t('same_category', { name: r.productName })
    return t('popular')
  }
  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-16" aria-labelledby="recs-title">
      <h2 id="recs-title" className="font-display text-brand-primary text-section mb-6">{data.items.some((i) => i.reason?.kind !== 'popular') ? t('title_personal') : t('title_popular')}</h2>
      <ul className="flex gap-4 overflow-x-auto pb-2 snap-x">
        {data.items.map((p) => (
          <li key={p.id} className="w-44 shrink-0 snap-start">
            <Link href={`/shop/${p.slug}`} onClick={() => trackBehavior({ type: 'view', productId: p.id, ref: `rec:${data.arm}` })} className="block">
              {p.image_url ? <img src={p.image_url} alt="" className="aspect-square w-full rounded-xl object-cover" loading="lazy" /> : <span className="block aspect-square w-full rounded-xl bg-brand-cream" aria-hidden="true" />}
              <span className="mt-2 block truncate font-brand text-sm text-brand-primary">{p.name}</span>
              <span className="block font-brand text-xs text-brand-primary/60">{p.in_stock ? (p.min_price != null ? money(p.min_price) : '') : t('out_of_stock')}</span>
              <span className="mt-0.5 block truncate font-brand text-[11px] text-brand-primary/50">{why(p.reason)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

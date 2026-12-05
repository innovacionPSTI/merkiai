'use client'
/**
 * HU-138a · Asistente de compra (solo lectura). Botón flotante + panel de chat.
 * Transparencia (HU-477 AC-3): se identifica como asistente con IA y avisa que
 * puede equivocarse; ofrece hablar con una persona (AC-4) si la tienda tiene
 * WhatsApp. Precios y disponibilidad vienen del servidor, no del modelo.
 * Respaldo (AC-4): si la IA no responde, muestra productos y enlace al buscador.
 */
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useT, useFormat, useLocale } from '@/components/i18n/I18nProvider'
import { useCartStore } from '@/store/cart'

interface Card { id: number; slug: string; name: string; image_url: string | null; min_price: number | null; in_stock: boolean }
interface ActionVariant { id: number; label: string; price: number; stock: number; available: boolean; weight?: string | null; weight_kg?: number | null; length_cm?: number | null; width_cm?: number | null; height_cm?: number | null }
type Action =
  | { type: 'checkout' }
  | { type: 'add_to_cart'; productId: number; slug: string; name: string; imageUrl: string | null; allowBackorder: boolean; variants: ActionVariant[]; suggestedVariantId: number | null; quantity: number; currency?: string }
interface Msg { role: 'user' | 'assistant'; text: string; products?: Card[]; searchUrl?: string; action?: Action }

export default function AssistantWidget({ whatsapp, ecommerce = true }: { whatsapp?: string | null; ecommerce?: boolean }) {
  const t = useT('web.assistant')
  const { money } = useFormat()
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [input, setInput] = useState('')
  const [msgs, setMsgs] = useState<Msg[]>([])
  const endRef = useRef<HTMLDivElement>(null)
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [msgs, busy])

  async function send(e?: React.FormEvent) {
    e?.preventDefault()
    const text = input.trim()
    if (text.length < 2 || busy) return
    const history = msgs.slice(-6).map((m) => ({ role: m.role, text: m.text }))
    setMsgs((m) => [...m, { role: 'user', text }])
    setInput(''); setBusy(true)
    try {
      const r = await fetch('/api/assistant', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: text, history, locale }) })
      const d = await r.json().catch(() => ({}))
      if (r.status === 429) setMsgs((m) => [...m, { role: 'assistant', text: t('limit') }])
      else if (d.ok) setMsgs((m) => [...m, { role: 'assistant', text: [d.answer, d.followUp].filter(Boolean).join(' '), products: d.products, action: ecommerce ? d.action : undefined }])
      else setMsgs((m) => [...m, { role: 'assistant', text: t('fallback'), products: d.products ?? [], searchUrl: d.searchUrl ?? `/shop?q=${encodeURIComponent(text)}` }])
    } catch {
      setMsgs((m) => [...m, { role: 'assistant', text: t('fallback'), products: [], searchUrl: `/shop?q=${encodeURIComponent(text)}` }])
    } finally {
      setBusy(false)
    }
  }

  const wa = whatsapp ? `https://wa.me/${whatsapp.replace(/\D/g, '')}` : null

  return (
    <div className="fixed bottom-4 right-4 z-50">
      {!open && (
        <button type="button" onClick={() => setOpen(true)} className="rounded-full bg-brand-primary px-5 py-3 font-brand text-sm text-brand-cream shadow-lg hover:bg-brand-dark">
          {t('open')} <span className="ml-1 rounded-full bg-brand-cream/20 px-2 py-0.5 text-[10px]">{t('badge')}</span>
        </button>
      )}
      {open && (
        <section role="dialog" aria-label={t('title')} className="flex h-[32rem] w-[22rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
          <header className="flex items-center justify-between bg-brand-primary px-4 py-3 text-brand-cream">
            <h2 className="font-brand text-sm font-semibold">{t('title')} <span className="ml-1 rounded-full bg-brand-cream/20 px-2 py-0.5 text-[10px]">{t('badge')}</span></h2>
            <button type="button" onClick={() => setOpen(false)} aria-label={t('close')} className="text-lg leading-none">×</button>
          </header>
          <p className="bg-brand-cream/40 px-4 py-2 font-brand text-[11px] text-brand-primary/70">{t('disclaimer')}</p>
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3" aria-live="polite">
            <p className="font-brand text-sm text-brand-primary">{t('greeting')}</p>
            {msgs.map((m, i) => (
              <div key={i} className={m.role === 'user' ? 'text-right' : ''}>
                <p className={`inline-block max-w-[90%] whitespace-pre-line rounded-2xl px-3 py-2 font-brand text-sm ${m.role === 'user' ? 'bg-brand-primary text-brand-cream' : 'bg-gray-100 text-brand-primary'}`}>{m.text}</p>
                {m.products && m.products.length > 0 && (
                  <ul className="mt-2 space-y-2">
                    {m.products.map((p) => (
                      <li key={p.id}>
                        <Link href={`/shop/${p.slug}`} className="flex items-center gap-3 rounded-xl border border-gray-100 p-2 hover:bg-gray-50">
                          {p.image_url ? <img src={p.image_url} alt="" className="h-12 w-12 rounded-lg object-cover" /> : <span className="h-12 w-12 rounded-lg bg-gray-100" aria-hidden="true" />}
                          <span className="min-w-0">
                            <span className="block truncate font-brand text-sm text-brand-primary">{p.name}</span>
                            <span className="block font-brand text-xs text-brand-primary/60">
                              {p.in_stock ? (p.min_price != null ? t('from', { price: money(p.min_price) }) : '') : t('out_of_stock')}
                            </span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                {m.action && <ActionCard action={m.action} />}
                {m.searchUrl && <Link href={m.searchUrl} className="mt-2 inline-block font-brand text-xs underline">{t('see_search')}</Link>}
              </div>
            ))}
            {busy && <p className="font-brand text-xs text-brand-primary/50">{t('thinking')}</p>}
            <div ref={endRef} />
          </div>
          {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="border-t border-gray-100 px-4 py-2 text-center font-brand text-xs text-brand-primary underline">{t('human')}</a>}
          <form onSubmit={send} className="flex gap-2 border-t border-gray-100 p-3">
            <label htmlFor="assistant-input" className="sr-only">{t('placeholder')}</label>
            <input id="assistant-input" value={input} onChange={(e) => setInput(e.target.value)} maxLength={1000} placeholder={t('placeholder')} className="flex-1 rounded-xl border border-gray-200 px-3 py-2 font-brand text-sm focus:border-brand-primary focus:outline-none" />
            <button type="submit" disabled={busy || input.trim().length < 2} className="rounded-xl bg-brand-primary px-3 py-2 font-brand text-sm text-brand-cream disabled:opacity-50">{t('send')}</button>
          </form>
        </section>
      )}
    </div>
  )
}

/**
 * HU-138b · acción propuesta por el asistente. NADA se ejecuta sin que el
 * comprador pulse el botón: elige la opción y la cantidad (topada al stock) y
 * confirma. El pago siempre pasa por el checkout del servidor.
 */
function ActionCard({ action }: { action: Action }) {
  const t = useT('web.assistant')
  const { money } = useFormat()
  const addItem = useCartStore((s) => s.addItem)
  const avail = action.type === 'add_to_cart' ? action.variants.filter((v) => v.available) : []
  const [variantId, setVariantId] = useState<number | null>(action.type === 'add_to_cart' ? action.suggestedVariantId ?? (avail.length === 1 ? avail[0].id : null) : null)
  const [qty, setQty] = useState(action.type === 'add_to_cart' ? action.quantity : 1)
  const [done, setDone] = useState(false)

  if (action.type === 'checkout') {
    return <Link href="/checkout" className="mt-2 inline-block rounded-xl bg-brand-primary px-3 py-2 font-brand text-xs text-brand-cream">{t('go_checkout')}</Link>
  }
  const v = avail.find((x) => x.id === variantId)
  const max = v ? (action.allowBackorder ? 5 : Math.max(1, Math.min(5, v.stock))) : 5
  if (done) {
    return (
      <p className="mt-2 font-brand text-xs text-brand-primary">
        {t('added')} <Link href="/cart" className="underline">{t('see_cart')}</Link> · <Link href="/checkout" className="underline">{t('go_checkout')}</Link>
      </p>
    )
  }
  return (
    <div className="mt-2 space-y-2 rounded-xl border border-brand-primary/20 p-2">
      <p className="font-brand text-xs text-brand-primary">{t('confirm_add', { name: action.name })}</p>
      {avail.length > 1 && (
        <select aria-label={t('choose_option')} value={variantId ?? ''} onChange={(e) => setVariantId(Number(e.target.value) || null)} className="w-full rounded-lg border border-gray-200 px-2 py-1 font-brand text-xs">
          <option value="">{t('choose_option')}</option>
          {avail.map((x) => <option key={x.id} value={x.id}>{x.label} · {money(x.price)}</option>)}
        </select>
      )}
      <div className="flex items-center gap-2">
        <label className="font-brand text-xs text-brand-primary/70" htmlFor={`qty-${action.productId}`}>{t('quantity')}</label>
        <input id={`qty-${action.productId}`} type="number" min={1} max={max} value={qty} onChange={(e) => setQty(Math.max(1, Math.min(max, Number(e.target.value) || 1)))} className="w-16 rounded-lg border border-gray-200 px-2 py-1 font-brand text-xs" />
        <button type="button" disabled={!v} onClick={() => {
          if (!v) return
          addItem({
            variantId: v.id, productId: action.productId, productSlug: action.slug, productName: action.name, variantLabel: v.label,
            price: v.price, qty: Math.min(qty, max), stock: v.stock, allowBackorder: action.allowBackorder, imageUrl: action.imageUrl ?? undefined,
            weight: v.weight ?? undefined, weight_kg: v.weight_kg ?? null, length_cm: v.length_cm ?? null, width_cm: v.width_cm ?? null, height_cm: v.height_cm ?? null,
            ...(action.currency ? { currency: action.currency } : {}),
          })
          setDone(true)
        }} className="ml-auto rounded-xl bg-brand-primary px-3 py-1.5 font-brand text-xs text-brand-cream disabled:opacity-50">{t('add_to_cart')}</button>
      </div>
    </div>
  )
}

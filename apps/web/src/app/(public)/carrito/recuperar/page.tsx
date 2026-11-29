import Link from 'next/link'
import type { Metadata } from 'next'
import { getCartByToken, optOutCart } from '@merkiai/database'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'
import { getT } from '@/lib/i18n-server'
import RecoverCart from './RecoverCart'

export const metadata: Metadata = { title: 'Tu carrito', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

/**
 * HU-109 · Enlace del correo de carrito abandonado.
 *  - `?t=<token>`          → repone el carrito en el navegador y lleva al checkout.
 *  - `?t=<token>&baja=1`   → no volver a enviar recordatorios.
 * El token es opaco y solo sirve para el tenant del host (RLS + cliente de máquina).
 */
export default async function RecoverCartPage({ searchParams }: { searchParams: Promise<{ t?: string; baja?: string }> }) {
  const sp = await searchParams
  const t = await getT('web.cart_recovery')
  const token = String(sp.t ?? '')
  const { tenantId } = await resolveTenant()
  const db = getMachineDb(tenantId)

  const message = (title: string, body: string) => (
    <div className="bg-brand-cream min-h-[60vh] flex items-center justify-center px-6 py-16">
      <div className="max-w-md text-center">
        <h1 className="font-display text-brand-primary text-2xl mb-3">{title}</h1>
        <p className="font-brand text-sm text-brand-primary/70 mb-6">{body}</p>
        <Link href="/shop" className="inline-block bg-brand-primary text-brand-cream rounded-full px-6 py-2.5 font-brand text-sm">{t('back_to_shop')}</Link>
      </div>
    </div>
  )

  if (sp.baja === '1') {
    await optOutCart(db, token).catch(() => false)
    return message(t('optout_title'), t('optout_body'))
  }

  const cart = await getCartByToken(db, token).catch(() => null)
  if (!cart) return message(t('invalid_title'), t('invalid_body'))
  if (cart.status !== 'open' && cart.status !== 'reminded') return message(t('done_title'), t('done_body'))

  return <RecoverCart items={cart.items} currency={cart.currency} email={cart.email} label={t('restoring')} />
}

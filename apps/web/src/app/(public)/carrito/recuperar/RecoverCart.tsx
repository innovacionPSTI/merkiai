'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useCartStore, type CartItem } from '@/store/cart'
import type { CartSnapshotItem } from '@merkiai/database'

/**
 * HU-109 · Repone el carrito guardado y lleva al checkout. Los precios se
 * vuelven a calcular en servidor (repreciado + checkout), así que el precio de
 * la foto solo sirve para mostrar el carrito mientras tanto.
 */
export default function RecoverCart({ items, currency, email, label }: { items: CartSnapshotItem[]; currency: string; email: string; label: string }) {
  const router = useRouter()
  useEffect(() => {
    const restored: CartItem[] = items.map((i) => ({
      variantId: i.variantId,
      productId: i.productId ?? undefined,
      bundleId: i.bundleId ?? undefined,
      productSlug: i.productSlug ?? '',
      productName: i.productName,
      variantLabel: i.variantLabel ?? '',
      price: i.price,
      qty: i.qty,
      imageUrl: i.imageUrl ?? undefined,
      currency,
    }))
    useCartStore.setState({ items: restored, currency })
    // El correo NO viaja en la URL (dato personal): el checkout lo toma de la sesión.
    try { sessionStorage.setItem('merkiai.checkout.email', email) } catch { /* sin storage: lo escribe a mano */ }
    router.replace('/checkout')
  }, [items, currency, email, router])

  return <p className="font-brand text-sm text-brand-primary/60 text-center py-24">{label}</p>
}

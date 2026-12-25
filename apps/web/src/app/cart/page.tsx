import { getTemplateVariant } from '@merkiai/database'
import { getStoreContext } from '@/lib/store-context'
import CartView from './CartView'

export const dynamic = 'force-dynamic'

export default async function CarritoPage() {
  // HU-122c: la densidad del carrito la fija la plantilla activa (HU-121: tema→layout).
  const ctx = await getStoreContext().catch(() => null)
  const density = getTemplateVariant(ctx?.template, 'cart', ctx?.layoutVariants)
  return <CartView density={density} />
}

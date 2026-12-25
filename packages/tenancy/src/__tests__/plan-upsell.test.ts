import { cheapestPlanWith, featuresNotIncluded, FEATURES, type PublicPlan } from '../entitlements'

const plans: PublicPlan[] = [
  { key: 'pro', name: 'Pro', price_cents: 9900000, currency: 'COP', features: { pos: true, inventory: true } },
  { key: 'basico', name: 'Básico', price_cents: 4900000, currency: 'COP', features: { inventory: true } },
  { key: 'gratis', name: 'Gratis', price_cents: 0, currency: 'COP', features: { mensajeria: false } },
]

describe('HU-529 · funciones del plan visibles', () => {
  it('el plan más barato que incluye la función', () => {
    expect(cheapestPlanWith(plans, FEATURES.INVENTORY)?.key).toBe('basico')
    expect(cheapestPlanWith(plans, FEATURES.POS)?.key).toBe('pro')
    expect(cheapestPlanWith(plans, FEATURES.SUBPORTALS)).toBeNull()
    // default true del catálogo: el gratis la apaga, el básico la trae por defecto.
    expect(cheapestPlanWith(plans, FEATURES.MESSAGING)?.key).toBe('basico')
  })
  it('lista lo que el plan no incluye (sin control plane, nada)', () => {
    expect(featuresNotIncluded(null)).toEqual([])
    const keys = featuresNotIncluded({ features: { pos: true, mensajeria: false }, limits: {} }).map((d) => d.key)
    expect(keys).toContain(FEATURES.MESSAGING)
    expect(keys).toContain(FEATURES.INVENTORY)
    expect(keys).not.toContain(FEATURES.POS)
    expect(keys).not.toContain(FEATURES.ECOMMERCE) // default true
  })
})

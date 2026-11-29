/** E20 · HU-314 · membresías del cliente para Mi cuenta (enlace de pago firmado de la cuota pendiente). */
import { listMembershipsForCustomer } from '@merkiai/database'
import { getMachineDb } from './machine-db'
import { chargePayLink } from './membership-payments'

/** Datos para el panel (lo usa también la página de la cuenta en el servidor). */
export async function membershipsForAccount(tenantId: string, email: string, site: string) {
  const list = await listMembershipsForCustomer(getMachineDb(tenantId), email).catch(() => [])
  return list.map(({ membership: m, plan, charges }) => {
    const pending = charges.find((c) => c.status === 'pending') ?? null
    return {
      id: m.id, status: m.status, collection: m.collection, planName: plan?.name ?? '', currency: plan?.currency ?? 'COP',
      selfCancel: plan?.selfCancel ?? 'none', currentPeriodEnd: m.currentPeriodEnd, cancelAtPeriodEnd: m.cancelAtPeriodEnd,
      pending: pending ? { amount: pending.amount, dueAt: pending.dueAt, payUrl: chargePayLink(site, tenantId, pending.id) } : null,
      history: charges.filter((c) => c.status === 'paid').slice(0, 12).map((c) => ({ cycle: c.cycle, amount: c.amount, paidAt: c.paidAt })),
    }
  })
}
export type AccountMembership = Awaited<ReturnType<typeof membershipsForAccount>>[number]


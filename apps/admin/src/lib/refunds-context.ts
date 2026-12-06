/**
 * HU-107b · Contexto común de reembolsos: acceso a Pedidos (+ permiso de datos
 * para ejecutar), pedido, reembolsos, pasarela activa y métodos disponibles.
 */
import { getAdminUser, type AdminUser } from './auth'
import { getAdminDb } from './admin-db'
import { userCanAccess, userCanManageData } from './roles'
import {
  getRefundableOrder, listOrderRefunds, refundableAmount, availableRefundMethods, resolveActivePayment, gatewayFromInstance,
  type PaymentGateway,
} from '@merkiai/database'

export async function refundAccess(write: boolean): Promise<{ user: AdminUser; db: ReturnType<typeof getAdminDb> } | { status: number; error: string }> {
  const user = await getAdminUser()
  if (!user) return { status: 401, error: 'No autorizado' }
  if (!userCanAccess(user, 'pedidos') || (write && !userCanManageData(user))) return { status: 403, error: 'Permisos insuficientes' }
  return { user, db: getAdminDb(user.tenantId) }
}

/** Pasarela del pedido si coincide con la activa de la tienda (para reembolsar por API). */
export async function orderGateway(db: ReturnType<typeof getAdminDb>, tenantId: string, paymentMethod: string | null | undefined): Promise<PaymentGateway | null> {
  if (!paymentMethod) return null
  const active = await resolveActivePayment(db, tenantId).catch(() => null)
  if (!active || active.provider !== paymentMethod) return null
  try { return gatewayFromInstance(active.provider, active.credentials, active.settings) } catch { return null }
}

export async function refundState(db: ReturnType<typeof getAdminDb>, tenantId: string, orderId: number) {
  const order = await getRefundableOrder(db, tenantId, orderId)
  if (!order) return null
  const [refunds, gateway] = await Promise.all([listOrderRefunds(db, tenantId, orderId), orderGateway(db, tenantId, order.payment_method)])
  const methods = availableRefundMethods(order, !!gateway?.refund)
  return { order, refunds, gateway, methods, available: refundableAmount(order, refunds) }
}

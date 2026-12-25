import { requireAdminDb } from '@/lib/admin-context'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import type { Metadata } from 'next'
import { formatMoney, formatDate } from '@merkiai/i18n'
import { sumByCurrency, getCustomerDetailByEmail, listOrdersByCustomerEmail } from '@merkiai/database'
import { formatTotals, moneyIn } from '@/lib/money'
import { T } from '@merkiai/ui'
import CustomerPrivacy from './CustomerPrivacy'
import CustomerCommunications from './CustomerCommunications'

export const dynamic = 'force-dynamic'

export async function generateMetadata({
  params,
}: {
  params: Promise<{ email: string }>
}): Promise<Metadata> {
  const { email } = await params
  return { title: `Cliente · ${decodeURIComponent(email)}` }
}

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  pending:    { label: 'Pendiente',   color: 'bg-yellow-100 text-yellow-700' },
  processing: { label: 'Procesando',  color: 'bg-blue-100 text-blue-700' },
  shipped:    { label: 'Enviado',     color: 'bg-purple-100 text-purple-700' },
  delivered:  { label: 'Entregado',   color: 'bg-green-100 text-green-700' },
  cancelled:  { label: 'Cancelado',   color: 'bg-red-100 text-red-600' },
}

export default async function ClienteDetailPage({
  params,
}: {
  params: Promise<{ email: string }>
}) {
  const { email: encodedEmail } = await params
  const email = decodeURIComponent(encodedEmail).toLowerCase()

  const { adminUser, db: supabase } = await requireAdminDb()

  // Perfil registrado (puede no existir si compró como invitado)
  const customer = await getCustomerDetailByEmail(email, supabase)

  // Todos los pedidos del cliente
  const orders = await listOrdersByCustomerEmail(email, supabase)

  // Si no existe en customers ni tiene pedidos → 404
  if (!customer && (!orders || orders.length === 0)) notFound()

  const fmt = (n: number) =>
    formatMoney(n)

  const fmtDate = (iso: string) =>
    formatDate(iso, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })

  // HU-467 AC-5 · gasto por moneda; el ticket promedio solo si hay una sola moneda.
  const spent        = sumByCurrency(orders ?? [], (o) => ({ amount: o.total, currency: (o as { currency?: string | null }).currency }))
  const totalSpent   = spent.length === 1 ? spent[0].amount : 0
  const singleCurrency = spent.length <= 1 ? (spent[0]?.currency ?? 'COP') : null
  const totalOrders  = orders?.length ?? 0
  const displayName  = customer?.name ?? orders?.[0]?.['customer_name' as keyof typeof orders[0]] ?? email

  return (
    <div>
      {/* Header */}
      <div className="flex items-center gap-4 mb-8">
        <Link
          href="/clientes"
          className="text-brand-primary/50 hover:text-brand-primary transition-colors font-brand text-sm"
        >
          <T>← Clientes</T>
        </Link>
        <div>
          <h1 className="font-display text-brand-primary text-3xl leading-tight">
            {typeof displayName === 'string' ? displayName : email}
          </h1>
          <p className="font-brand text-sm text-brand-primary/50 mt-0.5">{email}</p>
        </div>
        {customer ? (
          <span className="ml-auto font-brand text-xs font-semibold bg-green-100 text-green-700 rounded-full px-3 py-1">
            <T>Con cuenta</T>
          </span>
        ) : (
          <span className="ml-auto font-brand text-xs font-semibold bg-gray-100 text-gray-500 rounded-full px-3 py-1">
            <T>Invitado</T>
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Sidebar info */}
        <div className="space-y-5">
          {customer && <CustomerPrivacy email={email} />}
          <CustomerCommunications db={supabase} tenantId={adminUser.tenantId} email={email} />
          {/* Datos de contacto */}
          <div className="bg-white rounded-2xl p-5 shadow-sm">
            <h3 className="font-brand font-semibold text-brand-primary mb-3"><T>Contacto</T></h3>
            <div className="space-y-2 font-brand text-sm">
              <div>
                <p className="text-brand-primary/40 text-xs uppercase tracking-wide"><T>Email</T></p>
                <p className="text-brand-primary">{email}</p>
              </div>
              {customer?.phone && (
                <div>
                  <p className="text-brand-primary/40 text-xs uppercase tracking-wide"><T>Teléfono</T></p>
                  <p className="text-brand-primary">{customer.phone}</p>
                </div>
              )}
              {customer?.created_at && (
                <div>
                  <p className="text-brand-primary/40 text-xs uppercase tracking-wide"><T>Registrado</T></p>
                  <p className="text-brand-primary">{fmtDate(customer.created_at)}</p>
                </div>
              )}
            </div>
          </div>

          {/* Estadísticas */}
          <div className="bg-white rounded-2xl p-5 shadow-sm">
            <h3 className="font-brand font-semibold text-brand-primary mb-3"><T>Resumen</T></h3>
            <div className="space-y-3">
              <div className="flex justify-between items-center">
                <span className="font-brand text-sm text-brand-primary/60"><T>Pedidos</T></span>
                <span className="font-brand font-bold text-brand-primary text-lg">{totalOrders}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="font-brand text-sm text-brand-primary/60"><T>Total gastado</T></span>
                <span className="font-brand font-bold text-brand-primary">{formatTotals(spent)}</span>
              </div>
              {totalOrders > 0 && singleCurrency && (
                <div className="flex justify-between items-center">
                  <span className="font-brand text-sm text-brand-primary/60"><T>Ticket promedio</T></span>
                  <span className="font-brand text-brand-primary">{formatMoney(Math.round(totalSpent / totalOrders), { currency: singleCurrency ?? 'COP' })}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Historial de pedidos */}
        <div className="lg:col-span-2">
          <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100">
              <h2 className="font-brand font-semibold text-brand-primary">
                <T>Pedidos</T> {totalOrders > 0 && <span className="text-brand-primary/40 font-normal">({totalOrders})</span>}
              </h2>
            </div>

            {!orders?.length ? (
              <div className="py-12 text-center font-brand text-brand-primary/40">
                <T>Sin pedidos registrados</T>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                <thead>
                  <tr className="bg-gray-50">
                    {['Pedido', 'Fecha', 'Productos', 'Total', 'Estado', ''].map((h) => (
                      <th
                        key={h}
                        className="font-brand text-xs font-semibold text-brand-primary/50 text-left px-4 py-3 first:pl-6 last:pr-6"
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {orders.map((order) => {
                    const st = STATUS_LABELS[order.status] ?? { label: order.status, color: 'bg-gray-100 text-gray-600' }
                    const itemCount = Array.isArray(order.items) ? order.items.length : 0
                    return (
                      <tr key={order.id} className="hover:bg-gray-50 transition-colors">
                        <td className="px-4 py-3 pl-6">
                          <span className="font-brand font-semibold text-brand-primary text-sm">
                            {order.order_number}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-brand text-sm text-brand-primary/60">
                          {fmtDate(order.created_at)}
                        </td>
                        <td className="px-4 py-3 font-brand text-sm text-brand-primary/60">
                          {itemCount} {itemCount === 1 ? 'producto' : 'productos'}
                        </td>
                        <td className="px-4 py-3 font-brand font-semibold text-brand-primary text-sm">
                          {moneyIn(order.total ?? 0, (order as { currency?: string | null }).currency)}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`font-brand text-xs font-semibold rounded-full px-2.5 py-1 ${st.color}`}>
                            {st.label}
                          </span>
                        </td>
                        <td className="px-4 py-3 pr-6">
                          <Link
                            href={`/pedidos/${order.id}`}
                            className="font-brand text-xs text-brand-primary border border-brand-primary/20 rounded-full px-3 py-1 hover:bg-brand-primary hover:text-brand-cream transition-colors"
                          >
                            <T>Ver</T>
                          </Link>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

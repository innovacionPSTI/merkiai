import { requireAdminDb } from '@/lib/admin-context'
import type { OrderStatus } from '@merkiai/database'
import Link from 'next/link'
import type { Metadata } from 'next'
import { PageHeader, Pagination } from '@merkiai/ui'
import PickupModal from '@/components/pedidos/PickupModal'
import PedidosSearch from './PedidosSearch'
import { formatDate } from '@merkiai/i18n'
import { moneyIn } from '@/lib/money'
import { T } from '@merkiai/ui'
import { getAdminTx } from '@/lib/ui-locale'
import { listAdminOrders, listShippedOrdersWithShipment, countUncoveredOrders, ensureOrderRisk } from '@merkiai/database'
import { EmptyList, buttonClass } from '@merkiai/ui'

export const metadata: Metadata = { title: 'Pedidos' }
export const dynamic = 'force-dynamic'

const PAGE_SIZE = 30

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  pending:    { label: 'Pendiente',    color: 'bg-yellow-100 text-yellow-700' },
  processing: { label: 'Procesando',   color: 'bg-blue-100 text-blue-700' },
  shipped:    { label: 'Enviado',      color: 'bg-purple-100 text-purple-700' },
  delivered:  { label: 'Entregado',    color: 'bg-green-100 text-green-700' },
  cancelled:  { label: 'Cancelado',    color: 'bg-red-100 text-red-700' },
  exception:  { label: 'Inconveniente',color: 'bg-orange-100 text-orange-700' },
}

export default async function PedidosAdminPage({
  searchParams,
}: {
  // Next.js 15/16: searchParams es un Promise
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const tx = await getAdminTx()
  const sp = await searchParams
  const status  = sp.status as OrderStatus | undefined
  const q       = sp.q?.trim() ?? ''
  const page    = Math.max(1, Number(sp.page ?? 1))
  const offset  = (page - 1) * PAGE_SIZE

  const { db: supabase, adminUser } = await requireAdminDb()

  // ── Consulta principal (búsqueda: número de pedido, nombre o email) ─────
  const uncovered = sp.sin_sede === '1'
  // HU-145 · filtro «Por revisar» (riesgo medio/alto sin resolver o retenidos).
  const riskReview = sp.riesgo === '1'
  // E25 · HU-487 · canal (tienda en línea / punto de venta).
  const channel = sp.canal === 'pos' ? 'pos' : sp.canal === 'web' ? 'web' : undefined
  const { orders, count } = await listAdminOrders(supabase, { status, q, offset, limit: PAGE_SIZE, uncovered, riskReview, channel })
  // HU-145 · riesgo de fraude/anomalía (se calcula una vez por pedido; solo señala).
  const risk = await ensureOrderRisk(supabase, adminUser.tenantId, (orders as Array<{ id: number }>).map((o) => o.id))
  // HU-179 · aviso de pedidos que ninguna sede cubría completo.
  const uncoveredCount = await countUncoveredOrders(supabase)
  const totalPages = Math.ceil(count / PAGE_SIZE)

  // Pickup modal: pedidos enviados con guía Skydropx
  const shippedOrders = await listShippedOrdersWithShipment(supabase, 100)

  // Construye URL para los filtros conservando los demás params
  function filterHref(params: Record<string, string | undefined>) {
    const merged = { status, q: q || undefined, riesgo: riskReview ? '1' : undefined, canal: channel, ...params }
    const qs = Object.entries(merged)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => `${k}=${encodeURIComponent(v!)}`)
      .join('&')
    return `/pedidos${qs ? '?' + qs : ''}`
  }

  return (
    <div>
      <div className="mb-6">
        <PageHeader
          title={tx("Pedidos")}
          description="Gestiona y da seguimiento a los pedidos de tu tienda."
          action={<PickupModal shippedOrders={(shippedOrders ?? []) as unknown as Parameters<typeof PickupModal>[0]['shippedOrders']} />}
        />
      </div>

      {uncoveredCount > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 px-4 py-3 font-brand text-sm text-amber-800">
          <span>{tx('{n} pedido(s) sin una sede con todo el stock: elige desde qué sede se despachan.', { n: uncoveredCount })}</span>
          <Link href={uncovered ? '/pedidos' : '/pedidos?sin_sede=1'} className="font-semibold underline">{uncovered ? tx('Ver todos') : tx('Ver pedidos')}</Link>
        </div>
      )}

      {/* Búsqueda */}
      <PedidosSearch defaultQ={q} />

      {/* Filtros de estado */}
      <div className="flex gap-2 mb-6 flex-wrap">
        <Link
          href={filterHref({ status: undefined, page: undefined })}
          className={`font-brand text-sm rounded-full px-4 py-1.5 border transition-colors ${!status ? 'bg-brand-primary text-brand-cream border-brand-primary' : 'border-gray-200 text-brand-primary/60 hover:border-brand-primary'}`}
        >
          <T>Todos</T> {!status && count !== null && <span className="ml-1 opacity-60">({count})</span>}
        </Link>
        <Link
          href={filterHref({ riesgo: riskReview ? undefined : '1', page: undefined })}
          className={`font-brand text-sm rounded-full px-4 py-1.5 border transition-colors ${riskReview ? 'bg-red-600 text-white border-red-600' : 'border-red-200 text-red-700 hover:border-red-400'}`}
        >
          <T>Por revisar (riesgo)</T>
        </Link>
        {(['web', 'pos'] as const).map((c) => (
          <Link key={c} href={filterHref({ canal: channel === c ? undefined : c, page: undefined })}
            className={`font-brand text-sm rounded-full px-4 py-1.5 border transition-colors ${channel === c ? 'bg-brand-primary text-brand-cream border-brand-primary' : 'border-gray-200 text-brand-primary/60 hover:border-brand-primary'}`}>
            {c === 'pos' ? <T>Punto de venta</T> : <T>Tienda en línea</T>}
          </Link>
        ))}
        {Object.entries(STATUS_LABELS).map(([key, { label }]) => (
          <Link
            key={key}
            href={filterHref({ status: key, page: undefined })}
            className={`font-brand text-sm rounded-full px-4 py-1.5 border transition-colors ${status === key ? 'bg-brand-primary text-brand-cream border-brand-primary' : 'border-gray-200 text-brand-primary/60 hover:border-brand-primary'}`}
          >
            {label}
          </Link>
        ))}
      </div>

      {/* Tabla */}
      <div className="bg-white rounded-2xl shadow-sm overflow-hidden overflow-x-auto">
        <table className="w-full min-w-[640px]">
          <thead>
            <tr className="bg-gray-50">
              {['#', 'Cliente', 'Fecha', 'Total', 'Estado', 'Tracking', ''].map((h) => (
                <th key={h} className="font-brand text-xs font-semibold text-brand-primary/50 text-left px-4 py-3 first:pl-6 last:pr-6">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {!orders?.length ? (
              <tr>
                <td colSpan={7}>
                  {/* HU-532 · estado vacío uniforme */}
                  {q || status
                    ? <EmptyList variant="filtered" title={q ? tx('Sin resultados para "{q}"', { q }) : tx('No hay pedidos con este filtro')} description={tx('Prueba con otro número, cliente o estado.')} />
                    : <EmptyList icon="order" title={tx('Aún no tienes pedidos')} description={tx('Cuando alguien compre en tu tienda o en el punto de venta, el pedido aparecerá aquí.')} action={<Link href="/onboarding" className={buttonClass('secondary', 'sm')}>{tx('Configura tu tienda')}</Link>} />}
                </td>
              </tr>
            ) : (
              (orders as any[]).map((order) => {
                const st = STATUS_LABELS[order.status] ?? { label: order.status, color: 'bg-gray-100 text-gray-600' }
                return (
                  <tr key={order.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-4 py-3 pl-6">
                      <Link href={`/pedidos/${order.id}`} className="font-brand font-semibold text-brand-primary text-sm hover:underline">
                        {order.order_number}
                      </Link>
                      {order.channel === 'pos' && <span className="ml-2 rounded-full bg-indigo-50 px-2 py-0.5 font-brand text-[11px] text-indigo-700" title={tx('Venta del punto de venta')}>POS{order.pos_ticket ? ` · ${order.pos_ticket}` : ''}</span>}
                      {(() => {
                        const r = risk.get(order.id)
                        if (!r || r.level === 'low' || r.review_status === 'legit') return null
                        const hold = r.review_status === 'hold'
                        return (
                          <span title={r.signals.map((x) => x.detail).join(' · ')} className={`ml-2 inline-block rounded-full px-2 py-0.5 font-brand text-[10px] font-semibold ${hold ? 'bg-red-600 text-white' : r.level === 'high' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`}>
                            {hold ? tx('Retenido') : r.level === 'high' ? tx('Riesgo alto') : tx('Revisar')}
                          </span>
                        )
                      })()}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-brand text-sm text-brand-primary">{order.customer_name}</p>
                      <p className="font-brand text-xs text-brand-primary/40">{order.customer_email}</p>
                    </td>
                    <td className="px-4 py-3 font-brand text-sm text-brand-primary/50">
                      {formatDate(order.created_at)}
                    </td>
                    <td className="px-4 py-3 font-brand font-bold text-brand-primary text-sm">
                      {moneyIn(order.total, (order as { currency?: string | null }).currency)}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`font-brand text-xs font-semibold rounded-full px-3 py-1 ${st.color}`}>
                        {st.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-brand text-xs text-brand-primary/50">
                      {order.tracking_number ?? '—'}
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
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Paginación */}
      {totalPages > 1 && (
        <Pagination
          summary={`${offset + 1}–${Math.min(offset + PAGE_SIZE, count ?? 0)} de ${count} pedidos`}
          prevHref={page > 1 ? filterHref({ page: String(page - 1) }) : null}
          nextHref={page < totalPages ? filterHref({ page: String(page + 1) }) : null}
        />
      )}
    </div>
  )
}

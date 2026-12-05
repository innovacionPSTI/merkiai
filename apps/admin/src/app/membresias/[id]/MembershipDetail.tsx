'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { T, useTx } from '@merkiai/ui'
import { formatMoney, formatDate, formatDateTime } from '@merkiai/i18n'
import type { Membership, MembershipPlan, MembershipCharge } from '@merkiai/database'

const LABEL: Record<string, string> = { pending: 'Pendiente de pago', trialing: 'En prueba', active: 'Activa', past_due: 'En mora', suspended: 'Suspendida', ended: 'Terminada' }
const CHARGE: Record<string, string> = { pending: 'Pendiente', paid: 'Pagada', failed: 'Fallida', canceled: 'Anulada' }
const EVENT: Record<string, string> = {
  created: 'Inscripción', trial_started: 'Inicio de prueba', payment_succeeded: 'Pago recibido', payment_failed: 'Pago vencido o rechazado',
  retries_exhausted: 'Suspendida por impago', canceled: 'Cancelada', cancel_scheduled: 'Cancelación programada', period_ended: 'Terminó la vigencia',
  admin_suspend: 'Suspendida', admin_reactivate: 'Reactivada',
}

export default function MembershipDetail({ membership: m, plan, charges, events }: {
  membership: Membership; plan: MembershipPlan | null; charges: MembershipCharge[]
  events: Array<{ id: number; type: string; actor: string | null; at: string }>
}) {
  const tx = useTx()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [confirm, setConfirm] = useState<string | null>(null)
  const currency = plan?.currency ?? 'COP'

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(true); setMsg('')
    const res = await fetch(`/api/admin/memberships/${m.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...extra }) })
    const d = await res.json().catch(() => ({}))
    setBusy(false); setConfirm(null)
    if (!res.ok) { setMsg(d.error ?? tx('No se pudo completar la acción')); return }
    router.refresh()
  }
  const btn = 'rounded-full border border-gray-200 bg-white px-4 py-1.5 font-brand text-sm text-brand-primary disabled:opacity-50'
  const actions: Array<[string, string, boolean]> = [
    ['reactivate', 'Reactivar', m.status === 'suspended' || m.status === 'past_due'],
    ['suspend', 'Suspender', ['active', 'trialing', 'past_due'].includes(m.status)],
    ['cancel_at_period_end', 'Cancelar al vencer', m.status !== 'ended' && !m.cancelAtPeriodEnd && !!m.currentPeriodEnd],
    ['cancel', 'Cancelar ya', m.status !== 'ended'],
  ]

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <section className="rounded-2xl border border-gray-200 bg-white p-5 space-y-2">
        <p className="font-brand text-sm text-brand-primary"><strong>{tx(LABEL[m.status])}</strong>{m.cancelAtPeriodEnd && m.status !== 'ended' ? ` · ${tx('cancela al vencer')}` : ''}</p>
        <dl className="grid grid-cols-2 gap-1 font-brand text-sm">
          <dt className="text-brand-primary/60">{tx('Correo')}</dt><dd className="text-brand-primary break-all">{m.customerEmail}</dd>
          <dt className="text-brand-primary/60">{tx('Inicio')}</dt><dd className="text-brand-primary">{m.startedAt ? formatDate(m.startedAt) : '—'}</dd>
          <dt className="text-brand-primary/60">{tx('Vigente hasta')}</dt><dd className="text-brand-primary">{m.currentPeriodEnd ? formatDate(m.currentPeriodEnd) : '—'}</dd>
          <dt className="text-brand-primary/60">{tx('Cuotas pagadas')}</dt><dd className="text-brand-primary">{m.cyclesPaid}{plan?.installments ? ` / ${plan.installments}` : ''}</dd>
          <dt className="text-brand-primary/60">{tx('Cobro')}</dt><dd className="text-brand-primary">{m.collection === 'subscription' ? tx('Cobro automático') : tx('Enlace por cuota')}{m.provider ? ` · ${m.provider}` : ''}</dd>
        </dl>
        <div className="flex flex-wrap gap-2 pt-3">
          {actions.filter(([, , ok]) => ok).map(([a, l]) => (
            confirm === a
              ? <button key={a} type="button" disabled={busy} onClick={() => act(a)} className="rounded-full bg-red-600 px-4 py-1.5 font-brand text-sm text-white">{tx('Confirmar')}: {tx(l)}</button>
              : <button key={a} type="button" disabled={busy} onClick={() => setConfirm(a)} className={btn}>{tx(l)}</button>
          ))}
        </div>
        {msg && <p role="alert" className="font-brand text-sm text-red-600">{msg}</p>}
        <p className="font-brand text-xs text-brand-primary/50"><T>Cada acción queda en la auditoría y en el historial.</T></p>
      </section>

      <section className="rounded-2xl border border-gray-200 bg-white lg:col-span-2 overflow-x-auto">
        <h2 className="px-5 pt-4 font-brand text-base font-semibold text-brand-primary">{tx('Cuotas')}</h2>
        <table className="mt-2 w-full font-brand text-sm">
          <thead className="bg-gray-50 text-left text-brand-primary/70">
            <tr>
              <th scope="col" className="px-4 py-2">#</th>
              <th scope="col" className="px-4 py-2">{tx('Vence')}</th>
              <th scope="col" className="px-4 py-2">{tx('Estado')}</th>
              <th scope="col" className="px-4 py-2 text-right">{tx('Valor')}</th>
              <th scope="col" className="px-4 py-2"><span className="sr-only">{tx('Acciones')}</span></th>
            </tr>
          </thead>
          <tbody>
            {charges.length === 0 && <tr><td colSpan={5} className="px-4 py-6 text-center text-brand-primary/60">{tx('Sin cuotas todavía.')}</td></tr>}
            {charges.map((c) => (
              <tr key={c.id} className="border-t border-gray-100">
                <td className="px-4 py-2">{c.cycle}</td>
                <td className="px-4 py-2">{formatDate(c.dueAt)}</td>
                <td className="px-4 py-2">{tx(CHARGE[c.status])}{c.paidAt ? ` · ${formatDate(c.paidAt)}` : ''}{c.status === 'pending' && c.attempts > 0 ? ` · ${c.attempts} ${tx('recordatorio(s)')}` : ''}</td>
                <td className="px-4 py-2 text-right">{formatMoney(c.amount, { currency })}</td>
                <td className="px-4 py-2 text-right">
                  {c.status === 'pending' && (confirm === `pay-${c.id}`
                    ? <button type="button" disabled={busy} onClick={() => act('mark_paid', { chargeId: c.id })} className="rounded-full bg-brand-primary px-3 py-1 font-brand text-xs text-white">{tx('Confirmar pago recibido')}</button>
                    : <button type="button" onClick={() => setConfirm(`pay-${c.id}`)} className="font-brand text-xs text-brand-primary underline">{tx('Registrar pago manual')}</button>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <h2 className="px-5 pt-6 font-brand text-base font-semibold text-brand-primary">{tx('Historial')}</h2>
        <ul className="px-5 py-3 space-y-1 font-brand text-sm">
          {events.map((e) => (
            <li key={e.id} className="text-brand-primary/80">{formatDateTime(e.at)} · {tx(EVENT[e.type] ?? e.type)}{e.actor ? ` · ${e.actor}` : ''}</li>
          ))}
        </ul>
      </section>
    </div>
  )
}

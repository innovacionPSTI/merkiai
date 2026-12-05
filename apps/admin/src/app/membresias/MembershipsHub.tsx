'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { T, useTx } from '@merkiai/ui'
import { formatMoney, formatDate } from '@merkiai/i18n'
import type { Membership, MembershipPlan, MembershipStatus, RecurringCapability } from '@merkiai/database'

const LABEL: Record<MembershipStatus, string> = { pending: 'Pendiente de pago', trialing: 'En prueba', active: 'Activa', past_due: 'En mora', suspended: 'Suspendida', ended: 'Terminada' }
const BADGE: Record<MembershipStatus, string> = {
  pending: 'bg-gray-100 text-gray-700', trialing: 'bg-blue-100 text-blue-800', active: 'bg-green-100 text-green-800',
  past_due: 'bg-amber-100 text-amber-900', suspended: 'bg-red-100 text-red-800', ended: 'bg-gray-100 text-gray-500',
}
const UNIT: Record<string, string> = { week: 'semana(s)', month: 'mes(es)', year: 'año(s)' }

type Draft = { id?: number; name: string; slug: string; description: string; amount: string; currency: string; intervalUnit: string; intervalCount: string; installments: string; trialDays: string; collection: string; maxRetries: string; graceDays: string; selfCancel: string; active: boolean }
const empty: Draft = { name: '', slug: '', description: '', amount: '', currency: 'COP', intervalUnit: 'month', intervalCount: '1', installments: '', trialDays: '0', collection: 'link', maxRetries: '3', graceDays: '5', selfCancel: 'end_of_period', active: true }
const toDraft = (p: MembershipPlan): Draft => ({ id: p.id, name: p.name, slug: p.slug, description: p.description ?? '', amount: String(p.amount), currency: p.currency, intervalUnit: p.intervalUnit, intervalCount: String(p.intervalCount), installments: p.installments ? String(p.installments) : '', trialDays: String(p.trialDays), collection: p.collection, maxRetries: String(p.maxRetries), graceDays: String(p.graceDays), selfCancel: p.selfCancel, active: p.active })

export default function MembershipsHub({ vista, supported, plans, memberships, counts, filters, gateway, capabilities }: {
  vista: 'inscritos' | 'planes'; supported: boolean; plans: MembershipPlan[]; memberships: Membership[]; counts: Record<string, number>
  filters: { estado: string; plan: string; q: string }; gateway: string | null; capabilities: RecurringCapability[]
}) {
  const tx = useTx()
  const router = useRouter()
  const [q, setQ] = useState(filters.q)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [msg, setMsg] = useState('')
  const [saving, setSaving] = useState(false)
  const pill = (a: boolean) => `rounded-full px-3 py-1 font-brand text-xs border ${a ? 'bg-brand-primary text-brand-cream border-brand-primary' : 'border-gray-200 text-brand-primary/60'}`
  const nav = (p: Record<string, string>) => {
    const s = new URLSearchParams({ vista, ...(filters.estado ? { estado: filters.estado } : {}), ...(filters.plan ? { plan: filters.plan } : {}), ...(q ? { q } : {}), ...p })
    for (const [k, v] of [...s.entries()]) if (!v) s.delete(k)
    router.push(`/membresias?${s}`)
  }
  const planName = (id: number) => plans.find((p) => p.id === id)?.name ?? '—'

  if (!supported) return <p className="rounded-xl bg-slate-50 px-4 py-3 font-brand text-sm text-brand-primary/60"><T>Las membresías se activan al aplicar la migración de base de datos de membresías (94).</T></p>

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!draft) return
    setSaving(true); setMsg('')
    const res = await fetch(draft.id ? `/api/admin/membership-plans/${draft.id}` : '/api/admin/membership-plans', {
      method: draft.id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...draft, installments: draft.installments || null }),
    })
    const d = await res.json().catch(() => ({}))
    setSaving(false)
    if (!res.ok) { setMsg(d.error ?? tx('No se pudo guardar')); return }
    setDraft(null); router.refresh()
  }
  const field = 'mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 font-brand text-sm'
  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setDraft((d) => d && ({ ...d, [k]: e.target instanceof HTMLInputElement && e.target.type === 'checkbox' ? e.target.checked : e.target.value }))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => router.push('/membresias')} className={pill(vista === 'inscritos')}>{tx('Inscritos')}</button>
        <button type="button" onClick={() => router.push('/membresias?vista=planes')} className={pill(vista === 'planes')}>{tx('Planes')}</button>
      </div>
      {!gateway ? (
        <p className="rounded-xl bg-amber-50 px-4 py-3 font-brand text-sm text-amber-900"><T>Configura una pasarela de pago para cobrar cuotas en línea.</T> <Link href="/configuracion/pagos" className="underline"><T>Ir a Pagos</T></Link></p>
      ) : !capabilities.length ? (
        <p className="rounded-xl bg-amber-50 px-4 py-3 font-brand text-sm text-amber-900"><T>Tu pasarela activa no permite cobrar cuotas en línea. Usa Wompi, Mercado Pago, Bold o PayZen.</T></p>
      ) : null}
      {msg && <p role="alert" className="font-brand text-sm text-red-600">{msg}</p>}

      {vista === 'inscritos' && (
        <>
          <div className="grid gap-3 grid-cols-2 sm:grid-cols-6">
            {(['active', 'trialing', 'past_due', 'suspended', 'pending', 'ended'] as MembershipStatus[]).map((s) => (
              <button key={s} type="button" onClick={() => nav({ estado: filters.estado === s ? '' : s })} aria-pressed={filters.estado === s}
                className={`rounded-xl border p-3 text-left bg-white ${filters.estado === s ? 'border-brand-primary' : 'border-gray-200'}`}>
                <span className="block font-brand text-xs text-brand-primary/60">{tx(LABEL[s])}</span>
                <span className="block font-brand text-xl font-semibold text-brand-primary">{counts[s] ?? 0}</span>
              </button>
            ))}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); nav({}) }} className="flex flex-wrap items-center gap-2">
            <select aria-label={tx('Plan')} value={filters.plan} onChange={(e) => nav({ plan: e.target.value })} className="rounded-lg border border-gray-200 px-3 py-1.5 font-brand text-xs">
              <option value="">{tx('Todos los planes')}</option>
              {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <input aria-label={tx('Buscar por correo')} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx('Buscar por correo')} className="rounded-lg border border-gray-200 px-3 py-1.5 font-brand text-xs" />
          </form>
          <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
            <table className="w-full font-brand text-sm">
              <thead className="bg-gray-50 text-left text-brand-primary/70">
                <tr>
                  <th scope="col" className="px-4 py-2">{tx('Cliente')}</th>
                  <th scope="col" className="px-4 py-2">{tx('Plan')}</th>
                  <th scope="col" className="px-4 py-2">{tx('Estado')}</th>
                  <th scope="col" className="px-4 py-2">{tx('Vigente hasta')}</th>
                  <th scope="col" className="px-4 py-2 text-right">{tx('Cuotas pagadas')}</th>
                </tr>
              </thead>
              <tbody>
                {memberships.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-brand-primary/60">{tx('Aún no hay inscritos.')}</td></tr>}
                {memberships.map((m) => (
                  <tr key={m.id} className="border-t border-gray-100">
                    <td className="px-4 py-2"><Link href={`/membresias/${m.id}`} className="text-brand-primary underline">{m.customerName || m.customerEmail}</Link><span className="block text-xs text-brand-primary/50">{m.customerEmail}</span></td>
                    <td className="px-4 py-2 text-brand-primary/80">{planName(m.planId)}</td>
                    <td className="px-4 py-2"><span className={`rounded-full px-2 py-0.5 text-xs ${BADGE[m.status]}`}>{tx(LABEL[m.status])}</span>{m.cancelAtPeriodEnd && m.status !== 'ended' && <span className="ml-1 text-xs text-brand-primary/50">{tx('cancela al vencer')}</span>}</td>
                    <td className="px-4 py-2 text-brand-primary/70">{m.currentPeriodEnd ? formatDate(m.currentPeriodEnd) : '—'}</td>
                    <td className="px-4 py-2 text-right">{m.cyclesPaid}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {vista === 'planes' && (
        <>
          {!draft && <button type="button" onClick={() => setDraft({ ...empty })} className="rounded-full bg-brand-primary px-4 py-2 font-brand text-sm text-white">{tx('Nuevo plan')}</button>}
          {draft && (
            <form onSubmit={save} className="rounded-2xl border border-gray-200 bg-white p-5 grid gap-4 md:grid-cols-2">
              <label className="block md:col-span-2 font-brand text-sm text-brand-primary">{tx('Nombre')}<input required value={draft.name} onChange={set('name')} className={field} /></label>
              <label className="block font-brand text-sm text-brand-primary">{tx('Identificador en la URL (opcional)')}<input value={draft.slug} onChange={set('slug')} placeholder="mi-plan" className={field} /></label>
              <label className="block font-brand text-sm text-brand-primary">{tx('Valor de cada cuota')}<input required inputMode="decimal" value={draft.amount} onChange={set('amount')} className={field} /></label>
              <div className="font-brand text-sm text-brand-primary">
                <span>{tx('Cada')}</span>
                <span className="mt-1 flex gap-2">
                  <input aria-label={tx('Frecuencia')} inputMode="numeric" value={draft.intervalCount} onChange={set('intervalCount')} className="w-20 rounded-lg border border-gray-200 px-3 py-2 font-brand text-sm" />
                  <select aria-label={tx('Periodicidad')} value={draft.intervalUnit} onChange={set('intervalUnit')} className="flex-1 rounded-lg border border-gray-200 px-3 py-2 font-brand text-sm">
                    {Object.entries(UNIT).map(([k, v]) => <option key={k} value={k}>{tx(v)}</option>)}
                  </select>
                </span>
              </div>
              <label className="block font-brand text-sm text-brand-primary">{tx('Número de cuotas (vacío = hasta que cancele)')}<input inputMode="numeric" value={draft.installments} onChange={set('installments')} className={field} /></label>
              <label className="block font-brand text-sm text-brand-primary">{tx('Días de prueba gratis')}<input inputMode="numeric" value={draft.trialDays} onChange={set('trialDays')} className={field} /></label>
              <label className="block font-brand text-sm text-brand-primary">{tx('Moneda')}<input value={draft.currency} onChange={set('currency')} maxLength={3} className={field} /></label>
              <label className="block font-brand text-sm text-brand-primary">{tx('Cómo se cobra')}
                <select value={draft.collection} onChange={set('collection')} className={field}>
                  <option value="link">{tx('Enlace de pago por cuota (cualquier pasarela)')}</option>
                  <option value="subscription">{tx('Cobro automático con tarjeta (Mercado Pago)')}</option>
                </select>
              </label>
              <label className="block font-brand text-sm text-brand-primary">{tx('Cancelación por el cliente')}
                <select value={draft.selfCancel} onChange={set('selfCancel')} className={field}>
                  <option value="end_of_period">{tx('Al final del periodo pagado')}</option>
                  <option value="immediate">{tx('Inmediata')}</option>
                  <option value="none">{tx('No permitida (solo la tienda)')}</option>
                </select>
              </label>
              <label className="block font-brand text-sm text-brand-primary">{tx('Recordatorios antes de suspender')}<input inputMode="numeric" value={draft.maxRetries} onChange={set('maxRetries')} className={field} /></label>
              <label className="block font-brand text-sm text-brand-primary">{tx('Días de gracia tras el vencimiento')}<input inputMode="numeric" value={draft.graceDays} onChange={set('graceDays')} className={field} /></label>
              <label className="block md:col-span-2 font-brand text-sm text-brand-primary">{tx('Descripción')}<textarea rows={4} value={draft.description} onChange={set('description')} className={field} /></label>
              <label className="flex items-center gap-2 font-brand text-sm text-brand-primary"><input type="checkbox" checked={draft.active} onChange={set('active')} /> {tx('Disponible para inscripción')}</label>
              {draft.collection === 'subscription' && !capabilities.includes('subscription') && (
                <p className="md:col-span-2 font-brand text-xs text-amber-800">{tx('Tu pasarela activa no admite cobro automático: se cobrará por enlace en cada cuota.')}</p>
              )}
              <div className="md:col-span-2 flex gap-2">
                <button type="submit" disabled={saving} className="rounded-full bg-brand-primary px-5 py-2 font-brand text-sm text-white disabled:opacity-50">{saving ? tx('Guardando…') : tx('Guardar plan')}</button>
                <button type="button" onClick={() => setDraft(null)} className="rounded-full border border-gray-200 px-5 py-2 font-brand text-sm text-brand-primary">{tx('Cancelar')}</button>
              </div>
            </form>
          )}
          {plans.length === 0 && !draft && <p className="font-brand text-sm text-brand-primary/60">{tx('Crea tu primer plan: matrícula en cuotas, mensualidad o membresía anual.')}</p>}
          <ul className="grid gap-4 md:grid-cols-2">
            {plans.map((p) => (
              <li key={p.id} className="rounded-2xl border border-gray-200 bg-white p-5 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-brand text-base font-semibold text-brand-primary">{p.name}</h2>
                  {!p.active && <span className="rounded-full bg-gray-100 px-2 py-0.5 font-brand text-xs text-gray-600">{tx('Inactivo')}</span>}
                </div>
                <p className="font-brand text-sm text-brand-primary">{formatMoney(p.amount, { currency: p.currency })} · {tx('cada')} {p.intervalCount} {tx(UNIT[p.intervalUnit])}{p.installments ? ` · ${p.installments} ${tx('cuotas')}` : ''}</p>
                <p className="font-brand text-xs text-brand-primary/60">{p.collection === 'subscription' ? tx('Cobro automático') : tx('Enlace por cuota')} · /membresias/{p.slug}</p>
                <div className="pt-2 flex gap-3">
                  <button type="button" onClick={() => setDraft(toDraft(p))} className="font-brand text-sm text-brand-primary underline">{tx('Editar')}</button>
                  <button type="button" onClick={() => nav({ vista: 'inscritos', plan: String(p.id) })} className="font-brand text-sm text-brand-primary underline">{tx('Ver inscritos')}</button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

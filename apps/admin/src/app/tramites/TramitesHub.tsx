'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { T, useTx } from '@merkiai/ui'
import { formatDateTime } from '@merkiai/i18n'
import type { RequestType, RequestRecord, Certificate } from '@merkiai/database'

export default function TramitesHub({ vista, supported, types, requests, total, certificates, templates, filters }: {
  vista: 'solicitudes' | 'tipos' | 'certificados'; supported: boolean; types: RequestType[]; requests: RequestRecord[]; total: number
  certificates: Certificate[]; templates: Array<{ key: string; name: string; description: string | null }>; filters: { tipo: string; estado: string; q: string }
}) {
  const tx = useTx()
  const router = useRouter()
  const [msg, setMsg] = useState('')
  const [q, setQ] = useState(filters.q)
  const nav = (p: Record<string, string>) => {
    const s = new URLSearchParams({ vista, ...(filters.tipo ? { tipo: filters.tipo } : {}), ...(filters.estado ? { estado: filters.estado } : {}), ...(q ? { q } : {}), ...p })
    for (const [k, v] of [...s.entries()]) if (!v) s.delete(k)
    router.push(`/tramites?${s}`)
  }
  const pill = (a: boolean) => `rounded-full px-3 py-1 font-brand text-xs border ${a ? 'bg-brand-primary text-brand-cream border-brand-primary' : 'border-gray-200 text-brand-primary/60'}`

  if (!supported) return <p className="rounded-xl bg-slate-50 px-4 py-3 font-brand text-sm text-brand-primary/60"><T>Los trámites se activan al aplicar las migraciones de base de datos de trámites y certificados.</T></p>

  async function createFromTemplate(key: string) {
    const res = await fetch('/api/admin/request-types', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ template: key }) })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) { setMsg(d.error ?? tx('No se pudo crear')); return }
    router.push(`/tramites/tipos/${d.type.id}`)
  }
  const [revoking, setRevoking] = useState<number | null>(null)
  const [reason, setReason] = useState('')
  async function revoke(c: Certificate) {
    if (!reason.trim()) return
    const res = await fetch(`/api/admin/certificates/${c.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) })
    if (res.ok) { setRevoking(null); setReason(''); router.refresh() } else setMsg((await res.json().catch(() => ({}))).error ?? tx('No se pudo revocar'))
  }
  const typeName = (id: number) => types.find((t) => t.id === id)?.name ?? '—'
  const stateLabel = (r: RequestRecord) => types.find((t) => t.id === r.typeId)?.states.find((s) => s.key === r.status)?.label ?? r.status

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {([['solicitudes', 'Solicitudes'], ['tipos', 'Tipos de trámite'], ['certificados', 'Certificados']] as const).map(([v, l]) => (
          <button key={v} type="button" onClick={() => router.push(`/tramites?vista=${v}`)} className={pill(vista === v)}>{tx(l)}</button>
        ))}
      </div>
      {msg && <p role="alert" className="font-brand text-sm text-red-600">{msg}</p>}

      {vista === 'solicitudes' && (
        <>
          <form onSubmit={(e) => { e.preventDefault(); nav({}) }} className="flex flex-wrap items-center gap-2">
            <select aria-label={tx('Trámite')} value={filters.tipo} onChange={(e) => nav({ tipo: e.target.value, estado: '' })} className="rounded-lg border border-gray-200 px-3 py-1.5 font-brand text-xs">
              <option value="">{tx('Todos los trámites')}</option>
              {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            {filters.tipo && (
              <select aria-label={tx('Estado')} value={filters.estado} onChange={(e) => nav({ estado: e.target.value })} className="rounded-lg border border-gray-200 px-3 py-1.5 font-brand text-xs">
                <option value="">{tx('Todos los estados')}</option>
                {types.find((t) => String(t.id) === filters.tipo)?.states.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            )}
            <input aria-label={tx('Buscar')} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx('Número, nombre o correo')} className="rounded-lg border border-gray-200 px-3 py-1.5 font-brand text-xs" />
            <button type="submit" className="rounded-full border border-gray-200 px-3 py-1.5 font-brand text-xs"><T>Buscar</T></button>
          </form>
          <div className="bg-white rounded-2xl shadow-sm overflow-x-auto">
            <table className="w-full font-brand text-sm">
              <thead className="bg-slate-50 text-brand-primary/60 text-xs uppercase"><tr>
                <th className="text-left px-4 py-3"><T>Número</T></th><th className="text-left px-4 py-3"><T>Trámite</T></th>
                <th className="text-left px-4 py-3"><T>Solicitante</T></th><th className="text-left px-4 py-3"><T>Estado</T></th><th className="text-right px-4 py-3"><T>Fecha</T></th>
              </tr></thead>
              <tbody>
                {requests.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-brand-primary/40"><T>No hay solicitudes con estos filtros.</T></td></tr>}
                {requests.map((r) => (
                  <tr key={r.id} className="border-t border-gray-100 hover:bg-slate-50">
                    <td className="px-4 py-3"><Link href={`/tramites/${r.id}`} className="font-mono text-brand-primary underline-offset-2 hover:underline">{r.number}</Link></td>
                    <td className="px-4 py-3 text-brand-primary/70">{typeName(r.typeId)}</td>
                    <td className="px-4 py-3 text-brand-primary">{r.applicantName ?? r.applicantEmail ?? '—'}</td>
                    <td className="px-4 py-3"><span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">{stateLabel(r)}</span></td>
                    <td className="px-4 py-3 text-right text-xs text-brand-primary/50">{formatDateTime(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {total > requests.length && <p className="font-brand text-xs text-brand-primary/50">{tx('Mostrando {n} de {total}.', { n: requests.length, total })}</p>}
        </>
      )}

      {vista === 'tipos' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl shadow-sm divide-y divide-gray-100">
            {types.length === 0 && <p className="p-6 font-brand text-sm text-brand-primary/50"><T>Aún no tienes trámites. Crea uno desde una plantilla.</T></p>}
            {types.map((t) => (
              <div key={t.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
                <div className="flex-1 min-w-[200px]">
                  <p className="font-brand text-sm font-semibold text-brand-primary">{t.name} {!t.active && <span className="text-xs text-slate-400">· <T>inactivo</T></span>}</p>
                  <p className="font-brand text-xs text-brand-primary/50">{tx('Formulario público')}: <code>/solicitudes/{t.key}</code>{t.certificateState ? ` · ${tx('emite certificado')}` : ''}</p>
                </div>
                <Link href={`/tramites/tipos/${t.id}`} className="rounded-full border border-brand-primary/20 px-3 py-1.5 font-brand text-xs text-brand-primary"><T>Editar</T></Link>
              </div>
            ))}
          </div>
          <div className="bg-white rounded-2xl shadow-sm p-5 space-y-3">
            <p className="font-brand text-sm font-semibold text-brand-primary"><T>Crear desde plantilla</T></p>
            <div className="grid gap-3 sm:grid-cols-2">
              {templates.map((tp) => (
                <button key={tp.key} type="button" onClick={() => createFromTemplate(tp.key)} className="rounded-xl border border-gray-200 p-4 text-left hover:border-brand-primary">
                  <p className="font-brand text-sm font-semibold text-brand-primary">{tp.name}</p>
                  <p className="font-brand text-xs text-brand-primary/60 mt-1">{tp.description}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {vista === 'certificados' && (
        <div className="space-y-3">
          <form onSubmit={(e) => { e.preventDefault(); nav({}) }} className="flex gap-2">
            <input aria-label={tx('Buscar')} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx('Código, titular o título')} className="rounded-lg border border-gray-200 px-3 py-1.5 font-brand text-xs" />
            <button type="submit" className="rounded-full border border-gray-200 px-3 py-1.5 font-brand text-xs"><T>Buscar</T></button>
          </form>
          <div className="bg-white rounded-2xl shadow-sm divide-y divide-gray-100">
            {certificates.length === 0 && <p className="p-6 font-brand text-sm text-brand-primary/50"><T>Aún no hay certificados emitidos. Se emiten solos cuando un trámite llega a su estado de certificado.</T></p>}
            {certificates.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <div className="flex-1 min-w-[200px]">
                  <p className="font-brand text-sm text-brand-primary"><span className="font-semibold">{c.holderName}</span> · {c.title}</p>
                  <p className="font-brand text-xs text-brand-primary/50"><span className="font-mono">{c.code}</span> · {formatDateTime(c.issuedAt)}{c.revokedAt ? ` · ${tx('Revocado')}: ${c.revokedReason ?? ''}` : ''}</p>
                </div>
                <a href={`/api/admin/certificates/${c.id}/pdf`} className="rounded-full border border-brand-primary/20 px-3 py-1.5 font-brand text-xs text-brand-primary"><T>PDF</T></a>
                {!c.revokedAt && revoking !== c.id && <button type="button" onClick={() => { setRevoking(c.id); setReason('') }} className="rounded-full border border-red-200 px-3 py-1.5 font-brand text-xs text-red-600"><T>Revocar</T></button>}
                {revoking === c.id && (
                  <div className="flex w-full items-center gap-2">
                    <input aria-label={tx('Motivo de la revocación')} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tx('Motivo de la revocación')} className="flex-1 rounded-lg border border-red-200 px-3 py-1.5 font-brand text-xs" />
                    <button type="button" disabled={!reason.trim()} onClick={() => revoke(c)} className="rounded-full bg-red-600 px-3 py-1.5 font-brand text-xs text-white disabled:opacity-40"><T>Confirmar</T></button>
                    <button type="button" onClick={() => setRevoking(null)} className="rounded-full border border-gray-200 px-3 py-1.5 font-brand text-xs"><T>Cancelar</T></button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

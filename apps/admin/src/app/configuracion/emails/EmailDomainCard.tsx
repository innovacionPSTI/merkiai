'use client'
/**
 * HU-175 · ADR-013 · Estado del dominio remitente de cada configuración de correo
 * de la tienda (su propia cuenta de Resend o su servidor SMTP). Muestra los
 * registros DNS que faltan y permite verificar (o crear el dominio en Resend).
 */
import { useState } from 'react'
import { T, useTx } from '@merkiai/ui'

interface DnsRecord { purpose: string; type: string; name: string; value: string; priority?: number; status?: string; recommended?: boolean }
interface DomainCheck {
  domain: string; method: 'provider_api' | 'dns'
  status: 'verified' | 'pending' | 'failed' | 'missing' | 'unknown'
  records: DnsRecord[]; canCreate?: boolean; detail?: string; checkedAt: string
}
interface Inst { id: string; provider: string; label: string | null; isActive: boolean; values: Record<string, string>; settings: Record<string, unknown> }

const API = '/api/admin/email-instances/domain'

function DomainRow({ inst }: { inst: Inst }) {
  const tx = useTx()
  const [check, setCheck] = useState<DomainCheck | null>((inst.settings?.domain_check as DomainCheck | undefined) ?? null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(action: 'check' | 'verify' | 'create') {
    setBusy(true); setError(null)
    try {
      const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: inst.id, action }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setError(j.error ?? tx('No se pudo completar la acción')); return }
      setCheck(j.check ?? null)
    } finally { setBusy(false) }
  }

  const chip: Record<DomainCheck['status'], [string, string]> = {
    verified: [tx('Dominio verificado'), 'bg-emerald-50 text-emerald-800'],
    pending: [tx('Pendiente: crea los registros DNS'), 'bg-amber-50 text-amber-800'],
    failed: [tx('Configuración incorrecta'), 'bg-rose-50 text-rose-800'],
    missing: [tx('El dominio no está en tu cuenta'), 'bg-rose-50 text-rose-800'],
    unknown: [tx('No se pudo comprobar'), 'bg-slate-100 text-slate-700'],
  }
  const from = inst.values?.from_email ?? ''
  const name = inst.label || (inst.provider === 'smtp' ? tx('Servidor SMTP') : 'Resend')

  return (
    <li className="rounded-xl border border-slate-200 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-medium text-slate-900">{name}</span>
        {inst.isActive && <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[11px] text-white"><T>Activo</T></span>}
        <span className="font-mono text-xs text-slate-600">{from}</span>
        {check && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${chip[check.status][1]}`}>{chip[check.status][0]}</span>}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
      {check?.detail && <p className="mt-2 text-sm text-slate-600">{check.detail}</p>}

      {check && check.status !== 'verified' && check.records.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <caption className="text-left text-xs text-slate-500 mb-2">
              {check.method === 'dns'
                ? <T>Comprobamos el DNS público de tu dominio. Crea o corrige estos registros donde administras el dominio.</T>
                : <T>Crea estos registros en el DNS de tu dominio (donde lo compraste). Pueden tardar hasta 48 horas en propagarse.</T>}
            </caption>
            <thead className="text-slate-500">
              <tr><th className="py-1 pr-3"><T>Uso</T></th><th className="py-1 pr-3"><T>Tipo</T></th><th className="py-1 pr-3"><T>Nombre</T></th><th className="py-1 pr-3"><T>Valor</T></th><th className="py-1"><T>Estado</T></th></tr>
            </thead>
            <tbody>
              {check.records.map((r, i) => (
                <tr key={i} className="border-t border-slate-100 align-top">
                  <td className="py-1.5 pr-3">{r.purpose}{r.recommended ? ` (${tx('recomendado')})` : ''}</td>
                  <td className="py-1.5 pr-3 font-mono">{r.type}{r.priority !== undefined ? ` · ${r.priority}` : ''}</td>
                  <td className="py-1.5 pr-3 font-mono break-all">{r.name}</td>
                  <td className="py-1.5 pr-3 font-mono break-all">{r.value}</td>
                  <td className="py-1.5 font-mono">{r.status ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void run(check ? 'verify' : 'check')}
          className="h-9 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white disabled:opacity-50">
          {check ? <T>Verificar dominio</T> : <T>Comprobar dominio</T>}
        </button>
        {check?.status === 'missing' && check.canCreate && (
          <button type="button" disabled={busy} onClick={() => void run('create')}
            className="h-9 rounded-lg border border-slate-300 px-4 text-sm text-slate-700 disabled:opacity-50"><T>Agregar el dominio a mi cuenta de Resend</T></button>
        )}
      </div>
    </li>
  )
}

export default function EmailDomainCard({ instances }: { instances: Inst[] }) {
  if (!instances.length) return null
  return (
    <section className="mt-10 rounded-2xl border border-slate-200 bg-white p-6" aria-labelledby="email-domain-title">
      <h2 id="email-domain-title" className="text-lg font-semibold text-slate-900"><T>Dominio del remitente</T></h2>
      <p className="mt-1 text-sm text-slate-600">
        <T>Para que tus correos lleguen a la bandeja de entrada, el dominio del remitente debe estar autenticado (SPF y DKIM) en tu proveedor. Una configuración no se puede activar hasta que su dominio esté verificado.</T>
      </p>
      <ul className="mt-4 space-y-3">
        {instances.map((i) => <DomainRow key={i.id} inst={i} />)}
      </ul>
    </section>
  )
}

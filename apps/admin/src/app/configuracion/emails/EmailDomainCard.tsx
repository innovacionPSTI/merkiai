'use client'
/**
 * HU-175 · Dominio de envío propio de la tienda, gestionado en la cuenta de correo
 * de la plataforma. Flujo: agregar dominio → crear los registros DNS → verificar.
 */
import { useEffect, useState } from 'react'
import { ConfirmDialog, T, useTx } from '@merkiai/ui'

interface DnsRecord { purpose: string; type: string; name: string; value: string; priority?: number; status?: string; recommended?: boolean }
interface SendingDomain {
  domain: string; fromLocal: string; fromEmail: string
  status: 'pending' | 'verifying' | 'verified' | 'failed'
  records: DnsRecord[]; lastError: string | null; verifiedAt: string | null; lastCheckedAt: string | null
}

const API = '/api/admin/email-domain'

export default function EmailDomainCard({ hasOwnProvider }: { hasOwnProvider: boolean }) {
  const tx = useTx()
  const [loading, setLoading] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
  const [d, setD] = useState<SendingDomain | null>(null)
  const [domain, setDomain] = useState('')
  const [local, setLocal] = useState('pedidos')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)

  useEffect(() => {
    fetch(API).then(async (r) => {
      if (r.status === 503) { setUnavailable(true); return }
      const j = await r.json().catch(() => ({}))
      if (r.ok) setD(j.domain ?? null)
    }).finally(() => setLoading(false))
  }, [])

  async function call(method: string, body?: unknown, okText?: string) {
    setBusy(true); setMsg(null)
    try {
      const r = await fetch(API, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setMsg({ kind: 'error', text: j.error ?? tx('No se pudo completar la acción') }); return }
      setD(method === 'DELETE' ? null : (j.domain ?? null))
      if (okText) setMsg({ kind: 'ok', text: okText })
    } finally { setBusy(false) }
  }

  if (loading || unavailable) return null

  const chip: Record<SendingDomain['status'], [string, string]> = {
    pending: [tx('Pendiente: crea los registros DNS'), 'bg-slate-100 text-slate-700'],
    verifying: [tx('Verificando DNS'), 'bg-amber-50 text-amber-800'],
    verified: [tx('Verificado: los correos salen desde tu dominio'), 'bg-emerald-50 text-emerald-800'],
    failed: [tx('Falló la verificación: revisa los registros'), 'bg-rose-50 text-rose-800'],
  }

  return (
    <section className="mt-10 rounded-2xl border border-slate-200 bg-white p-6" aria-labelledby="email-domain-title">
      <h2 id="email-domain-title" className="text-lg font-semibold text-slate-900"><T>Enviar desde tu propio dominio</T></h2>
      <p className="mt-1 text-sm text-slate-600">
        <T>Sin cuenta de correo propia: agregas tu dominio, creas unos registros DNS y tus correos salen como pedidos@tudominio.com. Mientras no esté verificado, salen con el remitente de la plataforma.</T>
      </p>
      {hasOwnProvider && (
        <p className="mt-2 text-xs text-amber-700"><T>Tienes un proveedor de correo propio activo: mientras esté activo, se usa ese y no este dominio.</T></p>
      )}

      {msg && (
        <p role={msg.kind === 'error' ? 'alert' : 'status'} className={`mt-4 text-sm ${msg.kind === 'error' ? 'text-rose-700' : 'text-emerald-700'}`}>{msg.text}</p>
      )}

      {!d ? (
        <form className="mt-4 grid gap-3 sm:grid-cols-[1fr_12rem_auto] items-end"
          onSubmit={(e) => { e.preventDefault(); void call('POST', { domain, fromLocal: local }, tx('Dominio agregado. Crea los registros DNS y luego pulsa «Verificar».')) }}>
          <div>
            <label htmlFor="ed-domain" className="block text-xs font-semibold text-slate-500 mb-1"><T>Dominio</T></label>
            <input id="ed-domain" required value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="mitienda.com"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="ed-local" className="block text-xs font-semibold text-slate-500 mb-1"><T>Remitente</T></label>
            <input id="ed-local" value={local} onChange={(e) => setLocal(e.target.value)} placeholder="pedidos"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <button type="submit" disabled={busy || !domain.trim()} className="h-10 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white disabled:opacity-50">
            <T>Agregar dominio</T>
          </button>
        </form>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-sm text-slate-900">{d.fromEmail}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${chip[d.status][1]}`}>{chip[d.status][0]}</span>
          </div>
          {d.lastError && <p role="alert" className="text-sm text-rose-700">{d.lastError}</p>}

          {d.status !== 'verified' && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <caption className="text-left text-xs text-slate-500 mb-2"><T>Crea estos registros en el DNS de tu dominio (donde lo compraste). Pueden tardar hasta 48 horas en propagarse.</T></caption>
                <thead className="text-slate-500">
                  <tr><th className="py-1 pr-3"><T>Uso</T></th><th className="py-1 pr-3"><T>Tipo</T></th><th className="py-1 pr-3"><T>Nombre</T></th><th className="py-1 pr-3"><T>Valor</T></th><th className="py-1"><T>Prioridad</T></th></tr>
                </thead>
                <tbody>
                  {d.records.map((r, i) => (
                    <tr key={i} className="border-t border-slate-100 align-top">
                      <td className="py-1.5 pr-3">{r.purpose}{r.recommended ? ` (${tx('recomendado')})` : ''}</td>
                      <td className="py-1.5 pr-3 font-mono">{r.type}</td>
                      <td className="py-1.5 pr-3 font-mono break-all">{r.name}</td>
                      <td className="py-1.5 pr-3 font-mono break-all">{r.value}</td>
                      <td className="py-1.5 font-mono">{r.priority ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {d.status !== 'verified' && (
              <button type="button" disabled={busy} onClick={() => void call('PATCH', { action: 'verify' }, tx('Verificación solicitada. El estado se actualiza en unos minutos.'))}
                className="h-9 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white disabled:opacity-50"><T>Verificar</T></button>
            )}
            <button type="button" disabled={busy} onClick={() => setConfirmRemove(true)}
              className="h-9 rounded-lg border border-slate-300 px-4 text-sm text-slate-700 disabled:opacity-50"><T>Quitar dominio</T></button>
          </div>
        </div>
      )}

      <ConfirmDialog open={confirmRemove} danger
        title={tx('Quitar dominio de envío')}
        message={tx('Tus correos volverán a salir con el remitente de la plataforma. Para usar el dominio de nuevo tendrás que verificarlo otra vez.')}
        confirmLabel={tx('Quitar')} cancelLabel={tx('Cancelar')} busy={busy}
        onCancel={() => setConfirmRemove(false)}
        onConfirm={() => { setConfirmRemove(false); void call('DELETE', undefined, tx('Dominio quitado.')) }} />
    </section>
  )
}

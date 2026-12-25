'use client'
/**
 * HU-165 · Integraciones: webhooks salientes (eventos, firma, entregas y
 * reenvío) y llaves de la API pública (permisos, revocar). Secretos y llaves
 * se muestran UNA sola vez.
 */
import { useEffect, useState } from 'react'
import { T, useTx } from '@merkiai/ui'
import { formatDate } from '@merkiai/i18n'

interface Endpoint { id: number; url: string; description: string | null; events: string[]; active: boolean; api_version: string; created_at: string }
interface Delivery { id: number; endpoint_id: number; event: string; status: string; attempts: number; last_status: number | null; last_error: string | null; created_at: string }
interface ApiKey { id: number; name: string; prefix: string; scopes: string[]; created_at: string; last_used_at: string | null; revoked_at: string | null }

const input = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm'
const btn = 'rounded-lg border border-gray-300 px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-50'

export default function IntegracionesClient() {
  const tx = useTx()
  const [events, setEvents] = useState<Record<string, string>>({})
  const [endpoints, setEndpoints] = useState<Endpoint[]>([])
  const [deliveries, setDeliveries] = useState<Delivery[]>([])
  const [keys, setKeys] = useState<ApiKey[]>([])
  const [scopes, setScopes] = useState<Record<string, string>>({})
  const [shown, setShown] = useState<{ label: string; value: string } | null>(null)
  const [msg, setMsg] = useState('')
  const [url, setUrl] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [keyName, setKeyName] = useState('')
  const [keyScopes, setKeyScopes] = useState<string[]>(['orders:read'])

  async function load() {
    const [w, k] = await Promise.all([fetch('/api/admin/integrations/webhooks').then((r) => r.json()), fetch('/api/admin/integrations/api-keys').then((r) => r.json())])
    setEvents(w.events ?? {}); setEndpoints(w.endpoints ?? []); setDeliveries(w.deliveries ?? [])
    setKeys(k.keys ?? []); setScopes(k.scopes ?? {})
  }
  useEffect(() => { void load() }, [])

  async function call(path: string, init: RequestInit) {
    setMsg('')
    const r = await fetch(path, { ...init, headers: { 'content-type': 'application/json' } })
    const d = await r.json().catch(() => ({}))
    if (!r.ok) { setMsg(d.error ?? tx('Error al guardar')); return null }
    return d
  }

  async function createEndpoint(e: React.FormEvent) {
    e.preventDefault()
    const d = await call('/api/admin/integrations/webhooks', { method: 'POST', body: JSON.stringify({ url, events: picked }) })
    if (d) { setShown({ label: tx('Secreto de firma (guárdalo ahora, no se vuelve a mostrar)'), value: d.secret }); setUrl(''); setPicked([]); await load() }
  }
  async function createKey(e: React.FormEvent) {
    e.preventDefault()
    const d = await call('/api/admin/integrations/api-keys', { method: 'POST', body: JSON.stringify({ name: keyName, scopes: keyScopes }) })
    if (d) { setShown({ label: tx('Llave de API (guárdala ahora, no se vuelve a mostrar)'), value: d.key }); setKeyName(''); await load() }
  }

  const statusTone: Record<string, string> = { delivered: 'text-green-700', failed: 'text-amber-700', pending: 'text-gray-500', dead: 'text-red-700' }

  return (
    <div className="space-y-8">
      {shown && (
        <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          <p className="text-sm font-semibold text-amber-900">{shown.label}</p>
          <code className="mt-2 block break-all rounded bg-white px-3 py-2 text-xs">{shown.value}</code>
          <div className="mt-2 flex gap-2">
            <button type="button" className={btn} onClick={() => navigator.clipboard?.writeText(shown.value)}><T>Copiar</T></button>
            <button type="button" className={btn} onClick={() => setShown(null)}><T>Ya lo guardé</T></button>
          </div>
        </div>
      )}
      {msg && <p role="alert" className="text-sm text-red-600">{msg}</p>}

      <section className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
        <div>
          <h2 className="font-semibold text-gray-800"><T>Webhooks</T></h2>
          <p className="text-xs text-gray-500"><T>Merkiai avisa a tu sistema con un POST firmado (cabecera Merkiai-Signature, HMAC-SHA256) cada vez que ocurre un evento. Reintenta automáticamente si tu sistema no responde.</T></p>
        </div>
        <form onSubmit={createEndpoint} className="space-y-2 rounded-xl border border-dashed border-gray-200 p-4">
          <label htmlFor="wh-url" className="block text-xs font-medium text-gray-600"><T>URL de destino (https)</T></label>
          <input id="wh-url" className={input} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://mi-erp.com/merkiai" required />
          <fieldset className="flex flex-wrap gap-3">
            <legend className="mb-1 text-xs font-medium text-gray-600"><T>Eventos</T></legend>
            {Object.entries(events).map(([k, d]) => (
              <label key={k} className="flex items-center gap-1.5 text-xs text-gray-700" title={d}>
                <input type="checkbox" checked={picked.includes(k)} onChange={(e) => setPicked((p) => e.target.checked ? [...p, k] : p.filter((x) => x !== k))} /> <code>{k}</code>
              </label>
            ))}
          </fieldset>
          <button type="submit" disabled={!url || !picked.length} className="rounded-lg bg-brand-primary px-4 py-2 text-sm text-white disabled:opacity-50"><T>Agregar webhook</T></button>
        </form>
        <ul className="divide-y divide-gray-100">
          {endpoints.map((ep) => (
            <li key={ep.id} className="flex flex-wrap items-center gap-2 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-gray-800">{ep.url}</p>
                <p className="text-xs text-gray-500">{ep.events.join(', ')} · v{ep.api_version}{ep.active ? '' : ` · ${tx('pausado')}`}</p>
              </div>
              <button type="button" className={btn} onClick={async () => { if (await call(`/api/admin/integrations/webhooks/${ep.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'ping' }) })) setMsg(tx('Prueba enviada; revisa las entregas en unos segundos.')) }}><T>Probar</T></button>
              <button type="button" className={btn} onClick={async () => { await call(`/api/admin/integrations/webhooks/${ep.id}`, { method: 'PATCH', body: JSON.stringify({ active: !ep.active }) }); await load() }}>{ep.active ? tx('Pausar') : tx('Activar')}</button>
              <button type="button" className={btn} onClick={async () => { const d = await call(`/api/admin/integrations/webhooks/${ep.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'rotate' }) }); if (d) setShown({ label: tx('Nuevo secreto de firma (guárdalo ahora, no se vuelve a mostrar)'), value: d.secret }) }}><T>Rotar secreto</T></button>
              <button type="button" className={`${btn} text-red-700`} onClick={async () => { if (confirm(tx('¿Eliminar este webhook?'))) { await call(`/api/admin/integrations/webhooks/${ep.id}`, { method: 'DELETE' }); await load() } }}><T>Eliminar</T></button>
            </li>
          ))}
        </ul>
        {deliveries.length > 0 && (
          <div>
            <h3 className="mb-2 text-xs font-semibold text-gray-500"><T>Últimas entregas</T></h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
              <thead><tr className="text-left text-gray-500"><th className="py-1"><T>Evento</T></th><th><T>Estado</T></th><th><T>Intentos</T></th><th><T>Respuesta</T></th><th><T>Fecha</T></th><th /></tr></thead>
              <tbody>{deliveries.map((d) => (
                <tr key={d.id} className="border-t border-gray-100">
                  <td className="py-1.5"><code>{d.event}</code></td>
                  <td className={statusTone[d.status] ?? ''}>{d.status}</td>
                  <td className="tabular-nums">{d.attempts}</td>
                  <td className="text-gray-500">{d.last_status ?? ''} {d.last_error ?? ''}</td>
                  <td className="text-gray-500">{formatDate(d.created_at)}</td>
                  <td>{d.status !== 'delivered' && <button type="button" className={btn} onClick={async () => { await call(`/api/admin/integrations/deliveries/${d.id}`, { method: 'POST' }); setTimeout(load, 1500) }}><T>Reenviar</T></button>}</td>
                </tr>
              ))}</tbody>
            </table>
            </div>
          </div>
        )}
      </section>

      <section className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
        <div>
          <h2 className="font-semibold text-gray-800"><T>API pública (solo lectura)</T></h2>
          <p className="text-xs text-gray-500"><T>Usa la llave en la cabecera Authorization: Bearer mk_… contra /api/v1/orders y /api/v1/products de este panel. Límite: 120 peticiones por minuto por llave.</T></p>
        </div>
        <form onSubmit={createKey} className="flex flex-wrap items-end gap-3 rounded-xl border border-dashed border-gray-200 p-4">
          <div className="min-w-[12rem] flex-1">
            <label htmlFor="key-name" className="block text-xs font-medium text-gray-600"><T>Nombre de la llave</T></label>
            <input id="key-name" className={input} value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder={tx('Ej.: ERP contabilidad')} required />
          </div>
          <fieldset className="flex flex-wrap gap-3">
            <legend className="mb-1 text-xs font-medium text-gray-600"><T>Permisos</T></legend>
            {Object.entries(scopes).map(([s, d]) => (
              <label key={s} className="flex items-center gap-1.5 text-xs text-gray-700" title={d}>
                <input type="checkbox" checked={keyScopes.includes(s)} onChange={(e) => setKeyScopes((p) => e.target.checked ? [...p, s] : p.filter((x) => x !== s))} /> <code>{s}</code>
              </label>
            ))}
          </fieldset>
          <button type="submit" disabled={!keyName || !keyScopes.length} className="rounded-lg bg-brand-primary px-4 py-2 text-sm text-white disabled:opacity-50"><T>Crear llave</T></button>
        </form>
        <ul className="divide-y divide-gray-100">
          {keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-2 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-800">{k.name} <code className="ml-1 text-xs text-gray-500">{k.prefix}</code></p>
                <p className="text-xs text-gray-500">{k.scopes.join(', ')} · {k.last_used_at ? tx('último uso {d}', { d: formatDate(k.last_used_at) }) : tx('sin uso')}{k.revoked_at ? ` · ${tx('revocada')}` : ''}</p>
              </div>
              {!k.revoked_at && <button type="button" className={`${btn} text-red-700`} onClick={async () => { if (confirm(tx('¿Revocar esta llave? Las integraciones que la usen dejarán de funcionar.'))) { await call(`/api/admin/integrations/api-keys/${k.id}`, { method: 'DELETE' }); await load() } }}><T>Revocar</T></button>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

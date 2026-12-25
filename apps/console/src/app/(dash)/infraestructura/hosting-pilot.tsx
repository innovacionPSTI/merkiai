'use client'
/** HU-516 · piloto de dominios en Cloudflare for SaaS (por comercio) y estado de activación. */
import { useActionState } from 'react'
import { setTenantHosting, refreshHostingStatus, type PagosActionState } from '../../actions'
import { btn } from '@/lib/styles'
import { T, useTx } from '@merkiai/ui'

const init: PagosActionState = { ok: false }

export interface PilotRow { tenantId: string; tenantName: string | null; provider: 'cloudflare' | 'vercel' | null; domains: Array<{ domain: string; status: string; activeAt: string | null; activationSec: number | null }> }

function Msg({ s }: { s: PagosActionState }) {
  if (s.error) return <p role="alert" style={{ color: '#B42318', fontSize: 12, margin: '4px 0 0' }}>{s.error}</p>
  if (s.ok && s.message) return <p role="status" style={{ color: 'var(--ui-success)', fontSize: 12, margin: '4px 0 0' }}>{s.message}</p>
  return null
}

function TenantRow({ r, globalProvider }: { r: PilotRow; globalProvider: string }) {
  const tx = useTx()
  const [s, action, pending] = useActionState(setTenantHosting, init)
  const onCf = (r.provider ?? globalProvider) === 'cloudflare'
  return (
    <tr style={{ borderTop: '1px solid var(--ui-border)' }}>
      <td style={{ padding: '8px 6px' }}><strong>{r.tenantName ?? r.tenantId.slice(0, 8)}</strong><div style={{ fontSize: 11, color: 'var(--ui-muted)' }}>{r.provider ? tx('fijado: {p}', { p: r.provider }) : tx('global: {p}', { p: globalProvider })}</div></td>
      <td style={{ padding: '8px 6px', fontSize: 12 }}>
        {r.domains.map((d) => (
          <div key={d.domain}>{d.domain} · {d.status}{d.activeAt ? ` · ${tx('activo')}` : ''}{d.activationSec != null ? ` (${Math.round(d.activationSec / 60)} min)` : ''}</div>
        ))}
      </td>
      <td style={{ padding: '8px 6px' }}>
        <form action={action}>
          <input type="hidden" name="tenant_id" value={r.tenantId} />
          <input type="hidden" name="provider" value={onCf ? '' : 'cloudflare'} />
          <button type="submit" disabled={pending} style={{ ...btn, fontSize: 12, padding: '6px 10px', opacity: pending ? 0.6 : 1 }}>{onCf && r.provider ? tx('Volver al global') : onCf ? tx('Fijar en Cloudflare') : tx('Pasar a Cloudflare')}</button>
          <Msg s={s} />
        </form>
      </td>
    </tr>
  )
}

export default function HostingPilot({ rows, globalProvider, stats }: { rows: PilotRow[]; globalProvider: string; stats: { count: number; medianSec: number | null; p90Sec: number | null } }) {
  const [s, refresh, pending] = useActionState(refreshHostingStatus, init)
  const fmt = (x: number | null) => (x == null ? '—' : `${Math.round(x / 60)} min`)
  return (
    <div>
      <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--ui-muted)' }}>
        <T>Activación (alta → TLS listo):</T> <strong>{stats.count}</strong> <T>dominios · mediana</T> <strong>{fmt(stats.medianSec)}</strong> · p90 <strong>{fmt(stats.p90Sec)}</strong>
      </p>
      <form action={refresh} style={{ marginBottom: 10 }}>
        <button type="submit" disabled={pending} style={{ ...btn, fontSize: 12, padding: '6px 10px' }}><T>Consultar estado en Cloudflare</T></button>
        <Msg s={s} />
      </form>
      {rows.length === 0 ? <p style={{ fontSize: 13, color: 'var(--ui-muted)' }}><T>Ningún comercio tiene dominios propios todavía.</T></p> : (
        <div className="overflow-x-auto">
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr style={{ textAlign: 'left', color: 'var(--ui-muted)', fontSize: 12 }}><th style={{ padding: 6 }}><T>Comercio</T></th><th style={{ padding: 6 }}><T>Dominios</T></th><th style={{ padding: 6 }}><T>Piloto</T></th></tr></thead>
          <tbody>{rows.map((r) => <TenantRow key={r.tenantId} r={r} globalProvider={globalProvider} />)}</tbody>
        </table>
        </div>
      )}
    </div>
  )
}

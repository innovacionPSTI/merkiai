'use client'

/**
 * LocationsManager (E18 · HU-176) — lista y crea ubicaciones, marca la
 * predeterminada y activa/desactiva. CRUD mínimo sobre `/api/admin/locations`.
 */
import { Fragment, useState } from 'react'
import { useRouter } from 'next/navigation'
import { T } from '@merkiai/ui'
import { useTx } from '@merkiai/ui'

interface Row { id: number; code: string; name: string; kind: string; city: string | null; is_default: boolean; active: boolean; address?: string | null; allows_pickup?: boolean; pickup_hours?: string | null; pickup_instructions?: string | null; department?: string | null; ships_orders?: boolean; postal_code?: string | null; phone?: string | null }
const KIND_LABEL: Record<string, string> = { warehouse: 'Bodega', store: 'Tienda', pickup: 'Punto de retiro', consignment: 'Aliado (consignación)' }

export default function LocationsManager({ locations: initial }: { locations: Row[] }) {
  const tx = useTx()
  const router = useRouter()
  const [rows, setRows] = useState(initial)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [kind, setKind] = useState('warehouse')
  const [city, setCity] = useState('')
  const [isDefault, setIsDefault] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // HU-110 · edición del punto de retiro (dirección, horario, indicaciones).
  const [editing, setEditing] = useState<number | null>(null)
  const [draft, setDraft] = useState<{ address: string; pickup_hours: string; pickup_instructions: string }>({ address: '', pickup_hours: '', pickup_instructions: '' })
  const pickupSupported = rows.some((r) => r.allows_pickup !== undefined)
  // HU-179 · despacho a domicilio desde la sede (origen de la guía).
  const routingSupported = rows.some((r) => r.ships_orders !== undefined)
  const [shipEditing, setShipEditing] = useState<number | null>(null)
  const [ship, setShip] = useState({ address: '', city: '', department: '', postal_code: '', phone: '' })

  async function reload() {
    const res = await fetch('/api/admin/locations')
    if (res.ok) setRows((await res.json()).locations ?? [])
  }

  async function create() {
    if (!name.trim() || !code.trim()) { setError(tx("Código y nombre son requeridos")); return }
    setBusy(true); setError(null)
    try {
      const res = await fetch('/api/admin/locations', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim(), name: name.trim(), kind, city: city.trim() || null, is_default: isDefault }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error ?? 'No se pudo crear')
      setName(''); setCode(''); setKind('warehouse'); setCity(''); setIsDefault(false)
      await reload(); router.refresh()
    } catch (e) { setError(e instanceof Error ? e.message : tx("Error")) } finally { setBusy(false) }
  }

  async function patch(id: number, body: Record<string, unknown>) {
    const res = await fetch(`/api/admin/locations/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    if (res.ok) { await reload(); router.refresh() }
  }

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl p-5 shadow-sm space-y-3">
        <h2 className="font-display text-brand-primary text-lg"><T>Nueva ubicación</T></h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex-1 min-w-[160px]">
            <span className="font-brand text-xs font-semibold text-brand-primary block mb-1"><T>Nombre</T></span>
            <input value={name} onChange={(e) => setName(e.target.value)} className="w-full border border-gray-200 rounded-xl px-3 py-2 font-brand text-sm" />
          </label>
          <label>
            <span className="font-brand text-xs font-semibold text-brand-primary block mb-1"><T>Código</T></span>
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="bod-01" className="w-32 border border-gray-200 rounded-xl px-3 py-2 font-brand text-sm" />
          </label>
          <label>
            <span className="font-brand text-xs font-semibold text-brand-primary block mb-1"><T>Tipo</T></span>
            <select value={kind} onChange={(e) => setKind(e.target.value)} className="border border-gray-200 rounded-xl px-3 py-2 font-brand text-sm">
              {Object.entries(KIND_LABEL).filter(([v]) => v !== 'consignment').map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label>
            <span className="font-brand text-xs font-semibold text-brand-primary block mb-1"><T>Ciudad</T></span>
            <input value={city} onChange={(e) => setCity(e.target.value)} className="w-36 border border-gray-200 rounded-xl px-3 py-2 font-brand text-sm" />
          </label>
          <label className="flex items-center gap-2 font-brand text-sm text-brand-primary">
            <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} /> <T>Predeterminada</T>
          </label>
          <button onClick={create} disabled={busy} className="rounded-full bg-brand-primary text-brand-cream px-5 py-2 font-brand text-sm font-medium hover:bg-brand-dark disabled:opacity-50">{busy ? tx("Creando…") : tx("Agregar")}</button>
        </div>
        {error && <p className="font-brand text-sm text-red-600">{error}</p>}
      </div>

      <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm font-brand">
          <thead className="bg-slate-50 text-brand-primary/60 text-xs uppercase">
            <tr>
              <th className="text-left px-4 py-3"><T>Nombre</T></th>
              <th className="text-left px-4 py-3"><T>Código</T></th>
              <th className="text-left px-4 py-3"><T>Tipo</T></th>
              <th className="text-left px-4 py-3"><T>Ciudad</T></th>
              {routingSupported && <th className="text-left px-4 py-3"><T>Despacho</T></th>}
              {pickupSupported && <th className="text-left px-4 py-3"><T>Retiro en tienda</T></th>}
              <th className="text-right px-4 py-3"><T>Acciones</T></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-brand-primary/40"><T>Aún no hay ubicaciones.</T></td></tr>}
            {rows.map((r) => (<Fragment key={r.id}>
              <tr key={r.id} className="border-t border-gray-100">
                <td className="px-4 py-3 text-brand-primary font-medium">{r.name} {r.is_default && <span className="text-xs text-green-700"><T>· predeterminada</T></span>} {!r.active && <span className="text-xs text-red-500"><T>· inactiva</T></span>}</td>
                <td className="px-4 py-3 text-brand-primary/60"><code>{r.code}</code></td>
                <td className="px-4 py-3 text-brand-primary/70">{KIND_LABEL[r.kind] ?? r.kind}</td>
                <td className="px-4 py-3 text-brand-primary/60">{r.city ?? '—'}</td>
                {routingSupported && (
                  <td className="px-4 py-3">
                    {r.kind === 'consignment' ? <span className="text-xs text-brand-primary/40">—</span> : (<>
                      <label className="flex items-center gap-2 font-brand text-xs text-brand-primary">
                        <input type="checkbox" checked={r.ships_orders !== false} onChange={(e) => patch(r.id, { ships_orders: e.target.checked })} />
                        {r.ships_orders !== false ? <T>Despacha pedidos</T> : <T>No</T>}
                      </label>
                      {r.ships_orders !== false && (
                        <button onClick={() => { setShipEditing(shipEditing === r.id ? null : r.id); setShip({ address: r.address ?? '', city: r.city ?? '', department: r.department ?? '', postal_code: r.postal_code ?? '', phone: r.phone ?? '' }) }}
                          className="font-brand text-xs text-brand-primary underline mt-1"><T>Dirección de despacho</T></button>
                      )}
                    </>)}
                  </td>
                )}
                {pickupSupported && (
                  <td className="px-4 py-3">
                    <label className="flex items-center gap-2 font-brand text-xs text-brand-primary">
                      <input type="checkbox" checked={!!r.allows_pickup} onChange={(e) => patch(r.id, { allows_pickup: e.target.checked })} />
                      {r.allows_pickup ? <T>Punto de retiro</T> : <T>No</T>}
                    </label>
                    {r.allows_pickup && (
                      <button onClick={() => { setEditing(editing === r.id ? null : r.id); setDraft({ address: r.address ?? '', pickup_hours: r.pickup_hours ?? '', pickup_instructions: r.pickup_instructions ?? '' }) }}
                        className="font-brand text-xs text-brand-primary underline mt-1"><T>Datos de retiro</T></button>
                    )}
                  </td>
                )}
                <td className="px-4 py-3 text-right">
                  <div className="flex gap-2 justify-end">
                    {!r.is_default && <button onClick={() => patch(r.id, { is_default: true })} className="font-brand text-xs text-brand-primary underline"><T>Hacer predeterminada</T></button>}
                    <button onClick={() => patch(r.id, { active: !r.active })} className="font-brand text-xs text-brand-primary/60 underline">{r.active ? tx("Desactivar") : tx("Activar")}</button>
                  </div>
                </td>
              </tr>
              {shipEditing === r.id && (
                <tr key={`${r.id}-ship`} className="bg-slate-50">
                  <td colSpan={7} className="px-4 py-3">
                    <p className="font-brand text-xs text-brand-primary/60 mb-2"><T>Origen de las guías de los pedidos que despacha esta sede. Lo que dejes vacío se toma de Configuración → Envíos.</T></p>
                    <div className="flex flex-wrap items-end gap-3">
                      {([['address', 'Dirección', 'flex-1 min-w-[200px]'], ['city', 'Ciudad', 'w-36'], ['department', 'Departamento', 'w-40'], ['postal_code', 'Código postal', 'w-28'], ['phone', 'Teléfono', 'w-36']] as const).map(([k, label, cls]) => (
                        <label key={k} className={cls}>
                          <span className="font-brand text-xs font-semibold text-brand-primary block mb-1">{tx(label)}</span>
                          <input value={ship[k]} onChange={(e) => setShip({ ...ship, [k]: e.target.value })} className="w-full border border-gray-200 rounded-xl px-3 py-2 font-brand text-sm" />
                        </label>
                      ))}
                      <button onClick={async () => { await patch(r.id, { address: ship.address || null, city: ship.city || null, department: ship.department || null, postal_code: ship.postal_code || null, phone: ship.phone || null }); setShipEditing(null) }}
                        className="rounded-full bg-brand-primary text-brand-cream px-4 py-2 font-brand text-sm"><T>Guardar</T></button>
                    </div>
                  </td>
                </tr>
              )}
              {editing === r.id && (
                <tr key={`${r.id}-pickup`} className="bg-slate-50">
                  <td colSpan={7} className="px-4 py-3">
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="flex-1 min-w-[200px]">
                        <span className="font-brand text-xs font-semibold text-brand-primary block mb-1"><T>Dirección</T></span>
                        <input value={draft.address} onChange={(e) => setDraft({ ...draft, address: e.target.value })} className="w-full border border-gray-200 rounded-xl px-3 py-2 font-brand text-sm" />
                      </label>
                      <label className="min-w-[180px]">
                        <span className="font-brand text-xs font-semibold text-brand-primary block mb-1"><T>Horario</T></span>
                        <input value={draft.pickup_hours} onChange={(e) => setDraft({ ...draft, pickup_hours: e.target.value })} placeholder={tx('Lun a sáb · 9:00–18:00')} className="w-full border border-gray-200 rounded-xl px-3 py-2 font-brand text-sm" />
                      </label>
                      <label className="flex-1 min-w-[200px]">
                        <span className="font-brand text-xs font-semibold text-brand-primary block mb-1"><T>Indicaciones</T></span>
                        <input value={draft.pickup_instructions} onChange={(e) => setDraft({ ...draft, pickup_instructions: e.target.value })} className="w-full border border-gray-200 rounded-xl px-3 py-2 font-brand text-sm" />
                      </label>
                      <button onClick={async () => { await patch(r.id, { address: draft.address || null, pickup_hours: draft.pickup_hours || null, pickup_instructions: draft.pickup_instructions || null }); setEditing(null) }}
                        className="rounded-full bg-brand-primary text-brand-cream px-4 py-2 font-brand text-sm"><T>Guardar</T></button>
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>))}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  )
}

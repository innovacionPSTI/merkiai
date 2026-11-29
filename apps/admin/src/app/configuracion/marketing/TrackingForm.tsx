'use client'

/** E22 · HU-330 · IDs de píxeles (se validan por formato en el servidor). */
import { useState } from 'react'
import { T, useTx } from '@merkiai/ui'

interface Tracking { ga4_id?: string; meta_pixel_id?: string; clarity_id?: string; linkedin_partner_id?: string }

const FIELDS: Array<{ key: keyof Tracking; label: string; placeholder: string; hint: string; category: 'analytics' | 'marketing' }> = [
  { key: 'ga4_id', label: 'Google Analytics 4 · ID de medición', placeholder: 'G-XXXXXXXXXX', hint: 'Analytics → Administrar → Flujos de datos.', category: 'analytics' },
  { key: 'clarity_id', label: 'Microsoft Clarity · ID del proyecto', placeholder: 'abcd1234ef', hint: 'Clarity → Configuración → Información general.', category: 'analytics' },
  { key: 'meta_pixel_id', label: 'Meta Pixel · ID del píxel', placeholder: '123456789012345', hint: 'Administrador de eventos → Orígenes de datos.', category: 'marketing' },
  { key: 'linkedin_partner_id', label: 'LinkedIn Insight Tag · Partner ID', placeholder: '1234567', hint: 'Campaign Manager → Analizar → Insight Tag.', category: 'marketing' },
]

export default function TrackingForm({ initial }: { initial: Tracking }) {
  const tx = useTx()
  const [values, setValues] = useState<Tracking>(initial)
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [error, setError] = useState('')

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setState('saving'); setError('')
    try {
      const res = await fetch('/api/admin/marketing/tracking', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(d.error ?? tx('No se pudo guardar')); setState('idle'); return }
      setValues(d.tracking ?? {}); setState('saved')
      setTimeout(() => setState('idle'), 2500)
    } catch { setError(tx('Error de red al guardar')); setState('idle') }
  }

  return (
    <form onSubmit={save} className="rounded-2xl border border-gray-200 bg-white p-5 space-y-4">
      <div>
        <h2 className="font-brand text-base font-semibold text-brand-primary"><T>Píxeles de medición</T></h2>
        <p className="font-brand text-xs text-brand-primary/60 mt-1"><T>Analítica (GA4, Clarity) carga con el permiso de «Analítica»; publicidad (Meta, LinkedIn) con el de «Marketing». Se registran Lead, InitiateCheckout y Purchase.</T></p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {FIELDS.map((f) => (
          <label key={f.key} className="block">
            <span className="font-brand text-sm font-medium text-brand-primary">{tx(f.label)}</span>
            <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 font-brand text-[10px] uppercase text-brand-primary/60">{f.category === 'analytics' ? tx('Analítica') : tx('Marketing')}</span>
            <input
              value={values[f.key] ?? ''} placeholder={f.placeholder} autoComplete="off" spellCheck={false}
              onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 font-mono text-sm"
            />
            <span className="mt-1 block font-brand text-xs text-brand-primary/50">{tx(f.hint)}</span>
          </label>
        ))}
      </div>
      {error && <p role="alert" className="font-brand text-sm text-red-600">{error}</p>}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={state === 'saving'} className="rounded-full bg-brand-primary px-5 py-2 font-brand text-sm text-white disabled:opacity-50">
          {state === 'saving' ? tx('Guardando…') : tx('Guardar píxeles')}
        </button>
        {state === 'saved' && <span role="status" className="font-brand text-sm text-green-700"><T>Guardado</T></span>}
      </div>
    </form>
  )
}

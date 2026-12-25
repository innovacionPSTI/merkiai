'use client'
import { useState } from 'react'
import { useTx } from '@merkiai/ui'
import { Segmentos } from '../ventas-vip/VipManager'
import AfinidadClient from '../clientes/afinidad/AfinidadClient'

type Seg = Parameters<typeof Segmentos>[0]['initial']

export default function SegmentosHub({ initial, affinity, initialTab }: { initial: Seg; affinity: boolean; initialTab: 'mios' | 'afinidad' }) {
  const tx = useTx()
  const [tab, setTab] = useState(initialTab)
  const tabs: Array<['mios' | 'afinidad', string]> = [['mios', tx('Mis segmentos')], ...(affinity ? [['afinidad', tx('Propuestos por afinidad')] as ['afinidad', string]] : [])]
  return (
    <div className="space-y-6">
      <div role="tablist" className="flex gap-2 border-b border-gray-100">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`font-brand text-sm px-4 py-2 -mb-px border-b-2 transition-colors ${tab === k ? 'border-brand-primary text-brand-primary font-semibold' : 'border-transparent text-brand-primary/50'}`}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'mios' ? <Segmentos initial={initial} /> : <AfinidadClient />}
    </div>
  )
}

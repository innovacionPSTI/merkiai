'use client'
import { useState } from 'react'

export default function UnsubscribeButton({ token, labels }: { token: string; labels: { confirm: string; done: string; error: string } }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle')
  if (state === 'done') return <p role="status" className="text-emerald-800">{labels.done}</p>
  return (
    <div className="space-y-2">
      <button type="button" disabled={state === 'busy'} onClick={async () => {
        setState('busy')
        const r = await fetch('/api/newsletter/unsubscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) }).catch(() => null)
        setState(r?.ok ? 'done' : 'error')
      }} className="rounded-full bg-brand-primary px-6 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{labels.confirm}</button>
      {state === 'error' && <p role="alert" className="text-sm text-red-700">{labels.error}</p>}
    </div>
  )
}

'use client'
/**
 * HU-136 · Registra una vista de producto o una búsqueda al montar (si hay
 * consentimiento de analítica). No pinta nada.
 */
import { useEffect } from 'react'
import { trackBehavior, type BehaviorEvent } from '@/lib/behavior'

export default function BehaviorBeacon({ event }: { event: BehaviorEvent }) {
  const key = JSON.stringify(event)
  useEffect(() => {
    trackBehavior(event)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return null
}

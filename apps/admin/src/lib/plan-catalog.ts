/**
 * E29 · HU-529 · Planes activos de Merkiai (para «Disponible en el plan X»),
 * desde el control plane. Caché de 5 minutos; sin control plane → lista vacía
 * (el aviso se muestra sin nombrar el plan).
 */
import type { PublicPlan } from '@merkiai/tenancy'
import { consoleUrl } from './console-url'

export async function getPublicPlans(): Promise<PublicPlan[]> {
  const base = consoleUrl()
  const secret = process.env.INTERNAL_API_SECRET
  if (!base || !secret) return []
  try {
    const res = await fetch(`${base.replace(/\/$/, '')}/api/internal/plans`, { headers: { 'x-internal-secret': secret }, next: { revalidate: 300 } })
    if (!res.ok) return []
    const d = (await res.json()) as { plans?: PublicPlan[] }
    return Array.isArray(d.plans) ? d.plans : []
  } catch { return [] }
}

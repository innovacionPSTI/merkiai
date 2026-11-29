/**
 * HU-376 · Visitante de la petición (sesión + membresía activa), memoizado por
 * request con `cache`: N bloques condicionados = 1 sola consulta.
 */
import { cache } from 'react'
import { hasActiveMembership } from '@merkiai/database'
import { stackServerApp } from '@/stack'
import { resolveTenant } from './tenant-context'
import { getMachineDb } from './machine-db'

export const getViewerEmail = cache(async (): Promise<string | null> => {
  const user = await stackServerApp.getUser().catch(() => null)
  return user?.primaryEmail?.trim().toLowerCase() ?? null
})

export const getViewerIsMember = cache(async (): Promise<boolean> => {
  const email = await getViewerEmail()
  if (!email) return false
  const { tenantId } = await resolveTenant()
  return hasActiveMembership(getMachineDb(tenantId), email).catch(() => false)
})

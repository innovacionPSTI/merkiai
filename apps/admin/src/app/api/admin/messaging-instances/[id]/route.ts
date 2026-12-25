import { NextRequest } from 'next/server'
import { patchHandler, deleteHandler } from '@/lib/instance-api'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { featureDeniedMessage, FEATURES } from '@/lib/entitlements'

/** El plan puede apagar WhatsApp y SMS: se bloquea la escritura (leer y borrar siguen). */
async function planDenied() {
  const u = await getAdminUser()
  const msg = u ? await featureDeniedMessage(u.tenantId, FEATURES.MESSAGING) : null
  return msg ? NextResponse.json({ error: msg, code: 'feature', key: FEATURES.MESSAGING }, { status: 403 }) : null
}

export const PATCH = async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => (await planDenied()) ?? patchHandler('messaging', (await params).id, req)
export const DELETE = async (_req: NextRequest, { params }: { params: Promise<{ id: string }> }) => deleteHandler((await params).id)

import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getStoreConfig, updateStoreConfig, setActiveThemeTemplate, normalizeLayoutVariants } from '@merkiai/database'
import type { UpdateStoreConfigInput } from '@merkiai/database'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { withStorefrontPurge } from '@/lib/cdn'
import { featureDeniedMessage, FEATURES } from '@/lib/entitlements'

function maskSecret(value: string | null): string | null {
  if (!value) return null
  if (value.length <= 4) return '••••'
  return `••••${value.slice(-4)}`
}

export async function GET() {
  try {
    const adminUser = await getAdminUser()
    if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    const config = await getStoreConfig(getAdminDb(adminUser.tenantId), adminUser.tenantId)
    // Enmascarar la API key de Resend antes de enviarla al cliente
    return NextResponse.json({
      ...config,
      resend_api_key: maskSecret(config.resend_api_key),
      has_resend_api_key: !!config.resend_api_key,
    })
  } catch (err) {
    console.error('[admin/config GET]', err)
    return NextResponse.json({ error: 'Error cargando configuración' }, { status: 500 })
  }
}

async function handlePATCH(req: NextRequest) {
  try {
    const adminUser = await getAdminUser()
    if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    const body = await req.json() as UpdateStoreConfigInput & { resend_api_key?: string }

    // Sanitize whatsapp_number: strip non-digits, must be 10-15 digits if provided
    if (body.whatsapp_number !== undefined && body.whatsapp_number !== null) {
      const digits = body.whatsapp_number.replace(/\D/g, '')
      if (digits.length < 10 || digits.length > 15) {
        return NextResponse.json(
          { error: 'El número de WhatsApp debe tener entre 10 y 15 dígitos (ej. 573001234567)' },
          { status: 400 },
        )
      }
      body.whatsapp_number = digits
    }

    // HU-122a · solo superficies y variantes del catálogo.
    if (body.layout_variants !== undefined) {
      const denied = await featureDeniedMessage(adminUser.tenantId, FEATURES.LAYOUT_VARIANTS)
      if (denied) return NextResponse.json({ error: denied, code: 'feature', key: FEATURES.LAYOUT_VARIANTS }, { status: 403 })
      body.layout_variants = normalizeLayoutVariants(body.layout_variants)
    }
    const db = getAdminDb(adminUser.tenantId)
    const updated = await updateStoreConfig(body, db, adminUser.tenantId)
    // HU-121: si se cambia el template desde el Constructor, propágalo al tema
    // activo (fuente de verdad del layout) para que no diverjan.
    if (typeof body.template === 'string' && body.template.trim()) {
      await setActiveThemeTemplate(body.template.trim(), db).catch(() => {})
    }
    return NextResponse.json({
      ...updated,
      resend_api_key: maskSecret(updated.resend_api_key),
      has_resend_api_key: !!updated.resend_api_key,
    })
  } catch (err) {
    console.error('[admin/config PATCH]', err)
    return NextResponse.json({ error: 'Error guardando configuración' }, { status: 500 })
  }
}

// HU-515 · al publicar cambios se invalida el caché de borde del storefront.
export const PATCH = withStorefrontPurge(handlePATCH)

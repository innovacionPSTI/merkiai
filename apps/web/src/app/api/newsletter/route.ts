import { getRequestLocale } from '@/lib/request-locale'
import { NextRequest, NextResponse } from 'next/server'
import { resolveEmailConfig, subscribeNewsletter, syncMarketingContact } from '@merkiai/database'
import { getMachineDb } from '@/lib/machine-db'
import { sendNewsletterConfirmation, buildEmailConfig } from '@/lib/email'
import { resolveTenant } from '@/lib/tenant-context'

export async function POST(req: NextRequest) {
  try {
    const { email } = await req.json()
    if (!email || !String(email).includes('@')) {
      return NextResponse.json({ error: 'Email inválido' }, { status: 400 })
    }

    // HU-207: el suscriptor pertenece al TENANT resuelto por host.
    const { tenantId } = await resolveTenant()
    const supabase = getMachineDb(tenantId) // HU-227: RLS por tenant (antes service-role)

    // Check if already subscribed to avoid duplicate confirmation emails (por tenant)
    const { wasAlreadyActive } = await subscribeNewsletter(tenantId, email, supabase)

    // E22 · HU-332 · suscribirse es autorización de marketing → email-marketing (best-effort).
    if (!wasAlreadyActive) await syncMarketingContact(supabase, tenantId, 'newsletter', { email: String(email).trim().toLowerCase() })

    // Send confirmation email only on first subscription
    if (!wasAlreadyActive) {
      try {
        const ec = await resolveEmailConfig(supabase, tenantId).catch(() => null)
        if (ec) {
          await sendNewsletterConfirmation(
            email,
            buildEmailConfig(ec.apiKey, ec.fromEmail, ec.storeName, ec.provider, ec.credentials),
            await getRequestLocale().then((r) => r.locale ?? r.defaultLocale).catch(() => undefined),
          )
        }
      } catch (emailErr) {
        // Non-critical — subscription saved regardless of email failure
        console.error('[newsletter] Error enviando confirmación:', emailErr)
      }
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[newsletter]', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

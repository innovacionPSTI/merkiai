import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { resolveEmailConfig, sendWithConfig, listActiveSubscriberEmails, listSegmentSubscriberEmails, subscriberUnsubscribeTokens, unsubscribeUrl, getExternalNewsletterSender } from '@merkiai/database'
import { resolveStoreBaseUrl } from '@/lib/store-url'

function baseTemplate(content: string, storeName: string, siteUrl?: string, unsubscribe?: string | null): string {
  const url = (siteUrl ?? '').replace(/\/$/, '')
  return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 0; background-color: #fff8ec;">
  <table width="100%" cellpadding="0" cellspacing="0">
    <tr>
      <td align="center" style="padding: 32px 16px;">
        <table width="600" cellpadding="0" cellspacing="0" style="background: #ffffff; border-radius: 16px; overflow: hidden; max-width: 600px;">
          <tr>
            <td style="background: #614a2a; padding: 24px 32px; text-align: center;">
              <h1 style="margin: 0; color: #fff8ec; font-size: 24px; letter-spacing: 0.1em;">${storeName}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding: 32px; font-family: sans-serif; font-size: 15px; color: #3d2a1a; line-height: 1.7;">
              ${content}
            </td>
          </tr>
          <tr>
            <td style="background: #fff0d1; padding: 16px 32px; text-align: center; border-top: 1px solid #f0e8d0;">
              <p style="margin: 0; font-size: 12px; color: #8a6a4a; font-family: sans-serif;">
                ${storeName}${url ? ` · <a href="${url}" style="color: #614a2a;">${url.replace(/^https?:\/\//, '')}</a>` : ''}
              </p>
              <p style="margin: 8px 0 0; font-size: 11px; color: #b08a5a; font-family: sans-serif;">
                Recibiste este correo porque te suscribiste al boletín de ${storeName}.${unsubscribe ? ` <a href="${unsubscribe}" style="color: #614a2a;">Darte de baja</a>.` : ''}
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

/** Convierte Markdown básico a HTML para el cuerpo del email */
function markdownToEmailHtml(md: string): string {
  return md
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/^### (.+)$/gm, '<h3 style="margin: 20px 0 8px; color: #614a2a; font-size: 16px;">$1</h3>')
    .replace(/^## (.+)$/gm, '<h2 style="margin: 24px 0 10px; color: #614a2a; font-size: 18px;">$1</h2>')
    .replace(/^# (.+)$/gm, '<h1 style="margin: 0 0 16px; color: #614a2a; font-size: 22px;">$1</h1>')
    .replace(/^[-*] (.+)$/gm, '<li style="margin: 4px 0;">$1</li>')
    .replace(/(<li[^>]*>.*<\/li>\n?)+/g, (m) => `<ul style="padding-left: 20px; margin: 12px 0;">${m}</ul>`)
    .replace(/\n\n/g, '</p><p style="margin: 0 0 12px;">')
    .replace(/^(?!<[hul])/gm, '')
    .trim()
}

async function requireAdmin() {
  const user = await getAdminUser()
  if (!user) return { user: null, error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  if (user.role !== 'super_admin' && user.role !== 'admin' && user.role !== 'gestor_tienda') {
    return { user: null, error: NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 }) }
  }
  return { user, error: null }
}

/**
 * POST /api/admin/newsletter/send
 * Body: { subject: string, body: string }
 * Sends broadcast email to all active subscribers via Resend.
 */
export async function POST(req: NextRequest) {
  const { user, error } = await requireAdmin()
  if (error) return error

  const body = await req.json()
  const { subject, body: emailBody, segmentId: rawSegment } = body as { subject?: string; body?: string; segmentId?: unknown }
  const segmentId = Number(rawSegment) > 0 ? Number(rawSegment) : null

  if (!subject?.trim()) {
    return NextResponse.json({ error: 'El asunto es requerido' }, { status: 400 })
  }
  if (!emailBody?.trim()) {
    return NextResponse.json({ error: 'El cuerpo del correo es requerido' }, { status: 400 })
  }

  // HU-163 · si la tienda envía sus boletines desde Beehiiv/Mailchimp/Brevo, el panel
  // no envía: evita que los suscriptores reciban dos boletines.
  const external = await getExternalNewsletterSender(getAdminDb(user!.tenantId), user!.tenantId)
  if (external) {
    return NextResponse.json({ error: `Tus boletines se envían desde ${external}. Redáctalos y envíalos allá (Configuración → Integraciones para cambiarlo).`, externalSender: external }, { status: 409 })
  }

  // HU-175 · configuración de correo de la tienda (Resend, SMTP…). Marketing: nunca
  // se usa el respaldo de la plataforma.
  const supabase = getAdminDb(user!.tenantId)
  const ec = await resolveEmailConfig(supabase, user!.tenantId, { purpose: 'marketing' }).catch(() => null)
  if (!ec) {
    return NextResponse.json(
      { error: 'El correo no está configurado. Ve a Configuración → Emails.' },
      { status: 422 },
    )
  }

  // Suscriptores activos (todos o, HU-141, solo los del segmento elegido).
  let subscribers: Array<{ email: string }>
  if (segmentId) {
    subscribers = (await listSegmentSubscriberEmails(supabase, segmentId)).map((email) => ({ email }))
    if (!subscribers.length) return NextResponse.json({ error: 'Ningún cliente del segmento está suscrito al newsletter' }, { status: 422 })
  } else {
    const { data, error: dbError } = await listActiveSubscriberEmails(supabase)
    if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 })
    subscribers = data ?? []
  }
  if (!subscribers.length) {
    return NextResponse.json({ error: 'No hay suscriptores activos' }, { status: 422 })
  }
  // HU-163 · cada boletín lleva el enlace personal de baja del suscriptor.
  const tokens = await subscriberUnsubscribeTokens(supabase, user!.tenantId, subscribers.map((s) => s.email))

  const storeName = ec.storeName ?? 'Merkiai'
  // La URL pública de ESTA tienda (dominio propio o subdominio); la del entorno solo como respaldo.
  const siteUrl = (await resolveStoreBaseUrl(user!.tenantId).catch(() => null)) ?? process.env.NEXT_PUBLIC_SITE_URL
  const htmlContent = markdownToEmailHtml(emailBody)
  const emails = subscribers.map((s) => s.email)
  const config = { apiKey: ec.apiKey, fromEmail: ec.fromEmail, storeName, emailProvider: ec.provider, credentials: ec.credentials }
  const from = `${storeName.replace(/[<>"\\\r\n]/g, '')} <${ec.fromEmail}>`

  // Un correo POR suscriptor (antes iban hasta 50 en el mismo «Para», y cada uno
  // veía los correos de los demás). Concurrencia acotada.
  let sent = 0
  let failed = 0
  const CONCURRENCY = 5
  for (let i = 0; i < emails.length; i += CONCURRENCY) {
    const results = await Promise.allSettled(
      subscribers.slice(i, i + CONCURRENCY).map((sub) => sendWithConfig(config, { from, to: [sub.email], subject, html: baseTemplate(htmlContent, storeName, siteUrl, unsubscribeUrl(siteUrl, tokens.get(sub.email) ?? null)) })),
    )
    for (const r of results) r.status === 'fulfilled' ? sent++ : failed++
  }

  return NextResponse.json({
    ok: true,
    segmentId,
    total: emails.length,
    sent,
    failed,
  })
}

/** GET ?segmentId= → cuántos suscriptores activos recibirían el envío (HU-141). */
export async function GET(req: NextRequest) {
  const { user, error } = await requireAdmin()
  if (error) return error
  const supabase = getAdminDb(user!.tenantId)
  const segmentId = Number(req.nextUrl.searchParams.get('segmentId')) || null
  if (segmentId) return NextResponse.json({ count: (await listSegmentSubscriberEmails(supabase, segmentId)).length })
  const { data } = await listActiveSubscriberEmails(supabase)
  return NextResponse.json({ count: data?.length ?? 0 })
}

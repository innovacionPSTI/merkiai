/**
 * HU-322 · POST { to?, comment?, visible? } → cambia el estado (si la transición
 * es válida) y/o comenta; avisa al solicitante si corresponde; auditado.
 * HU-323: si el nuevo estado es el de certificado del trámite, emite el certificado.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { changeRequestStatus, resolveEmailConfig, sendRawEmail, logAudit, stateOf, safeLog, issueCertificateForRequest } from '@merkiai/database'
import { FEATURES, escapeHtml } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'
import { resolveStoreBaseUrl } from '@/lib/store-url'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await verticalAccess('clientes', FEATURES.REQUESTS)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const id = Number((await params).id)
  const b = await req.json().catch(() => ({}))
  const r = await changeRequestStatus(g.db, g.user.tenantId, id, { to: b.to ?? null, comment: b.comment ?? null, visible: b.visible !== false, actor: g.user.email })
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  const label = stateOf(r.type, r.request.status)?.label ?? r.request.status
  await logAudit(g.db, {
    tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: r.changed ? 'request.status' : 'request.comment',
    entity: 'request', entityId: r.request.number, summary: r.changed ? `Solicitud ${r.request.number} → ${label}` : `Comentario en ${r.request.number}`,
  })

  // HU-323 · certificado al llegar al estado configurado.
  let certificate: { code: string } | null = null
  if (r.changed && r.type.certificateState && r.request.status === r.type.certificateState) {
    certificate = await issueCertificateForRequest(g.db, g.user.tenantId, r.request, r.type, g.user.email).catch((e) => {
      safeLog('error', 'certificates.issue', 'no se pudo emitir el certificado', { error: e instanceof Error ? e.message : String(e) }); return null
    })
  }

  if (r.notify && r.request.applicantEmail) {
    try {
      const ec = await resolveEmailConfig(g.db, g.user.tenantId)
      const base = await resolveStoreBaseUrl(g.user.tenantId)
      if (ec) {
        const comment = typeof b.comment === 'string' && b.comment.trim() ? `<p>${escapeHtml(b.comment.trim()).replace(/\n/g, '<br>')}</p>` : ''
        const verify = certificate && base ? `<p>Tu certificado está disponible: <a href="${base}/verificar/${certificate.code}">${base}/verificar/${certificate.code}</a></p>` : ''
        await sendRawEmail({ apiKey: ec.apiKey, fromEmail: ec.fromEmail, storeName: ec.storeName, emailProvider: ec.provider, credentials: ec.credentials }, {
          to: r.request.applicantEmail,
          subject: `Tu solicitud ${r.request.number}: ${label}`,
          html: `<p>Hola${r.request.applicantName ? ` ${escapeHtml(r.request.applicantName)}` : ''},</p><p>Tu solicitud de <strong>${escapeHtml(r.type.name)}</strong> (${r.request.number}) ahora está en: <strong>${escapeHtml(label)}</strong>.</p>${comment}${verify}<p style="color:#777;font-size:12px">Puedes ver el historial con el enlace que te enviamos al radicarla.</p>`,
        })
      }
    } catch (e) {
      safeLog('warn', 'requests.notify', 'no se pudo avisar al solicitante', { error: e instanceof Error ? e.message : String(e) })
    }
  }
  return NextResponse.json({ ok: true, status: r.request.status, certificate })
}

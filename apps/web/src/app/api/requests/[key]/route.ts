/**
 * POST /api/requests/[key] — HU-322 · radicar un trámite (multipart con adjuntos).
 * Valida contra la definición del tipo (servidor), exige autorización de datos,
 * anti-spam (honeypot + tiempo + rate-limit), guarda adjuntos privados y avisa
 * al solicitante (número + enlace de seguimiento) y a la tienda.
 */
import { NextRequest, NextResponse } from 'next/server'
import { UTM_COOKIE } from '@merkiai/database/attribution'
import {
  checkRateLimit, getRequestType, validateRequestValues, validateRequestFiles, createRequest, pickUtm,
  getStoreConfig, resolveEmailConfig, sendRawEmail, reportError, safeLog,
  resolveAttribution, parseUtmCookie, syncMarketingContact,
} from '@merkiai/database'
import { escapeHtml } from '@merkiai/tenancy'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'
import { canonicalSiteUrl } from '@/lib/base-url'

export const dynamic = 'force-dynamic'
const MIN_FILL_MS = 3000

export async function POST(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  let tenantId = ''
  try {
    const { key } = await params
    const form = await req.formData()
    const started = Number(form.get('started_at'))
    if (String(form.get('website') ?? '').trim() || (Number.isFinite(started) && Date.now() - started < MIN_FILL_MS)) {
      return NextResponse.json({ ok: true, number: null })
    }
    ;({ tenantId } = await resolveTenant())
    const db = getMachineDb(tenantId)
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    const rl = await checkRateLimit(db, { tenantId, bucket: 'requests.submit', ident: ip, windowSecs: 3600, max: 6, lockSecs: 3600 })
    if (rl.justLocked) reportError(new Error('rate-limit lock'), { scope: 'abuse.requests.submit', tenantId, extra: { ip } })
    if (!rl.allowed) return NextResponse.json({ error: 'Demasiadas solicitudes. Intenta más tarde.' }, { status: 429 })

    const type = await getRequestType(db, { key })
    if (!type || !type.active) return NextResponse.json({ error: 'Trámite no disponible.' }, { status: 404 })
    if (form.get('consent') !== 'true') return NextResponse.json({ error: 'Debes autorizar el tratamiento de tus datos.', fieldErrors: { consent: 'Obligatorio' } }, { status: 422 })

    const values: Record<string, unknown> = {}
    for (const f of type.fields) if (f.type !== 'file') values[f.id] = form.get(f.id) ?? ''
    const files: Array<{ fieldId: string; fieldLabel: string; name: string; type: string; file: File }> = []
    for (const f of type.fields.filter((x) => x.type === 'file')) {
      for (const v of form.getAll(f.id)) if (v instanceof File && v.size > 0) files.push({ fieldId: f.id, fieldLabel: f.label, name: v.name, type: v.type, file: v })
    }
    const v = validateRequestValues(type.fields, values)
    const fileErrors = validateRequestFiles(type.fields, files.map((x) => ({ fieldId: x.fieldId, name: x.name, type: x.type, size: x.file.size })))
    if ('errors' in v || Object.keys(fileErrors).length) {
      return NextResponse.json({ error: 'Revisa los campos marcados.', fieldErrors: { ...('errors' in v ? v.errors : {}), ...fileErrors } }, { status: 422 })
    }
    const name = v.entries.find((e) => /nombre/i.test(e.label))?.value ?? null
    const utm = resolveAttribution(
      pickUtm(Object.fromEntries([...form.entries()].filter(([k]) => k.startsWith('utm_')).map(([k, val]) => [k, String(val)]))),
      parseUtmCookie(req.cookies.get(UTM_COOKIE)?.value),
    )
    const created = await createRequest(db, tenantId, type, {
      entries: v.entries, email: v.email, name, utm,
      files: await Promise.all(files.map(async (x) => ({ fieldId: x.fieldId, fieldLabel: x.fieldLabel, name: x.name, type: x.type, bytes: new Uint8Array(await x.file.arrayBuffer()) }))),
    })
    // E22 · HU-332 · contacto al email-marketing solo con autorización explícita.
    if (form.get('marketing_opt_in') === 'true' && v.email) {
      await syncMarketingContact(db, tenantId, 'request', { email: v.email, name, attributes: { MERKIAI_SOURCE: type.name } })
    }
    const trackUrl = `${(await canonicalSiteUrl(req))}/solicitudes/seguimiento?n=${encodeURIComponent(created.number)}&t=${encodeURIComponent(created.token)}`

    try {
      const ec = await resolveEmailConfig(db, tenantId)
      const cfg = await getStoreConfig(db, tenantId).catch(() => null)
      if (ec) {
        const conf = { apiKey: ec.apiKey, fromEmail: ec.fromEmail, storeName: ec.storeName, emailProvider: ec.provider, credentials: ec.credentials }
        if (v.email) await sendRawEmail(conf, {
          to: v.email, subject: `Recibimos tu solicitud ${created.number}`,
          html: `<p>Hola${name ? ` ${escapeHtml(name)}` : ''},</p><p>Recibimos tu solicitud de <strong>${escapeHtml(type.name)}</strong> con el número <strong>${created.number}</strong>.</p><p>Puedes ver su estado en cualquier momento aquí:<br><a href="${trackUrl}">${trackUrl}</a></p>`,
        })
        if (cfg?.store_email) await sendRawEmail(conf, {
          to: cfg.store_email, subject: `Nueva solicitud: ${type.name} (${created.number})`,
          html: `<p>Llegó una nueva solicitud de <strong>${escapeHtml(type.name)}</strong>: ${created.number}.</p><p>Gestiónala en el panel → Trámites.</p>`,
        })
      }
    } catch (e) {
      safeLog('warn', 'requests.notify', 'no se pudo enviar el aviso de la solicitud', { error: e instanceof Error ? e.message : String(e) })
    }
    return NextResponse.json({ ok: true, number: created.number, trackUrl })
  } catch (e) {
    reportError(e, { scope: 'requests.submit', tenantId: tenantId || undefined })
    return NextResponse.json({ error: 'No pudimos radicar la solicitud. Intenta de nuevo.' }, { status: 500 })
  }
}

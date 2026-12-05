/**
 * POST /api/forms — HU-320/321 · envío de un bloque de formulario.
 * Valida contra la definición publicada del bloque (servidor), exige la
 * autorización de datos (HU-152/Ley 1581), frena spam (honeypot + tiempo mínimo +
 * rate-limit por IP, patrón HU-300), guarda el lead y avisa por correo (best-effort).
 */
import { NextRequest, NextResponse } from 'next/server'
import { UTM_COOKIE } from '@merkiai/database/attribution'
import {
  checkRateLimit, getPublishedForm, validateSubmission, pickUtm, saveFormSubmission,
  getStoreConfig, resolveEmailConfig, sendRawEmail, reportError, safeLog,
  resolveAttribution, parseUtmCookie, syncMarketingContact,
} from '@merkiai/database'
import { escapeHtml } from '@merkiai/tenancy'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'

export const dynamic = 'force-dynamic'
const MIN_FILL_MS = 2500

export async function POST(req: NextRequest) {
  let tenantId = ''
  try {
    const body = await req.json().catch(() => ({})) as {
      section_id?: unknown; values?: Record<string, unknown>; consent?: unknown; marketing_opt_in?: unknown; website?: unknown; started_at?: unknown; utm?: Record<string, unknown>
    }
    const sectionId = Number(body.section_id)
    if (!Number.isInteger(sectionId) || sectionId <= 0) return NextResponse.json({ error: 'Formulario no válido.' }, { status: 400 })

    // Honeypot y tiempo mínimo: un bot recibe "ok" sin guardar nada.
    const started = Number(body.started_at)
    if ((typeof body.website === 'string' && body.website.trim()) || (Number.isFinite(started) && Date.now() - started < MIN_FILL_MS)) {
      return NextResponse.json({ ok: true })
    }

    ;({ tenantId } = await resolveTenant())
    const db = getMachineDb(tenantId)
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    const rl = await checkRateLimit(db, { tenantId, bucket: 'forms.submit', ident: ip, windowSecs: 600, max: 8, lockSecs: 1800 })
    if (rl.justLocked) reportError(new Error('rate-limit lock'), { scope: 'abuse.forms.submit', tenantId, extra: { ip, count: rl.count } })
    if (!rl.allowed) return NextResponse.json({ error: 'Demasiados envíos. Intenta más tarde.' }, { status: 429 })

    const form = await getPublishedForm(db, sectionId)
    if (!form || !form.fields.length) return NextResponse.json({ error: 'Formulario no disponible.' }, { status: 404 })
    if (body.consent !== true) return NextResponse.json({ error: 'Debes autorizar el tratamiento de tus datos.', fieldErrors: { consent: 'Obligatorio' } }, { status: 422 })

    const v = validateSubmission(form.fields, body.values ?? {})
    if (!v.ok) return NextResponse.json({ error: 'Revisa los campos marcados.', fieldErrors: v.errors }, { status: 422 })

    const settings = (form.section.settings ?? {}) as Record<string, unknown>
    const formName = String(settings.form_name ?? form.section.title ?? 'Formulario').slice(0, 120)
    await saveFormSubmission(db, tenantId, {
      sectionId, pageKey: form.section.page_key ?? null, formName, entries: v.entries, email: v.email,
      // E22 · HU-331 · UTM de la URL o, si no, la campaña de primer toque.
      utm: resolveAttribution(pickUtm(body.utm), parseUtmCookie(req.cookies.get(UTM_COOKIE)?.value)),
    })

    // E22 · HU-332 · solo con autorización de marketing explícita (casilla opcional).
    if (body.marketing_opt_in === true && v.email && settings.marketing_opt_in) {
      const name = v.entries.find((e) => /nombre|name/i.test(e.label))?.value ?? null
      await syncMarketingContact(db, tenantId, 'lead', { email: v.email, name, attributes: { MERKIAI_SOURCE: formName } })
    }

    // Aviso al equipo (no bloquea el envío).
    try {
      const cfg = await getStoreConfig(db, tenantId).catch(() => null)
      const to = String(settings.notify_email ?? '').trim() || cfg?.store_email || ''
      const ec = to ? await resolveEmailConfig(db, tenantId) : null
      if (ec && to) {
        const rows = v.entries.map((e) => `<tr><td style="padding:4px 12px 4px 0;color:#555">${escapeHtml(e.label)}</td><td style="padding:4px 0"><strong>${escapeHtml(e.value)}</strong></td></tr>`).join('')
        await sendRawEmail({ apiKey: ec.apiKey, fromEmail: ec.fromEmail, storeName: ec.storeName, emailProvider: ec.provider, credentials: ec.credentials }, {
          to, subject: `Nuevo envío: ${formName}`,
          html: `<p>Recibiste un nuevo envío del formulario <strong>${escapeHtml(formName)}</strong>.</p><table>${rows}</table><p style="color:#777;font-size:12px">Gestiónalo en el panel → Formularios.</p>`,
        })
      }
    } catch (e) {
      safeLog('warn', 'forms.notify', 'no se pudo enviar el aviso del formulario', { error: e instanceof Error ? e.message : String(e) })
    }

    const success = String(settings.success_message ?? '').trim()
    return NextResponse.json({ ok: true, message: success || null })
  } catch (e) {
    reportError(e, { scope: 'forms.submit', tenantId: tenantId || undefined })
    return NextResponse.json({ error: 'No pudimos enviar el formulario. Intenta de nuevo.' }, { status: 500 })
  }
}

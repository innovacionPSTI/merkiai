/**
 * @jest-environment node
 *
 * HU-320 · /api/forms: anti-spam, consentimiento, validación en servidor y guardado.
 */
jest.mock('@/lib/tenant-context', () => ({ resolveTenant: jest.fn(async () => ({ tenantId: 't1' })) }))
jest.mock('@/lib/machine-db', () => ({ getMachineDb: () => ({}) }))
jest.mock('@merkiai/database', () => {
  const actual = jest.requireActual('@merkiai/database/testing').realDataFns()
  return {
    ...actual,
    checkRateLimit: jest.fn(async () => ({ allowed: true, count: 1, blockedUntil: null, justLocked: false })),
    getPublishedForm: jest.fn(async () => ({
      section: { id: 9, page_key: 'contacto', settings: { form_name: 'Contacto', success_message: 'Listo' } },
      fields: actual.formFieldsFromItems([
        { id: 1, item_type: 'form_field', title: 'Nombre', order_index: 1, metadata: { field_type: 'text', required: true } },
        { id: 2, item_type: 'form_field', title: 'Correo', order_index: 2, metadata: { field_type: 'email', required: true } },
      ]),
    })),
    saveFormSubmission: jest.fn(async () => 1),
    getStoreConfig: jest.fn(async () => ({ store_email: null })),
    resolveEmailConfig: jest.fn(async () => null),
    syncMarketingContact: jest.fn(async () => true),
  }
})
import { NextRequest } from 'next/server'
import { POST } from '../forms/route'
import { saveFormSubmission, syncMarketingContact, getPublishedForm } from '@merkiai/database'

const old = Date.now() - 10_000
const post = (body: object, cookie?: string) => POST(new NextRequest('http://localhost/api/forms', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }))

beforeEach(() => jest.clearAllMocks())

it('honeypot o envío demasiado rápido → ok silencioso sin guardar', async () => {
  expect((await post({ section_id: 9, website: 'spam', started_at: old })).status).toBe(200)
  expect((await post({ section_id: 9, started_at: Date.now() })).status).toBe(200)
  expect(saveFormSubmission).not.toHaveBeenCalled()
})

it('sin autorización de datos → 422', async () => {
  const res = await post({ section_id: 9, consent: false, started_at: old, values: { f1: 'Ana', f2: 'ana@example.com' } })
  expect(res.status).toBe(422)
})

it('campos inválidos → 422 con errores por campo', async () => {
  const res = await post({ section_id: 9, consent: true, started_at: old, values: { f1: '', f2: 'x' } })
  expect(res.status).toBe(422)
  expect((await res.json()).fieldErrors).toEqual({ f1: 'Este campo es obligatorio.', f2: 'Escribe un correo válido.' })
})

it('válido → guarda con UTM y devuelve el mensaje del bloque', async () => {
  const res = await post({ section_id: 9, consent: true, started_at: old, values: { f1: 'Ana', f2: 'Ana@Example.com', extra: 'x' }, utm: { utm_source: 'ig' } })
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ ok: true, message: 'Listo' })
  expect(saveFormSubmission).toHaveBeenCalledWith({}, 't1', {
    sectionId: 9, pageKey: 'contacto', formName: 'Contacto', email: 'ana@example.com', utm: { utm_source: 'ig' },
    entries: [{ label: 'Nombre', value: 'Ana' }, { label: 'Correo', value: 'ana@example.com' }],
  })
})

it('E22 · sin UTM en la URL usa la campaña de primer toque (cookie mk_utm)', async () => {
  const cookie = `mk_utm=${encodeURIComponent(JSON.stringify({ utm_source: 'news', utm_campaign: 'nov' }))}`
  await post({ section_id: 9, consent: true, started_at: old, values: { f1: 'Ana', f2: 'ana@example.com' } }, cookie)
  expect((saveFormSubmission as jest.Mock).mock.calls[0][2].utm).toEqual({ utm_source: 'news', utm_campaign: 'nov' })
})

it('E22 · opt-in de marketing solo si el bloque lo ofrece y el visitante lo marca', async () => {
  await post({ section_id: 9, consent: true, marketing_opt_in: true, started_at: old, values: { f1: 'Ana', f2: 'ana@example.com' } })
  expect(syncMarketingContact).not.toHaveBeenCalled() // el bloque no ofrece la casilla
  ;(getPublishedForm as jest.Mock).mockImplementationOnce(async () => ({
    section: { id: 9, page_key: 'contacto', settings: { form_name: 'Contacto', marketing_opt_in: true } },
    fields: (jest.requireActual('@merkiai/database/testing') as { realDataFns(): Record<string, (x: unknown) => unknown> }).realDataFns().formFieldsFromItems([
      { id: 1, item_type: 'form_field', title: 'Nombre', order_index: 1, metadata: { field_type: 'text', required: true } },
      { id: 2, item_type: 'form_field', title: 'Correo', order_index: 2, metadata: { field_type: 'email', required: true } },
    ]),
  }))
  await post({ section_id: 9, consent: true, marketing_opt_in: true, started_at: old, values: { f1: 'Ana', f2: 'ana@example.com' } })
  expect(syncMarketingContact).toHaveBeenCalledWith({}, 't1', 'lead', { email: 'ana@example.com', name: 'Ana', attributes: { MERKIAI_SOURCE: 'Contacto' } })
})

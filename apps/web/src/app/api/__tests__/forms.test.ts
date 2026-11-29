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
  }
})
import { NextRequest } from 'next/server'
import { POST } from '../forms/route'
import { saveFormSubmission } from '@merkiai/database'

const old = Date.now() - 10_000
const post = (body: object) => POST(new NextRequest('http://localhost/api/forms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))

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

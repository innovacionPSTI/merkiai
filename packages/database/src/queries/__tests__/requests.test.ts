import { normalizeRequestType, canTransition, validateRequestValues, validateRequestFiles, newRequestNumber, REQUEST_TEMPLATES, slugKey } from '../requests'

describe('HU-322 · motor de trámites (puro)', () => {
  const tpl = REQUEST_TEMPLATES[0]

  it('las plantillas son válidas', () => {
    for (const t of REQUEST_TEMPLATES) expect(normalizeRequestType(t)).toMatchObject({ ok: true })
  })

  it('normaliza claves, descarta transiciones a estados inexistentes y exige correo', () => {
    const r = normalizeRequestType({
      name: 'Matrícula Especial', states: [{ key: '', label: 'Recibida' }, { key: 'ok', label: 'Lista', terminal: true }],
      transitions: { recibida: ['ok', 'fantasma', 'recibida'] },
      fields: [{ id: '', label: 'Correo', type: 'email', required: true }, { id: 'x', label: 'Raro', type: 'zzz' as never }],
    })
    expect(r).toMatchObject({ ok: true, value: { key: 'matricula_especial', initialState: 'recibida', transitions: { recibida: ['ok'] } } })
    if (r.ok) expect(r.value.fields.map((f) => [f.id, f.type])).toEqual([['correo', 'email'], ['x', 'text']])
    expect(normalizeRequestType({ name: 'Trámite X', states: tpl.states, fields: [{ id: 'n', label: 'Nombre', type: 'text' }] })).toEqual({ ok: false, error: 'Incluye un campo de correo para avisar al solicitante.' })
    expect(normalizeRequestType({ name: 'X', states: [{ key: 'a', label: 'A' }], fields: tpl.fields })).toMatchObject({ ok: false })
  })

  it('transiciones permitidas', () => {
    expect(canTransition(tpl, 'pendiente', 'en_revision')).toBe(true)
    expect(canTransition(tpl, 'pendiente', 'aprobada')).toBe(false)
    expect(canTransition(tpl, 'aprobada', 'en_revision')).toBe(false)
  })

  it('valida valores y archivos', () => {
    expect(validateRequestValues(tpl.fields, { nombre: 'Ana', documento: '123', correo: 'ANA@x.co' })).toMatchObject({ ok: true, email: 'ana@x.co' })
    expect(validateRequestFiles(tpl.fields, [])).toEqual({ cv: 'Adjunta este archivo.' })
    expect(validateRequestFiles(tpl.fields, [{ fieldId: 'cv', name: 'a.exe', type: 'application/x-msdownload', size: 10 }])).toEqual({ cv: 'Formato no permitido (PDF, JPG, PNG, WEBP o DOCX).' })
    expect(validateRequestFiles(tpl.fields, [{ fieldId: 'cv', name: 'a.pdf', type: 'application/pdf', size: 6 * 1024 * 1024 }])).toEqual({ cv: 'Cada archivo debe pesar máximo 4 MB.', _files: 'Los archivos deben sumar máximo 4 MB.' })
    expect(validateRequestFiles(tpl.fields, [{ fieldId: 'cv', name: 'a.pdf', type: 'application/pdf', size: 3e6 }, { fieldId: 'soportes', name: 'b.pdf', type: 'application/pdf', size: 3e6 }])).toEqual({ _files: 'Los archivos deben sumar máximo 4 MB.' })
    expect(validateRequestFiles(tpl.fields, [{ fieldId: 'cv', name: 'a.pdf', type: 'application/pdf', size: 1000 }])).toEqual({})
    expect(validateRequestFiles(tpl.fields, [{ fieldId: 'otro', name: 'a.pdf', type: 'application/pdf', size: 1 }, { fieldId: 'cv', name: 'a.pdf', type: 'application/pdf', size: 1 }])).toEqual({ _files: 'Archivo no esperado.' })
  })

  it('número público legible', () => {
    expect(newRequestNumber(new Date('2026-11-29T00:00:00Z'), Buffer.from([1, 2, 3]))).toMatch(/^SOL-261129-[A-Z0-9]{4}$/)
    expect(slugKey('Certificación Ñ 2')).toBe('certificacion_n_2')
  })
})

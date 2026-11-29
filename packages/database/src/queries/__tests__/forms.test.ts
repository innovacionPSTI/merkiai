import { formFieldsFromItems, validateSubmission, pickUtm, submissionsToCsv } from '../forms'

const items = [
  { id: 3, item_type: 'form_field', title: 'Mensaje', order_index: 3, metadata: { field_type: 'textarea' } },
  { id: 1, item_type: 'form_field', title: 'Nombre', order_index: 1, metadata: { field_type: 'text', required: true } },
  { id: 2, item_type: 'form_field', title: 'Correo', order_index: 2, metadata: { field_type: 'email', required: true } },
  { id: 4, item_type: 'form_field', title: 'Servicio', order_index: 4, metadata: { field_type: 'select', options: 'Diseño\nDesarrollo\n' } },
  { id: 5, item_type: 'form_field', title: 'Quiero el boletín', order_index: 5, metadata: { field_type: 'checkbox' } },
  { id: 6, item_type: 'form_field', title: 'Oculto', order_index: 6, enabled: false, metadata: {} },
  { id: 7, item_type: 'otro', title: 'No es campo', order_index: 7 },
]

describe('HU-320 · formularios (puro)', () => {
  const fields = formFieldsFromItems(items)

  it('arma los campos en orden, solo activos y de tipo form_field', () => {
    expect(fields.map((f) => [f.name, f.type, f.required])).toEqual([
      ['f1', 'text', true], ['f2', 'email', true], ['f3', 'textarea', false], ['f4', 'select', false], ['f5', 'checkbox', false],
    ])
    expect(fields[3].options).toEqual(['Diseño', 'Desarrollo'])
  })

  it('valida en el servidor: obligatorios, correo, opciones y descarta lo no definido', () => {
    const bad = validateSubmission(fields, { f1: '', f2: 'no-es-correo', f4: 'Otra', hack: 'x' })
    expect(bad).toEqual({ ok: false, errors: { f1: 'Este campo es obligatorio.', f2: 'Escribe un correo válido.', f4: 'Elige una opción de la lista.' } })
    const ok = validateSubmission(fields, { f1: ' Ana ', f2: 'Ana@Example.com', f3: 'Hola', f4: 'Diseño', f5: 'on', hack: 'x' })
    expect(ok).toEqual({ ok: true, email: 'ana@example.com', entries: [
      { label: 'Nombre', value: 'Ana' }, { label: 'Correo', value: 'ana@example.com' }, { label: 'Mensaje', value: 'Hola' },
      { label: 'Servicio', value: 'Diseño' }, { label: 'Quiero el boletín', value: 'Sí' },
    ] })
  })

  it('limita longitudes', () => {
    expect(validateSubmission(fields, { f1: 'x'.repeat(201), f2: 'a@b.co' })).toMatchObject({ ok: false, errors: { f1: 'El valor es demasiado largo.' } })
  })

  it('UTM y CSV seguro para Excel', () => {
    expect(pickUtm({ utm_source: 'ig', utm_campaign: 'bf', otro: 'x' })).toEqual({ utm_source: 'ig', utm_campaign: 'bf' })
    const csv = submissionsToCsv([{ id: 1, sectionId: 1, pageKey: 'contacto', formName: 'Contacto', status: 'new', createdAt: '2026-11-28', email: null, utm: { utm_source: 'ig' },
      data: [{ label: 'Nombre', value: '=HYPERLINK("x")' }, { label: 'Mensaje', value: 'hola, qué tal' }] }])
    expect(csv.split('\n')[0]).toBe('Fecha,Formulario,Página,Estado,Nombre,Mensaje,utm_source,utm_medium,utm_campaign')
    expect(csv.split('\n')[1]).toBe(`2026-11-28,Contacto,contacto,new,"'=HYPERLINK(""x"")","hola, qué tal",ig,,`)
  })
})

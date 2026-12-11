import { parseCollectionCsv } from '../collection-import'
import type { CollectionField } from '../collections'

const fields: CollectionField[] = [
  { key: 'nombre', label: 'Nombre completo', type: 'text', required: true },
  { key: 'cargo', label: 'Cargo', type: 'text' },
  { key: 'dependencia', label: 'Dependencia', type: 'relation', relationTo: 'dependencias' },
  { key: 'tipo', label: 'Tipo', type: 'select', options: [{ value: 'docente', label: 'Docente' }, { value: 'admin', label: 'Administrativo' }] },
  { key: 'fecha', label: 'Fecha', type: 'date' },
  { key: 'activo', label: 'Activo', type: 'boolean' },
]
const rel = { dependencia: { 'ingenieria': 'ingenieria', 'facultad de ingenieria': 'ingenieria' } }

describe('HU-340 · importar registros por CSV', () => {
  it('reconoce encabezados por etiqueta o clave, opciones por etiqueta y relaciones por título', () => {
    const r = parseCollectionCsv(fields, 'Nombre completo,cargo,Dependencia,Tipo,Fecha,Activo\nAna Pérez,Decana,Facultad de Ingeniería,Docente,05/03/2026,sí\n', rel)
    expect(r.errors).toEqual([])
    expect(r.rows[0]).toEqual({ line: 2, data: { nombre: 'Ana Pérez', cargo: 'Decana', dependencia: 'ingenieria', tipo: 'docente', fecha: '2026-03-05', activo: true } })
  })
  it('separador «;» de Excel con comas dentro del texto', () => {
    const r = parseCollectionCsv(fields, 'nombre;cargo\nLuis Gómez;Jefe de área, sede norte\n')
    expect(r.rows[0].data).toEqual({ nombre: 'Luis Gómez', cargo: 'Jefe de área, sede norte' })
  })
  it('errores por línea, columnas desconocidas y obligatorios sin columna', () => {
    const r = parseCollectionCsv(fields, 'nombre,tipo,dependencia,extra\n,Docente,\nAna,Rector,otra\n', rel)
    expect(r.unknown).toEqual(['extra'])
    expect(r.errors.map((e) => e.line)).toEqual([2, 3])
    expect(r.errors[1].message).toMatch(/no es una opción válida/)
    expect(parseCollectionCsv(fields, 'cargo\nX\n').missingRequired).toEqual(['Nombre completo'])
  })
})

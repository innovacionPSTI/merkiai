import { storageUrlParts } from '../index'

const T = '11111111-2222-3333-4444-555555555555'
describe('HU-497 · partes de una URL del almacenamiento', () => {
  it('reconoce carpeta, tenant y archivo (Supabase y S3/R2)', () => {
    expect(storageUrlParts(`https://x.supabase.co/storage/v1/object/public/products/${T}/1-a.jpg`)).toEqual({ folder: 'products', tenantId: T, filename: '1-a.jpg' })
    expect(storageUrlParts(`https://cdn.merkiai.com/media/${T}/foto.webp`)).toEqual({ folder: 'media', tenantId: T, filename: 'foto.webp' })
  })
  it('rechaza carpetas desconocidas, tenants inválidos, miniaturas y rutas raras', () => {
    expect(storageUrlParts(`https://x/otra/${T}/a.jpg`)).toBeNull()
    expect(storageUrlParts('https://x/products/no-uuid/a.jpg')).toBeNull()
    expect(storageUrlParts(`https://x/products/${T}/a.jpg.thumb.webp`)).toBeNull()
    expect(storageUrlParts('no es url')).toBeNull()
  })
})

import { newCertificateCode, isCertificateCode, certificateHash, maskDocument, fillTemplate, holderFromRequest, verifyCertificateIntegrity, certificatePdf } from '../certificates'
import { textWidth, wrapText } from '../../lib/certificate-pdf'

describe('HU-323 · certificados (puro)', () => {
  it('código legible y validable', () => {
    const c = newCertificateCode(Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]))
    expect(c).toBe('2345-6789-AB')
    expect(isCertificateCode(c)).toBe(true)
    expect(isCertificateCode('0OIL-1234-AB')).toBe(false)
  })

  it('la huella detecta cualquier alteración', () => {
    const input = { holderName: 'Ana Pérez', holderDocument: '1234567', title: 'Certificado', body: 'x' }
    const h = certificateHash('t1', '2345-6789-AB', input, '2026-11-29T00:00:00.000Z')
    expect(h).toMatch(/^[a-f0-9]{64}$/)
    expect(certificateHash('t1', '2345-6789-AB', { ...input, holderName: 'Ana Perez' }, '2026-11-29T00:00:00.000Z')).not.toBe(h)
    const cert = { id: 1, code: '2345-6789-AB', contentHash: h, requestId: null, ...input, signerName: null, signerRole: null, issuedAt: '2026-11-29T00:00:00.000Z', issuedBy: null, revokedAt: null, revokedReason: null }
    expect(verifyCertificateIntegrity('t1', cert)).toBe(true)
    expect(verifyCertificateIntegrity('t1', { ...cert, title: 'Otro' })).toBe(false)
    expect(verifyCertificateIntegrity('t2', cert)).toBe(false)
  })

  it('privacidad y plantillas', () => {
    expect(maskDocument('1.023.456.789')).toBe('•••• 6789')
    expect(maskDocument('12')).toBe('••••')
    expect(fillTemplate('Certifica que {nombre} ({documento}) cursó {tramite} {otro}', { nombre: 'Ana', documento: '1', tramite: 'X' })).toBe('Certifica que Ana (1) cursó X {otro}')
    expect(holderFromRequest({ applicantName: null, data: [{ label: 'Nombre completo', value: 'Ana' }, { label: 'Documento de identidad', value: '99' }] })).toEqual({ name: 'Ana', document: '99' })
  })

  it('PDF válido con tildes y métricas de Helvetica', () => {
    expect(textWidth('AAA', 10)).toBeCloseTo(20.01)
    expect(wrapText('uno dos tres cuatro', 10, 40)).toEqual(['uno dos', 'tres', 'cuatro'])
    const pdf = certificatePdf({ id: 1, code: '2345-6789-AB', contentHash: 'h', requestId: null, holderName: 'María Núñez', holderDocument: '123', title: 'Certificación', body: 'Por su participación.', signerName: 'Dirección', signerRole: 'Rectoría', issuedAt: '2026-11-29T00:00:00.000Z', issuedBy: null, revokedAt: null, revokedReason: null }, 'Instituto Ejemplo', 'https://tienda.example.com')
    const s = Buffer.from(pdf).toString('latin1')
    expect(s.startsWith('%PDF-1.4')).toBe(true)
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true)
    expect(s).toContain('(Mar\\355a N\\372\\361ez)')
    expect(s).toContain('/verificar/2345-6789-AB')
    const xref = Number(s.match(/startxref\n(\d+)/)?.[1])
    expect(s.slice(xref, xref + 4)).toBe('xref')
  })
})

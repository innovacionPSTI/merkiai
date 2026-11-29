/**
 * HU-187 · PCI DSS 4.0 (6.4.3 / 11.6.1) — guarda de aplicabilidad.
 *
 * Merkiai usa pago por REDIRECCIÓN (SAQ A): ningún JS de pasarela corre en el
 * checkout. Estas pruebas fallan si alguien embebe un script/iframe de pasarela,
 * para forzar la revisión de alcance (pasaría a SAQ A-EP: inventario + SRI +
 * detección de cambios, ver docs/backlog/07 · HU-187).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { contentSecurityPolicy } from '../csp'

const GATEWAYS = /(wompi\.co|mercadopago\.com|mercadolibre|bold\.co|payzen|lyra\.com|krypton|tucompra|epayco|stripe\.com|paypal\.com)/i

function directive(csp: string, name: string): string {
  return csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(name)) ?? ''
}

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) { if (n !== '__tests__' && n !== 'node_modules') walk(p, out) }
    else if (/\.(tsx?|jsx?)$/.test(n)) out.push(p)
  }
  return out
}

describe('HU-187 · integridad de scripts de pago (modo redirect)', () => {
  const csp = contentSecurityPolicy('n0nce')

  it('la CSP no autoriza scripts ni iframes de pasarelas', () => {
    expect(directive(csp, 'script-src')).not.toMatch(GATEWAYS)
    expect(directive(csp, 'frame-src')).not.toMatch(GATEWAYS)
    expect(directive(csp, 'connect-src')).not.toMatch(GATEWAYS)
  })

  it('las pasarelas solo aparecen como destino de formulario/redirección', () => {
    expect(directive(csp, 'form-action')).toMatch(GATEWAYS)
  })

  it('ningún componente del storefront carga JS de pasarela', () => {
    const offenders = walk(join(__dirname, '../../'))
      .filter((f) => {
        const src = readFileSync(f, 'utf8')
        return /<(script|Script|iframe)[^>]*src=\{?["'`][^"'`]*/.test(src) && GATEWAYS.test(src.match(/<(script|Script|iframe)[^>]*src=\{?["'`]([^"'`]*)/)?.[2] ?? '')
      })
    expect(offenders).toEqual([])
  })
})

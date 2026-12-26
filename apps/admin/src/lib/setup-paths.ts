/**
 * E29 · HU-531 · «Configura tu tienda» por intención (PURA): tres caminos
 * —vender en línea, comunicar y presencia— con pasos que se marcan solos cuando
 * el dato existe. Un paso con `null` (función fuera del plan) no aparece.
 */
export interface SetupInput {
  products: number; payment: boolean; shipping: boolean; taxes: boolean
  email: boolean; messaging: boolean | null; marketing: boolean | null
  logo: boolean; domain: boolean | null; legal: boolean
  /** Con el Constructor, lo legal se edita como páginas. */
  pageBuilder: boolean
}

export interface SetupStep { key: string; label: string; hint: string; href: string; done: boolean }
export interface SetupPath { key: 'vender' | 'comunicar' | 'presencia'; title: string; description: string; steps: SetupStep[]; done: number; percent: number }

const step = (key: string, label: string, hint: string, href: string, done: boolean | null): SetupStep | null =>
  done === null ? null : { key, label, hint, href, done }

export function buildSetupPaths(i: SetupInput): SetupPath[] {
  const paths: Array<Omit<SetupPath, 'done' | 'percent' | 'steps'> & { steps: Array<SetupStep | null> }> = [
    {
      key: 'vender', title: 'Vender en línea', description: 'Lo necesario para recibir pedidos y cobrarlos.',
      steps: [
        step('productos', 'Publica tu primer producto', 'Con precio, foto y existencias.', '/productos/nuevo', i.products > 0),
        step('pagos', 'Conecta un medio de pago', 'Tarjeta, PSE, Nequi u otros.', '/configuracion/pagos', i.payment),
        step('envios', 'Define cómo envías', 'Tarifa fija, envío gratis o una transportadora.', '/configuracion/envios', i.shipping),
        step('impuestos', 'Configura los impuestos', 'IVA por clase de producto y región.', '/configuracion/impuestos', i.taxes),
      ],
    },
    {
      key: 'comunicar', title: 'Comunicar', description: 'Cómo le hablas a tus clientes.',
      steps: [
        step('correo', 'Correo de la tienda', 'Confirmaciones y avisos salen con tu nombre.', '/configuracion/emails', i.email),
        step('mensajeria', 'WhatsApp y SMS', 'Avisos de pago, envío y entrega.', '/configuracion/mensajeria', i.messaging),
        step('marketing', 'Píxeles y email-marketing', 'Mide tus campañas y sincroniza tu boletín.', '/configuracion/marketing', i.marketing),
      ],
    },
    {
      key: 'presencia', title: 'Presencia', description: 'Cómo te ven en internet.',
      steps: [
        step('logo', 'Sube tu logo', 'Aparece en la tienda y en los correos.', '/configuracion/general', i.logo),
        step('dominio', 'Conecta tu dominio', 'tutienda.com en vez del subdominio.', '/configuracion/dominio', i.domain),
        step('legal', 'Publica términos y privacidad', 'Obligatorios para vender en línea.', i.pageBuilder ? '/constructor' : '/configuracion/legal', i.legal),
      ],
    },
  ]
  return paths.map((p) => {
    const steps = p.steps.filter((s): s is SetupStep => s !== null)
    const done = steps.filter((s) => s.done).length
    return { ...p, steps, done, percent: steps.length ? Math.round((done / steps.length) * 100) : 100 }
  })
}

/** Avance total (todos los pasos visibles). */
export function overallPercent(paths: SetupPath[]): number {
  const total = paths.reduce((n, p) => n + p.steps.length, 0)
  const done = paths.reduce((n, p) => n + p.done, 0)
  return total ? Math.round((done / total) * 100) : 100
}

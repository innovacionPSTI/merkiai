/**
 * HU-175 · Proveedor de dominios de envío de la PLATAFORMA para el panel.
 * La API key vive solo en el servidor (env `PLATFORM_EMAIL_API_KEY`); el panel
 * nunca la expone. Sin ella, la función de dominio propio no está disponible.
 */
import { ResendDomainProvider, type EmailDomainProvider } from '@merkiai/database'

export function getPlatformDomainProvider(): EmailDomainProvider | null {
  const key = process.env.PLATFORM_EMAIL_API_KEY?.trim()
  return key ? new ResendDomainProvider(key) : null
}

/** Dominios de la plataforma que una tienda no puede reclamar como propios. */
export function platformDomains(): string[] {
  const from = process.env.PLATFORM_EMAIL_FROM ?? ''
  const fromDomain = from.match(/@([^>\s]+)/)?.[1] ?? ''
  return [process.env.STOREFRONT_BASE_DOMAIN ?? '', fromDomain].map((d) => d.trim().toLowerCase()).filter(Boolean)
}

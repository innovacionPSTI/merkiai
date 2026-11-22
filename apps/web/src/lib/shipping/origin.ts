/**
 * HU-179 AC-3 · Origen efectivo del envío: la dirección de la sede que despacha
 * (si tiene calle, ciudad y departamento) y, para lo que la sede no tenga
 * (código postal, teléfono, correo, nombre), la dirección de Configuración →
 * Envíos. PURO: lo usan la cotización del checkout y la guía, así coinciden.
 */
import type { ShipOrigin } from '@merkiai/database'

export interface OriginFields {
  origin_name: string | null
  origin_street: string | null
  origin_neighborhood: string | null
  origin_city: string | null
  origin_department: string | null
  origin_postal_code: string | null
  origin_phone: string | null
  origin_email: string | null
}

export function mergeShipOrigin(config: OriginFields, site: ShipOrigin | null | undefined): OriginFields {
  const useSite = !!(site?.street && site.city && site.department)
  if (!useSite) return config
  return {
    origin_name: config.origin_name,
    origin_street: site!.street,
    origin_neighborhood: '',
    origin_city: site!.city,
    origin_department: site!.department,
    origin_postal_code: site!.postalCode || config.origin_postal_code,
    origin_phone: site!.phone || config.origin_phone,
    origin_email: config.origin_email,
  }
}

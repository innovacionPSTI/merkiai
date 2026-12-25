import Link from 'next/link'
import type { Metadata } from 'next'
import { stackServerApp } from '@/stack'
import { ensureCustomer, findCustomerIdForUser, listCustomerAddresses, resolveEmailConfig, deliverStorefrontEmail } from '@merkiai/database'
import { sendWelcomeEmail, buildEmailConfig } from '@/lib/email'
import { getRequestLocale } from '@/lib/request-locale'
import { getRequestUserDb } from '@/lib/tenant-db'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'
import { getT } from '@/lib/i18n-server'
import { headers } from 'next/headers'
import MembershipsPanel from '@/components/account/MembershipsPanel'
import LoyaltyPanel from '@/components/account/LoyaltyPanel'
import { membershipsForAccount } from '@/lib/account-memberships'
import { trustedOrigin } from '@merkiai/tenancy/trusted-host'

export const metadata: Metadata = { title: 'Mi perfil' }

interface DefaultAddress {
  full_name: string
  phone: string | null
  address: string
  city: string
  department: string | null
  postal_code: string | null
}

async function getDefaultAddress(
  stackUserId: string,
  email: string,
  db: Awaited<ReturnType<typeof getRequestUserDb>>,
): Promise<DefaultAddress | null> {
  try {
    // HU-156: cliente `authenticated` (RLS `addresses_own`); el llamador lo pasa.
    const supabase = db

    const customerId = await findCustomerIdForUser({ stackId: stackUserId, email }, supabase)
    if (!customerId) return null

    const { data: addresses } = await listCustomerAddresses(customerId, supabase, 'full_name, phone, address, city, department, postal_code, is_default')

    if (!addresses?.length) return null
    return (addresses.find((a) => a.is_default) ?? addresses[0]) as DefaultAddress
  } catch {
    return null
  }
}

export default async function MiCuentaPage() {
  const t = await getT('web.account')
  const user = await stackServerApp.getUser()

  const displayName = user?.displayName ?? ''
  const email = user?.primaryEmail ?? ''
  const firstName = displayName.split(' ')[0] || 'Bienvenido'

  // HU-156: provisioning del cliente al entrar a la cuenta (vincula por
  // stack_id/email y reclama pedidos de invitado). Best-effort, service-role.
  // E20 · HU-314 · membresías del cliente (si la tienda las usa).
  let memberships: Awaited<ReturnType<typeof membershipsForAccount>> = []
  if (user?.id && email) {
    const { tenantId } = await resolveTenant()
    const customer = await ensureCustomer({ stackUserId: user.id, email, name: displayName, tenantId }, getMachineDb(tenantId)).catch(() => null)
    // HU-111 · primera entrada con Google/Apple (no pasó por el registro): bienvenida
    // una sola vez (registro de correos por tipo + cliente evita duplicados).
    if (customer?.created) {
      const db = getMachineDb(tenantId)
      const ec = await resolveEmailConfig(db, tenantId).catch(() => null)
      if (ec) {
        const locale = await getRequestLocale().then((r) => r.locale ?? r.defaultLocale).catch(() => undefined)
        await deliverStorefrontEmail(db, { tenantId, type: 'customer.welcome', to: email, entity: customer.id, provider: ec.provider },
          () => sendWelcomeEmail(email, displayName, buildEmailConfig(ec.apiKey, ec.fromEmail, ec.storeName, ec.provider, ec.credentials), locale)).catch(() => null)
      }
    }
    const h = await headers()
    const site = trustedOrigin((n) => h.get(n)) || (process.env.NEXT_PUBLIC_SITE_URL ?? '')
    memberships = await membershipsForAccount(tenantId, email, site).catch(() => [])
  }

  const defaultAddress = user
    ? await getDefaultAddress(user.id, email, await getRequestUserDb(user.id)).catch(() => null)
    : null

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="font-display text-brand-primary text-3xl lg:text-4xl">
          {t('hello', { name: firstName })}
        </h1>
        <p className="font-brand text-sm text-brand-primary/50 mt-1">
          {t('intro')}
        </p>
      </div>

      {/* Accesos rápidos */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Link
          href="/account/orders"
          className="group bg-white rounded-2xl p-6 shadow-sm hover:shadow-md transition-shadow"
        >
          <div className="flex items-start justify-between">
            <div>
              <div className="w-10 h-10 rounded-xl bg-brand-cream flex items-center justify-center mb-3">
                <svg className="w-5 h-5 text-brand-primary" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
                </svg>
              </div>
              <p className="font-brand font-semibold text-brand-primary">{t('nav_orders')}</p>
              <p className="font-brand text-xs text-brand-primary/50 mt-0.5">
                {t('orders_hint')}
              </p>
            </div>
            <svg className="w-4 h-4 text-brand-primary/30 group-hover:text-brand-primary transition-colors mt-1" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          </div>
        </Link>

        <Link
          href="/account/settings"
          className="group bg-white rounded-2xl p-6 shadow-sm hover:shadow-md transition-shadow"
        >
          <div className="flex items-start justify-between">
            <div>
              <div className="w-10 h-10 rounded-xl bg-brand-cream flex items-center justify-center mb-3">
                <svg className="w-5 h-5 text-brand-primary" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </div>
              <p className="font-brand font-semibold text-brand-primary">{t('security')}</p>
              <p className="font-brand text-xs text-brand-primary/50 mt-0.5">
                {t('security_hint')}
              </p>
            </div>
            <svg className="w-4 h-4 text-brand-primary/30 group-hover:text-brand-primary transition-colors mt-1" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          </div>
        </Link>
      </div>

      <LoyaltyPanel />

      <MembershipsPanel initial={memberships} />

      {/* Datos del perfil */}
      <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-brand-primary/8">
          <h2 className="font-brand font-semibold text-brand-primary">{t('my_data')}</h2>
          <Link
            href="/account/settings"
            className="font-brand text-sm text-brand-primary/60 hover:text-brand-primary transition-colors flex items-center gap-1"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
            </svg>
            {t('edit')}
          </Link>
        </div>
        <div className="px-6 py-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
            <span className="font-brand text-xs text-brand-primary/40 sm:w-20 flex-shrink-0 uppercase tracking-wide">
              {t('name')}
            </span>
            <span className="font-brand text-sm text-brand-primary">
              {displayName || <span className="text-brand-primary/30 italic">{t('no_name')}</span>}
            </span>
          </div>
          <div className="h-px bg-brand-primary/6" />
          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
            <span className="font-brand text-xs text-brand-primary/40 sm:w-20 flex-shrink-0 uppercase tracking-wide">
              {t('email')}
            </span>
            <span className="font-brand text-sm text-brand-primary">{email}</span>
          </div>
        </div>
      </div>

      {/* Dirección de envío predeterminada */}
      <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-brand-primary/8">
          <div>
            <h2 className="font-brand font-semibold text-brand-primary">{t('address')}</h2>
            <p className="font-brand text-xs text-brand-primary/40 mt-0.5">
              {t('address_hint')}
            </p>
          </div>
          <Link
            href="/account/profile"
            className="font-brand text-xs text-brand-primary/50 hover:text-brand-primary transition-colors flex items-center gap-1"
          >
            {t('manage')}
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          </Link>
        </div>
        <div className="px-6 py-5">
          {defaultAddress ? (
            <div className="space-y-1">
              <p className="font-brand text-sm font-medium text-brand-primary">{defaultAddress.full_name}</p>
              <p className="font-brand text-sm text-brand-primary/70">{defaultAddress.address}</p>
              <p className="font-brand text-sm text-brand-primary/70">
                {defaultAddress.city}{defaultAddress.department ? `, ${defaultAddress.department}` : ''}
                {defaultAddress.postal_code ? ` · ${defaultAddress.postal_code}` : ''}
              </p>
              {defaultAddress.phone && (
                <p className="font-brand text-sm text-brand-primary/70">{defaultAddress.phone}</p>
              )}
            </div>
          ) : (
            <div className="text-center py-4">
              <p className="font-brand text-sm text-brand-primary/40 mb-3">
                {t('no_address')}
              </p>
              <Link
                href="/account/profile"
                className="font-brand text-sm text-brand-primary border border-brand-primary/20 rounded-full px-4 py-2 hover:bg-brand-cream transition-colors"
              >
                {t('add_address')}
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

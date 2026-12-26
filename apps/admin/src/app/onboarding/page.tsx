import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess } from '@/lib/roles'
import { getOnboardingOptions, getOnboardingProgress } from '@/lib/onboarding'
import OnboardingWizard from './OnboardingWizard'
import SetupPaths from './SetupPaths'
import { T } from '@merkiai/ui'

export const metadata: Metadata = { title: 'Onboarding · Configura tu tienda' }
export const dynamic = 'force-dynamic'

export default async function OnboardingPage() {
  const adminUser = await getAdminUser()
  if (!adminUser || !userCanAccess(adminUser, 'configuracion')) {
    redirect('/no-autorizado')
  }

  const [options, progress] = await Promise.all([
    getOnboardingOptions(adminUser.tenantId),
    getOnboardingProgress(adminUser.tenantId),
  ])

  return (
    <div>
      <div className="mb-8">
        <p className="font-brand text-xs text-brand-primary/40 uppercase tracking-wider mb-1"><T>Puesta a punto</T></p>
        <h1 className="font-display text-brand-primary text-3xl"><T>Configura tu tienda</T></h1>
        <p className="font-brand text-sm text-brand-primary/50 mt-1">
          <T>Empieza desde una plantilla de tu nicho y ajusta el resto desde el panel.</T>
        </p>
      </div>

      {/* HU-531 · caminos por intención con avance automático. */}
      <SetupPaths tenantId={adminUser.tenantId} />

      {options ? (
        <OnboardingWizard options={options} progress={progress} />
      ) : (
        <div className="bg-white rounded-2xl p-6 shadow-sm">
          <p className="font-brand text-sm text-brand-primary/60">
            <T>No se pudo consultar el catálogo de presets en este momento. Puedes configurar tu tienda manualmente desde las secciones del panel e intentar el onboarding más tarde.</T>
          </p>
        </div>
      )}
    </div>
  )
}

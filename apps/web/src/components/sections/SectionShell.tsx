import type { ReactNode } from 'react'
import { resolveSectionStyle, sectionVisibility, blockVisibleFor } from '@merkiai/database'
import { isPreviewMode } from '@/lib/preview'
import { getViewerEmail, getViewerIsMember } from '@/lib/viewer'

/**
 * HU-253 · Envoltorio de estilo compartido por sección. Aplica fondo (token del
 * tema o imagen) y espaciado vertical extra desde `settings.style_*`. Si la
 * sección no define estilo, devuelve el contenido sin envolver (cero regresión).
 * HU-376 · si el bloque es solo para ciertos visitantes, se decide en el servidor
 * (no llega al HTML de quien no debe verlo). En vista previa se muestra siempre.
 */
export default async function SectionShell({ settings, children }: { settings: unknown; children: ReactNode }) {
  const vis = sectionVisibility(settings)
  if (vis !== 'all' && !(await isPreviewMode())) {
    const signedIn = !!(await getViewerEmail())
    const activeMember = vis === 'members' && signedIn ? await getViewerIsMember() : false
    if (!blockVisibleFor(vis, { signedIn, activeMember })) return null
  }

  const style = resolveSectionStyle(settings)
  if (!style.hasStyle) return <>{children}</>

  const cls = [style.bgClass, style.padTopClass, style.padBottomClass].filter(Boolean).join(' ')
  const bgStyle = style.bgImage
    ? { backgroundImage: `url(${style.bgImage})`, backgroundSize: 'cover', backgroundPosition: 'center' }
    : undefined

  return (
    <div className={cls} style={bgStyle}>
      {children}
    </div>
  )
}

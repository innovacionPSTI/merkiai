import Link from 'next/link'
import type { Metadata } from 'next'
import { T } from '@merkiai/ui'

export const metadata: Metadata = { title: 'Activa la verificación en dos pasos' }
export const dynamic = 'force-dynamic'

/**
 * HU-117 · El panel exige segundo factor (ADMIN_REQUIRE_2FA) y el usuario aún no
 * lo activó. El TOTP se configura en la cuenta del proveedor de identidad
 * (handler de Stack Auth); al volver, el layout deja pasar.
 */
export default function Seguridad2faPage() {
  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
      <div className="max-w-md bg-white rounded-2xl shadow-sm border border-gray-100 p-8">
        <h1 className="font-display text-brand-primary text-2xl mb-3"><T>Activa la verificación en dos pasos</T></h1>
        <p className="font-brand text-sm text-brand-primary/70 mb-4">
          <T>Para proteger la tienda, este panel exige un segundo factor. Actívalo una sola vez con una app autenticadora (Google Authenticator, Microsoft Authenticator, 1Password…).</T>
        </p>
        <ol className="font-brand text-sm text-brand-primary/70 list-decimal pl-5 space-y-1 mb-6">
          <li><T>Abre la configuración de tu cuenta.</T></li>
          <li><T>En la pestaña «Correo y autenticación» (Email & Auth), activa la autenticación multifactor y escanea el código QR.</T></li>
          <li><T>Ingresa el código de 6 dígitos y vuelve al panel.</T></li>
        </ol>
        <div className="flex flex-col gap-2">
          <Link href="/handler/account-settings" className="w-full text-center bg-brand-primary text-brand-cream rounded-full py-2.5 font-brand text-sm font-medium hover:bg-brand-dark transition-colors">
            <T>Configurar mi cuenta</T>
          </Link>
          <Link href="/dashboard" className="w-full text-center border border-brand-primary/20 text-brand-primary rounded-full py-2.5 font-brand text-sm hover:bg-brand-primary/5 transition-colors">
            <T>Ya lo activé, continuar</T>
          </Link>
          <Link href="/handler/sign-out" className="w-full text-center text-brand-primary/50 py-2 font-brand text-xs hover:underline">
            <T>Cerrar sesión</T>
          </Link>
        </div>
        <p className="font-brand text-xs text-brand-primary/40 mt-6">
          <T>¿Perdiste el acceso a tu app autenticadora? Pide al administrador de la plataforma que restablezca tu segundo factor.</T>
        </p>
      </div>
    </div>
  )
}

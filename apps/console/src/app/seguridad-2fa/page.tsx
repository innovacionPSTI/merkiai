import { T } from '@merkiai/ui'

export const dynamic = 'force-dynamic'

/** HU-117 · La consola exige segundo factor (CONSOLE_REQUIRE_2FA) y el operador aún no lo activó. */
export default function Seguridad2fa() {
  return (
    <main style={{ maxWidth: 560, margin: '80px auto', padding: 24 }}>
      <h1><T>Activa la verificación en dos pasos</T></h1>
      <p><T>La consola de plataforma exige un segundo factor. Actívalo una vez con una app autenticadora y vuelve.</T></p>
      <ol>
        <li><T>Abre la configuración de tu cuenta.</T></li>
        <li><T>En la pestaña «Correo y autenticación» (Email & Auth), activa la autenticación multifactor y escanea el código QR.</T></li>
        <li><T>Ingresa el código de 6 dígitos y vuelve a la consola.</T></li>
      </ol>
      <p style={{ display: 'flex', gap: 16 }}>
        <a href="/handler/account-settings"><T>Configurar mi cuenta</T></a>
        <a href="/"><T>Ya lo activé, continuar</T></a>
        <a href="/handler/sign-out"><T>Cerrar sesión</T></a>
      </p>
    </main>
  )
}

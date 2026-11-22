'use client'

/**
 * HU-170b · Límite de error global del panel: captura el error de cliente en
 * Sentry (solo si hay NEXT_PUBLIC_SENTRY_DSN; import no-literal y tolerante) y
 * muestra una salida digna con opción de reintentar.
 */
import { useEffect } from 'react'

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return
    const mod = '@sentry/nextjs'
    import(/* webpackIgnore: false */ mod)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .then((Sentry: any) => { try { Sentry.captureException(error, { tags: { boundary: 'global', digest: error.digest } }) } catch { /* no-op */ } })
      .catch(() => { /* SDK no instalado */ })
  }, [error])

  return (
    <html lang="es">
      <body style={{ fontFamily: 'system-ui, sans-serif', display: 'grid', placeItems: 'center', minHeight: '100vh', margin: 0, background: '#f8fafc', color: '#0f172a' }}>
        <div style={{ textAlign: 'center', maxWidth: 420, padding: 24 }}>
          <h1 style={{ fontSize: 20, marginBottom: 8 }}>Algo salió mal · Something went wrong</h1>
          <p style={{ fontSize: 14, color: '#475569', marginBottom: 16 }}>
            El error quedó registrado. Intenta de nuevo; si persiste, contacta a soporte.
            {error.digest ? <><br /><code style={{ fontSize: 12 }}>ref: {error.digest}</code></> : null}
          </p>
          <button onClick={() => reset()} style={{ padding: '8px 18px', borderRadius: 999, border: 0, background: '#0f172a', color: '#fff', cursor: 'pointer' }}>
            Reintentar · Retry
          </button>
        </div>
      </body>
    </html>
  )
}

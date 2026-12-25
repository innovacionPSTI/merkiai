'use client'
/**
 * E12 · HU-111 · Inicio de sesión con Google / Apple (OAuth de Stack Auth).
 * Los proveedores visibles salen de NEXT_PUBLIC_AUTH_OAUTH_PROVIDERS ("google,apple");
 * por defecto solo Google (el que ya estaba). Cada proveedor debe estar habilitado
 * en el proyecto de Stack Auth.
 */
import { useState } from 'react'
import { useStackApp } from '@stackframe/stack'

export type OAuthProvider = 'google' | 'apple'

/** Proveedores configurados (válidos, sin repetir). PURA. */
export function oauthProvidersFrom(v: string | undefined): OAuthProvider[] {
  const list = (v ?? 'google').split(',').map((x) => x.trim().toLowerCase()).filter((x): x is OAuthProvider => x === 'google' || x === 'apple')
  return [...new Set(list)]
}

const LABEL: Record<OAuthProvider, string> = { google: 'Continuar con Google', apple: 'Continuar con Apple' }

function Logo({ p }: { p: OAuthProvider }) {
  if (p === 'apple') {
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
        <path d="M16.37 12.73c-.02-2.2 1.8-3.26 1.88-3.31-1.02-1.5-2.62-1.7-3.19-1.73-1.36-.14-2.65.8-3.34.8-.69 0-1.75-.78-2.88-.76-1.48.02-2.85.86-3.61 2.19-1.54 2.67-.39 6.62 1.11 8.79.73 1.06 1.6 2.25 2.75 2.21 1.1-.04 1.52-.71 2.86-.71 1.33 0 1.71.71 2.88.69 1.19-.02 1.94-1.08 2.67-2.14.84-1.23 1.19-2.42 1.21-2.48-.03-.01-2.32-.89-2.34-3.55ZM14.17 6.26c.61-.74 1.02-1.76.91-2.78-.88.04-1.94.59-2.57 1.32-.56.65-1.06 1.69-.93 2.69.98.08 1.98-.5 2.59-1.23Z" />
      </svg>
    )
  }
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1Z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z" />
      <path fill="#FBBC05" d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84Z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38Z" />
    </svg>
  )
}

export default function SocialLoginButtons({ disabled = false }: { disabled?: boolean }) {
  const app = useStackApp()
  const [busy, setBusy] = useState<OAuthProvider | null>(null)
  const [error, setError] = useState<string | null>(null)
  const providers = oauthProvidersFrom(process.env.NEXT_PUBLIC_AUTH_OAUTH_PROVIDERS)
  if (!providers.length) return null

  async function go(p: OAuthProvider) {
    setBusy(p); setError(null)
    try {
      await app.signInWithOAuth(p)
    } catch {
      setError(`No se pudo continuar con ${p === 'apple' ? 'Apple' : 'Google'}. Intenta de nuevo.`)
      setBusy(null)
    }
  }

  return (
    <div className="space-y-2">
      {providers.map((p) => (
        <button key={p} type="button" onClick={() => void go(p)} disabled={disabled || busy !== null}
          className="w-full flex items-center justify-center gap-2.5 border border-brand-primary/20 rounded-full py-3 font-brand text-sm text-brand-primary hover:bg-brand-cream transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
          <Logo p={p} />
          {LABEL[p]}
        </button>
      ))}
      {error && <p role="alert" className="font-brand text-xs text-red-600 text-center">{error}</p>}
    </div>
  )
}

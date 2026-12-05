/** HU-135 · Capa de proveedor de IA (ADR-014). */
export * from './types'
export * from './output'
export * from './blocks'
export * from './guardrails'
export * from './models'
export * from './pipeline'
export * from './tasks'
export * from './embeddings'
export * from './agency'
export * from './assistant'
export * from './page-design'
export * from './appearance'
export * from './translate'
export { AnthropicProvider } from './anthropic'
import { AnthropicProvider } from './anthropic'
import type { AIProvider } from './types'

/**
 * Proveedor de IA de la plataforma desde el entorno (API directa). Sin llave →
 * null: todas las funciones de IA quedan desactivadas (fail-safe).
 */
export function aiProviderFromEnv(env: Record<string, string | undefined>): AIProvider | null {
  const key = env.AI_ANTHROPIC_API_KEY?.trim()
  return key ? new AnthropicProvider(key) : null
}

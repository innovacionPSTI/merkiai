/**
 * Mensajes al comerciante por motivo de falla de la IA (sin detalles internos).
 * Compartidos por todas las funciones de IA del panel.
 */
import { NextResponse } from '@/lib/api-response'
import type { AIFailure } from '@merkiai/database'

export type AIPanelFailure = AIFailure | 'plan' | 'store_disabled'

/** Mensaje para el comerciante por motivo (sin detalles internos). */
export const AI_FAILURE_MESSAGES: Record<AIPanelFailure, { status: number; error: string }> = {
  plan: { status: 403, error: 'Tu plan no incluye generación con IA.' },
  store_disabled: { status: 403, error: 'La IA está desactivada en la configuración de la tienda.' },
  disabled: { status: 503, error: 'La IA no está disponible en este momento.' },
  not_approved: { status: 503, error: 'La IA no está disponible en este momento.' },
  circuit_open: { status: 503, error: 'La IA no está disponible en este momento. Intenta en unos minutos.' },
  provider_error: { status: 502, error: 'No se pudo generar la sugerencia. Intenta de nuevo.' },
  invalid_output: { status: 502, error: 'La sugerencia no cumplió las reglas de calidad. Intenta de nuevo.' },
  rate_limited: { status: 429, error: 'Demasiadas solicitudes seguidas. Espera un momento.' },
  quota_exhausted: { status: 402, error: 'Se agotaron las generaciones con IA de tu plan este mes.' },
  quota_unavailable: { status: 503, error: 'No se pudo verificar tu cupo de IA. Intenta más tarde.' },
  blocked_input: { status: 422, error: 'El texto enviado contiene instrucciones que no se pueden procesar. Revísalo.' },
  too_large: { status: 413, error: 'El texto enviado es demasiado largo.' },
}

export const aiFail = (reason: AIPanelFailure) => NextResponse.json({ ...{ error: AI_FAILURE_MESSAGES[reason].error }, reason }, { status: AI_FAILURE_MESSAGES[reason].status })


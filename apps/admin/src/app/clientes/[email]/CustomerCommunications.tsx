/**
 * E8/E29 · HU-527 · «Comunicaciones» en la ficha del cliente: estado vigente por
 * canal y el historial de consentimiento. Solo lectura: el comerciante no puede
 * conceder por el cliente (el cliente lo cambia en Mi cuenta o en el checkout).
 */
import { getCustomerConsents, isNewsletterActive, type ConsentChannel, type ConsentSource } from '@merkiai/database'
import { formatDate } from '@merkiai/i18n'
import { T } from '@merkiai/ui'
import type { Db } from '@merkiai/database'

const CHANNEL: Record<ConsentChannel, string> = { newsletter: 'Boletín', whatsapp: 'WhatsApp', sms: 'SMS' }
const SOURCE: Record<ConsentSource, string> = {
  checkout: 'Checkout', cuenta: 'Mi cuenta', sitio: 'Formulario del sitio', baja: 'Enlace de baja',
  panel: 'Panel', proveedor: 'Plataforma de email-marketing', importacion: 'Importación',
}

export default async function CustomerCommunications({ db, tenantId, email }: { db: Db; tenantId: string; email: string }) {
  const [{ history, current, missing }, newsletter] = await Promise.all([
    getCustomerConsents(db, tenantId, email),
    isNewsletterActive(db, tenantId, email).catch(() => false),
  ])
  const rows: Array<{ channel: ConsentChannel; on: boolean }> = [
    { channel: 'newsletter', on: newsletter },
    ...(['whatsapp', 'sms'] as const).filter((c) => current[c]).map((c) => ({ channel: c, on: current[c]?.granted === true })),
  ]
  return (
    <div className="bg-white rounded-2xl p-5 shadow-sm">
      <h3 className="font-brand font-semibold text-brand-primary mb-3"><T>Comunicaciones</T></h3>
      <ul className="space-y-1.5 mb-3">
        {rows.map((r) => (
          <li key={r.channel} className="flex items-center justify-between font-brand text-sm">
            <span className="text-brand-primary/80"><T>{CHANNEL[r.channel]}</T></span>
            <span className={`rounded-full px-2 py-0.5 text-xs ${r.on ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>
              {r.on ? <T>Autorizado</T> : <T>No autorizado</T>}
            </span>
          </li>
        ))}
      </ul>
      {missing ? (
        <p className="font-brand text-xs text-amber-700"><T>Para ver el historial aplica la migración e17/137_customer_consents.</T></p>
      ) : history.length === 0 ? (
        <p className="font-brand text-xs text-brand-primary/50"><T>Sin cambios registrados todavía.</T></p>
      ) : (
        <details>
          <summary className="cursor-pointer font-brand text-xs text-brand-primary/70"><T>Historial de consentimiento</T> ({history.length})</summary>
          <ul className="mt-2 space-y-1">
            {history.map((h, i) => (
              <li key={i} className="font-brand text-xs text-brand-primary/70">
                {formatDate(h.created_at)} · <T>{CHANNEL[h.channel]}</T> · {h.granted ? <T>Autorizó</T> : <T>Retiró</T>} · <T>{SOURCE[h.source] ?? h.source}</T>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

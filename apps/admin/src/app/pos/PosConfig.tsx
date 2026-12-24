'use client'
/** E25 · HU-486 · Configuración de la caja (descuentos, bloqueo, PIN, clientes, recibo, propinas, alertas). */
import { makeThumbnail } from '@/lib/thumbnail'
import { useEffect, useState } from 'react'
import { T, useTx } from '@merkiai/ui'

interface Settings {
  maxDiscountPct: number; lockAfterMinutes: number; maxPinAttempts: number; customerRetentionMonths: number
  receiptHeader: string | null; receiptFooter: string; tipPercents: number[]; alertOfflineMinutes: number; alertSessionHours: number
  blindCount: boolean; closeRequiresSupervisor: boolean; approveNewDevices: boolean; requireSalesperson?: boolean; goalsDigest?: boolean
  /** HU-510 · etiquetas de báscula. */
  scaleBarcode?: { enabled: boolean; prefix: string; pluDigits: number; value: 'weight' | 'price'; weightDecimals: number }
  /** HU-505 · QR de pago. */
  qrPayment?: { enabled: boolean; label: string; payload: string; instructions: string }
}

const input = 'mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm'
const field = 'block text-xs font-medium text-gray-600'

export default function PosConfig({ canEdit }: { canEdit: boolean }) {
  const tx = useTx()
  const [s, setS] = useState<Settings | null>(null)
  const [tips, setTips] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { void fetch('/api/admin/pos/settings').then((r) => r.json()).then((d) => { if (d.settings) { setS(d.settings); setTips(d.settings.tipPercents.join(', ')) } }) }, [])
  if (!s) return <p className="text-sm text-gray-500"><T>Cargando…</T></p>
  const set = (k: keyof Settings, v: unknown) => setS({ ...s, [k]: v })
  const save = async () => {
    setBusy(true); setMsg(null)
    const body = { ...s, tipPercents: tips.split(/[,\s]+/).filter(Boolean).map(Number) }
    const r = await fetch('/api/admin/pos/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) return setMsg({ ok: false, text: d.error ?? tx('Error al guardar') })
    setS(d.settings); setTips(d.settings.tipPercents.join(', '))
    setMsg({ ok: true, text: tx('Guardado. Las cajas lo reciben en su próxima actualización (máx. 5 min con conexión).') })
  }
  const num = (k: keyof Settings, label: string, help: string, min: number, max: number, step = 1) => (
    <label className={field}>{label}
      <input type="number" className={input} min={min} max={max} step={step} value={Number(s[k])} disabled={!canEdit} onChange={(e) => set(k, Number(e.target.value))} />
      <span className="mt-1 block font-normal text-gray-500">{help}</span>
    </label>
  )
  return (
    <section className="space-y-6 rounded-2xl bg-white p-6 shadow-sm">
      <div>
        <h2 className="font-semibold text-gray-800"><T>Venta y seguridad</T></h2>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          {num('maxDiscountPct', tx('Descuento máximo sin supervisor (%)'), tx('Por encima, la caja pide el PIN de un supervisor. Un precio por debajo del de lista siempre lo pide.'), 0, 100, 0.5)}
          {num('lockAfterMinutes', tx('Bloqueo por inactividad (minutos)'), tx('La caja vuelve a pedir el PIN del cajero tras este tiempo sin uso.'), 1, 240)}
          {num('maxPinAttempts', tx('Intentos de PIN'), tx('Al agotarlos, la caja espera antes de permitir otro intento.'), 3, 20)}
          {num('customerRetentionMonths', tx('Meses de clientes en la caja'), tx('Clientes con actividad en este periodo que se guardan cifrados en cada caja.'), 1, 60)}
        </div>
      </div>
      <div>
        <h2 className="font-semibold text-gray-800"><T>Cierre de caja</T></h2>
        <div className="mt-3 space-y-2">
          <label className="flex items-start gap-2 text-sm text-gray-700"><input type="checkbox" className="mt-1" checked={s.blindCount} disabled={!canEdit} onChange={(e) => set('blindCount', e.target.checked)} />
            <span><T>Conteo a ciegas</T><span className="block text-xs text-gray-500"><T>El cajero no ve el efectivo esperado: cuenta, registra y solo después ve la diferencia.</T></span></span></label>
          <label className="flex items-start gap-2 text-sm text-gray-700"><input type="checkbox" className="mt-1" checked={s.closeRequiresSupervisor} disabled={!canEdit} onChange={(e) => set('closeRequiresSupervisor', e.target.checked)} />
            <span><T>El cierre requiere supervisor</T><span className="block text-xs text-gray-500"><T>Cerrar la caja o cambiar de turno pide el PIN de un supervisor, que queda registrado en el arqueo.</T></span></span></label>
        </div>
      </div>
      <div>
        <h2 className="font-semibold text-gray-800"><T>Asesores</T></h2>
        <div className="mt-3 space-y-2">
          <label className="flex items-start gap-2 text-sm text-gray-700"><input type="checkbox" className="mt-1" checked={!!s.requireSalesperson} disabled={!canEdit} onChange={(e) => set('requireSalesperson', e.target.checked)} />
            <span><T>Exigir asesor en cada venta</T><span className="block text-xs text-gray-500"><T>La caja no cobra hasta elegir quién atendió (puede ser el mismo cajero). Úsalo si pagas comisiones. Las correcciones se hacen en el detalle del arqueo y quedan en Auditoría.</T></span></span></label>
          <label className="flex items-start gap-2 text-sm text-gray-700"><input type="checkbox" className="mt-1" checked={!!s.goalsDigest} disabled={!canEdit} onChange={(e) => set('goalsDigest', e.target.checked)} />
            <span><T>Enviar resumen de metas por correo</T><span className="block text-xs text-gray-500"><T>Cada lunes el avance del mes y al iniciar el mes el cierre del anterior: a cada asesor con meta y correo (Cajeros → Editar) y a los supervisores de sede. Usa el correo de la tienda.</T></span></span></label>
        </div>
      </div>
      <ThumbnailsBackfill canEdit={canEdit} />
      <div>
        <h2 className="font-semibold text-gray-800"><T>Seguridad de las cajas</T></h2>
        <div className="mt-3 space-y-2">
          <label className="flex items-start gap-2 text-sm text-gray-700"><input type="checkbox" className="mt-1" checked={!!s.approveNewDevices} disabled={!canEdit} onChange={(e) => set('approveNewDevices', e.target.checked)} />
            <span><T>Aprobar las cajas nuevas</T><span className="block text-xs text-gray-500"><T>Una caja recién emparejada no recibe el catálogo ni vende hasta que la apruebes en Cajas.</T></span></span></label>
        </div>
      </div>
      <QrPaymentConfig value={s.qrPayment} canEdit={canEdit} onChange={(v) => set('qrPayment', v)} />
      <ScaleBarcodeConfig value={s.scaleBarcode} canEdit={canEdit} onChange={(v) => set('scaleBarcode', v)} />
      <div>
        <h2 className="font-semibold text-gray-800"><T>Recibo y propinas</T></h2>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <label className={field}><T>Encabezado del recibo</T>
            <textarea className={input} rows={3} maxLength={200} value={s.receiptHeader ?? ''} disabled={!canEdit} onChange={(e) => set('receiptHeader', e.target.value)} placeholder={tx('NIT, dirección, teléfono… (una línea por dato)')} />
          </label>
          <label className={field}><T>Pie del recibo</T>
            <textarea className={input} rows={3} maxLength={300} value={s.receiptFooter} disabled={!canEdit} onChange={(e) => set('receiptFooter', e.target.value)} />
          </label>
          <label className={field}><T>Propinas sugeridas (%)</T>
            <input className={input} value={tips} disabled={!canEdit} onChange={(e) => setTips(e.target.value)} placeholder="0, 5, 10" />
            <span className="mt-1 block font-normal text-gray-500"><T>Hasta 5 valores separados por coma (servicio en sala).</T></span>
          </label>
        </div>
      </div>
      <div>
        <h2 className="font-semibold text-gray-800"><T>Alertas del tablero</T></h2>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          {num('alertOfflineMinutes', tx('Caja sin sincronizar (minutos)'), tx('Avisa si una caja con ventas pendientes no se conecta en este tiempo.'), 10, 2880)}
          {num('alertSessionHours', tx('Caja abierta demasiado tiempo (horas)'), tx('Avisa si una caja lleva más de este tiempo sin cerrar.'), 1, 72)}
        </div>
      </div>
      {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}
      {canEdit && <button type="button" disabled={busy} onClick={() => void save()} className="rounded-full bg-brand-primary px-5 py-2 text-sm text-white disabled:opacity-50"><T>Guardar configuración</T></button>}
    </section>
  )
}

/**
 * HU-497 · genera en el navegador las miniaturas que falten (imágenes subidas
 * antes de esta función): descarga cada original, lo reduce a 160 px y lo sube.
 */
function ThumbnailsBackfill({ canEdit }: { canEdit: boolean }) {
  const tx = useTx()
  const [state, setState] = useState<{ running: boolean; done: number; total: number; failed: number; msg: string }>({ running: false, done: 0, total: 0, failed: 0, msg: '' })
  const run = async () => {
    setState({ running: true, done: 0, total: 0, failed: 0, msg: tx('Buscando imágenes sin miniatura…') })
    const r = await fetch('/api/admin/pos/thumbnails').then((x) => (x.ok ? x.json() : null)).catch(() => null) as { total: number; missing: string[] } | null
    if (!r) { setState((s) => ({ ...s, running: false, msg: tx('No se pudo consultar el catálogo.') })); return }
    let done = 0, failed = 0
    setState({ running: true, done, total: r.missing.length, failed, msg: '' })
    for (const url of r.missing) {
      try {
        const blob = await fetch(url, { mode: 'cors' }).then((x) => (x.ok ? x.blob() : null))
        const thumb = blob ? await makeThumbnail(blob) : null
        if (!thumb) throw new Error('thumb')
        const fd = new FormData(); fd.append('url', url); fd.append('thumb', thumb, 'thumb.webp')
        const up = await fetch('/api/admin/upload', { method: 'PUT', body: fd })
        if (!up.ok) throw new Error('upload')
      } catch { failed++ }
      done++
      setState({ running: true, done, total: r.missing.length, failed, msg: '' })
    }
    setState({ running: false, done, total: r.missing.length, failed, msg: r.missing.length ? tx('Listo: {n} miniatura(s) generadas, {f} con error.', { n: done - failed, f: failed }) : tx('Todas las imágenes del catálogo ya tienen miniatura.') })
  }
  return (
    <div>
      <h2 className="font-semibold text-gray-800"><T>Imágenes en la caja</T></h2>
      <p className="mt-1 text-xs text-gray-500"><T>La caja muestra una miniatura liviana (160 px) de cada producto. Las imágenes nuevas la generan al subirse; para las anteriores, genéralas aquí una vez. Cada caja decide en Ajustes si muestra imágenes.</T></p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" disabled={!canEdit || state.running} onClick={() => void run()} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">{state.running ? tx('Generando… {d}/{t}', { d: state.done, t: state.total }) : tx('Generar miniaturas faltantes')}</button>
        {state.msg && <span role="status" className="text-xs text-gray-600">{state.msg}</span>}
      </div>
    </div>
  )
}

/** HU-510 · formato de las etiquetas de la báscula (EAN-13 con peso o precio embebido). */
function ScaleBarcodeConfig({ value, canEdit, onChange }: { value?: Settings['scaleBarcode']; canEdit: boolean; onChange: (v: NonNullable<Settings['scaleBarcode']>) => void }) {
  const tx = useTx()
  const v = value ?? { enabled: false, prefix: '20', pluDigits: 5, value: 'weight' as const, weightDecimals: 3 }
  const set = (patch: Partial<typeof v>) => onChange({ ...v, ...patch })
  const valueDigits = 12 - v.prefix.length - v.pluDigits
  return (
    <div>
      <h2 className="font-semibold text-gray-800"><T>Venta por peso y etiquetas de báscula</T></h2>
      <p className="mt-1 text-xs text-gray-500"><T>Marca los productos «Se vende por peso» en su ficha. La caja pide el peso (o lo lee de la báscula) y, si las etiquetas de la báscula traen el peso o el precio en el código de barras, las reconoce al escanearlas.</T></p>
      <div className="mt-3 space-y-3">
        <label className="flex items-start gap-2 text-sm text-gray-700"><input type="checkbox" className="mt-1" checked={v.enabled} disabled={!canEdit} onChange={(e) => set({ enabled: e.target.checked })} />
          <span><T>Leer etiquetas de báscula</T><span className="block text-xs text-gray-500"><T>Códigos EAN-13 que empiezan por 2: prefijo + PLU del producto + peso o precio + dígito de control.</T></span></span></label>
        {v.enabled && (
          <div className="grid gap-4 md:grid-cols-4">
            <label className={field}><T>Prefijo</T>
              <select className={input} value={v.prefix} disabled={!canEdit} onChange={(e) => set({ prefix: e.target.value, pluDigits: Math.min(v.pluDigits, 12 - e.target.value.length - 4) })}>
                {['2', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29'].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            <label className={field}><T>Dígitos del PLU</T>
              <select className={input} value={v.pluDigits} disabled={!canEdit} onChange={(e) => set({ pluDigits: Number(e.target.value) })}>
                {[4, 5, 6].filter((n) => 12 - v.prefix.length - n >= 4).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label className={field}><T>El código trae</T>
              <select className={input} value={v.value} disabled={!canEdit} onChange={(e) => set({ value: e.target.value === 'price' ? 'price' : 'weight' })}>
                <option value="weight">{tx('Peso')}</option><option value="price">{tx('Precio')}</option>
              </select>
            </label>
            {v.value === 'weight' && (
              <label className={field}><T>Decimales del peso</T>
                <select className={input} value={v.weightDecimals} disabled={!canEdit} onChange={(e) => set({ weightDecimals: Number(e.target.value) })}>
                  {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            )}
            <p className="text-xs text-gray-500 md:col-span-4"><T>Ejemplo del formato:</T> <code>{v.prefix}{'P'.repeat(v.pluDigits)}{(v.value === 'weight' ? 'W' : '$').repeat(valueDigits)}C</code></p>
          </div>
        )}
      </div>
    </div>
  )
}

/** HU-505 · QR con el que el comercio recibe pagos: la caja lo muestra con el monto. */
function QrPaymentConfig({ value, canEdit, onChange }: { value?: Settings['qrPayment']; canEdit: boolean; onChange: (v: NonNullable<Settings['qrPayment']>) => void }) {
  const tx = useTx()
  const v = value ?? { enabled: false, label: 'Bre-B', payload: '', instructions: '' }
  const set = (patch: Partial<typeof v>) => onChange({ ...v, ...patch })
  return (
    <div>
      <h2 className="font-semibold text-gray-800"><T>Cobro con QR</T></h2>
      <p className="mt-1 text-xs text-gray-500"><T>Pega el contenido del QR con el que ya recibes pagos (tu llave Bre-B, el enlace de pago o el texto que trae el QR de tu banco o billetera). La caja lo muestra con el monto, también en la pantalla del cliente, y el cajero confirma con la referencia del pago.</T></p>
      <div className="mt-3 space-y-3">
        <label className="flex items-start gap-2 text-sm text-gray-700"><input type="checkbox" className="mt-1" checked={v.enabled} disabled={!canEdit} onChange={(e) => set({ enabled: e.target.checked })} />
          <span><T>Cobrar con QR en la caja</T></span></label>
        {v.enabled && (
          <div className="grid gap-4 md:grid-cols-2">
            <label className={field}><T>Nombre que ve el cliente</T><input className={input} maxLength={40} value={v.label} disabled={!canEdit} onChange={(e) => set({ label: e.target.value })} placeholder={tx('Bre-B, Nequi, Daviplata…')} /></label>
            <label className={field}><T>Instrucciones (opcional)</T><input className={input} maxLength={200} value={v.instructions} disabled={!canEdit} onChange={(e) => set({ instructions: e.target.value })} /></label>
            <label className={`${field} md:col-span-2`}><T>Contenido del QR</T>
              <textarea className={input} rows={3} maxLength={600} value={v.payload} disabled={!canEdit} onChange={(e) => set({ payload: e.target.value })} />
              <span className="mt-1 block font-normal text-gray-500"><T>Sin contenido el cobro con QR queda apagado. La confirmación es manual; la confirmación automática requiere conectar el proveedor de pagos.</T></span>
            </label>
          </div>
        )}
      </div>
    </div>
  )
}

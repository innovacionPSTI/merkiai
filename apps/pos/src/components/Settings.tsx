'use client'
/**
 * E25 · Ajustes de la caja: estado de sincronización, eventos rechazados,
 * prueba de periféricos (HU-425) y datos del equipo.
 */
import { useEffect, useState } from 'react'
import { APP_VERSION } from '@/lib/client/engine'
import { listenKeyboardScanner } from '@/lib/client/peripherals'
import { usePwa, requestPersistence, promptInstall, applyUpdate } from '@/lib/client/pwa'
import { usePos } from './ui'
import { CameraScan } from './CameraScan'
import { openCustomerDisplay } from '@/lib/client/customer-display'
import { tx, getLocale, POS_LOCALES } from '@/lib/client/i18n'

const TYPE_LABEL: Record<string, string> = { sale: tx('Venta'), return: tx('Devolución'), cash_open: tx('Apertura'), cash_close: tx('Cierre'), cash_movement: tx('Movimiento'), customer_create: tx('Cliente'), kitchen_ticket: tx('Comanda'), kitchen_status: tx('Cocina'), customer_lookup: tx('Consulta'), drawer_open: tx('Cajón') }

export default function Settings({ online, onRefresh }: { online: boolean; onRefresh: () => Promise<void> }) {
  const { engine, devices, notify, sync, supervisor, lock, operator } = usePos()
  const [unpairing, setUnpairing] = useState(false)
  const [showImages, setShowImagesState] = useState(false)
  useEffect(() => { void engine.showImages().then(setShowImagesState) }, [engine])
  const [unpairError, setUnpairError] = useState('')
  const [scan, setScan] = useState('')
  const [camera, setCamera] = useState(false)
  const pwa = usePwa()
  const mb = (n: number | null) => (n == null ? '—' : `${(n / 1_048_576).toFixed(1)} MB`)
  useEffect(() => listenKeyboardScanner(setScan), [])
  const r = engine.replica
  const testPrint = async () => {
    const ok = await devices.printer.print([tx('PRUEBA DE IMPRESION'), r?.config.storeName ?? '', new Date().toLocaleString(getLocale()), '-'.repeat(devices.width), 'Merkiai POS'])
    notify(ok ? tx('Impresión enviada') : tx('No se pudo imprimir: revisa el agente o la impresora.'), ok ? 'ok' : 'error')
  }
  // HU-493 · desemparejar este equipo (para emparejarlo con otra caja o liberar la caja).
  const unpair = async () => {
    setUnpairError('')
    if (engine.session) { setUnpairError(tx('Cierra la caja (arqueo) antes de desemparejar.')); return }
    const sup = operator.role === 'supervisor' ? operator : await supervisor(tx('Desemparejar este equipo de la caja.'))
    if (!sup) return
    setUnpairing(true)
    const r = await engine.unpair(sup.id)
    setUnpairing(false)
    if (!r.ok) { setUnpairError(tx(r.message)); return }
    notify(tx('Equipo desemparejado. Ya puedes emparejarlo con otra caja.'))
    lock()
  }
  const testDrawer = async () => { const ok = await devices.drawer.open(); notify(ok ? tx('Cajón abierto') : tx('No hay cajón configurado o el agente no responde.'), ok ? 'ok' : 'error') }
  return (
    <div className="scroll" style={{ padding: 14, width: '100%' }}>
      <div className="col" style={{ width: 'min(720px, 100%)' }}>
        <section className="card col">
          <h2 style={{ margin: 0, fontSize: 18 }}>{tx("Sincronización")}</h2>
          <div className="row"><span className={`badge ${online ? 'ok' : 'warn'}`}>{online ? tx('En línea') : tx('Sin conexión')}</span><span className="muted">{tx('{n} evento(s) pendientes', { n: engine.pending })}</span></div>
          <p className="muted" style={{ margin: 0 }}>{tx('Catálogo actualizado: {d} · {n} productos', { d: r ? new Date(r.fetchedAt).toLocaleString(getLocale()) : '—', n: r?.catalog.length ?? 0 })}</p>
          <div className="row"><button className="btn" onClick={sync}>{tx("Sincronizar ahora")}</button><button className="btn" onClick={() => void onRefresh()}>{tx("Actualizar catálogo")}</button></div>
          {engine.rejected.length > 0 && (
            <>
              <h3 style={{ margin: '8px 0 0', fontSize: 15 }}>{tx("Rechazados por el servidor")}</h3>
              <p className="muted" style={{ margin: 0 }}>No se aplicaron; la tienda los ve en el panel para resolverlos.</p>
              <div className="list">{engine.rejected.slice(0, 20).map((x) => <div key={x.eventId} className="row"><span style={{ flex: 1 }}>{TYPE_LABEL[x.type] ?? x.type}: {x.reason}</span><span className="muted">{new Date(x.at).toLocaleString(getLocale())}</span></div>)}</div>
            </>
          )}
        </section>
        <section className="card col">
          <h2 style={{ margin: 0, fontSize: 18 }}>{tx("Pantalla para el cliente")}</h2>
          <p className="muted" style={{ margin: 0 }}>{tx("Ábrela en este equipo y arrástrala al segundo monitor: muestra lo que se registra y el total a pagar, también sin conexión.")}</p>
          <div className="row"><button className="btn" onClick={() => { if (!openCustomerDisplay()) notify(tx('El navegador bloqueó la ventana: permite las ventanas emergentes para esta caja.'), 'error') }}>{tx("Abrir pantalla del cliente")}</button></div>
        </section>
        <section className="card col">
          <h2 style={{ margin: 0, fontSize: 18 }}>{tx("Periféricos")}</h2>
          <p className="muted" style={{ margin: 0 }}>{tx("Se configuran por caja en el panel: Punto de venta → Cajas → Periféricos.")}</p>
          <div className="row"><button className="btn" onClick={() => void testPrint()}>{tx("Probar impresora")}</button><button className="btn" onClick={() => void testDrawer()}>{tx("Probar cajón")}</button>{devices.scanner === 'camera' && <button className="btn" onClick={() => setCamera(true)}>{tx("Probar cámara")}</button>}</div>
          <p style={{ margin: 0 }}>{tx('Lector: {s}.', { s: devices.scanner === 'keyboard' ? tx('escanea un código ahora') : devices.scanner })} {scan && <strong>{tx('Leído: {c}', { c: scan })}</strong>}</p>
        </section>
        <section className="card col">
          <h2 style={{ margin: 0, fontSize: 18 }}>{tx("App y almacenamiento")}</h2>
          <div className="row">
            <span className={`badge ${pwa.persisted ? 'ok' : pwa.persisted === false ? 'bad' : 'warn'}`}>{pwa.persisted ? tx('Datos protegidos') : pwa.persisted === false ? tx('Datos sin protección') : tx('Protección no disponible')}</span>
            <span className="muted">{tx('Uso {u} de {q}', { u: mb(pwa.usage), q: mb(pwa.quota) })}</span>
          </div>
          {!pwa.persisted && (
            <>
              <p className="muted" style={{ margin: 0 }}>Sin protección, el navegador podría borrar las ventas pendientes si el equipo se queda sin espacio. Instala la app y vuelve a intentarlo; en Chrome también ayuda permitir notificaciones o marcar el sitio como favorito.</p>
              <button className="btn" onClick={() => void requestPersistence().then((ok) => notify(ok ? tx('Datos protegidos') : tx('El navegador no concedió la protección'), ok ? 'ok' : 'error'))}>{tx("Proteger datos")}</button>
            </>
          )}
          <div className="row">
            {pwa.standalone ? <span className="badge ok">{tx("Instalada como app")}</span>
              : pwa.canInstall ? <button className="btn primary" onClick={() => void promptInstall()}>{tx("Instalar app")}</button>
              : pwa.ios ? <span className="muted">{tx("En iPhone/iPad: Compartir → «Agregar a inicio».")}</span>
              : <span className="muted">{tx("Para instalarla, usa el menú del navegador → «Instalar app».")}</span>}
          </div>
          {pwa.updateReady && (
            engine.session
              ? <p className="muted" style={{ margin: 0 }}>{tx("Hay una versión nueva lista: se instala al cerrar la caja.")}</p>
              : <button className="btn primary" onClick={() => { if (!applyUpdate()) notify(tx("No hay actualización pendiente."), 'error') }}>{tx("Actualizar ahora")}</button>
          )}
        </section>
        <section className="card col">
          <h2 style={{ margin: 0, fontSize: 18 }}>{tx("Catálogo")}</h2>
          <label className="row" style={{ gap: 10 }}><input type="checkbox" checked={showImages} onChange={(e) => { setShowImagesState(e.target.checked); void engine.setShowImages(e.target.checked) }} style={{ width: 22, height: 22 }} /> {tx("Mostrar imágenes de los productos")}</label>
          <p className="muted" style={{ margin: 0 }}>{tx("Útil para encontrar rápido en cafés y restaurantes; en tiendas que venden con lector de códigos la lista sin imágenes es más ágil. Sin conexión se ven las imágenes ya cargadas; las demás muestran las iniciales.")}</p>
        </section>
        <section className="card col">
          <h2 style={{ margin: 0, fontSize: 18 }}>{tx("Idioma")}</h2>
          <label className="field">{tx("Idioma de esta caja")}
            <select className="input" value={getLocale().slice(0, 2)} onChange={(e) => void engine.setDeviceLocale(e.target.value).then(() => window.location.reload())}>
              {POS_LOCALES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <p className="muted" style={{ margin: 0 }}>{tx("Cambia la interfaz y los recibos de este equipo. La venta en curso no se pierde.")}</p>
        </section>
        <section className="card col">
          <h2 style={{ margin: 0, fontSize: 18 }}>{tx("Equipo")}</h2>
          <p className="muted" style={{ margin: 0 }}>{tx('Caja {n} ({p}) · {l} · versión {v}', { n: engine.device?.name ?? '', p: engine.device?.prefix ?? '', l: r?.config.locationName ?? '', v: APP_VERSION })}</p>
          {r?.config.dineIn && <a className="btn" href="/kds" target="_blank" rel="noopener">{tx("Abrir pantalla de cocina")}</a>}
        </section>
        <section className="card col">
          <h2 style={{ margin: 0, fontSize: 18 }}>{tx("Desemparejar este equipo")}</h2>
          <p className="muted" style={{ margin: 0 }}>{tx('Libera la caja «{c}» de este equipo para emparejarlo con otra caja o usar esta caja en otro equipo. La caja conserva su nombre, sede y numeración. Requiere supervisor, caja cerrada y todo sincronizado; se borran los datos guardados en este equipo.', { c: engine.device?.name ?? '' })}</p>
          {unpairError && <p className="error" role="alert" style={{ margin: 0 }}>{unpairError}</p>}
          <div className="row"><button className="btn danger" disabled={unpairing} onClick={() => void unpair()}>{unpairing ? tx('Desemparejando…') : tx('Desemparejar este equipo')}</button></div>
        </section>
      </div>
      {camera && <CameraScan onCode={(c) => { setScan(c); setCamera(false) }} onClose={() => setCamera(false)} />}
    </div>
  )
}

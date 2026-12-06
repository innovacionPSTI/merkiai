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

const TYPE_LABEL: Record<string, string> = { sale: 'Venta', return: 'Devolución', cash_open: 'Apertura', cash_close: 'Cierre', cash_movement: 'Movimiento', customer_create: 'Cliente', kitchen_ticket: 'Comanda', kitchen_status: 'Cocina', customer_lookup: 'Consulta', drawer_open: 'Cajón' }

export default function Settings({ online, onRefresh }: { online: boolean; onRefresh: () => Promise<void> }) {
  const { engine, devices, notify, sync } = usePos()
  const [scan, setScan] = useState('')
  const [camera, setCamera] = useState(false)
  const pwa = usePwa()
  const mb = (n: number | null) => (n == null ? '—' : `${(n / 1_048_576).toFixed(1)} MB`)
  useEffect(() => listenKeyboardScanner(setScan), [])
  const r = engine.replica
  const testPrint = async () => {
    const ok = await devices.printer.print(['PRUEBA DE IMPRESION', r?.config.storeName ?? '', new Date().toLocaleString('es-CO'), '-'.repeat(devices.width), 'Merkiai POS'])
    notify(ok ? 'Impresión enviada' : 'No se pudo imprimir: revisa el agente o la impresora.', ok ? 'ok' : 'error')
  }
  const testDrawer = async () => { const ok = await devices.drawer.open(); notify(ok ? 'Cajón abierto' : 'No hay cajón configurado o el agente no responde.', ok ? 'ok' : 'error') }
  return (
    <div className="scroll" style={{ padding: 14, width: '100%' }}>
      <div className="col" style={{ width: 'min(720px, 100%)' }}>
        <section className="card col">
          <h2 style={{ margin: 0, fontSize: 18 }}>Sincronización</h2>
          <div className="row"><span className={`badge ${online ? 'ok' : 'warn'}`}>{online ? 'En línea' : 'Sin conexión'}</span><span className="muted">{engine.pending} evento(s) pendientes</span></div>
          <p className="muted" style={{ margin: 0 }}>Catálogo actualizado: {r ? new Date(r.fetchedAt).toLocaleString('es-CO') : '—'} · {r?.catalog.length ?? 0} productos</p>
          <div className="row"><button className="btn" onClick={sync}>Sincronizar ahora</button><button className="btn" onClick={() => void onRefresh()}>Actualizar catálogo</button></div>
          {engine.rejected.length > 0 && (
            <>
              <h3 style={{ margin: '8px 0 0', fontSize: 15 }}>Rechazados por el servidor</h3>
              <p className="muted" style={{ margin: 0 }}>No se aplicaron; la tienda los ve en el panel para resolverlos.</p>
              <div className="list">{engine.rejected.slice(0, 20).map((x) => <div key={x.eventId} className="row"><span style={{ flex: 1 }}>{TYPE_LABEL[x.type] ?? x.type}: {x.reason}</span><span className="muted">{new Date(x.at).toLocaleString('es-CO')}</span></div>)}</div>
            </>
          )}
        </section>
        <section className="card col">
          <h2 style={{ margin: 0, fontSize: 18 }}>Periféricos</h2>
          <p className="muted" style={{ margin: 0 }}>Se configuran por caja en el panel: Punto de venta → Cajas → Periféricos.</p>
          <div className="row"><button className="btn" onClick={() => void testPrint()}>Probar impresora</button><button className="btn" onClick={() => void testDrawer()}>Probar cajón</button>{devices.scanner === 'camera' && <button className="btn" onClick={() => setCamera(true)}>Probar cámara</button>}</div>
          <p style={{ margin: 0 }}>Lector: {devices.scanner === 'keyboard' ? 'escanea un código ahora' : devices.scanner}. {scan && <strong>Leído: {scan}</strong>}</p>
        </section>
        <section className="card col">
          <h2 style={{ margin: 0, fontSize: 18 }}>App y almacenamiento</h2>
          <div className="row">
            <span className={`badge ${pwa.persisted ? 'ok' : pwa.persisted === false ? 'bad' : 'warn'}`}>{pwa.persisted ? 'Datos protegidos' : pwa.persisted === false ? 'Datos sin protección' : 'Protección no disponible'}</span>
            <span className="muted">Uso {mb(pwa.usage)} de {mb(pwa.quota)}</span>
          </div>
          {!pwa.persisted && (
            <>
              <p className="muted" style={{ margin: 0 }}>Sin protección, el navegador podría borrar las ventas pendientes si el equipo se queda sin espacio. Instala la app y vuelve a intentarlo; en Chrome también ayuda permitir notificaciones o marcar el sitio como favorito.</p>
              <button className="btn" onClick={() => void requestPersistence().then((ok) => notify(ok ? 'Datos protegidos' : 'El navegador no concedió la protección', ok ? 'ok' : 'error'))}>Proteger datos</button>
            </>
          )}
          <div className="row">
            {pwa.standalone ? <span className="badge ok">Instalada como app</span>
              : pwa.canInstall ? <button className="btn primary" onClick={() => void promptInstall()}>Instalar app</button>
              : pwa.ios ? <span className="muted">En iPhone/iPad: Compartir → «Agregar a inicio».</span>
              : <span className="muted">Para instalarla, usa el menú del navegador → «Instalar app».</span>}
          </div>
          {pwa.updateReady && (
            engine.session
              ? <p className="muted" style={{ margin: 0 }}>Hay una versión nueva lista: se instala al cerrar la caja.</p>
              : <button className="btn primary" onClick={() => { if (!applyUpdate()) notify('No hay actualización pendiente.', 'error') }}>Actualizar ahora</button>
          )}
        </section>
        <section className="card col">
          <h2 style={{ margin: 0, fontSize: 18 }}>Equipo</h2>
          <p className="muted" style={{ margin: 0 }}>Caja {engine.device?.name} ({engine.device?.prefix}) · {r?.config.locationName} · versión {APP_VERSION}</p>
          {r?.config.dineIn && <a className="btn" href="/kds" target="_blank" rel="noopener">Abrir pantalla de cocina</a>}
        </section>
      </div>
      {camera && <CameraScan onCode={(c) => { setScan(c); setCamera(false) }} onClose={() => setCamera(false)} />}
    </div>
  )
}

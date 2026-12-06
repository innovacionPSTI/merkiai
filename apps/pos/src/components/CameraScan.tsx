'use client'
/** E25 · HU-425 · Lector de códigos por cámara (BarcodeDetector del navegador). */
import { useEffect, useRef, useState } from 'react'
import { scanWithCamera } from '@/lib/client/peripherals'
import { Modal } from './ui'

export function CameraScan({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  const cb = useRef(onCode)
  cb.current = onCode
  useEffect(() => {
    const ctl = new AbortController()
    if (video.current) {
      scanWithCamera(video.current, (c) => cb.current(c), ctl.signal)
        .then((ok) => { if (!ok) setError('Este navegador no permite leer códigos con la cámara. Usa un lector USB o Bluetooth.') })
        .catch(() => setError('No se pudo abrir la cámara (revisa el permiso).'))
    }
    return () => ctl.abort()
  }, [])
  return (
    <Modal title="Escanear código" onClose={onClose}>
      <video ref={video} muted playsInline style={{ width: '100%', borderRadius: 12, background: '#000' }} aria-label="Vista de la cámara" />
      {error && <p className="error" role="alert">{error}</p>}
    </Modal>
  )
}

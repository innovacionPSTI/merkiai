/**
 * E25 · HU-497 · miniatura para la caja generada EN EL NAVEGADOR (sin
 * dependencias en el servidor): recorte centrado 160×160 en WebP (~5–10 KB).
 * Devuelve null si el navegador no puede procesar la imagen.
 */
export const THUMB_SIZE = 160

export async function makeThumbnail(src: Blob, size = THUMB_SIZE): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(src)
    const side = Math.min(bmp.width, bmp.height)
    const sx = (bmp.width - side) / 2
    const sy = (bmp.height - side) / 2
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bmp, sx, sy, side, side, 0, 0, size, size)
    bmp.close?.()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.78))
    return blob && blob.type === 'image/webp' ? blob : null
  } catch {
    return null
  }
}

/** Agrega la miniatura al formulario de subida si el archivo es una imagen. */
export async function appendThumbnail(fd: FormData, file: File): Promise<void> {
  if (!file.type.startsWith('image/')) return
  const thumb = await makeThumbnail(file)
  if (thumb) fd.append('thumb', thumb, 'thumb.webp')
}

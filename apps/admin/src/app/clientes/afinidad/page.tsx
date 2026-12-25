import { redirect } from 'next/navigation'

/** HU-141 · los segmentos por afinidad viven ahora en Clientes → Segmentos. */
export default function AfinidadPage() {
  redirect('/segmentos?tab=afinidad')
}

'use client'
/**
 * E25 · HU-509 · Etiquetas de precio con código de barras (Code 128 del SKU).
 * Se imprimen desde el navegador en hojas o impresora de etiquetas; la caja las
 * lee con el lector (el código es el SKU de la variante).
 */
import { useState } from 'react'
import { T, useTx } from '@merkiai/ui'
import { formatMoney } from '@merkiai/i18n'
import { code128Svg, expandLabels, isCode128Text, type LabelItem } from '@merkiai/database/pos'

interface Variant { variantId: number; name: string; variantLabel: string; sku: string | null; price: number }
const SIZES: Record<string, { w: number; h: number; label: string }> = {
  '50x25': { w: 50, h: 25, label: '50 × 25 mm' },
  '40x30': { w: 40, h: 30, label: '40 × 30 mm' },
  '60x40': { w: 60, h: 40, label: '60 × 40 mm' },
}
const input = 'mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm'
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

export default function PosLabels() {
  const tx = useTx()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Variant[]>([])
  const [picked, setPicked] = useState<Array<Variant & { copies: number }>>([])
  const [size, setSize] = useState('50x25')
  const [showPrice, setShowPrice] = useState(true)
  const [msg, setMsg] = useState('')
  const search = async () => {
    setMsg('')
    const r = await fetch(`/api/admin/pos/labels?${new URLSearchParams({ q })}`)
    const d = await r.json().catch(() => ({}))
    setResults(d.variants ?? [])
    if (!(d.variants ?? []).length) setMsg(tx('Sin resultados.'))
  }
  const add = (v: Variant) => setPicked((all) => (all.some((x) => x.variantId === v.variantId) ? all : [...all, { ...v, copies: 1 }]))
  const print = () => {
    const sz = SIZES[size]
    const { labels, missing } = expandLabels(picked.map((p) => ({ name: p.name, variantLabel: p.variantLabel, price: formatMoney(p.price), code: p.sku, copies: p.copies } as LabelItem)))
    if (missing.length) setMsg(tx('{n} productos sin SKU válido no se imprimieron.', { n: missing.length }))
    if (!labels.length) return
    const body = labels.map((l) => `<div class="l"><div class="n">${esc(l.name)}${l.variantLabel ? ` · ${esc(l.variantLabel)}` : ''}</div>${showPrice ? `<div class="p">${esc(l.price)}</div>` : ''}<div class="b">${code128Svg(l.code!)}</div><div class="c">${esc(l.code!)}</div></div>`).join('')
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(tx('Etiquetas'))}</title><style>
      @page { size: ${sz.w}mm ${sz.h}mm; margin: 0 }
      body { margin: 0; font-family: Arial, sans-serif }
      .l { width: ${sz.w}mm; height: ${sz.h}mm; box-sizing: border-box; padding: 1.5mm 2mm; display: flex; flex-direction: column; page-break-after: always; overflow: hidden }
      .n { font-size: 8pt; line-height: 1.1; max-height: 2.3em; overflow: hidden }
      .p { font-size: 11pt; font-weight: bold }
      .b { flex: 1; min-height: 6mm } .b svg { width: 100%; height: 100% }
      .c { font-size: 7pt; text-align: center; letter-spacing: .5px }
    </style></head><body>${body}</body></html>`
    const w = window.open('', '_blank', 'width=480,height=640')
    if (!w) { setMsg(tx('Permite las ventanas emergentes para imprimir.')); return }
    w.document.open(); w.document.write(html); w.document.close()
    w.focus(); setTimeout(() => w.print(), 300)
  }
  const total = picked.reduce((n, p) => n + p.copies, 0)
  return (
    <section className="space-y-4">
      <p className="text-sm text-gray-600"><T>Imprime etiquetas de precio con el código de barras del SKU. La caja las lee con el lector o la cámara.</T></p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block flex-1 text-xs font-medium text-gray-600"><T>Buscar producto o SKU</T>
          <input className={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void search() }} />
        </label>
        <button type="button" onClick={() => void search()} className="rounded-full border border-gray-300 px-4 py-2 text-sm"><T>Buscar</T></button>
      </div>
      {results.length > 0 && (
        <ul className="max-h-64 divide-y divide-gray-100 overflow-auto rounded-xl border border-gray-200 text-sm">
          {results.map((v) => (
            <li key={v.variantId} className="flex items-center justify-between gap-2 px-3 py-2">
              <span>{v.name}{v.variantLabel ? <span className="text-gray-500"> · {v.variantLabel}</span> : null} <span className="text-xs text-gray-400">{v.sku ?? tx('sin SKU')}</span></span>
              <button type="button" disabled={!v.sku || !isCode128Text(v.sku)} onClick={() => add(v)} className="rounded-full border border-gray-300 px-3 py-1 text-xs disabled:opacity-40"><T>Agregar</T></button>
            </li>
          ))}
        </ul>
      )}
      {picked.length > 0 && (
        <div className="space-y-3 rounded-xl border border-gray-200 p-4">
          <ul className="divide-y divide-gray-100 text-sm">
            {picked.map((p) => (
              <li key={p.variantId} className="flex items-center justify-between gap-2 py-1.5">
                <span>{p.name}{p.variantLabel ? ` · ${p.variantLabel}` : ''} <span className="text-xs text-gray-400">{p.sku}</span></span>
                <span className="flex items-center gap-2">
                  <label className="sr-only" htmlFor={`c${p.variantId}`}>{tx('Copias')}</label>
                  <input id={`c${p.variantId}`} type="number" min={1} max={500} value={p.copies} onChange={(e) => setPicked(picked.map((x) => (x.variantId === p.variantId ? { ...x, copies: Math.max(1, Math.min(500, Number(e.target.value) || 1)) } : x)))} className="w-20 rounded-lg border border-gray-200 px-2 py-1 text-sm" />
                  <button type="button" aria-label={tx('Quitar')} onClick={() => setPicked(picked.filter((x) => x.variantId !== p.variantId))} className="text-gray-400">✕</button>
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block text-xs font-medium text-gray-600"><T>Tamaño</T>
              <select className={input} value={size} onChange={(e) => setSize(e.target.value)}>{Object.entries(SIZES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
            </label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} /> <T>Mostrar precio</T></label>
            <button type="button" onClick={print} className="rounded-full bg-brand-primary px-5 py-2 text-sm text-white">{tx('Imprimir {n} etiquetas', { n: total })}</button>
          </div>
        </div>
      )}
      {msg && <p className="text-sm text-gray-600" role="status">{msg}</p>}
    </section>
  )
}

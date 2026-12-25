'use client'

/**
 * SiteSettings (HU-371) — "Ajustes de sitio" dentro del Constructor: lo editorial
 * de la tienda (nombre, descripción, logo, favicon, redes, toggles de footer/nav)
 * que antes vivía en *Configuración → General*. Persiste vía /api/admin/config.
 * Lo técnico (dominios, pagos, envíos, correos) permanece en Configuración.
 */
import { useState } from 'react'
import { Icon } from '@merkiai/ui'
import ImageUpload from '../ImageUpload'
import { T } from '@merkiai/ui'
import { useTx } from '@merkiai/ui'
import { SURFACE_VARIANTS } from '@merkiai/database/blocks'

export interface SiteConfig {
  store_name: string
  store_description: string | null
  logo_url: string | null
  favicon_url: string | null
  instagram_url: string | null; instagram_enabled: boolean
  facebook_url: string | null; facebook_enabled: boolean
  tiktok_url: string | null; tiktok_enabled: boolean
  footer_show_store: boolean; footer_show_blog: boolean; footer_show_legal: boolean
  nav_show_cart: boolean; nav_show_auth: boolean; nav_show_wishlist: boolean
  /** HU-122a · variantes de disposición elegidas por la tienda ({} = según la plantilla). */
  layout_variants?: Record<string, string>
  /** false si el plan no incluye «Disposición del sitio». */
  layout_variants_enabled?: boolean
}

export default function SiteSettings({ initial, onClose }: { initial: SiteConfig; onClose: () => void }) {
  const tx = useTx()
  const [cfg, setCfg] = useState<SiteConfig>(initial)
  const [msg, setMsg] = useState('')

  async function save(fields: Partial<SiteConfig>) {
    setCfg((c) => ({ ...c, ...fields }))
    const res = await fetch('/api/admin/config', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields),
    })
    setMsg(res.ok ? tx("Guardado ✓") : tx("No se pudo guardar"))
  }
  const toggle = (k: keyof SiteConfig) => (e: React.ChangeEvent<HTMLInputElement>) => save({ [k]: e.target.checked } as Partial<SiteConfig>)

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <div className="w-96 max-w-full h-full bg-white shadow-xl p-5 overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-display text-brand-primary text-lg"><T>Ajustes de sitio</T></h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700" aria-label={tx("Cerrar")}><Icon name="close" size={18} /></button>
        </div>
        {msg && <p className="text-xs text-indigo-600 mb-2">{msg}</p>}

        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1"><T>Nombre de la tienda</T></label>
            <input defaultValue={cfg.store_name} onBlur={(e) => e.target.value.trim() !== cfg.store_name && save({ store_name: e.target.value.trim() })}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1"><T>Descripción</T></label>
            <textarea defaultValue={cfg.store_description ?? ''} rows={2} onBlur={(e) => e.target.value !== (cfg.store_description ?? '') && save({ store_description: e.target.value || null })}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm resize-none" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1"><T>Logo</T></label>
              <ImageUpload value={cfg.logo_url ?? ''} onChange={(url) => save({ logo_url: url || null })} bucket="content" label="" sizeClass="h-20" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1"><T>Favicon</T></label>
              <ImageUpload value={cfg.favicon_url ?? ''} onChange={(url) => save({ favicon_url: url || null })} bucket="content" label="" sizeClass="h-20" />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2"><T>Redes sociales</T></p>
            {(['instagram', 'facebook', 'tiktok'] as const).map((net) => {
              const urlKey = `${net}_url` as keyof SiteConfig
              const enKey = `${net}_enabled` as keyof SiteConfig
              return (
                <div key={net} className="flex items-center gap-2 mb-2">
                  <input type="checkbox" checked={cfg[enKey] as boolean} onChange={toggle(enKey)} title={`Mostrar ${net}`} />
                  <input defaultValue={(cfg[urlKey] as string | null) ?? ''} placeholder={`URL de ${net}`}
                    onBlur={(e) => e.target.value !== ((cfg[urlKey] as string | null) ?? '') && save({ [urlKey]: e.target.value || null } as Partial<SiteConfig>)}
                    className="flex-1 rounded-lg border border-slate-300 px-2 py-1.5 text-sm" />
                </div>
              )
            })}
          </div>

          <div className="pt-3 border-t border-slate-100">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2"><T>Footer</T></p>
            <label className="flex items-center gap-2 text-sm text-slate-600 mb-1"><input type="checkbox" checked={cfg.footer_show_store} onChange={toggle('footer_show_store')} /> <T>Columna de tienda</T></label>
            <label className="flex items-center gap-2 text-sm text-slate-600 mb-1"><input type="checkbox" checked={cfg.footer_show_blog} onChange={toggle('footer_show_blog')} /> <T>Columna de blog</T></label>
            <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={cfg.footer_show_legal} onChange={toggle('footer_show_legal')} /> <T>Columna legal</T></label>
          </div>

          <div className="pt-3 border-t border-slate-100">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2"><T>Barra de navegación</T></p>
            <label className="flex items-center gap-2 text-sm text-slate-600 mb-1"><input type="checkbox" checked={cfg.nav_show_cart} onChange={toggle('nav_show_cart')} /> <T>Carrito</T></label>
            <label className="flex items-center gap-2 text-sm text-slate-600 mb-1"><input type="checkbox" checked={cfg.nav_show_auth} onChange={toggle('nav_show_auth')} /> <T>Cuenta / acceso</T></label>
            <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={cfg.nav_show_wishlist} onChange={toggle('nav_show_wishlist')} /> <T>Favoritos</T></label>
          </div>

          {cfg.layout_variants_enabled !== false && <div className="pt-3 border-t border-slate-100">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1"><T>Disposición</T></p>
            <p className="text-[11px] text-slate-400 mb-2"><T>Cómo se organiza cada parte del sitio. «Según la plantilla» usa la de la plantilla activa.</T></p>
            {Object.values(SURFACE_VARIANTS).map((sv) => (
              <label key={sv.surface} className="block text-xs text-slate-600 mb-2">{tx(sv.label)}
                <select value={cfg.layout_variants?.[sv.surface] ?? ''}
                  onChange={(e) => {
                    const next = { ...(cfg.layout_variants ?? {}) }
                    if (e.target.value) next[sv.surface] = e.target.value; else delete next[sv.surface]
                    void save({ layout_variants: next })
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
                  <option value="">{tx('Según la plantilla')}</option>
                  {sv.options.map((o) => <option key={o.value} value={o.value}>{tx(o.label)}</option>)}
                </select>
              </label>
            ))}
          </div>}

          <p className="text-[11px] text-slate-400 pt-2 border-t border-slate-100"><T>Dominios, pagos, envíos y correos siguen en Configuración.</T></p>
        </div>
      </div>
    </div>
  )
}

/**
 * HU-320 · Bloque de formulario (render del storefront). Lee la definición del
 * bloque (campos = ítems `form_field`) y delega la interacción al cliente.
 */
import type { PageSection, SectionItem } from '@merkiai/database'
import { formFieldsFromItems } from '@merkiai/database'
import FormBlock from './FormBlock'

export default function FormSection({ section, items }: { section: PageSection; items: SectionItem[] }) {
  const fields = formFieldsFromItems(items as unknown as Record<string, unknown>[])
  if (!fields.length) return null
  const settings = (section.settings ?? {}) as Record<string, unknown>
  return (
    <section className="py-20">
      <div className="max-w-2xl mx-auto px-6">
        {section.title && <h2 className="font-display text-brand-primary text-section text-center mb-3">{section.title}</h2>}
        {section.subtitle && <p className="font-brand text-brand-primary/60 text-center mb-10">{section.subtitle}</p>}
        <FormBlock
          sectionId={Number(section.id)}
          fields={fields}
          submitLabel={section.cta_label || null}
          consentText={typeof settings.consent_text === 'string' && settings.consent_text.trim() ? settings.consent_text : null}
          successMessage={typeof settings.success_message === 'string' && settings.success_message.trim() ? settings.success_message : null}
          formName={typeof settings.form_name === 'string' ? settings.form_name : null}
          marketingOptIn={settings.marketing_opt_in === true}
        />
      </div>
    </section>
  )
}

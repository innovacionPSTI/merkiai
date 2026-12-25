/**
 * blocks/schema.ts — Contrato único de bloques (HU-218 · paso 1).
 *
 * Fuente de verdad **declarativa** de qué es configurable en cada tipo de
 * sección (`page_sections.section_type`). Una sola definición por tipo que
 * alimenta las tres capas que hoy están sueltas:
 *   · render web  — el bloque lee de un `section` con esta forma;
 *   · editor admin — `<SectionEditor>` genera el formulario desde el schema;
 *   · validación   — zod se deriva de este mismo schema.
 *
 * Regla de consistencia (dónde vive cada campo):
 *   · `storage: 'column'`   → columna tipada de `page_sections`
 *                             (title/subtitle/body/image_url/cta_label/cta_url).
 *                             Base COMÚN que cualquier bloque puede reutilizar.
 *   · `storage: 'settings'` → dentro de `page_sections.settings` (JSONB).
 *                             Todo lo específico del tipo va aquí, DECLARADO.
 *   · `storage: 'metadata'` → dentro de `section_items.metadata` (JSONB),
 *                             solo para campos de ítems repetibles.
 *
 * Módulo puro (sin React): vive en @merkiai/database para que web y admin lo
 * compartan. La correspondencia `section_type → componente React` (registry de
 * presentación) vive en el storefront; aquí solo está el CONTRATO de datos.
 */

// ── Tipos ────────────────────────────────────────────────────────────────────

export type BlockFieldType =
  | 'text'
  | 'textarea'
  | 'richtext'
  | 'image'
  | 'url'
  | 'boolean'
  | 'number'
  | 'select'
  | 'icon'
  | 'color'

export interface BlockField {
  /** Etiqueta visible en el editor admin. */
  label: string
  type: BlockFieldType
  /** Dónde se persiste el valor. */
  storage: 'column' | 'settings' | 'metadata'
  /** Nombre real de la columna/clave cuando difiere del key del campo. */
  key?: string
  /** Opciones para `type: 'select'`. */
  options?: readonly { value: string; label: string }[]
  placeholder?: string
  /** Texto de ayuda bajo el campo. */
  help?: string
  /** Valor por defecto (fallback de render y del formulario). */
  default?: string | number | boolean
  required?: boolean
  /**
   * HU-463 · ¿Se traduce por idioma? Por defecto sí para `text`/`textarea`/
   * `richtext` y no para el resto (URLs, imágenes, colores…). `false` lo excluye.
   */
  translatable?: boolean
}

export interface BlockItemSchema {
  /** `section_items.item_type` que agrupa estos ítems. */
  itemType: string
  label: string
  labelPlural: string
  /** Campos de cada ítem (storage 'column' = columna de section_items). */
  fields: Record<string, BlockField>
}

export interface BlockDataSource {
  /** Datos dinámicos que el bloque consume del repositorio/contexto. */
  kind:
    | 'products.featured'
    | 'products.bestSellers'
    | 'products.categories'
    | 'blog.recent'
  /** Parámetros de la fuente editables (p. ej. cuántos ítems). */
  params?: Record<string, BlockField>
}

export interface BlockSchema {
  /** `page_sections.section_type`. */
  type: string
  label: string
  description: string
  category: 'content' | 'commerce' | 'engagement'
  /** Campos configurables (además de la base común de columnas). */
  fields: Record<string, BlockField>
  /** Ítems repetibles (hero slides, servicios, cards, faqs…). */
  items?: BlockItemSchema
  /** Fuente de datos dinámica (productos/blog); su copy sí se edita aquí. */
  source?: BlockDataSource
  /**
   * Función de sistema asociada: su CONFIG (llaves, suscriptores, envío) vive
   * FUERA del bloque, en su área de Funciones. El bloque solo lleva copy.
   */
  feature?: 'newsletter'
}

// ── Campos comunes reutilizables (columnas de page_sections) ─────────────────

const F = {
  title:    (label = 'Título'):    BlockField => ({ label, type: 'text',     storage: 'column' }),
  subtitle: (label = 'Subtítulo'): BlockField => ({ label, type: 'textarea', storage: 'column' }),
  body:     (label = 'Contenido'): BlockField => ({ label, type: 'richtext', storage: 'column' }),
  image:    (label = 'Imagen'):    BlockField => ({ label, type: 'image',    storage: 'column' }),
  ctaLabel: (label = 'Texto del botón'): BlockField => ({ label, type: 'text', storage: 'column', key: 'cta_label' }),
  ctaUrl:   (label = 'Enlace del botón'): BlockField => ({ label, type: 'url', storage: 'column', key: 'cta_url' }),
} as const

// ── Ítems reutilizables ──────────────────────────────────────────────────────

const SLIDE_ITEM: BlockItemSchema = {
  itemType: 'slide',
  label: 'Slide',
  labelPlural: 'Slides',
  fields: {
    title:            { label: 'Título',            type: 'text',  storage: 'column' },
    description:      { label: 'Texto',             type: 'textarea', storage: 'column' },
    image_url:        { label: 'Imagen (desktop)',  type: 'image', storage: 'column' },
    image_url_mobile: { label: 'Imagen (móvil)',    type: 'image', storage: 'column' },
    cta_text:         { label: 'Texto del botón',   type: 'text',  storage: 'column' },
    link_url:         { label: 'Enlace',            type: 'url',   storage: 'column' },
    bg_color:         { label: 'Color de fondo',    type: 'color', storage: 'metadata' },
  },
}

const SERVICE_ITEM: BlockItemSchema = {
  itemType: 'service',
  label: 'Servicio',
  labelPlural: 'Servicios',
  fields: {
    icon:        { label: 'Ícono',           type: 'icon',     storage: 'column' },
    title:       { label: 'Título',          type: 'text',     storage: 'column' },
    description: { label: 'Descripción',      type: 'textarea', storage: 'column' },
    cta_text:    { label: 'Texto del botón',  type: 'text',     storage: 'column' },
    link_url:    { label: 'Enlace',           type: 'url',      storage: 'column' },
    bg_color:    { label: 'Color de fondo',   type: 'color',    storage: 'metadata' },
  },
}

const CARD_ITEM: BlockItemSchema = {
  itemType: 'card',
  label: 'Tarjeta',
  labelPlural: 'Tarjetas',
  fields: {
    icon:        { label: 'Ícono',       type: 'icon',     storage: 'column' },
    title:       { label: 'Título',      type: 'text',     storage: 'column' },
    description: { label: 'Descripción', type: 'textarea', storage: 'column' },
    image_url:   { label: 'Imagen',      type: 'image',    storage: 'column' },
    link_url:    { label: 'Enlace',      type: 'url',      storage: 'column' },
  },
}

const FAQ_ITEM: BlockItemSchema = {
  itemType: 'faq',
  label: 'Pregunta',
  labelPlural: 'Preguntas',
  fields: {
    question: { label: 'Pregunta',  type: 'text',     storage: 'column' },
    answer:   { label: 'Respuesta', type: 'textarea', storage: 'column' },
  },
}

// HU-320 · campo de un bloque de formulario.
const FORM_FIELD_ITEM: BlockItemSchema = {
  itemType: 'form_field',
  label: 'Campo',
  labelPlural: 'Campos',
  fields: {
    title:       { label: 'Etiqueta', type: 'text', storage: 'column', required: true },
    description: { label: 'Ayuda (opcional)', type: 'textarea', storage: 'column' },
    field_type: {
      label: 'Tipo de campo', type: 'select', storage: 'metadata', default: 'text',
      options: [
        { value: 'text', label: 'Texto corto' }, { value: 'email', label: 'Correo' },
        { value: 'tel', label: 'Teléfono' }, { value: 'textarea', label: 'Texto largo' },
        { value: 'number', label: 'Número' }, { value: 'select', label: 'Lista de opciones' },
        { value: 'checkbox', label: 'Casilla (sí/no)' }, { value: 'date', label: 'Fecha' },
      ],
    },
    required:    { label: 'Obligatorio', type: 'boolean', storage: 'metadata', default: false },
    placeholder: { label: 'Texto de ejemplo', type: 'text', storage: 'metadata' },
    options:     { label: 'Opciones (una por línea, solo para lista)', type: 'textarea', storage: 'metadata' },
  },
}

// HU-252 · columna genérica para el bloque de Columnas/Grid.
const COLUMN_ITEM: BlockItemSchema = {
  itemType: 'column',
  label: 'Columna',
  labelPlural: 'Columnas',
  fields: {
    icon:        { label: 'Ícono',       type: 'icon',     storage: 'column' },
    image_url:   { label: 'Imagen',      type: 'image',    storage: 'column' },
    title:       { label: 'Título',      type: 'text',     storage: 'column' },
    description: { label: 'Texto',       type: 'textarea', storage: 'column' },
    cta_text:    { label: 'Texto del enlace', type: 'text', storage: 'column' },
    link_url:    { label: 'Enlace',      type: 'url',      storage: 'column' },
  },
}

// ── Registro de esquemas por tipo de sección ─────────────────────────────────
// Cubre los 13 `section_type` permitidos por el CHECK de page_sections.

export const blockSchemas: Record<string, BlockSchema> = {
  hero: {
    type: 'hero',
    label: 'Carrusel principal',
    description: 'Slides a pantalla completa en la cabecera de la página.',
    category: 'content',
    fields: {},
    items: SLIDE_ITEM,
  },

  featured_products: {
    type: 'featured_products',
    label: 'Productos destacados',
    description: 'Muestra los productos marcados como destacados.',
    category: 'commerce',
    fields: { title: F.title('Título de la sección') },
    source: {
      kind: 'products.featured',
      params: { limit: { label: 'Cantidad', type: 'number', storage: 'settings', default: 3 } },
    },
  },

  services: {
    type: 'services',
    label: 'Servicios',
    description: 'Fila de servicios o beneficios con ícono.',
    category: 'content',
    fields: {},
    items: SERVICE_ITEM,
  },

  best_sellers: {
    type: 'best_sellers',
    label: 'Más vendidos + categorías',
    description: 'Grid de productos más vendidos junto al listado de categorías.',
    category: 'commerce',
    fields: { title: { label: 'Título', type: 'text', storage: 'settings', default: 'Tienda' } },
    source: {
      kind: 'products.bestSellers',
      params: { limit: { label: 'Cantidad', type: 'number', storage: 'settings', default: 4 } },
    },
  },

  // HU-286 v2 · carrusel de productos reutilizable (cross-sell / recomendaciones).
  // Insertable en cualquier página; la fuente se elige por tienda. Base para bundles.
  product_carousel: {
    type: 'product_carousel',
    label: 'Carrusel de productos',
    description: 'Fila de productos elegidos por fuente: destacados, más vendidos, nuevos, una categoría o manuales.',
    category: 'commerce',
    fields: {
      title: { label: 'Título de la sección', type: 'text', storage: 'column' },
      source: {
        label: 'Fuente', type: 'select', storage: 'settings', default: 'featured',
        options: [
          { value: 'featured',     label: 'Destacados' },
          { value: 'best_selling', label: 'Más vendidos' },
          { value: 'newest',       label: 'Más nuevos' },
          { value: 'category',     label: 'De una categoría' },
          { value: 'manual',       label: 'Selección manual' },
        ],
      },
      category_slug: { label: 'Categoría (slug)', type: 'text', storage: 'settings', help: 'Solo si la fuente es "De una categoría". Ej: novedades' },
      product_slugs: { label: 'Productos (slugs)', type: 'textarea', storage: 'settings', help: 'Solo si la fuente es "Selección manual". Slugs separados por coma, en orden.' },
      limit: { label: 'Cantidad', type: 'number', storage: 'settings', default: 8 },
    },
  },

  // HU-355 · listado dinámico de registros de una COLECCIÓN (HU-353). Generaliza
  // `product_carousel` a cualquier tipo de contenido: noticias, eventos, cursos…
  // Insertable en cualquier página; estilos por tokens de tema.
  collection_list: {
    type: 'collection_list',
    label: 'Listado de colección',
    description: 'Lista registros de una colección (noticias, eventos, cursos…) con orden, filtro y límite. Enlaza a cada registro.',
    category: 'content',
    fields: {
      title: { label: 'Título de la sección', type: 'text', storage: 'column' },
      collection_key: { label: 'Colección (clave)', type: 'text', storage: 'settings', help: 'La clave de la colección a listar. Ej: noticias' },
      limit: { label: 'Cantidad', type: 'number', storage: 'settings', default: 6 },
      order_by: {
        label: 'Ordenar por', type: 'select', storage: 'settings', default: 'recent',
        options: [
          { value: 'recent', label: 'Más recientes' },
          { value: 'oldest', label: 'Más antiguos' },
          { value: 'title',  label: 'Título (A-Z)' },
          { value: 'manual', label: 'Orden manual' },
          { value: 'date_asc', label: 'Por fecha (más próxima primero)' },
          { value: 'date_desc', label: 'Por fecha (más reciente primero)' },
        ],
      },
      // HU-377 · agregadores por fecha (próximos eventos, últimas noticias).
      date_field: { label: 'Campo fecha (clave)', type: 'text', storage: 'settings', help: 'Opcional. Ej: fecha. Se usa para ordenar por fecha y para «Solo próximos».' },
      only_upcoming: { label: 'Solo próximos (fecha de hoy en adelante)', type: 'boolean', storage: 'settings', default: false },
      filter_field: { label: 'Filtrar por campo (clave)', type: 'text', storage: 'settings', help: 'Opcional. Clave de un campo del registro a filtrar.' },
      filter_value: { label: 'Valor del filtro', type: 'text', storage: 'settings', help: 'Opcional. Solo se muestran registros cuyo campo coincida.' },
      layout: {
        label: 'Presentación', type: 'select', storage: 'settings', default: 'grid',
        options: [{ value: 'grid', label: 'Rejilla' }, { value: 'list', label: 'Lista' }, { value: 'calendar', label: 'Calendario mensual (usa el campo fecha)' }],
      },
      // HU-340 · filtros visibles para el visitante (p. ej. tipo de documento, dependencia).
      facets: { label: 'Filtros para el visitante (claves)', type: 'text', storage: 'settings', help: 'Opcional. Hasta 4 claves de campos separadas por coma. Ej: tipo, dependencia, estado' },
      end_date_field: { label: 'Campo fecha de fin (clave)', type: 'text', storage: 'settings', help: 'Opcional, para el calendario. Ej: fecha_fin' },
    },
  },

  // HU-356 · referencia a un PARTIAL (página reutilizable editada una sola vez).
  partial_ref: {
    type: 'partial_ref',
    label: 'Bloque global (partial)',
    description: 'Inserta por referencia una página reutilizable (franja, CTA, pie, aviso). Se edita una vez y cambia en todas.',
    category: 'content',
    fields: {
      partial_key: { label: 'Clave del partial (página)', type: 'text', storage: 'settings', help: 'La clave de la página reutilizable a insertar.' },
    },
  },

  historia: {
    type: 'historia',
    label: 'Bloque de historia',
    description: 'Banner con imagen de fondo, título, subtítulo y botón.',
    category: 'content',
    fields: {
      title:    { label: 'Título',   type: 'text',     storage: 'settings', default: 'Vivir para Servir' },
      subtitle: { label: 'Subtítulo', type: 'textarea', storage: 'settings' },
      cta_text: { label: 'Texto del botón', type: 'text', storage: 'settings', default: 'Conoce nuestra historia →' },
      cta_url:  { label: 'Enlace del botón', type: 'url', storage: 'settings', default: '/nosotros' },
    },
  },

  blog_preview: {
    type: 'blog_preview',
    label: 'Avance del blog',
    description: 'Muestra los artículos más recientes del blog.',
    category: 'content',
    fields: { title: { label: 'Título', type: 'text', storage: 'settings', default: 'Notas destacadas' } },
    source: {
      kind: 'blog.recent',
      params: { limit: { label: 'Cantidad de artículos', type: 'number', storage: 'settings', default: 2 } },
    },
  },

  newsletter: {
    type: 'newsletter',
    label: 'Newsletter',
    description: 'Formulario de suscripción. La configuración de envío vive en Funciones › Emails.',
    category: 'engagement',
    feature: 'newsletter',
    fields: {
      title:     { label: 'Título',    type: 'text',     storage: 'settings' },
      subtitle:  { label: 'Subtítulo', type: 'textarea', storage: 'settings' },
      cta_label: { label: 'Texto del botón', type: 'text', storage: 'settings' },
    },
  },

  // ── Bloques genéricos de página (about/custom/services pages) ───────────────
  text: {
    type: 'text',
    label: 'Texto',
    description: 'Bloque de contenido de texto enriquecido.',
    category: 'content',
    fields: { title: F.title(), subtitle: F.subtitle(), body: F.body() },
  },

  cards: {
    type: 'cards',
    label: 'Tarjetas',
    description: 'Grid de tarjetas con ícono/imagen, título y descripción.',
    category: 'content',
    fields: { title: F.title('Título de la sección'), subtitle: F.subtitle() },
    items: CARD_ITEM,
  },

  faq: {
    type: 'faq',
    label: 'Preguntas frecuentes',
    description: 'Acordeón de preguntas y respuestas.',
    category: 'content',
    fields: { title: F.title('Título de la sección') },
    items: FAQ_ITEM,
  },

  cta: {
    type: 'cta',
    label: 'Llamado a la acción',
    description: 'Banner con título, texto y un botón.',
    category: 'engagement',
    fields: {
      title: F.title(),
      subtitle: F.subtitle(),
      cta_label: F.ctaLabel(),
      cta_url: F.ctaUrl(),
      image_url: F.image('Imagen de fondo'),
    },
  },

  testimonials: {
    type: 'testimonials',
    label: 'Testimonios',
    description: 'Opiniones de clientes.',
    category: 'engagement',
    fields: {
      title: F.title('Título de la sección'),
      filter_by_page: { label: 'Filtrar por página', type: 'boolean', storage: 'settings', default: false },
    },
    items: {
      itemType: 'testimonial',
      label: 'Testimonio',
      labelPlural: 'Testimonios',
      fields: {
        title:       { label: 'Nombre',   type: 'text',     storage: 'column' },
        description: { label: 'Opinión',  type: 'textarea', storage: 'column' },
        image_url:   { label: 'Foto',     type: 'image',    storage: 'column' },
        rating:      { label: 'Calificación (1-5)', type: 'number', storage: 'metadata', default: 5 },
        role:        { label: 'Rol/Cargo', type: 'text',    storage: 'metadata' },
      },
    },
  },

  // HU-320 · formulario configurable (contacto, cotización, inscripción, lead magnet).
  form: {
    type: 'form',
    label: 'Formulario',
    description: 'Formulario con campos configurables; los envíos llegan a Formularios en el panel y por correo.',
    category: 'engagement',
    fields: {
      title: F.title('Título del formulario'),
      subtitle: F.subtitle('Texto introductorio'),
      cta_label: { ...F.ctaLabel('Texto del botón de envío'), default: 'Enviar' },
      form_name: { label: 'Nombre interno del formulario', type: 'text', storage: 'settings', default: 'Contacto', translatable: false, help: 'Así lo verás en la bandeja de Formularios.' },
      success_message: { label: 'Mensaje al enviar', type: 'textarea', storage: 'settings', default: '¡Gracias! Recibimos tu mensaje y te contactaremos pronto.' },
      notify_email: { label: 'Avisar a este correo', type: 'text', storage: 'settings', translatable: false, help: 'Vacío = correo de la tienda.' },
      consent_text: { label: 'Texto de autorización de datos', type: 'textarea', storage: 'settings', default: 'Autorizo el tratamiento de mis datos personales según la Política de privacidad.' },
      // E22 · HU-332 · casilla opcional de novedades → contacto al email-marketing (Brevo).
      marketing_opt_in: { label: 'Ofrecer suscripción a novedades', type: 'boolean', storage: 'settings', default: false, help: 'Muestra una casilla opcional; quien la marque se envía a tu email-marketing (Configuración → Marketing).' },
    },
    items: FORM_FIELD_ITEM,
  },

  // ── Bloques genéricos de layout (HU-252) ───────────────────────────────────
  content_section: {
    type: 'content_section',
    label: 'Sección de contenido',
    description: 'Encabezado + texto + imagen + botón, con disposición configurable.',
    category: 'content',
    fields: {
      title:     F.title(),
      subtitle:  F.subtitle(),
      body:      F.body(),
      image_url: F.image(),
      cta_label: F.ctaLabel(),
      cta_url:   F.ctaUrl(),
      layout: {
        label: 'Disposición',
        type: 'select',
        storage: 'settings',
        default: 'image-right',
        options: [
          { value: 'image-right', label: 'Imagen a la derecha' },
          { value: 'image-left',  label: 'Imagen a la izquierda' },
          { value: 'image-top',   label: 'Imagen arriba' },
          { value: 'text-only',   label: 'Solo texto' },
        ],
      },
    },
  },

  columns: {
    type: 'columns',
    label: 'Columnas',
    description: 'Rejilla de columnas con ícono/imagen, título, texto y enlace.',
    category: 'content',
    fields: {
      title:    F.title('Título de la sección'),
      subtitle: F.subtitle(),
      columns: {
        label: 'Columnas por fila',
        type: 'select',
        storage: 'settings',
        default: '3',
        options: [
          { value: '2', label: '2 columnas' },
          { value: '3', label: '3 columnas' },
          { value: '4', label: '4 columnas' },
        ],
      },
      align: {
        label: 'Alineación',
        type: 'select',
        storage: 'settings',
        default: 'center',
        options: [
          { value: 'left',   label: 'Izquierda' },
          { value: 'center', label: 'Centro' },
        ],
      },
    },
    items: COLUMN_ITEM,
  },

  media_banner: {
    type: 'media_banner',
    label: 'Banner de medios',
    description: 'Imagen o video a pantalla completa con texto superpuesto y botón.',
    category: 'content',
    fields: {
      image_url: F.image('Imagen de fondo'),
      video_url: { label: 'Video de fondo (URL .mp4)', type: 'url', storage: 'settings' },
      title:     F.title(),
      subtitle:  F.subtitle(),
      cta_label: F.ctaLabel(),
      cta_url:   F.ctaUrl(),
      height: {
        label: 'Altura',
        type: 'select',
        storage: 'settings',
        default: 'medium',
        options: [
          { value: 'small',  label: 'Baja' },
          { value: 'medium', label: 'Media' },
          { value: 'large',  label: 'Alta' },
          { value: 'full',   label: 'Pantalla completa' },
        ],
      },
      overlay: {
        label: 'Oscurecer fondo (overlay)',
        type: 'boolean',
        storage: 'settings',
        default: true,
      },
    },
  },

  spacer: {
    type: 'spacer',
    label: 'Espaciador / Separador',
    description: 'Espacio en blanco con línea divisoria opcional.',
    category: 'content',
    fields: {
      size: {
        label: 'Tamaño',
        type: 'select',
        storage: 'settings',
        default: 'medium',
        options: [
          { value: 'small',  label: 'Pequeño' },
          { value: 'medium', label: 'Medio' },
          { value: 'large',  label: 'Grande' },
        ],
      },
      divider: {
        label: 'Mostrar línea divisoria',
        type: 'boolean',
        storage: 'settings',
        default: false,
      },
    },
  },

  whatsapp: {
    type: 'whatsapp',
    label: 'Botón de WhatsApp',
    description: 'CTA flotante o en sección hacia WhatsApp.',
    category: 'engagement',
    fields: {
      title: F.title(),
      subtitle: F.subtitle(),
      message_type: {
        label: 'Tipo de mensaje',
        type: 'select',
        storage: 'settings',
        default: 'general',
        options: [
          { value: 'ventas',   label: 'Ventas' },
          { value: 'soporte',  label: 'Soporte' },
          { value: 'general',  label: 'General' },
        ],
      },
    },
  },
}

// ── Templates ────────────────────────────────────────────────────────────────
// Un Template define el **layout** de la home (orden de tipos de bloque) y,
// opcionalmente, **defaults por bloque** que sobreescriben el default genérico
// del schema cuando la sección no trae valor. Agregar un template = nueva
// entrada aquí (+ variantes de componente en el registry del storefront). Base
// del selector del admin (HU-218.5) y de los templates por nicho (HU-220/221).

export interface Template {
  name: string
  label: string
  description?: string
  /** Orden de tipos de bloque que compone la home. */
  layout: readonly string[]
  /** Defaults por tipo de bloque: `{ [section_type]: { [campo]: valor } }`. */
  blockDefaults?: Record<string, Record<string, unknown>>
  /**
   * Variantes de disposición por superficie (HU-122a): `{ [surface]: variant }`.
   * p. ej. `{ product_grid: 'compact' }`. Lo no declarado cae al default de
   * `SURFACE_VARIANTS`. Es solo presentación; no cambia datos ni lógica.
   */
  variants?: Record<string, string>
}

export const templates: Record<string, Template> = {
  default: {
    name: 'default',
    label: 'Predeterminado',
    description: 'Diseño completo: héroe, destacados, servicios, más vendidos, historia, blog y newsletter.',
    layout: ['hero', 'featured_products', 'services', 'best_sellers', 'historia', 'blog_preview', 'newsletter'],
  },
  esencial: {
    name: 'esencial',
    label: 'Esencial',
    description: 'Portada mínima: héroe, productos destacados y newsletter. Ideal para lanzar rápido.',
    layout: ['hero', 'featured_products', 'newsletter'],
    blockDefaults: {
      featured_products: { title: 'Lo nuevo' },
    },
    variants: { product_grid: 'compact', product_detail: 'gallery-top', cart: 'compact' },
  },
}

// ── Variantes de disposición por superficie (HU-122a) ─────────────────────────
export interface SurfaceVariant {
  /** Clave de superficie, p. ej. 'product_grid'. */
  surface: string
  label: string
  options: { value: string; label: string }[]
  default: string
}

/**
 * Catálogo de superficies con variantes de disposición seleccionables por
 * plantilla. Añadir una superficie = registrarla aquí + que el componente la
 * resuelva con `getTemplateVariant`. Es la fuente del selector del admin.
 */
export const SURFACE_VARIANTS: Record<string, SurfaceVariant> = {
  product_grid: {
    surface: 'product_grid',
    label: 'Densidad de la grilla de tienda',
    options: [
      { value: 'comfortable', label: 'Cómoda (3 columnas)' },
      { value: 'compact', label: 'Compacta (4 columnas)' },
    ],
    default: 'comfortable',
  },
  // HU-122b
  product_detail: {
    surface: 'product_detail',
    label: 'Disposición de la página de producto',
    options: [
      { value: 'gallery-left', label: 'Galería a la izquierda' },
      { value: 'gallery-top', label: 'Galería arriba' },
    ],
    default: 'gallery-left',
  },
  // HU-122c
  cart: {
    surface: 'cart',
    label: 'Densidad del carrito',
    options: [
      { value: 'comfortable', label: 'Cómoda' },
      { value: 'compact', label: 'Compacta' },
    ],
    default: 'comfortable',
  },
  // HU-283 · galería de la página de producto (zoom/ampliación)
  product_gallery: {
    surface: 'product_gallery',
    label: 'Ampliación de la galería de producto',
    options: [
      { value: 'lightbox', label: 'Ampliar en ventana (lightbox)' },
      { value: 'inline-zoom', label: 'Zoom al pasar el cursor' },
      { value: 'off', label: 'Sin ampliación' },
    ],
    default: 'lightbox',
  },
  // HU-122a · barra de navegación
  navbar: {
    surface: 'navbar',
    label: 'Barra de navegación',
    options: [
      { value: 'classic', label: 'Clásica (logo a la izquierda, menú en línea)' },
      { value: 'centered', label: 'Centrada (logo al centro, menú debajo)' },
    ],
    default: 'classic',
  },
  // HU-284 · botón de compra de la página de producto
  product_cta: {
    surface: 'product_cta',
    label: 'Botón de compra en la página de producto',
    options: [
      { value: 'sticky-mobile', label: 'Barra fija en móvil' },
      { value: 'inline', label: 'Solo en línea' },
    ],
    default: 'sticky-mobile',
  },
}

const isVariant = (surface: string, v: unknown): v is string => typeof v === 'string' && !!SURFACE_VARIANTS[surface]?.options.some((o) => o.value === v)

/**
 * Variante de disposición resuelta para una superficie. Orden (HU-122a):
 * elección de la TIENDA (`overrides`, Ajustes de sitio) → la de la plantilla →
 * el default del catálogo. Valores desconocidos se ignoran.
 */
export function getTemplateVariant(template: string | undefined, surface: string, overrides?: Record<string, unknown> | null): string {
  const def = SURFACE_VARIANTS[surface]?.default ?? ''
  const own = overrides?.[surface]
  if (isVariant(surface, own)) return own
  const fromTemplate = template ? templates[template]?.variants?.[surface] : undefined
  return isVariant(surface, fromTemplate) ? fromTemplate : def
}

/** Limpia las variantes elegidas por la tienda (solo superficies y valores del catálogo). PURA. */
export function normalizeLayoutVariants(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) if (isVariant(k, v)) out[k] = v
  return out
}

/** Presets de layout por template (derivado de `templates`; compat). */
export const TEMPLATE_HOME_LAYOUTS: Record<string, readonly string[]> = Object.fromEntries(
  Object.entries(templates).map(([k, t]) => [k, t.layout]),
)

// ── Helpers ──────────────────────────────────────────────────────────────────

export function getBlockSchema(type: string): BlockSchema | undefined {
  return blockSchemas[type]
}

/** Forma mínima de una fila de `page_sections` para resolver campos. */
export interface SectionLike {
  title?: string | null
  subtitle?: string | null
  body?: string | null
  image_url?: string | null
  cta_label?: string | null
  cta_url?: string | null
  settings?: unknown
  [k: string]: unknown
}

/**
 * Resuelve los campos configurables de una sección **según el contrato** del
 * schema: cada campo se lee de su `storage` (columna o `settings`) y cae a su
 * `default`. Es la lectura ÚNICA que comparten render web y editor admin — así
 * un bloque nunca vuelve a leer `settings`/columnas de forma ad-hoc.
 */
export function resolveBlockFields(
  type: string,
  section?: SectionLike | null,
  template?: string,
): Record<string, unknown> {
  const schema = blockSchemas[type]
  if (!schema) return {}
  const settings = (section?.settings ?? {}) as Record<string, unknown>
  // Defaults del template (si hay) tienen prioridad sobre el default genérico
  // del schema, pero NUNCA sobre un valor real de la sección.
  const overrides = (template ? templates[template]?.blockDefaults?.[type] : undefined) ?? {}
  const out: Record<string, unknown> = {}
  for (const [key, f] of Object.entries(schema.fields)) {
    let v: unknown
    if (f.storage === 'column') v = section ? section[f.key ?? key] : undefined
    else if (f.storage === 'settings') v = settings[key]
    if (v === undefined || v === null || v === '') v = overrides[key] ?? f.default
    out[key] = v
  }
  return out
}

/** Orden de bloques de la home para un template (fallback a 'default'). */
export function getTemplateHomeLayout(template = 'default'): readonly string[] {
  return templates[template]?.layout ?? templates.default.layout
}

/** Templates disponibles (para el selector del admin). */
export function listTemplates(): Template[] {
  return Object.values(templates)
}

export function getTemplate(name = 'default'): Template {
  return templates[name] ?? templates.default
}

/** Tipos de sección disponibles para el constructor de páginas. */
export function listBlockTypes(): BlockSchema[] {
  return Object.values(blockSchemas)
}

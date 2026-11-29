-- =============================================================================
-- PLATAFORMA · E20 · HU-315 — Plan + preset "Servicios / Educación"
-- =============================================================================
-- · Plan `servicios`: enciende los módulos del vertical (membresías/cobros
--   recurrentes E20, trámites y certificados E21, marketing E22) + Constructor y
--   estructura de sitio. El PRECIO va en 0: el operador lo fija en la consola
--   (Planes) según el modelo comercial; no se inventa aquí.
-- · Preset `servicios-educacion`: home orientado a servicios/programas, páginas de
--   Programas y Contacto (con formulario de leads) y navegación a Membresías.
-- Idempotente (on conflict do nothing: no pisa ediciones hechas en la consola).
-- Aplicar en el proyecto Supabase de PLATAFORMA.
-- =============================================================================

insert into public.plans (key, name, price_cents, features, limits, data_isolation) values
  ('servicios', 'Servicios / Educación', 0,
   '{"ecommerce": true, "custom_domain": true, "page_builder": true, "site_blueprints": true,
     "membresias": true, "tramites": true, "certificados": true, "marketing": true,
     "pos": false, "ai": false, "dropshipping": false}',
   '{"products": 500, "users": 10, "orders_month": 20000, "max_paginas": 20}', 'shared')
on conflict (key) do nothing;

insert into public.presets (key, name, niche, description, theme, template, home_sections, sample_categories, sample_products, inventory_model, available_in_plans, blueprint)
values (
  'servicios-educacion',
  'Servicios y educación',
  'servicios',
  'Academias, institutos, consultoras y gimnasios: programas con matrícula en cuotas o membresía, formularios de contacto y trámites con certificados.',
  '{}'::jsonb,
  'default',
  '[
    {"section_type": "hero", "title": "Portada", "order_index": 0, "items": [
      {"item_type": "slide", "title": "Aprende con nosotros", "description": "Programas con inscripción en línea y pago en cuotas.", "cta_text": "Ver programas", "link_url": "/membresias", "order_index": 0}
    ]},
    {"section_type": "cards", "title": "Cómo funciona", "order_index": 1, "items": [
      {"item_type": "card", "title": "1. Elige tu programa", "description": "Compara planes, duración y valor de cada cuota.", "icon": "list", "order_index": 0},
      {"item_type": "card", "title": "2. Inscríbete en línea", "description": "Paga la primera cuota con tu medio de pago preferido.", "icon": "check", "order_index": 1},
      {"item_type": "card", "title": "3. Gestiona tu matrícula", "description": "Consulta tus pagos y próximas cuotas desde Mi cuenta.", "icon": "user", "order_index": 2}
    ]},
    {"section_type": "form", "title": "¿Tienes preguntas?", "subtitle": "Déjanos tus datos y te contactamos.", "cta_label": "Enviar", "order_index": 2,
     "settings": {"form_name": "Contacto", "marketing_opt_in": true},
     "items": [
      {"item_type": "form_field", "title": "Nombre", "order_index": 0, "metadata": {"field_type": "text", "required": true}},
      {"item_type": "form_field", "title": "Correo", "order_index": 1, "metadata": {"field_type": "email", "required": true}},
      {"item_type": "form_field", "title": "Teléfono", "order_index": 2, "metadata": {"field_type": "tel", "required": false}},
      {"item_type": "form_field", "title": "Programa de interés", "order_index": 3, "metadata": {"field_type": "text", "required": false}},
      {"item_type": "form_field", "title": "Mensaje", "order_index": 4, "metadata": {"field_type": "textarea", "required": false}}
    ]}
  ]'::jsonb,
  '[]'::jsonb,
  '[]'::jsonb,
  'single',
  '{servicios,enterprise}',
  '{
    "pages": [
      {"key": "programas", "label": "Programas", "slug": "programas", "order_index": 0, "sections": [
        {"section_type": "content_section", "title": "Nuestros programas", "body": "Describe aquí tu oferta. Cada programa se inscribe y paga en Membresías.", "cta_label": "Ver planes e inscribirme", "cta_url": "/membresias", "order_index": 0}
      ]},
      {"key": "contacto", "label": "Contacto", "slug": "contacto", "order_index": 1, "show_in_footer": true, "sections": [
        {"section_type": "form", "title": "Contáctanos", "cta_label": "Enviar", "order_index": 0, "settings": {"form_name": "Contacto"}, "items": [
          {"item_type": "form_field", "title": "Nombre", "order_index": 0, "metadata": {"field_type": "text", "required": true}},
          {"item_type": "form_field", "title": "Correo", "order_index": 1, "metadata": {"field_type": "email", "required": true}},
          {"item_type": "form_field", "title": "Mensaje", "order_index": 2, "metadata": {"field_type": "textarea", "required": true}}
        ]}
      ]}
    ],
    "nav": [
      {"label": "Programas", "page_key": "programas", "order_index": 0},
      {"label": "Inscripciones", "href": "/membresias", "order_index": 1},
      {"label": "Contacto", "page_key": "contacto", "order_index": 2}
    ]
  }'::jsonb
)
on conflict (key) do nothing;

-- Rollback:
--   delete from public.presets where key = 'servicios-educacion';
--   delete from public.plans where key = 'servicios' and not exists (select 1 from public.tenants where plan = 'servicios');

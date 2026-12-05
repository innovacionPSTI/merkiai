# ADR-012 · Sub-portales dentro de un sitio (HU-341)

> **Estado:** Borrador para revisión (dic-2026). **No implementar** hasta que el dueño decida las preguntas abiertas (§7).
> **Épica:** E23 · Portal institucional. **Relacionado:** navegación jerárquica con profundidad por plan (HU-367, `max_niveles_nav`), regiones de encabezado/pie (HU-372), estilo por página (HU-253/352), intranet por página (HU-343, `pages.access`), multi-dominio (HU-279), roles del panel (`apps/admin/src/lib/roles.ts`), Cloudflare for SaaS (ADR-008 §5).

---

## 1. Contexto

Clientes institucionales (universidades, gremios, alcaldías) necesitan **varios portales bajo un mismo sitio**: la facultad de Ingeniería, la de Salud, Bienestar, cada una con su menú, su encabezado y pie, su paleta derivada del portal principal y **editores que solo puedan tocar lo suyo**.

Hoy una tienda/sitio tiene:

- un único árbol de navegación (`nav_items`) con profundidad limitada por plan;
- una región de encabezado y una de pie (`region_header` / `region_footer`) compartidas por todo el sitio;
- estilo por página, pero no por grupo de páginas;
- roles del panel **globales** al tenant (`super_admin`, `admin`, `vendedor`, `gestor_tienda`), sin alcance por sección del sitio.

Falta el concepto de **sub-portal**: un ámbito que agrupa páginas y les da navegación, chrome, tema y permisos propios, heredando del portal raíz lo que no defina.

## 2. Qué es un sub-portal (propuesta)

| Atributo | Comportamiento |
|---|---|
| Identidad | `subportals` por tenant: `key`, `label`, `slug` (prefijo de ruta), `parent_key` opcional (un nivel por defecto) |
| Páginas | `pages.subportal_key` (nulo = portal raíz). Una página pertenece a un solo ámbito |
| Navegación | `nav_items.subportal_key`. El menú del sub-portal reemplaza al del raíz dentro de su ámbito; el raíz puede mostrar un enlace "volver al portal" |
| Encabezado/pie | Regiones propias opcionales (`region_header@<key>`); si no existen, se usan las del raíz |
| Tema | Sobrescrituras parciales (acento, logo, tipografía) sobre el tema del raíz, con la misma forma que `pages.style` |
| Permisos | Asignación `profile ↔ subportal` con rol de editor; el editor solo ve y edita páginas, navegación y medios de su ámbito |
| Contenido dinámico | Colecciones y listados pueden filtrarse por sub-portal (noticias de la facultad) |

## 3. Decisión principal pendiente: cómo se direcciona

### Opción A — Prefijo de ruta (`sitio.edu/ingenieria/...`) · **recomendada**

- Un solo host, un solo certificado, un solo dominio en Cloudflare.
- El middleware ya resuelve tenant por host; el sub-portal se resuelve por el **primer segmento** de la ruta, después del prefijo de idioma (`/en/ingenieria/...`, HU-462).
- SEO consolidado en un dominio (autoridad compartida); sitemap único con secciones.
- Costo: reservar los slugs de sub-portal frente a rutas existentes (`/shop`, `/blog`, `/buscar`, colecciones) y validar choques al crear.

### Opción B — Subdominio por sub-portal (`ingenieria.sitio.edu`)

- Más "independiente" para el usuario final y permite separar analítica por host.
- Cada subdominio es un hostname más en Cloudflare for SaaS (ADR-008): costo y gestión por dominio, verificación TXT y CNAME por cada uno.
- El resolver de tenant tendría que mapear varios hosts al mismo tenant **con** sub-portal: extiende la tabla de dominios (HU-279) con `subportal_key`.
- Sesión: cookies por host; el login del comprador/miembro no se comparte entre sub-portales salvo que se configure dominio de cookie padre.

### Opción C — Ambas (A por defecto, B opcional por sub-portal)

- Un sub-portal vive siempre en su prefijo; opcionalmente se le asigna un subdominio que **redirige o reescribe** al prefijo.
- Da la flexibilidad de B sin hacerla obligatoria; el costo es mantener dos caminos de resolución.

**Recomendación:** A ahora, con el modelo de datos preparado para C (columna `subportal_key` en la tabla de dominios, nula por defecto). B sola no se recomienda.

## 4. Herencia de tema y chrome

Orden de resolución, del más específico al más general:

```
página (pages.style) → sub-portal (subportals.style) → tema del sitio (plantilla)
región del sub-portal (si existe) → región del raíz
```

La regla es **sobrescritura parcial**: un sub-portal solo define lo que cambia (p. ej. color de acento y logo). Así un cambio de marca del raíz se propaga a todos los sub-portales que no lo sobrescriben.

## 5. Permisos por sub-portal

- Nuevo rol de panel `editor_subportal` (sin acceso global), más una tabla `subportal_editors (tenant_id, subportal_key, profile_id)`.
- **Capa de API:** las rutas del Constructor, navegación y medios validan que el recurso pertenezca a un sub-portal asignado al editor.
- **Capa de datos:** RLS adicional sobre `pages`, `page_sections`, `section_items` y `nav_items` para el rol de editor, con `subportal_key in (asignados)`. El claim del JWT del panel llevaría la lista de sub-portales (corta) o se resolvería con una función `security definer`.
- Los roles actuales (`admin`, `gestor_tienda`) siguen viendo todo.

## 6. Impacto por componente

| Componente | Cambio |
|---|---|
| Middleware / enrutamiento | Resolver sub-portal por prefijo (después de idioma); validar slugs reservados |
| StoreShell | Elegir regiones y tema del sub-portal |
| Constructor | Selector de ámbito (raíz / sub-portal); árbol del sitio filtrado por ámbito |
| Navegación | Menú por ámbito; profundidad sigue limitada por `max_niveles_nav` |
| Buscador del sitio (HU-342/377) | Filtro opcional por sub-portal |
| Sitemap y hreflang | Rutas con prefijo; sin cambio de dominio |
| Entitlements | `subportales` (feature) y `max_subportales` (limit) |
| Migraciones | `subportals`, `subportal_editors`, columnas `subportal_key`; todo nulo por defecto (cero regresión) |

## 7. Preguntas para el dueño

1. ¿Prefijo de ruta (A), subdominio (B) o ambos (C)?
2. ¿Un solo nivel de sub-portal o anidados (facultad → programa)? Recomendación: un nivel en la primera versión.
3. ¿Los editores de sub-portal pueden **publicar** o solo dejar en borrador para aprobación del admin?
4. ¿La analítica (E22) debe separarse por sub-portal desde el inicio?
5. ¿Qué planes lo incluyen y con qué límite de sub-portales?

## 8. Consecuencias

- **Positivas:** habilita el vertical institucional sin un tenant por facultad (evita duplicar catálogo, usuarios y facturación); reutiliza regiones, estilo por página, intranet y colecciones.
- **A vigilar:** choques de slug con rutas del sistema; complejidad del RLS por editor; la herencia de tema debe probarse visualmente (regresión de marca).
- **Estimación:** L–XL (3 a 5 iteraciones), en este orden: modelo de datos y enrutamiento → chrome y tema → navegación y Constructor por ámbito → permisos por editor → entitlements.

/**
 * Entrada PURA del contrato de bloques (sin crypto ni Supabase), apta para
 * componentes cliente. Importar desde `@merkiai/database/blocks` evita arrastrar
 * el barrel completo (que incluye utilidades server-only como preview.ts/node:crypto).
 */
export * from './schema'
export * from './section-style'
// HU-223 · contrato de salida de IA por bloque (puro; usable en el cliente).
export { blockOutputSpec } from '../providers/ai/blocks'
// HU-340 · vistas del listado de colección (facetas y calendario; puro).
export * from './collection-views'

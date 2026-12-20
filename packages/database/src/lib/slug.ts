/** Clave/slug ASCII en minúsculas, sin tildes, separada por guiones (máx. 60). Kernel (HU-195). PURA. */
export function slugifyKey(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 60)
}

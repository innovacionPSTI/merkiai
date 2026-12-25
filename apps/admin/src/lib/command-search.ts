/**
 * E29 · HU-530 · Coincidencia de comandos del buscador (Ctrl+K). PURA.
 * Ignora mayúsculas y tildes; prioriza las que empiezan por el término, luego
 * las que tienen una palabra que empieza por él, luego las que lo contienen
 * (en el nombre o en el grupo).
 */
export interface CommandEntry { id: string; label: string; group: string; href: string; kind: 'nav' | 'action' }

export const normalizeSearch = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

export function matchCommands(entries: CommandEntry[], raw: string, limit = 8): CommandEntry[] {
  const q = normalizeSearch(raw)
  if (!q) return entries.filter((e) => e.kind === 'action').slice(0, limit)
  const scored: Array<{ e: CommandEntry; s: number; i: number }> = []
  entries.forEach((e, i) => {
    const label = normalizeSearch(e.label)
    const hay = `${label} ${normalizeSearch(e.group)}`
    let s = -1
    if (label.startsWith(q)) s = 3
    else if (label.split(/\s+/).some((w) => w.startsWith(q))) s = 2
    else if (hay.includes(q)) s = 1
    if (s > 0) scored.push({ e, s, i })
  })
  return scored.sort((a, b) => b.s - a.s || a.i - b.i).slice(0, limit).map((x) => x.e)
}

/** ¿Es el atajo para abrir el buscador? (Ctrl+K o Cmd+K). */
export const isPaletteShortcut = (e: { key: string; ctrlKey: boolean; metaKey: boolean }) => (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'

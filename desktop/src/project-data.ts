import type { Prices, Usage } from './store'
export type Note = {
  id: string
  title: string
  source: string
  text: string
  at: number
  include: boolean
}
export type Ledger = { day: string; spent: number; unknown: number }
export type Project = {
  id: string
  name: string
  notes: Note[]
  summary: string
  actions: string
  limit: number
  localOnly: boolean
  ledger?: Ledger
  last?: string
}
export function createProject(id: string, name: string): Project {
  return { id, name, notes: [], summary: '', actions: '', limit: 0, localOnly: false }
}
export function today(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-')
}
export function ledger(p: Project, day = today()) {
  if (p.ledger?.day !== day) p.ledger = { day, spent: 0, unknown: 0 }
  return p.ledger
}
export function reserveCost(prices: Prices | undefined, input: number, output: number) {
  if (
    !prices ||
    ![input, output, prices.input, prices.cached, prices.output].every(
      (v) => Number.isFinite(v) && v >= 0,
    )
  )
    return null
  const amount = (input * Math.max(prices.input, prices.cached) + output * prices.output) / 1e6
  return Number.isFinite(amount) ? amount : null
}

export type Priority = 'cost' | 'speed' | 'cache'
export type ModelSample = Usage & { martRoute?: string }
export function rankModels(samples: ModelSample[], prices: Record<string, Prices>, priority: Priority) {
  const groups = new Map<string, ModelSample[]>()
  for (const row of samples) {
    if (!row.provider || !row.model) continue
    const key = JSON.stringify([row.provider, row.model, row.martRoute || ''])
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(row)
  }
  return Array.from(groups, ([key, rows]) => {
    const route = { provider: rows[0].provider!, model: rows[0].model!, martRoute: rows[0].martRoute }
    const eligible = rows.filter(
      (r) => !r.agent && r.prefix !== 'first' && r.prefix !== 'worker' && (r.input ?? 0) > 0,
    )
    const measured = eligible.filter(
      (r) =>
        Number.isSafeInteger(r.input) &&
        Number.isSafeInteger(r.cached) &&
        r.cached != null &&
        r.cached >= 0 &&
        r.cached <= r.input! &&
        r.cacheField !== 'inconsistent',
    )
    const input = measured.reduce((n, r) => n + r.input!, 0)
    const cache = input ? measured.reduce((n, r) => n + r.cached!, 0) / input : null
    const times = rows.filter((r) => r.ms > 0 && r.output != null && r.output > 0)
    const speed = times.length
      ? (times.reduce((n, r) => n + r.output!, 0) * 1000) / times.reduce((n, r) => n + r.ms, 0)
      : null
    const price = prices[route.provider + '/' + route.model]
    // Compare the same hypothetical workload across routes. With no reads
    // reported, display a conservative estimate at the uncached rate.
    const discount = (measured.length === eligible.length ? cache : null) ?? 0
    const cost = price
      ? (1000 * ((1 - discount) * price.input + discount * price.cached) + 250 * price.output) / 1e6
      : null
    return {
      ...route,
      key,
      speed,
      cost,
      cache,
      measured: measured.length,
      eligible: eligible.length,
      count: rows.length,
    }
  }).sort((a, b) => {
    const x = a[priority],
      y = b[priority]
    if (x == null || y == null) return Number(x == null) - Number(y == null)
    return (priority === 'cost' ? x - y : y - x) || b.count - a.count || a.key.localeCompare(b.key)
  })
}

// Lexical retrieval stays on this device. A match never becomes model context automatically.
export function retrieve(notes: Note[], query: string) {
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [])].slice(0, 16)
  return notes
    .map((note) => {
      const title = (note.title + ' ' + note.source).toLowerCase(),
        body = note.text.toLowerCase()
      let score = 0,
        start = Infinity
      for (const w of terms) {
        if (title.includes(w)) score += 3
        const index = body.indexOf(w)
        if (index >= 0) {
          score++
          start = Math.min(index, start)
        }
      }
      const at = Number.isFinite(start) ? Math.max(0, start - 120) : 0
      return {
        note,
        score,
        excerpt:
          (at ? '…' : '') + note.text.slice(at, at + 640) + (note.text.length > at + 640 ? '…' : ''),
      }
    })
    .filter((r) => !terms.length || r.score)
    .sort((a, b) => b.score - a.score || b.note.at - a.note.at)
}

export function report(p: Project) {
  const sources = p.notes.filter((n) => n.include)
  const literal = (value: string) =>
    value.replace(/([\\\x60*_{}[\]()<>#!|~])/g, '\\$1').replace(/\r\n?|\n/g, '\n> ')
  const lines = [
    '# ' + literal(p.name) + ' — Research report',
    '',
    '## Summary',
    '',
    '> ' + literal(p.summary.trim() || 'No summary supplied.'),
    '',
    '## Evidence',
    '',
  ]
  sources.forEach((note, i) =>
    lines.push('### ' + literal(note.title) + ' [' + (i + 1) + ']', '', '> ' + literal(note.text), ''),
  )
  if (!sources.length) lines.push('No evidence selected.', '')
  lines.push(
    '## Recommended actions',
    '',
    '> ' + literal(p.actions.trim() || 'No actions recorded.'),
    '',
    '## References',
    '',
  )
  sources.forEach((n, i) =>
    lines.push(
      '- [' +
        (i + 1) +
        '] ' +
        literal(n.source || n.title) +
        ' · ' +
        new Date(n.at).toISOString().slice(0, 10),
    ),
  )
  if (!sources.length) lines.push('No references.')
  return lines.join('\n')
}

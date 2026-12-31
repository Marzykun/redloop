import type { Usage } from './store'

// Older saved sessions can contain unvalidated gateway values. Use the same
// checks for the rate, the status label, and the cost estimate.
function conflict(row: Usage) {
  return (
    row.cacheField === 'inconsistent' ||
    (row.input != null && (!Number.isSafeInteger(row.input) || row.input < 0)) ||
    (row.cached != null &&
      (!Number.isSafeInteger(row.cached) ||
        row.cached < 0 ||
        (row.input != null && row.cached > row.input)))
  )
}

export function cacheRead(row: Usage) {
  return conflict(row) ? null : row.cached
}

export function parentFollowups(rows: Usage[]) {
  return rows
    .filter((row) => !row.agent && row.prefix !== 'worker')
    .filter((row, index) => (row.prefix ? row.prefix !== 'first' : index > 0))
}

export function aggregate(list: Usage[]) {
  function sum(key: 'input' | 'cached' | 'output' | 'reasoning') {
    if (!list.length || list.some((row) => row[key] == null)) return null
    return list.reduce((total, row) => total + row[key]!, 0)
  }
  const input = sum('input')
  const cached = list.some(conflict) ? null : sum('cached')
  const output = sum('output')
  const time = list.reduce((acc, row) => acc + row.ms, 0)
  return {
    input,
    cached,
    output,
    total: input != null && output != null ? input + output : null,
    tps: output != null && time > 0 ? (output * 1000) / time : null,
    first: list.find((r) => !r.agent && r.firstMs != null)?.firstMs ?? null,
    reasoning: sum('reasoning'),
    percent: input && cached != null ? (cached / input) * 100 : null,
    missing: list.filter((row) => row.input == null || cacheRead(row) == null).length,
    time,
  }
}

// Keep unknown costs distinct from zero. Captured prices take precedence so
// changing a model's rate doesn't rewrite a previously metered request.
export function estimate(list: Usage[], rates: Record<string, import('./store').Prices>) {
  if (!list.length) return null
  let total = 0
  let discount = 0
  for (const row of list) {
    const price =
      row.prices ?? (row.provider && row.model ? rates[row.provider + '/' + row.model] : undefined)
    if (
      !price ||
      conflict(row) ||
      row.input == null ||
      row.output == null ||
      (row.cached == null && price.cached !== price.input && row.input !== 0)
    )
      return null
    const cached = row.cached ?? 0
    if (
      cached > row.input ||
      [row.input, row.output, cached, price.input, price.cached, price.output].some(
        (v) => v < 0 || !Number.isFinite(v),
      )
    )
      return null
    total +=
      ((row.input - cached) * price.input + cached * price.cached + row.output * price.output) / 1e6
    discount += (cached * (price.input - price.cached)) / 1e6
  }
  return { total, discount }
}

export function dollars(value: number) {
  if (value === 0) return '$0.00'
  if (value < 0.00001) return '<$0.00001'
  return '$' + value.toFixed(value >= 1 ? 2 : value >= 0.01 ? 4 : 5)
}

export function cacheSummary(list: Usage[]) {
  let hits = 0,
    misses = 0,
    unknown = 0,
    read = 0,
    conflicts = 0
  for (const r of list) {
    if (conflict(r)) {
      conflicts++
      unknown++
    } else if (r.cached == null) unknown++
    else if (r.cached === 0) misses++
    else {
      hits++
      read += r.cached
    }
  }
  const label = [
    hits ? hits + (hits === 1 ? ' hit' : ' hits') : '',
    misses ? misses + (misses === 1 ? ' miss' : ' misses') : '',
    unknown ? unknown + ' unknown' : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return { hits, misses, unknown, conflicts, read, label }
}

export function prefixLabel(row: Usage) {
  if (row.agent || row.prefix === 'worker') return 'Standalone subagent'
  if (row.prefix === 'continued') return 'Prior messages preserved'
  if (row.prefix === 'restored') return 'Restored from saved chat'
  if (row.prefix === 'first') return 'First request'
  return ''
}

export function cacheCounter(row: Usage) {
  if (conflict(row)) return 'Conflicting token counts'
  if (row.cached == null) return 'No read count reported'
  return row.cacheField ? 'usage.' + row.cacheField : 'Saved provider count'
}

// Never infer a read from length, reuse of local text, or latency.
export function cacheExplanation(rows: Usage[], followups: Usage[], pinnedRoute?: string) {
  const summary = cacheSummary(rows)
  const workers = rows.filter((r) => r.agent || r.prefix === 'worker').length
  const continued = followups.filter((r) => r.prefix === 'continued').length
  const restore = rows.some((r) => r.prefix === 'restored')
  const mart = rows.some((r) => r.provider === 'martllm')
  if (summary.conflicts)
    return 'Some provider counters disagree or exceed the input. Those requests are marked unknown.'
  if (summary.unknown)
    return 'Missing read counts are unknown. The hit count includes only confirmed reads. The overall rate needs complete usage.'
  if (pinnedRoute && mart && summary.misses && followups.length)
    return (
      'Parent requests use the ' +
      pinnedRoute +
      ' route. A single upstream can still use different servers or evict cached input.'
    )
  if (summary.hits) {
    if (mart && summary.misses && rows.every((r) => r.provider === 'martllm'))
      return 'MartLLM can route each request separately. Reusing the same messages may still give a mix of hits and misses.'
    return 'A hit means the provider reused some input. The rate measures the share of input tokens reused across these requests.'
  }
  if (!followups.length && workers)
    return 'Subagents receive only their assigned task. For related questions, choose one model and continue in the same tab so it receives the earlier messages.'
  if (!followups.length)
    return 'No follow-up yet. Keep using the same tab and model to give the provider a repeated beginning to reuse.'
  if (mart && rows.every((r) => r.provider === 'martllm'))
    return 'MartLLM reported no reads. Automatic routing can switch providers between requests. To try one upstream, open a new MartLLM tab and press F2 before sending.'
  if (restore)
    return 'The app rebuilt this conversation from visible history. Private reasoning and raw tool calls are omitted, so some of the earlier prompt can differ.'
  if (continued)
    return 'Redloop preserved the earlier messages. The provider reported no reuse. Short prefixes, cache write delays, eviction or routing changes can cause this.'
  return 'The provider reported no reuse. Cache size requirements and retention vary. Keep the same model and reuse a meaningful brief on related work.'
}

import type { Usage } from './store'

export function aggregate(list: Usage[]) {
  function sum(key: 'input' | 'cached' | 'output' | 'reasoning') {
    if (!list.length || list.some((row) => row[key] == null)) return null
    return list.reduce((total, row) => total + row[key]!, 0)
  }
  const input = sum('input')
  const cached = sum('cached')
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
    missing: list.filter((row) => row.input == null || row.cached == null).length,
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

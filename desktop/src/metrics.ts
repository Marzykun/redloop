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

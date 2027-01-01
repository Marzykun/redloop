import { draw, post, profile, settings, ui, permitted } from './store'

export type Model = {
  id: string
  name?: string | null
  tools?: boolean | null
  context?: number | null
  implicitCache?: boolean | null
}
export type Route = { provider: string; model: string }
export type Catalog = { models: Model[]; at: number }
export const loading = new Set<string>()
export const errors = new Map<string, string>()
export const same = (a: Route, b: Route) => a.provider === b.provider && a.model === b.model
export const isFavorite = (r: Route) => settings.favorites.some((x) => same(x, r))
export function favorite(r: Route) {
  const key = { provider: r.provider, model: r.model }
  settings.favorites = isFavorite(key)
    ? settings.favorites.filter((a) => !same(key, a))
    : [...settings.favorites, key]
  draw(true)
}
export function models(id: string): Model[] {
  const p = profile(id)
  if (!p) return []
  const cached = settings.catalogs[id]
  const defaults = [p.model, settings.overrides[id]].filter(Boolean)
  const base: Model[] = cached?.models ?? [...new Set(defaults)].map((id) => ({ id }))
  const extra = [...new Set([...(p.custom ? defaults : []), ...(settings.custom[id] || [])])]
  if (!extra.length) return base
  return [...base, ...extra.filter((model) => !base.some((m) => m.id === model)).map((id) => ({ id }))]
}
export function enabled(id: string): Model[] {
  const skip = new Set(settings.hidden[id] ?? [])
  return models(id).filter((m) => !skip.has(m.id))
}
export function available(r: Route) {
  return (
    permitted(r.provider) &&
    !!profile(r.provider)?.configured &&
    enabled(r.provider).some((m) => m.id === r.model)
  )
}
export function supportsTools(r: Route) {
  return models(r.provider).find((m) => m.id === r.model)?.tools !== false
}
export function effective(id: string) {
  const choices = enabled(id)
  return (
    [settings.overrides[id], profile(id)?.model].find((value) => choices.some((m) => m.id === value)) ||
    choices[0]?.id ||
    ''
  )
}
export function setVisible(id: string, values: string[], on: boolean) {
  const hidden = new Set(settings.hidden[id] ?? [])
  for (const item of values) {
    if (on) hidden.delete(item)
    else hidden.add(item)
  }
  settings.hidden[id] = [...hidden]
  draw(true)
}
export function loadModels(id: string, force = false) {
  if (!permitted(id) || !profile(id)?.configured || loading.has(id) || ui.check) return
  const cache = settings.catalogs[id]
  if (!force && cache && Date.now() - cache.at < 6 * 60 * 60 * 1000) return
  errors.delete(id)
  loading.add(id)
  post('catalog', { id })
  draw()
}
export function loadAll(force = false) {
  for (const p of ui.profiles) loadModels(p.id, force)
}
export function acceptCatalog(id: string, rows?: Model[], error?: string) {
  loading.delete(id)
  if (!profile(id)) return
  if (!rows?.length || error) {
    errors.set(id, error || 'Empty model list.')
    draw()
    return
  }
  errors.delete(id)
  settings.catalogs[id] = { models: rows, at: Date.now() }
  draw(true)
}
export function matches(r: Route, query: string, meta?: Model) {
  const tokens = query
    .toLowerCase()
    .split(/[\s/]+/)
    .filter(Boolean)
  const haystack = (
    (profile(r.provider)?.name || r.provider) +
    ' ' +
    r.model +
    ' ' +
    (meta?.name || '')
  ).toLowerCase()
  return tokens.every((token) => haystack.includes(token))
}
export function routes(query = ''): Route[] {
  return ui.profiles
    .filter((p) => p.configured && permitted(p.id))
    .flatMap((p) =>
      enabled(p.id).flatMap((m) => {
        const row = { provider: p.id, model: m.id }
        return matches(row, query, m) ? [row] : []
      }),
    )
}
export function displayRoute(r: Route) {
  return r.model + ' (' + (profile(r.provider)?.name || r.provider) + ')'
}
export function routeId(name: string) {
  return ui.profiles.find((p) => p.name.toLowerCase() === name.toLowerCase())?.id ?? name.toLowerCase()
}
export function exactMention(text: string): { target: Route; task: string } | null {
  const match = text.match(/^@([a-zA-Z0-9_-]+)\/(\S+)\s+([\s\S]+)$/)
  if (!match) return null
  const target = { provider: routeId(match[1]), model: match[2] }
  return { target, task: match[3].trim() }
}

import { useState } from 'preact/hooks'
import { ArrowRight, Plus, Cpu } from 'lucide-preact'
import { available, enabled, type Route } from './catalog'
import { Options } from './common'
import { dollars } from './metrics'
import { rankModels, type Priority } from './project-data'
import {
  draw,
  editProvider,
  finished,
  localProvider,
  modal,
  newSession,
  priceKey,
  profile,
  project,
  projectProbes,
  rateFor,
  running,
  show,
  sortedTabs,
  ui,
  type Usage,
  type Prices,
} from './store'

const presets = [
  { name: 'Ollama', base: 'http://127.0.0.1:11434/v1' },
  { name: 'LMStudio', base: 'http://127.0.0.1:1234/v1' },
  { name: 'llamacpp', base: 'http://127.0.0.1:8080/v1' },
]
function samples() {
  const rates: Record<string, Prices> = {}
  const rows: import('./project-data').ModelSample[] = []
  function record(r: Route & { martRoute?: string }, list: Usage[]) {
    let first = true
    for (const u of list) {
      if (u.agent || u.correct === false) continue
      const route = { provider: u.provider ?? r.provider, model: u.model ?? r.model }
      const prefix = u.prefix ?? (first ? 'first' : 'continued')
      first = false
      if (!available(route)) continue
      const rate = rateFor(route.provider, route.model)
      if (rate) rates[priceKey(route)] = rate
      rows.push({
        ...u,
        ...route,
        prefix,
        martRoute: route.provider === 'martllm' ? r.martRoute : undefined,
      })
    }
  }
  for (const s of sortedTabs())
    if (!s.private)
      record(
        s,
        s.turns.filter(finished).flatMap((t) => t.usage),
      )
  for (const p of projectProbes()) if (!p.error && !p.cancelled && !p.phase) record(p, p.usage)
  return { rows, rates }
}
function start(r: Route & { martRoute?: string }) {
  if (!available(r)) return
  const s = newSession(r.provider)
  s.model = r.model
  s.martRoute = r.martRoute
  draw(true)
}
export function ModelRoutes() {
  const [priority, setPriority] = useState<Priority>('cost')
  const { rows, rates } = samples()
  const ranked = rankModels(rows, rates, priority)
  const local = ui.profiles.filter((p) => localProvider(p.id) && p.configured)
  const metric = (value: number | null) =>
    value == null
      ? '—'
      : priority === 'cost'
        ? dollars(value)
        : priority === 'cache'
          ? (100 * value).toFixed(1) + '%'
          : value.toFixed(1) + ' tok/s'
  const max = Math.max(0, ...ranked.map((r) => r[priority] ?? 0))
  const offline = (
    <div class="project-panel">
      <div class="line-row">
        <Cpu />
        <strong class="grow">Local inference</strong>
        <span class="tag">{project().localOnly ? 'Local only' : 'Optional'}</span>
      </div>
      <p>
        Start your local server, choose its preset and enter the installed model ID. For another port,
        choose Custom. A server can forward prompts elsewhere, so check its configuration.
      </p>
      <div class="line-row wrap">
        {presets.map((p) => (
          <button
            class="btn"
            key={p.name}
            disabled={running()}
            onClick={() => editProvider('add', undefined, p)}
          >
            <Plus />
            {p.name === 'LMStudio' ? 'LM Studio' : p.name === 'llamacpp' ? 'llama.cpp' : p.name}
          </button>
        ))}
        <button class="quiet" disabled={running()} onClick={() => editProvider('add')}>
          Custom
        </button>
      </div>
      {local.map((p) => (
        <div key={p.id} class="line-row wrap">
          <strong>{p.name}</strong>
          <span class="clip muted small grow">{p.base}</span>
          {enabled(p.id)
            .slice(0, 5)
            .map((m) => (
              <button key={m.id} class="btn clip" onClick={() => start({ provider: p.id, model: m.id })}>
                {m.id}
                <ArrowRight />
              </button>
            ))}
        </div>
      ))}
    </div>
  )
  return (
    <>
      {project().localOnly && offline}
      <div class="line-row wrap">
        <h2 class="grow">Model recommendations</h2>
        <Options
          label="Rank models by"
          value={priority}
          options={[
            ['cost', 'Lowest cost'],
            ['cache', 'Most cache reuse'],
            ['speed', 'Fastest response'],
          ]}
          onChange={(v) => setPriority(v as Priority)}
        />
      </div>
      <p class="intro">
        Based on regular chats and successful tests in this project. Starting a new chat keeps existing
        conversations on their current model.
      </p>
      {!ranked.length && (
        <div class="project-panel">
          <strong>No measurements yet</strong>
          <p>Complete a regular conversation or run a cache test with an enabled model.</p>
          <button class="inline" onClick={() => show('cache')}>
            Cache usage <ArrowRight />
          </button>
        </div>
      )}
      {ranked.map((r, i) => {
        const best = !i && r[priority] != null
        return (
          <div class={'project-panel model-route' + (best ? ' recommended' : '')} key={r.key}>
            <div class="line-row wrap">
              <strong class="grow">
                {r.model} <span class="muted">({profile(r.provider).name})</span>
                {r.martRoute && <span class="tag"> · Pinned to {r.martRoute}</span>}
              </strong>
              <strong class="mono">{metric(r[priority])}</strong>
            </div>
            {r[priority] != null && (
              <div class="meter-line">
                <i style={{ width: (max ? r[priority]! / max : 0) * 100 + '%' }} />
              </div>
            )}
            <div class="line-row wrap">
              <small class="grow">
                {r.count} {r.count === 1 ? 'request' : 'requests'} · {r.measured}/{r.eligible} follow-ups
                with cache counts
              </small>
              <button
                class="quiet"
                onClick={() => modal({ kind: 'prices', route: { provider: r.provider, model: r.model } })}
              >
                Set rates
              </button>
              <button class={best ? 'btn primary' : 'btn'} onClick={() => start(r)}>
                {best ? 'Use recommendation' : 'Start chat'}
                <ArrowRight />
              </button>
            </div>
          </div>
        )
      })}
      <p class="intro">
        {priority === 'cost'
          ? 'Estimate for 1,000 input and 250 output tokens at current rates. Uses uncached input if any follow-up lacks cache counts. Keyless local endpoints default to zero API cost.'
          : priority === 'cache'
            ? 'Cached tokens divided by input tokens on measured follow-ups. Missing counts are excluded. A dash means no measurements.'
            : 'Output tokens divided by total request time, including the wait for the first token.'}{' '}
        Results can vary with prompt length and upstream routing.
      </p>
      {!project().localOnly && offline}
    </>
  )
}

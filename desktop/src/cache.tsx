import { useState } from 'preact/hooks'
import { ArrowRight, ChartNoAxesColumn, Database, FlaskConical, Trash2 } from 'lucide-preact'
import {
  active,
  cancel,
  copy,
  currentProbe,
  projectProbes,
  draw,
  modal,
  modelFor,
  profile,
  selectUsage,
  sortedTabs,
  ui,
  type Usage,
  type Probe,
} from './store'
import { duration, num, Options, percent, wordCount } from './common'
import {
  aggregate,
  cacheCounter,
  cacheExplanation,
  cacheRead,
  cacheSummary,
  parentFollowups,
  prefixLabel,
} from './metrics'
import { available } from './catalog'
import { permitted } from './store'
import { CacheNote, speed } from './usage'

function UsageReport({
  list,
  probe,
  followups,
  martRoute,
}: {
  list: Usage[]
  probe?: Probe
  followups?: Usage[]
  martRoute?: string
}) {
  const total = aggregate(list)
  const later = followups ?? list.slice(1)
  const warm = aggregate(later)
  const cache = cacheSummary(list)
  const laterCache = cacheSummary(later)
  const [limit, setLimit] = useState(100)
  if (!list.length)
    return (
      <div class="no-data">
        <ChartNoAxesColumn />
        <div>
          <strong>No usage reported yet</strong>
          <p>
            {probe
              ? 'Only completed responses with usage can contribute to a cache rate.'
              : 'Send a message in a session or open a saved test below.'}
          </p>
        </div>
      </div>
    )
  return (
    <>
      <div class="metrics">
        <div>
          <span>Input tokens</span>
          <strong>{num(total.input)}</strong>
        </div>
        <div>
          <span>Cached input</span>
          <strong>{num(total.cached)}</strong>
        </div>
        <div>
          <span>Cache hit rate</span>
          <strong>{percent(total.percent)}</strong>
        </div>
        <div>
          <span>{followups ? 'Follow-ups' : 'After first request'}</span>
          <strong>{percent(warm.percent)}</strong>
        </div>
      </div>
      <CacheNote list={list} />
      <section class={'cache-insight' + (cache.hits ? ' reads' : '')} aria-label="Cache diagnosis">
        <div>
          <strong>{cache.label}</strong>
          {later.length > 0 && (
            <span>
              {laterCache.hits} of {later.length} follow-ups with confirmed reads
            </span>
          )}
          {cache.read > 0 && total.cached == null && (
            <span>{num(cache.read)} confirmed cached tokens</span>
          )}
        </div>
        <p>{cacheExplanation(list, later, martRoute)}</p>
      </section>
      <div class="line-row section-top">
        <h2>Requests</h2>
        <span class="muted grow">{num(list.length)}</span>
        <button class="quiet" onClick={() => copy(JSON.stringify(list, null, 2))}>
          Copy usage
        </button>
      </div>
      <div class="table-wrap">
        <table class="usage-table">
          <thead>
            <tr>
              <th>#</th>
              {!probe && <th class="usage-source">Provider</th>}
              <th>Input</th>
              <th>Cached</th>
              <th>Hit rate</th>
              <th>Output</th>
              <th>Tok/s</th>
              <th>Time</th>
              {probe && <th>Reply</th>}
            </tr>
          </thead>
          <tbody>
            {list.slice(-limit).map((u, i) => {
              const pct = aggregate([u]).percent
              return (
                <tr key={i}>
                  <td>{Math.max(0, list.length - limit) + i + 1}</td>
                  {!probe && (
                    <td class="usage-source" title={u.model || ''}>
                      {profile(u.provider || '')?.name || '—'}
                      {u.agent && <small> · agent</small>}
                    </td>
                  )}
                  <td>{num(u.input)}</td>
                  <td title={cacheCounter(u)}>{num(cacheRead(u))}</td>
                  <td>
                    <span
                      class="bar-cell"
                      title={[prefixLabel(u), cacheCounter(u)].filter(Boolean).join(' · ')}
                    >
                      <span class="bar">
                        <i style={{ width: (pct ?? 0) + '%' }} />
                      </span>
                      {percent(pct)}
                    </span>
                  </td>
                  <td>{num(u.output)}</td>
                  <td>{speed(aggregate([u]).tps).replace(' tok/s', '')}</td>
                  <td>{duration(u.ms)}</td>
                  {probe && (
                    <td>
                      {u.correct == null ? '—' : u.correct ? <span class="good">Match</span> : 'Other'}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {list.length > limit && (
        <button class="inline" onClick={() => setLimit(limit + 100)}>
          Show earlier requests
        </button>
      )}
      <p class="small muted usage-hint">
        {total.missing > 0
          ? wordCount(total.missing, 'request') + ' with missing cache or input counts. '
          : ''}
        A dash means a count or rate is unavailable. A cached count of zero is a miss. Rates use total
        cached input divided by total input.
        {followups &&
          ' Follow-ups exclude standalone subagents and the first parent request in each session. Tests are separate.'}
      </p>
    </>
  )
}
export function Cache() {
  const running = currentProbe()
  const sessions = sortedTabs()
  const s = sessions.find((t) => t.id === ui.filter) || active()
  const probes = projectProbes()
  const probe = probes.find((p) => p.id === ui.filter)
  const all = ui.filter === 'all'
  const group = ui.filter.startsWith('provider-') ? ui.filter.slice('provider-'.length) : ''
  const multiple = all || !!group
  const selected = multiple ? { id: ui.filter, model: 'Chat only' } : probe || s
  const included = multiple ? sessions : [s]
  const perSession = included.map((session) =>
    session.turns.flatMap((t) =>
      t.usage.map((row) => ({ ...row, at: row.at ?? t.at, provider: row.provider ?? session.provider })),
    ),
  )
  const inGroup = (r: Usage) => !group || r.provider === group
  const list = probe
    ? probe.usage.map((u, index) => ({
        ...u,
        provider: probe.provider,
        model: probe.model,
        prefix: u.prefix ?? (index === 0 ? ('first' as const) : ('continued' as const)),
      }))
    : perSession
        .flat()
        .filter(inGroup)
        .sort((a, b) => a.at - b.at)
  const followups = probe
    ? undefined
    : perSession.flatMap((rows) => parentFollowups(rows).filter(inGroup))
  const choicesForTest = ui.profiles.filter((p) => permitted(p.id))
  const testProvider = permitted(ui.probeProvider) ? ui.probeProvider : (choicesForTest[0]?.id ?? '')
  const selectedProvider = profile(testProvider)
  const context = probe || s
  const useSelected = !multiple && testProvider === context.provider && available(context)
  const probeModel = useSelected ? context.model : modelFor(testProvider)
  const testRoute = useSelected && context.provider === 'martllm' ? context.martRoute : undefined
  const formatTime = (p: Probe) =>
    p.source === 'cli'
      ? 'CLI · ' + p.turns + ' turns'
      : new Date(p.at).toLocaleString(undefined, {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })
  const choices: [string, string][] = [
    ['all', 'All chat sessions'],
    ...ui.profiles
      .filter((p) =>
        sessions.some((s) =>
          s.turns.some((t) => t.usage.some((u) => (u.provider ?? s.provider) === p.id)),
        ),
      )
      .map((p) => ['provider-' + p.id, 'All chats · ' + p.name] as [string, string]),
    ...sessions.map(
      (t) =>
        [
          t.id,
          (t.title || 'New session') + ' · ' + (profile(t.provider)?.name || 'Removed provider'),
        ] as [string, string],
    ),
    ...probes.map(
      (p) =>
        [p.id, 'Test · ' + (profile(p.provider)?.name || 'Removed provider') + ' · ' + formatTime(p)] as [
          string,
          string,
        ],
    ),
  ]
  return (
    <div class="page-body">
      <div class="page-heading">
        <h1>Cache usage</h1>
        <span class="local">
          <Database />
          Provider reported
        </span>
      </div>
      <p class="intro">
        Keep the same session, model and tools for a consistent prompt prefix. Cache availability and
        discounts depend on the provider.
      </p>
      <div class="usage-pick line-row wrap">
        <Options
          label="Session or cache test"
          options={choices}
          value={selected.id}
          onChange={selectUsage}
        />
        <span class="mono small muted clip" title={selected.model}>
          {selected.model}
        </span>
      </div>
      {probe && (
        <p class="probe-caption">
          Synthetic test · {profile(probe.provider)?.name || 'Removed provider'}
          {probe.stream == null ? '' : probe.stream ? ' · Streaming' : ' · Non-streaming'}
          {probe.martRoute ? ' · Route ' + probe.martRoute : ''}
        </p>
      )}
      {probe?.error && (
        <p class="error" role="alert">
          {probe.error}
        </p>
      )}
      {probe?.cancelled && <p class="small muted">Test stopped early.</p>}
      {!probe && !multiple && s.martRoute && (
        <p class="probe-caption">Parent route · {s.martRoute} · Fallback off</p>
      )}
      <UsageReport
        list={list}
        probe={probe}
        followups={followups}
        martRoute={multiple ? undefined : context.martRoute}
        key={selected.id}
      />
      <div class="line-row section-top">
        <FlaskConical />
        <h2>Live cache test</h2>
      </div>
      <p class="intro">
        Send a synthetic conversation with a three-second gap between turns. This uses provider credit and
        stops on an error.
      </p>
      <div class="line-row wrap probe-controls">
        <Options
          label="Test provider"
          disabled={!!running}
          value={testProvider}
          options={choicesForTest.map((p) => [p.id, p.name])}
          onChange={(id) => {
            ui.probeProvider = id
            draw()
          }}
        />
        <Options
          label="Turn limit"
          disabled={!!running}
          value={String(ui.probeTurns)}
          options={[2, 3, 4, 5, 6, 7, 8].map((n) => [String(n), n + ' turns'])}
          onChange={(n) => {
            ui.probeTurns = Number(n)
            draw()
          }}
        />
        {running ? (
          <button class="btn" onClick={() => cancel(running.id)}>
            Stop test
          </button>
        ) : (
          <button
            class="btn primary"
            disabled={!selectedProvider?.configured || !probeModel}
            onClick={() =>
              modal({
                kind: 'probe',
                provider: testProvider,
                model: probeModel,
                martRoute: testRoute,
                turns: ui.probeTurns,
              })
            }
          >
            Review test <ArrowRight />
          </button>
        )}
      </div>
      {running ? (
        <div class="working">
          <i />
          {profile(running.provider)?.name} · {running.usage.length} of {running.turns} ·{' '}
          {running.phase === 'pause' ? 'Waiting between requests' : 'Request in progress'}
          {selected.id !== running.id && (
            <button
              class="inline"
              onClick={() => {
                selectUsage(running.id)
              }}
            >
              View
            </button>
          )}
        </div>
      ) : (
        <p class="small muted mono clip">
          {selectedProvider?.configured
            ? probeModel
              ? probeModel + (testRoute ? ' · Route ' + testRoute : '')
              : 'Enable a model in Settings first.'
            : 'No provider key detected. Refresh in Settings.'}
        </p>
      )}
      {probes.length > 0 && (
        <>
          <div class="line-row section-top">
            <h2 class="grow">Test history</h2>
            <button class="quiet" disabled={!!running} onClick={() => modal({ kind: 'clearTests' })}>
              <Trash2 />
              Clear tests
            </button>
          </div>
          <div class="history">
            {probes.map((p) => (
              <button
                key={p.id}
                title={cacheSummary(p.usage).label}
                class={p === probe ? 'on' : ''}
                onClick={() => {
                  selectUsage(p.id)
                  document.querySelector('.usage-pick')?.scrollIntoView({ block: 'start' })
                }}
              >
                <span class="grow clip">{profile(p.provider)?.name}</span>
                <small>{formatTime(p)}</small>
                <span class="mono">
                  {p.usage.length}/{p.turns}
                </span>
                <strong>{p.error ? 'Error' : p.cancelled ? 'Stopped' : historyRate(p)}</strong>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function historyRate(probe: Probe) {
  const rate = aggregate(probe.usage).percent
  const { hits } = cacheSummary(probe.usage)
  return rate == null && hits ? wordCount(hits, 'hit') : percent(rate)
}

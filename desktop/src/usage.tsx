import { useEffect, useState } from 'preact/hooks'
import { Activity, Clock3, Database, Gauge } from 'lucide-preact'
import {
  active,
  profile,
  settings,
  selectUsage,
  matchingProbe,
  show,
  type Usage,
  type Turn,
  type Session,
} from './store'
import {
  aggregate,
  estimate,
  dollars,
  cacheCounter,
  cacheRead,
  cacheSummary,
  prefixLabel,
} from './metrics'
import { duration, num, percent } from './common'

export const speed = (value: number | null) => (value == null ? '—' : value.toFixed(1) + ' tok/s')
function elapsed(ms: number) {
  if (ms < 60000) return Math.max(0, Math.floor(ms / 1000)) + 's'
  if (ms < 3600000) return Math.floor(ms / 60000) + 'm'
  if (ms < 86400000) return Math.floor(ms / 3600000) + 'h'
  return Math.floor(ms / 86400000) + 'd'
}
function expiry(row: Usage | undefined, now: number) {
  if (!row?.expiresAt) return 'Expiry unreported'
  return row.expiresAt <= now ? 'Cache expired' : 'Expires in ' + elapsed(row.expiresAt - now)
}
function openDetails(s: Session) {
  show('cache')
  if (s.turns.some((t) => t.usage.length)) selectUsage(s.id)
}
export function SessionMeter({ compact }: { compact: boolean }) {
  const s = active()
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000)
    return () => clearInterval(timer)
  }, [])
  const list = s.turns.flatMap((t) => t.usage)
  const total = aggregate(list)
  const summary = cacheSummary(list)
  const cost = estimate(list, settings.prices)
  const latest = list.findLast((r) => !r.agent) ?? list.at(-1)
  const hit = list.findLast((r) => !r.agent && (cacheRead(r) ?? 0) > 0)
  const known = list.reduce((sum, r) => sum + (r.input ?? 0) + (r.output ?? 0), 0)
  const tokens =
    total.total != null ? num(total.total) : known ? num(known) + '+' : list.length ? '—' : '0'
  const label = expiry(latest, now)
  return (
    <button
      class={'session-meter' + (compact ? ' rail' : '')}
      aria-label="Session token usage"
      onClick={() => openDetails(s)}
      title={
        'Session · ' +
        tokens +
        ' tokens · ' +
        num(total.cached) +
        ' cached · ' +
        label +
        (cost ? ' · Estimated ' + dollars(cost.total) : '') +
        (hit?.at ? ' · last hit ' + elapsed(now - hit.at) + ' ago' : '')
      }
    >
      <span class="meter-row">
        <Activity />
        <span class="grow clip">{list.length ? tokens + ' tokens' : 'No requests yet'}</span>
        <span>{percent(total.percent)}</span>
      </span>
      <span class="meter-line">
        <i style={{ width: (total.percent ?? 0) + '%' }} />
      </span>
      <small class="clip">
        {list.length
          ? total.cached == null
            ? summary.label
            : total.cached === 0
              ? summary.label +
                ' · ' +
                (list.every((r) => r.agent) ? 'Standalone' : list.length === 1 ? 'First request' : label)
              : num(total.cached) + ' cached · ' + label
          : matchingProbe(s)
            ? 'View saved cache tests'
            : 'Session usage'}
      </small>
      {cost && (
        <small class="clip">
          Est. {dollars(cost.total)}
          {cost.discount > 0 ? ' · ' + dollars(cost.discount) + ' saved' : ''}
        </small>
      )}
    </button>
  )
}
export function ExchangeUsage({ turn, s }: { turn: Turn; s: Session }) {
  const u = aggregate(turn.usage)
  const cost = estimate(turn.usage, settings.prices)
  const elapsedMs = turn.wallMs ?? u.time
  const agents = turn.usage.filter((r) => r.agent)
  const cache = cacheSummary(turn.usage)
  return (
    <details class="exchange-usage">
      <summary title="Throughput uses reported output tokens divided by model request time. Expand for details.">
        <span>
          <Gauge />
          {speed(u.tps)}
        </span>
        <span>
          <Clock3 />
          {duration(elapsedMs)}
        </span>
        <span>
          {num(u.input)} in · {num(u.output)} out
        </span>
        <span>
          <Database />
          {u.percent === null
            ? cache.hits
              ? cache.label
              : 'Cache unknown'
            : u.cached === 0 && turn.usage.length === 1
              ? turn.usage[0].agent
                ? 'Standalone · miss'
                : turn.usage[0].prefix === 'first'
                  ? 'First request · miss'
                  : 'Cache miss'
              : percent(u.percent) + ' cached'}
        </span>
        {cost && <span>Est. {dollars(cost.total)}</span>}
      </summary>
      <div class="turn-detail">
        <span>
          {turn.usage.length} model {turn.usage.length === 1 ? 'request' : 'requests'} ·{' '}
          {duration(u.time)} on requests · {num(u.total)} total tokens
        </span>
        {turn.usage.map((row, index) => (
          <span key={'cache-' + index}>
            {[
              profile(row.provider || '')?.name,
              prefixLabel(row),
              cacheRead(row) == null ? '' : num(cacheRead(row)) + ' cached',
              cacheCounter(row),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        ))}
        {cost && cost.discount > 0 && <span>Estimated cache discount {dollars(cost.discount)}</span>}
        {!cost && !!turn.usage.length && (
          <span>Estimates need rates for each model and reported token counts.</span>
        )}
        {u.first != null && <span>First visible text in {duration(u.first)}</span>}
        <span>Throughput includes model latency and excludes time waiting for tool approvals.</span>
        {!!agents.length &&
          agents.map((r, i) => (
            <span key={i}>
              Subagent · {profile(r.provider || '')?.name} / {r.model} · {speed(aggregate([r]).tps)} ·{' '}
              {duration(r.ms)}
            </span>
          ))}
        <button class="inline" onClick={() => openDetails(s)}>
          View session usage
        </button>
      </div>
    </details>
  )
}
export function CacheNote({ list }: { list: Usage[] }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000)
    return () => clearInterval(timer)
  }, [])
  const row = list.findLast((r) => !r.agent) ?? list.at(-1)
  const cost = estimate(list, settings.prices)
  const last = list.findLast((r) => (cacheRead(r) ?? 0) > 0)
  const u = aggregate(list)
  return (
    <div class="cache-note">
      <span>{num(u.total)} total tokens</span>
      {cost && <span>Estimated {dollars(cost.total)}</span>}
      {cost && cost.discount > 0 && <span>Cache discount {dollars(cost.discount)}</span>}
      <span>{num(u.output)} output</span>
      <span>{speed(u.tps)}</span>
      <span title="Only explicit provider expiration timestamps are shown. No background requests are sent.">
        {expiry(row, now)}
      </span>
      {last?.at && <span>Last hit {elapsed(now - last.at)} ago</span>}
    </div>
  )
}

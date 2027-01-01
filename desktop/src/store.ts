import { evidence, processEvidence } from './evidence'
import { createProject, ledger, reserveCost, type Project, type Note } from './project-data'
import { estimate } from './metrics'
import {
  acceptCatalog,
  available,
  effective,
  loadAll,
  loadModels,
  exactMention,
  routes,
  supportsTools,
  type Catalog,
  type Model,
  type Route,
} from './catalog'
export type Page = 'chat' | 'tools' | 'research' | 'cache' | 'settings' | 'extensions' | 'projects'
export type Plugin = 'delegation' | 'inspection' | 'browser' | 'research'
export type WorkerTask = {
  provider: string
  model: string
  task: string
  at: number
  state: 'Running' | 'Complete' | 'Denied' | 'Stopped' | 'Failed'
  usage?: Usage
}
export type InspectionId =
  'redact' | 'sarif' | 'sbom' | 'hash' | 'headers' | 'find' | 'timeline' | 'defang' | 'cvss'
export type ToolId = InspectionId | 'decepticon'
export type Service = 'paper_search' | 'advisory_lookup'
type ToolName = Service | 'inspect_evidence' | 'browser_read' | 'delegate_task' | 'list_models'
type BrowserStatus = {
  researchBrowser?: boolean
  enabled: boolean
  connected: boolean
  origin: string
  directory: string | null
  error?: string
}
export type Prices = { input: number; cached: number; output: number }
export type Profile = {
  custom?: boolean
  keyless?: boolean
  id: string
  name: string
  model: string
  base: string
  configured: boolean
}
export type Usage = {
  prefix?: 'first' | 'continued' | 'restored' | 'worker'
  cacheField?: string
  input: number | null
  cached: number | null
  output: number | null
  reasoning: number | null
  ms: number
  firstMs?: number | null
  expiresAt?: number | null
  provider?: string
  model?: string
  agent?: boolean
  at?: number
  correct?: boolean
  prices?: Prices
}
type Activity =
  'waiting' | 'thinking' | 'answering' | 'approval' | 'research' | 'pause' | 'delegating' | 'inspecting'
type Approval = { token: number; name: ToolName; args: Record<string, unknown>; preview?: string | null }
type Run = {
  id: string
  at: number
  usage: Usage[]
  phase?: Activity
  error?: string
  cancelled?: boolean
  wallMs?: number
}
export type Turn = Run & {
  workers?: WorkerTask[]
  direct?: Route
  prompt: string
  text: string
  calls: { name: ToolName; text: string; allowed: boolean }[]
  approval?: Approval
  startedThinking?: number
  thinkingMs?: number
}
export type Session = {
  project?: string
  id: string
  title: string
  pinned: boolean
  private: boolean
  at: number
  provider: string
  model: string
  research: boolean
  assist?: boolean
  economy?: boolean
  directReply?: boolean
  martRoute?: string
  cacheKey?: string
  brief?: string
  draft: string
  turns: Turn[]
}
export type Probe = Run & {
  project?: string
  provider: string
  model: string
  turns: number
  source?: 'cli'
  stream?: boolean
  martRoute?: string
}
type Settings = {
  disabledPlugins: Plugin[]
  dailyLimit: number
  daily?: Project['ledger']
  theme: 'dark' | 'light' | 'system'
  motion: boolean
  stream: boolean
  privateDefault: boolean
  economy: boolean
  directReplies: boolean
  prices: Record<string, Prices>
  provider: string
  overrides: Record<string, string>
  catalogs: Record<string, Catalog>
  hidden: Record<string, string[]>
  custom: Record<string, string[]>
  favorites: Route[]
  collapsed: boolean
}
type Workspace = {
  version: 1
  tabs: Session[]
  active: string
  probes: Probe[]
  settings: Settings
  projects: Project[]
  current: string
}
type Modal =
  | { kind: 'palette' }
  | {
      kind: 'provider'
      action: 'add' | 'rotate' | 'remove'
      id?: string
      preset?: { name: string; base: string }
    }
  | { kind: 'prices'; route: Route }
  | { kind: 'rename' | 'delete'; id: string }
  | { kind: 'close' | 'clear' | 'clearTests' | 'unsaved' }
  | { kind: 'model'; id: string }
  | { kind: 'probe'; provider: string; model: string; turns: number; martRoute?: string }
type Incoming =
  | { type: 'reserve'; id: string; provider: string; model: string; input: number; output: number }
  | { type: 'providerChanged'; id?: string; profiles?: Profile[]; error?: string }
  | {
      type: 'boot'
      providerError?: string
      profiles: Profile[]
      state: Workspace | null
      error: string | null
      check: boolean
    }
  | { type: 'profiles'; profiles: Profile[] }
  | { type: 'catalog'; provider: string; models?: Model[]; error?: string }
  | ({ type: 'browser' } & BrowserStatus)
  | { type: 'page'; text?: string; error?: string }
  | { type: 'inspect'; id: string; token: number; args: Record<string, unknown> }
  | { type: 'window'; maximized: boolean }
  | { type: 'requestClose' }
  | { type: 'storageError'; error: string; quit?: boolean; revision: number }
  | { type: 'saved'; quit: boolean; revision: number }
  | { type: 'phase'; id: string; phase: Activity }
  | { type: 'delta' | 'result'; id: string; text: string }
  | { type: 'usage'; id: string; usage: Usage }
  | { type: 'check'; id: string; correct: boolean }
  | ({ type: 'approval'; id: string } & Approval)
  | { type: 'tool'; id: string; name: ToolName; text: string; allowed: boolean }
  | { type: 'done'; id: string; error?: string; cancelled?: boolean }

declare global {
  interface Window {
    ipc: { postMessage(data: string): void }
    redloopEvent: (e: Incoming) => void
  }
}
const uid = () => crypto.randomUUID()
export const newRun = (): Run => ({ id: uid(), at: Date.now(), usage: [], phase: 'waiting' })
export const labels: Record<Page, string> = {
  projects: 'Projects',
  chat: 'Sessions',
  tools: 'Security tools',
  research: 'Research',
  cache: 'Cache usage',
  settings: 'Settings',
  extensions: 'Extensions',
}
export const services: Record<ToolName, string> = {
  paper_search: 'Crossref',
  advisory_lookup: 'OSV',
  inspect_evidence: 'Local inspection',
  browser_read: 'Browser excerpt',
  delegate_task: 'Subagent',
  list_models: 'Enabled models',
}
export const settings: Settings = {
  disabledPlugins: [],
  dailyLimit: 0,
  theme: 'dark',
  motion: true,
  stream: true,
  privateDefault: false,
  economy: false,
  directReplies: false,
  prices: {},
  provider: 'sable',
  overrides: {},
  catalogs: {},
  hidden: {},
  custom: {},
  favorites: [],
  collapsed: false,
}
export const db: Workspace = {
  version: 1,
  tabs: [],
  active: '',
  probes: [],
  settings,
  projects: [createProject('default', 'Personal')],
  current: 'default',
}
export const project = () => db.projects.find((p) => p.id === db.current)!
export const inProject = (item: { project?: string }) => (item.project ?? 'default') === db.current
export const projectProbes = () => db.probes.filter(inProject)
export const pluginOn = (name: Plugin) =>
  !settings.disabledPlugins.includes(name) &&
  (!project().localOnly || !['research', 'browser'].includes(name))
export function localProvider(id: string) {
  const p = profile(id)
  if (!p?.custom) return false
  try {
    return /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(new URL(p.base).hostname)
  } catch {
    return false
  }
}
export const permitted = (id: string) => !project().localOnly || localProvider(id)
export const limitsOn = () => settings.dailyLimit > 0 || project().limit > 0
export function globalLedger() {
  const current = ledger(project())
  if (settings.daily?.day !== current.day) settings.daily = { day: current.day, spent: 0, unknown: 0 }
  return settings.daily
}
export const ui = {
  ready: false,
  check: false,
  maximized: false,
  page: 'chat' as Page,
  projectPage: 'Overview' as 'Overview' | 'Models' | 'Memory' | 'Agents' | 'Report',
  noteDraft: null as Note | null,
  tool: null as ToolId | null,
  modal: null as Modal | null,
  profiles: [] as Profile[],
  vaultError: '',
  providerError: '',
  providerPending: false,
  notice: '',
  storageError: '',
  locked: false,
  closing: false,
  lookup: { service: 'paper_search' as Service, query: '', text: '', error: '', id: '' },
  probeProvider: '',
  probeTurns: 5,
  filter: '',
  scratchKey: 0,
  browser: { enabled: false, connected: false, origin: '', directory: null } as BrowserStatus,
  preview: '',
  previewing: false,
  linking: false,
}
export const active = () => db.tabs.find((t) => t.id === db.active)!
export const profile = (id: string) => ui.profiles.find((p) => p.id === id)!
export const modelFor = effective
export const priceKey = (r: Route) => r.provider + '/' + r.model
export const economy = (s: Session) => s.economy ?? settings.economy
export const directReply = (s: Session) => s.directReply ?? settings.directReplies
export const smallBudget = { output: 1024, worker: 384, rounds: 3, workers: 1 }
export function editProvider(
  action: 'add' | 'rotate' | 'remove',
  id?: string,
  preset?: { name: string; base: string },
) {
  ui.providerError = ''
  modal({ kind: 'provider', action, id, preset })
}
export const pending = (s: Session) => (s.turns.at(-1)?.phase ? s.turns.at(-1) : undefined)
export const currentProbe = () => db.probes.find((p) => p.phase)
export const matchingProbe = (s: Session) =>
  projectProbes().find(
    (p) => p.provider === s.provider && p.model === s.model && p.martRoute === s.martRoute,
  )
export const sortedTabs = () =>
  db.tabs.filter(inProject).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at)
export const finished = (t: Turn) => !t.phase && !t.cancelled && !t.error
export const running = () => db.tabs.some(pending) || !!ui.lookup.id || !!currentProbe()
export const bytes = (s: string) => new TextEncoder().encode(s).length
export const maxMessage = 256 * 1024
export function post(op: string, fields: Record<string, unknown> = {}) {
  window.ipc.postMessage(JSON.stringify({ op, ...fields }))
}

let renderApp = () => {},
  frame = 0,
  saveTimer = 0,
  noticeTimer = 0
export function draw(save = false) {
  if (!frame)
    frame = requestAnimationFrame(() => {
      frame = 0
      renderApp()
    })
  if (save && !ui.locked && !ui.closing) {
    clearTimeout(saveTimer)
    saveTimer = window.setTimeout(flush, 500)
  }
}
let revision = 0
function flush(quit = false) {
  clearTimeout(saveTimer)
  if (ui.locked || !ui.ready) return
  const tabs = db.tabs.filter((s) => !s.private)
  const state: Workspace = {
    ...db,
    tabs,
    active: tabs.some((t) => t.id === db.active) ? db.active : tabs.find(inProject)?.id || '',
  }
  const encoded = JSON.stringify({ op: 'save', state, quit, revision: ++revision }, (key, value) =>
    key === 'approval' || key === 'startedThinking' ? undefined : value,
  )
  if (bytes(encoded) > 31 * 1024 * 1024) {
    ui.storageError = 'Workspace full. Remove old sessions to resume saving.'
    ui.closing = false
    if (quit) modal({ kind: 'unsaved' })
    draw()
    return
  }
  window.ipc.postMessage(encoded)
}
export function notify(message: string) {
  ui.notice = message
  clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => {
    ui.notice = ''
    draw()
  }, 3200)
  draw()
}
export function modal(value: Modal | null) {
  ui.modal = value
  draw()
}
export function closeNow() {
  if (ui.locked) return modal({ kind: 'unsaved' })
  if (ui.closing) return
  ui.closing = true
  modal(null)
  flush(true)
}
export function requestClose() {
  if (!ui.closing) {
    if (running()) modal({ kind: 'close' })
    else closeNow()
  }
}
export function focusDraft() {
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('#draft')?.focus())
}
export function selectUsage(id: string) {
  ui.filter = id
  const probe = db.probes.find((item) => item.id === id)
  const session = db.tabs.find((item) => item.id === id)
  if (!currentProbe()) {
    const provider =
      probe?.provider ??
      session?.provider ??
      (id.startsWith('provider-') ? id.slice(9) : active().provider)
    if (profile(provider)) ui.probeProvider = provider
    if (probe) ui.probeTurns = probe.turns
  }
  draw()
}
export function show(page: Page, tool: ToolId | null = null) {
  ui.modal = null
  if (page !== 'extensions') {
    ui.preview = ''
    ui.previewing = false
  }
  ui.page = page
  ui.tool = tool
  if (page === 'cache') {
    const running = currentProbe()
    const current = active()
    selectUsage(
      running?.id ?? (current.turns.length ? current.id : (matchingProbe(current)?.id ?? current.id)),
    )
  }
  draw()
  if (page === 'chat') focusDraft()
}
export function selectTab(id: string) {
  if (!db.tabs.some((t) => t.id === id && inProject(t))) return
  db.active = id
  draw(true)
  show('chat')
}
function blank(id: string, privateMode: boolean): Session {
  if (!permitted(id)) id = ui.profiles.find((p) => localProvider(p.id))?.id ?? id
  return {
    project: db.current,
    id: uid(),
    at: Date.now(),
    title: '',
    pinned: false,
    private: privateMode,
    research: false,
    assist: !settings.economy,
    provider: id,
    model: modelFor(id),
    draft: '',
    turns: [],
  }
}
export function newSession(provider = settings.provider, privateMode = settings.privateDefault) {
  const s = blank(provider, privateMode)
  db.tabs.unshift(s)
  selectTab(s.id)
  return s
}
export function openProject(page: typeof ui.projectPage) {
  ui.projectPage = page
  show('projects')
}
function clearScratch() {
  ui.scratchKey++
  ui.noteDraft = null
  ui.lookup = { service: 'paper_search', query: '', text: '', error: '', id: '' }
  ui.filter = ''
  ui.preview = ''
}
export function switchProject(id: string) {
  if (running()) return notify('Finish active requests before switching projects.')
  const next = db.projects.find((p) => p.id === id)
  if (!next || id === db.current) return
  if (active() && !active().private) project().last = db.active
  clearScratch()
  if (ui.browser.enabled) post('tabLink', { enable: false })
  db.current = id
  const tabs = sortedTabs()
  const s = tabs.find((t) => t.id === next.last) ?? tabs[0] ?? newSession()
  db.active = s.id
  ui.probeProvider = s.provider
  openProject('Overview')
  draw(true)
}
export function saveNote(note: Note) {
  if (
    !note.title.trim() ||
    !note.text.trim() ||
    bytes(note.text) > 65536 ||
    note.source.length > 500 ||
    note.title.length > 120
  )
    return notify('Add a title and up to 64 KiB of text.')
  const p = project()
  const others = p.notes.filter((n) => n.id !== note.id)
  if (
    others.length >= 200 ||
    others.reduce((n, x) => n + bytes(x.text), bytes(note.text)) > 2 * 1024 * 1024
  )
    return notify('This project holds up to 200 notes and 2 MiB of text.')
  p.notes = [{ ...note, title: note.title.trim(), at: Date.now() }, ...others]
  ui.noteDraft = null
  draw(true)
  notify('Saved in ' + p.name)
}
export function reuseSetup(s: Session) {
  if (!available(s)) return notify('Enable this model first.')
  const copy = newSession(s.provider, s.private)
  copy.model = s.model
  copy.assist = s.assist
  copy.economy = s.economy
  copy.research = s.research
  copy.cacheKey = s.cacheKey
  copy.martRoute = s.martRoute
  copy.brief = s.brief
  draw(true)
}
export function removeTab(s: Session) {
  if (pending(s)) return notify('Stop the request before deleting this session.')
  evidence.delete(s.id)
  db.tabs = db.tabs.filter((t) => t !== s)
  post('forget', { id: s.id })
  if (db.active === s.id) {
    db.active = sortedTabs()[0]?.id || ''
    if (!db.active) newSession()
  }
  ui.modal = null
  draw(true)
}
export function clearHistory() {
  if (running()) return notify('Stop active requests before clearing history.')
  for (const s of sortedTabs()) {
    post('forget', { id: s.id })
    evidence.delete(s.id)
  }
  db.tabs = db.tabs.filter((t) => !inProject(t))
  db.probes = db.probes.filter((t) => !inProject(t))
  Object.assign(project(), { notes: [], summary: '', actions: '', last: undefined })
  clearScratch()
  newSession()
  flush()
}
export function chooseModel(s: Session, id: string, model: string) {
  if (!permitted(id)) return notify('This project allows local models only.')
  const p = profile(id)
  if (!p || !available({ provider: id, model })) return notify('Enable this model in Settings first.')
  const value = model.trim() || p.model
  if (bytes(value) > 200 || /[\x00-\x1f\x7f]/.test(value))
    return notify('Use a model ID up to 200 bytes.')
  settings.provider = id
  if (s.model === value && s.provider === id) {
    selectTab(s.id)
    return
  }
  if (value === p.model) delete settings.overrides[id]
  else settings.overrides[id] = value
  if (s.turns.length || (s.brief && s.provider !== id)) {
    newSession(id, s.private)
  } else {
    if (s.provider !== id || s.model !== value) delete s.martRoute
    s.provider = id
    s.model = value
    selectTab(s.id)
  }
}
export function addDraft(value: string) {
  const s = active()
  const draft = [s.draft, value].filter(Boolean).join('\n\n')
  if (bytes(draft) > maxMessage) return notify('Select a shorter excerpt. The draft limit is 256 KiB.')
  s.draft = draft
  show('chat')
  draw(true)
  notify('Added to draft. Review before sending.')
}
function jobPolicy() {
  const disabled = (['browser', 'inspection', 'delegation', 'research'] as Plugin[]).filter(
    (name) => !pluginOn(name),
  )
  return { metered: limitsOn(), localOnly: project().localOnly, disabled }
}
export function rateFor(provider?: string, model?: string) {
  if (!provider || !model) return undefined
  return (
    settings.prices[provider + '/' + model] ??
    (localProvider(provider) && profile(provider)?.keyless
      ? { input: 0, cached: 0, output: 0 }
      : undefined)
  )
}
// A native job makes one request at a time. Reserve synchronously before
// releasing each call, including nested worker calls and diagnostic turns.
const holds = new Map<string, { amount: number; prices: Prices; day: string; waiting?: number }>()
// The writer may coalesce several snapshots. A newer one includes all outstanding reservations.
function confirmReservations(saved: number, ok: boolean) {
  for (const [id, hold] of holds) {
    if (!hold.waiting || !(saved >= hold.waiting)) continue
    delete hold.waiting
    if (!ok) {
      holds.delete(id)
      for (const counter of [ledger(project()), globalLedger()])
        if (counter.day === hold.day) counter.spent = Math.max(0, counter.spent - hold.amount)
    }
    post('spend', { id, reason: ok ? 'ok' : 'storage' })
  }
}
function authorizeSpend(e: Extract<Incoming, { type: 'reserve' }>) {
  const p = project(),
    local = ledger(p),
    global = globalLedger()
  const prices = rateFor(e.provider, e.model)
  const amount = reserveCost(prices, e.input, e.output)
  const fail = (reason: string) => post('spend', { id: e.id, reason })
  if (ui.locked || ui.storageError || ui.closing || holds.has(e.id)) return fail('storage')
  if (!prices || amount == null) return fail('rates')
  if (
    (p.limit && local.spent + amount > p.limit) ||
    (settings.dailyLimit && global.spent + amount > settings.dailyLimit)
  )
    return fail('limit')
  holds.set(e.id, { amount, prices, day: local.day, waiting: revision + 1 })
  local.spent += amount
  global.spent += amount
  flush()
  if (ui.storageError) {
    holds.delete(e.id)
    local.spent -= amount
    global.spent -= amount
    return fail('storage')
  }
}
function settle(id: string, row: Usage) {
  const hold = holds.get(id)
  holds.delete(id)
  const cost = estimate([row], {})?.total
  for (const counter of [ledger(project()), globalLedger()]) {
    if (cost == null) {
      counter.unknown++
      continue
    }
    const held = hold?.day === counter.day ? hold.amount : 0
    counter.spent = Math.max(0, counter.spent - held + cost)
  }
}
export function submit(s: Session) {
  if (!inProject(s) || !permitted(s.provider)) return notify('Choose a model for this project first.')
  const prompt = s.draft.trim()
  if (!prompt || pending(s)) return
  if (bytes(prompt) > maxMessage) return notify('Shorten the message to 256 KiB or less.')
  const mention = exactMention(prompt)
  if (mention && (!pluginOn('delegation') || !permitted(mention.target.provider)))
    return notify('This subagent is disabled in the current project.')
  if (!available(s) && !(mention && directReply(s) && profile(s.provider)))
    return modal({ kind: 'model', id: s.id })
  if (prompt.startsWith('@') && !mention)
    return notify('Choose an enabled model after @, then enter its task.')
  if (mention && (!available(mention.target) || !mention.task))
    return notify('Choose an enabled subagent and include a task.')
  if (mention && [...mention.task].length > 8000)
    return notify('Limit subagent tasks to 8,000 characters.')
  if (!s.turns.some((t) => !t.direct) && !supportsTools(s)) {
    s.assist = false
    s.research = false
  }
  const direct = !!mention && directReply(s)
  const history = direct ? [] : s.turns.filter((t) => finished(t) && !t.direct)
  const prior = history.flatMap((t) => {
    const call = t.calls?.[0]
    const reviewed =
      call?.name === 'delegate_task' && call.allowed && call.text ? exactMention(t.prompt) : null
    return [
      { role: 'user', content: reviewed?.task ?? t.prompt, review: reviewed ? call.text : undefined },
      { role: 'assistant', content: t.text },
    ]
  })
  const turn: Turn = {
    ...newRun(),
    prompt,
    text: '',
    calls: [],
    direct: direct ? mention?.target : undefined,
  }
  const job = {
    ...jobPolicy(),
    id: turn.id,
    tab: s.id,
    kind: 'chat',
    provider: s.provider,
    model: s.model,
    stream: settings.stream,
    research: !direct && s.research && pluginOn('research'),
    assist: !direct && !!s.assist,
    evidence: !direct && pluginOn('inspection') && evidence.has(s.id),
    routes: !pluginOn('delegation')
      ? []
      : direct && mention
        ? [mention.target]
        : s.assist || mention
          ? routes()
          : [],
    delegate: mention?.target,
    direct,
    martRoute: !direct && s.provider === 'martllm' ? s.martRoute : undefined,
    budget: economy(s) ? smallBudget : undefined,
    cacheKey: direct ? '' : s.cacheKey || '',
    brief: direct ? '' : s.brief || '',
    prompt: mention?.task ?? prompt,
    prior,
    parent: history.at(-1)?.id || '',
  }
  if (bytes(JSON.stringify(job)) > 31 * 1024 * 1024)
    return notify('Start a new session to continue. The transcript is too large.')
  if (!s.title) s.title = (mention?.task || prompt).replace(/\s+/g, ' ').slice(0, 78)
  s.at = turn.at
  s.turns.push(turn)
  s.draft = ''
  delete s.directReply
  post('start', { job })
  draw(true)
}
export function decide(turn: Turn, allow: boolean) {
  if (!turn.approval) return
  if (
    allow &&
    turn.approval.name === 'delegate_task' &&
    !available({ provider: String(turn.approval.args.provider), model: String(turn.approval.args.model) })
  ) {
    allow = false
    notify('Subagent skipped because this model is disabled.')
  }
  if (turn.approval.name === 'delegate_task') {
    const { provider, model, task } = turn.approval.args
    allow = allow && pluginOn('delegation') && permitted(String(provider))
    ;(turn.workers ??= []).push({
      provider: String(provider),
      model: String(model),
      task: allow ? String(task) : '',
      at: Date.now(),
      state: allow ? 'Running' : 'Denied',
    })
  }
  post('approve', { id: turn.id, token: turn.approval.token, allow })
  delete turn.approval
  turn.phase = 'waiting'
  draw()
}
export function startProbe(provider: string, model: string, turns: number, martRoute?: string) {
  if (currentProbe()) return
  if (!available({ provider, model })) return notify('Enable this model in Settings first.')
  if (!permitted(provider)) return notify('Only local tests are enabled for this project.')
  const probe: Probe = {
    ...newRun(),
    project: db.current,
    provider,
    model,
    turns,
    stream: settings.stream,
    martRoute,
  }
  db.probes.unshift(probe)
  ui.filter = probe.id
  show('cache')
  post('start', {
    job: {
      ...jobPolicy(),
      id: probe.id,
      kind: 'probe',
      provider,
      model,
      turns,
      stream: probe.stream,
      martRoute,
    },
  })
  draw(true)
}
export function lookup() {
  if (!pluginOn('research')) return notify('Public research is disabled. Check Projects and Extensions.')
  const l = ui.lookup
  if (!l.query.trim() || l.id) return
  l.id = uid()
  l.text = l.error = ''
  post('start', { job: { id: l.id, kind: 'lookup', service: l.service, prompt: l.query.trim() } })
  draw()
}
export function cancel(id: string) {
  post('cancel', { id })
}
export function copy(text: string) {
  return navigator.clipboard
    .writeText(text)
    .then(() => notify('Copied to clipboard.'))
    .catch(() => notify('Clipboard unavailable. Select the text and press Ctrl+C.'))
}
function restore(workspace: Workspace | null) {
  if (
    workspace !== null &&
    (workspace.version !== 1 || !Array.isArray(workspace.tabs) || !Array.isArray(workspace.probes))
  ) {
    ui.storageError = 'Unrecognized workspace. Changes will stay in memory.'
    ui.locked = true
    return
  }
  if (!workspace) return
  Object.assign(settings, workspace.settings)
  if (workspace.projects?.length) {
    db.projects = workspace.projects
    db.current = db.projects.find((p) => p.id === workspace.current)?.id ?? db.projects[0].id
  }
  db.tabs = workspace.tabs.filter((t) => !t.private)
  for (const s of db.tabs) s.assist ??= !s.turns.length
  db.probes = workspace.probes
  db.active = workspace.active
  for (const run of [...db.tabs.flatMap((s) => s.turns), ...db.probes]) {
    if (run.phase) {
      if ('workers' in run)
        for (const worker of (run as Turn).workers ?? [])
          if (worker.state === 'Running') worker.state = 'Stopped'
      delete run.phase
      if ('approval' in run) delete run.approval
      run.error = 'Interrupted before completion. No request was retried.'
    }
  }
}
function receive(e: Incoming) {
  switch (e.type) {
    case 'boot':
      ui.profiles = e.profiles
      ui.check = !!e.check
      ui.vaultError = e.providerError || ''
      ui.storageError = e.error || ''
      ui.locked = !!e.error
      restore(e.state)
      if (!profile(settings.provider)) settings.provider = ui.profiles[0].id
      if (!sortedTabs().length) db.tabs.push(blank(settings.provider, settings.privateDefault))
      if (!active() || !inProject(active())) db.active = sortedTabs()[0].id
      ui.probeProvider = active().provider
      ui.ready = true
      renderApp()
      return
    case 'browser':
      if (e.enabled && !pluginOn('browser')) {
        post('tabLink', { enable: false })
        ui.linking = true
        ui.preview = ''
        return
      }
      if (!e.connected || ui.browser.origin !== e.origin) {
        ui.preview = ''
        ui.previewing = false
      }
      ui.browser = e
      ui.linking = false
      draw()
      return
    case 'page':
      if (pluginOn('browser') && ui.previewing && ui.page === 'extensions' && ui.browser.connected)
        ui.preview = e.text || e.error || 'No visible text on this page.'
      ui.previewing = false
      draw()
      return
    case 'inspect': {
      const s = db.tabs.find((s) => pending(s)?.id === e.id)
      if (s) {
        pending(s)!.phase = 'inspecting'
        processEvidence(s, e.id, e.token, e.args)
        draw()
      }
      return
    }
    case 'catalog':
      acceptCatalog(e.provider, e.models, e.error)
      return
    case 'providerChanged': {
      ui.providerPending = false
      if (e.error || !e.id || !e.profiles) {
        ui.providerError = e.error || 'The provider could not be saved.'
        if (ui.modal?.kind !== 'provider') notify(ui.providerError)
        draw()
        return
      }
      const id = e.id
      ui.profiles = e.profiles
      if (ui.modal?.kind === 'provider') modal(null)
      if (!profile(id)) {
        if (settings.provider === id)
          settings.provider = ui.profiles.find((p) => p.configured)?.id || ui.profiles[0].id
        if (ui.probeProvider === id) ui.probeProvider = settings.provider
        settings.favorites = settings.favorites.filter((r) => r.provider !== id)
        for (const map of [settings.catalogs, settings.hidden, settings.overrides, settings.custom])
          delete map[id]
        for (const key of Object.keys(settings.prices))
          if (key.startsWith(id + '/')) delete settings.prices[key]
        notify('Provider removed. Previous conversations are still available.')
      } else {
        loadModels(id, true)
        notify(
          profile(id).name + ' saved. Choose it in the model picker or use @' + profile(id).name + '.',
        )
      }
      draw(true)
      return
    }
    case 'profiles':
      ui.profiles = e.profiles
      loadAll(true)
      notify('Provider keys checked locally.')
      return
    case 'window':
      ui.maximized = e.maximized
      draw()
      return
    case 'storageError':
      confirmReservations(e.revision, false)
      ui.storageError = e.error
      if (e.quit) {
        ui.closing = false
        modal({ kind: 'unsaved' })
      }
      draw()
      return
    case 'saved':
      confirmReservations(e.revision, true)
      if (e.quit) post('close')
      if (ui.storageError) {
        ui.storageError = ''
        draw()
      }
      return
    case 'requestClose':
      requestClose()
      return
  }
  const l = ui.lookup
  if (e.id === l.id) {
    if (e.type === 'result') l.text = e.text
    if (e.type === 'done') {
      l.id = ''
      l.error = e.error || (e.cancelled ? 'Lookup stopped.' : '')
    }
    draw()
    return
  }
  const turn = db.tabs.map((s) => s.turns.at(-1)).find((t) => t?.id === e.id)
  const run = turn || db.probes.find((p) => p.id === e.id)
  if (!run?.phase) return
  if (
    turn?.startedThinking &&
    (e.type === 'delta' || e.type === 'done' || e.type === 'usage' || e.type === 'approval')
  ) {
    turn.thinkingMs = (turn.thinkingMs || 0) + (Date.now() - turn.startedThinking)
    delete turn.startedThinking
  }
  switch (e.type) {
    case 'reserve':
      authorizeSpend(e)
      break
    case 'phase':
      run.phase = e.phase
      if (turn && e.phase === 'thinking') turn.startedThinking ??= Date.now()
      break
    case 'delta':
      if (turn) {
        turn.text += e.text
        turn.phase = 'answering'
      }
      break
    case 'usage': {
      const usage = {
        ...e.usage,
        at: Date.now(),
        prices: holds.get(e.id)?.prices ?? rateFor(e.usage.provider, e.usage.model),
      }
      settle(e.id, usage)
      run.usage.push(usage)
      const worker = turn?.workers?.findLast((w) => w.state === 'Running')
      if (usage.agent && worker) {
        worker.usage = usage
        worker.state = 'Complete'
      }
      break
    }
    case 'check':
      if (run.usage.length) run.usage.at(-1)!.correct = e.correct
      break
    case 'approval':
      if (turn) {
        turn.approval = { token: e.token, name: e.name, args: e.args, preview: e.preview }
        turn.phase = 'approval'
      }
      break
    case 'tool':
      if (turn) {
        turn.calls.push({ name: e.name, text: e.text, allowed: e.allowed })
        if (turn.text) turn.text += '\n\n'
      }
      break
    case 'done':
      if (holds.delete(e.id)) notify('Reserved cost retained because usage was not returned.')
      if (turn)
        for (const worker of turn.workers ?? [])
          if (worker.state === 'Running') worker.state = e.cancelled ? 'Stopped' : 'Failed'
      run.wallMs = Math.max(0, Date.now() - run.at)
      delete run.phase
      if (turn) delete turn.approval
      run.error = e.error || undefined
      run.cancelled = e.cancelled
      break
  }
  draw(e.type === 'done' || e.type === 'check' || e.type === 'usage')
}
export function boot(render: () => void) {
  renderApp = render
  window.redloopEvent = receive
  post('boot')
}

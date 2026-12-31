import { evidence, processEvidence } from './evidence'
import {
  acceptCatalog,
  available,
  effective,
  loadAll,
  exactMention,
  routes,
  supportsTools,
  type Catalog,
  type Model,
  type Route,
} from './catalog'
export type Page = 'chat' | 'tools' | 'research' | 'cache' | 'settings' | 'extensions'
export type ToolId =
  'redact' | 'sarif' | 'sbom' | 'hash' | 'headers' | 'find' | 'timeline' | 'defang' | 'cvss'
export type Service = 'paper_search' | 'advisory_lookup'
type ToolName = Service | 'inspect_evidence' | 'browser_read' | 'delegate_task' | 'list_models'
type BrowserStatus = {
  enabled: boolean
  connected: boolean
  origin: string
  directory: string | null
  error?: string
}
export type Profile = { id: string; name: string; model: string; base: string; configured: boolean }
export type Usage = {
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
  prompt: string
  text: string
  calls: { name: ToolName; text: string; allowed: boolean }[]
  approval?: Approval
  startedThinking?: number
  thinkingMs?: number
}
export type Session = {
  id: string
  title: string
  pinned: boolean
  private: boolean
  at: number
  provider: string
  model: string
  research: boolean
  assist?: boolean
  cacheKey?: string
  brief?: string
  draft: string
  turns: Turn[]
}
export type Probe = Run & { provider: string; model: string; turns: number; source?: 'cli' }
type Settings = {
  theme: 'dark' | 'light' | 'system'
  motion: boolean
  stream: boolean
  privateDefault: boolean
  provider: string
  overrides: Record<string, string>
  catalogs: Record<string, Catalog>
  hidden: Record<string, string[]>
  custom: Record<string, string[]>
  favorites: Route[]
  collapsed: boolean
}
type Workspace = { version: 1; tabs: Session[]; active: string; probes: Probe[]; settings: Settings }
type Modal =
  | { kind: 'palette' }
  | { kind: 'rename' | 'delete'; id: string }
  | { kind: 'close' | 'clear' | 'clearTests' | 'unsaved' }
  | { kind: 'model'; id: string }
  | { kind: 'probe'; provider: string; model: string; turns: number }
type Incoming =
  | { type: 'boot'; profiles: Profile[]; state: Workspace | null; error: string | null; check: boolean }
  | { type: 'profiles'; profiles: Profile[] }
  | { type: 'catalog'; provider: string; models?: Model[]; error?: string }
  | ({ type: 'browser' } & BrowserStatus)
  | { type: 'page'; text?: string; error?: string }
  | { type: 'inspect'; id: string; token: number; args: Record<string, unknown> }
  | { type: 'window'; maximized: boolean }
  | { type: 'requestClose' }
  | { type: 'storageError'; error: string; quit?: boolean }
  | { type: 'saved'; quit: boolean }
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
  theme: 'dark',
  motion: true,
  stream: true,
  privateDefault: false,
  provider: 'sable',
  overrides: {},
  catalogs: {},
  hidden: {},
  custom: {},
  favorites: [],
  collapsed: false,
}
export const db: Workspace = { version: 1, tabs: [], active: '', probes: [], settings }
export const ui = {
  ready: false,
  check: false,
  maximized: false,
  page: 'chat' as Page,
  tool: null as ToolId | null,
  modal: null as Modal | null,
  profiles: [] as Profile[],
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
export const pending = (s: Session) => (s.turns.at(-1)?.phase ? s.turns.at(-1) : undefined)
export const currentProbe = () => db.probes.find((p) => p.phase)
export const sortedTabs = () =>
  db.tabs.slice().sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at)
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
function flush(quit = false) {
  clearTimeout(saveTimer)
  if (ui.locked || !ui.ready) return
  const tabs = db.tabs.filter((s) => !s.private)
  const state: Workspace = {
    ...db,
    tabs,
    active: tabs.some((t) => t.id === db.active) ? db.active : tabs[0]?.id || '',
  }
  const encoded = JSON.stringify({ op: 'save', state, quit }, (key, value) =>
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
    selectUsage(running?.id ?? (current.turns.length ? current.id : (db.probes[0]?.id ?? current.id)))
  }
  draw()
  if (page === 'chat') focusDraft()
}
export function selectTab(id: string) {
  if (!db.tabs.some((t) => t.id === id)) return
  db.active = id
  draw(true)
  show('chat')
}
function blank(id: string, privateMode: boolean): Session {
  return {
    id: uid(),
    at: Date.now(),
    title: '',
    pinned: false,
    private: privateMode,
    research: false,
    assist: true,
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
export function reuseSetup(s: Session) {
  if (!available(s)) return notify('Enable this model first.')
  const copy = newSession(s.provider, s.private)
  copy.model = s.model
  copy.assist = s.assist
  copy.research = s.research
  copy.cacheKey = s.cacheKey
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
  for (const s of db.tabs) post('forget', { id: s.id })
  evidence.clear()
  db.tabs = []
  db.probes = []
  ui.scratchKey++
  ui.lookup = { service: 'paper_search', query: '', text: '', error: '', id: '' }
  newSession()
  flush()
}
export function chooseModel(s: Session, id: string, model: string) {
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
export function submit(s: Session) {
  const prompt = s.draft.trim()
  if (!prompt || pending(s)) return
  if (bytes(prompt) > maxMessage) return notify('Shorten the message to 256 KiB or less.')
  if (!available(s)) return modal({ kind: 'model', id: s.id })
  const mention = exactMention(prompt)
  if (prompt.startsWith('@') && !mention)
    return notify('Choose an enabled model after @, then enter its task.')
  if (mention && (!available(mention.target) || !mention.task))
    return notify('Choose an enabled subagent and include a task.')
  if (mention && [...mention.task].length > 8000)
    return notify('Limit subagent tasks to 8,000 characters.')
  if (!s.turns.length && !supportsTools(s)) {
    s.assist = false
    s.research = false
  }
  const history = s.turns.filter(finished)
  const prior = history.flatMap((t) => [
    { role: 'user', content: t.prompt },
    { role: 'assistant', content: t.text },
  ])
  const turn: Turn = { ...newRun(), prompt, text: '', calls: [] }
  const job = {
    id: turn.id,
    tab: s.id,
    kind: 'chat',
    provider: s.provider,
    model: s.model,
    stream: settings.stream,
    research: s.research,
    assist: !!s.assist,
    evidence: evidence.has(s.id),
    routes: s.assist || mention ? routes() : [],
    delegate: mention?.target,
    cacheKey: s.cacheKey || '',
    brief: s.brief || '',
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
  post('approve', { id: turn.id, token: turn.approval.token, allow })
  delete turn.approval
  turn.phase = 'waiting'
  draw()
}
export function startProbe(provider: string, model: string, turns: number) {
  if (currentProbe()) return
  if (!available({ provider, model })) return notify('Enable this model in Settings first.')
  const probe: Probe = { ...newRun(), provider, model, turns }
  db.probes.unshift(probe)
  ui.filter = probe.id
  show('cache')
  post('start', { job: { id: probe.id, kind: 'probe', provider, model, turns } })
  draw(true)
}
export function lookup() {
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
  db.tabs = workspace.tabs.filter((t) => !t.private)
  for (const s of db.tabs) s.assist ??= !s.turns.length
  db.probes = workspace.probes
  db.active = workspace.active
  for (const run of [...db.tabs.flatMap((s) => s.turns), ...db.probes]) {
    if (run.phase) {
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
      ui.storageError = e.error || ''
      ui.locked = !!e.error
      restore(e.state)
      if (!profile(settings.provider)) settings.provider = ui.profiles[0].id
      if (!db.tabs.length) db.tabs.push(blank(settings.provider, settings.privateDefault))
      if (!active()) db.active = sortedTabs()[0].id
      ui.probeProvider = settings.provider
      ui.ready = true
      renderApp()
      return
    case 'browser':
      if (!e.connected || ui.browser.origin !== e.origin) {
        ui.preview = ''
        ui.previewing = false
      }
      ui.browser = e
      ui.linking = false
      draw()
      return
    case 'page':
      if (ui.previewing && ui.page === 'extensions' && ui.browser.connected)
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
      ui.storageError = e.error
      if (e.quit) {
        ui.closing = false
        modal({ kind: 'unsaved' })
      }
      draw()
      return
    case 'saved':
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
    case 'usage':
      run.usage.push({ ...e.usage, at: Date.now() })
      break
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
      run.wallMs = Math.max(0, Date.now() - run.at)
      delete run.phase
      if (turn) delete turn.approval
      run.error = e.error || undefined
      run.cancelled = e.cancelled
      break
  }
  draw(e.type === 'done' || e.type === 'check')
}
export function boot(render: () => void) {
  renderApp = render
  window.redloopEvent = receive
  post('boot')
}

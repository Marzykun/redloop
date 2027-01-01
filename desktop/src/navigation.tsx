import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import {
  BookOpen,
  ChevronRight,
  Copy,
  Database,
  FolderKanban,
  Ellipsis,
  EyeOff,
  KeyRound,
  Keyboard,
  MessageSquare,
  Minus,
  PanelLeft,
  Puzzle,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Square,
  SquarePen,
  Trash2,
  X,
} from 'lucide-preact'
import {
  active,
  bytes,
  reuseSetup,
  clearHistory,
  closeNow,
  db,
  draw,
  labels,
  modal,
  newSession,
  notify,
  pending,
  post,
  project,
  inProject,
  openProject,
  profile,
  removeTab,
  requestClose,
  selectTab,
  settings,
  show,
  sortedTabs,
  startProbe,
  ui,
  type Session,
} from './store'
import { toolkit } from './tools'
import { ModelSelect } from './models'
import { Dialog, IconButton, Options } from './common'
import { PricesDialog, ProviderDialog } from './providers'
import { SessionMeter } from './usage'

const navItems = [
  { page: 'projects', icon: FolderKanban },
  { page: 'tools', icon: ShieldCheck },
  { page: 'research', icon: BookOpen },
  { page: 'cache', icon: Database },
] as const
const dismiss = () => modal(null)
export const title = (s: Session) => s.title || 'New session'
export function collapse() {
  settings.collapsed = !settings.collapsed
  draw(true)
}
export function cycleTab(step: number) {
  const tabs = sortedTabs()
  const i = tabs.indexOf(active())
  selectTab(tabs[(i + step + tabs.length) % tabs.length].id)
}

function SessionList({ compact }: { compact: boolean }) {
  const tabs = sortedTabs()
  const current = active()
  const tablist = useRef<HTMLDivElement>(null)
  const marker = useRef<HTMLDivElement>(null)
  const position = tabs.indexOf(current)
  const pins = tabs.filter((s) => s.pinned).length
  useLayoutEffect(() => {
    const selected = tablist.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
    if (!selected) return
    marker.current!.style.transform = 'translateY(' + selected.parentElement!.offsetTop + 'px)'
    selected.scrollIntoView({ block: 'nearest' })
  }, [current.id, ui.page, position, pins])
  const move = (e: KeyboardEvent) => {
    const items = Array.from(tablist.current!.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
    const index = items.indexOf(e.target as HTMLButtonElement)
    if (index < 0) return
    const destination = (
      {
        ArrowUp: (index - 1 + items.length) % items.length,
        ArrowDown: (index + 1) % items.length,
        Home: 0,
        End: items.length - 1,
      } as Record<string, number>
    )[e.key]
    if (destination === undefined) return
    e.preventDefault()
    selectTab(tabs[destination].id)
    requestAnimationFrame(() => items[destination].focus())
  }
  return (
    <div
      class="sessions"
      ref={tablist}
      role="tablist"
      aria-orientation="vertical"
      aria-label="Sessions"
      onKeyDown={move}
    >
      <div ref={marker} class={'tab-marker' + (ui.page === 'chat' ? ' on' : '')} aria-hidden="true" />
      {tabs.map((s, i) => {
        const selected = ui.page === 'chat' && s.id === current.id
        const job = pending(s)
        const waiting = job?.phase === 'approval'
        const Icon = s.pinned ? Pin : s.private ? EyeOff : MessageSquare
        const label = title(s)
        const status = waiting ? ' · Approval needed' : job ? ' · Running' : s.private ? ' · Private' : ''
        return (
          <div
            key={s.id}
            class={
              'tab-row' +
              (selected ? ' current' : '') +
              (s.pinned && !tabs[i + 1]?.pinned && i < tabs.length - 1 ? ' last-pin' : '')
            }
          >
            <button
              class="tab"
              role="tab"
              aria-label={label + status}
              aria-selected={selected}
              aria-controls={selected ? 'conversation' : undefined}
              title={label + ' · ' + (profile(s.provider)?.name || 'Removed provider') + status}
              tabIndex={s === current ? 0 : -1}
              onClick={() => selectTab(s.id)}
              onDblClick={() => modal({ kind: 'rename', id: s.id })}
              onContextMenu={(e) => {
                e.preventDefault()
                modal({ kind: 'rename', id: s.id })
              }}
            >
              {job ? <span class={waiting ? 'await' : 'spinner'}>{waiting ? '!' : ''}</span> : <Icon />}
              <span class="clip nav-copy">{label}</span>
            </button>
            {!compact && (
              <IconButton
                label={'Session options for ' + label}
                extra="more"
                onClick={() => modal({ kind: 'rename', id: s.id })}
              >
                <Ellipsis />
              </IconButton>
            )}
          </div>
        )
      })}
    </div>
  )
}
export function Sidebar() {
  const compact = settings.collapsed
  const count = ui.profiles.filter((p) => p.configured).length
  return (
    <aside class={'sidebar' + (compact ? ' compact' : '')}>
      <div class="brand" onMouseDown={drag} onDblClick={maximize}>
        <img src="./logo.svg" width="23" height="23" alt="" />
        <strong class="nav-copy">Redloop</strong>
        <div class="spacer" />
        <IconButton label="Toggle sidebar (Ctrl+B)" onClick={collapse}>
          <PanelLeft />
        </IconButton>
      </div>
      <nav aria-label="Workspace">
        <button
          class="nav-item new-session"
          title="New session (Ctrl+N)"
          aria-label="New session"
          onClick={() => newSession()}
        >
          <Plus />
          <span class="nav-copy">New session</span>
          <kbd>Ctrl N</kbd>
        </button>
        <button
          class="nav-item"
          aria-label="Search and commands"
          title="Search and commands (Ctrl+K)"
          onClick={() => modal({ kind: 'palette' })}
        >
          <Search />
          <span class="nav-copy">Search</span>
          <kbd>Ctrl K</kbd>
        </button>
        {navItems.map(({ page, icon: Icon }) => (
          <button
            key={page}
            class={'nav-item' + (ui.page === page ? ' active' : '')}
            title={labels[page]}
            aria-label={labels[page]}
            aria-current={ui.page === page ? 'page' : undefined}
            onClick={() => show(page)}
          >
            <Icon />
            <span class="nav-copy clip">{page === 'projects' ? project().name : labels[page]}</span>
            {page === 'projects' && <kbd>{project().localOnly ? 'Local' : 'Projects'}</kbd>}
            {((page === 'research' && ui.lookup.id) ||
              (page === 'cache' && db.probes.some((p) => p.phase))) && <span class="spinner" />}
          </button>
        ))}
      </nav>
      <div class="sessions-heading">
        <span class="nav-copy">Sessions</span>
        <span class="count nav-copy">{sortedTabs().length}</span>
      </div>
      <SessionList compact={compact} />
      <div class="side-bottom">
        <SessionMeter compact={compact} />
        <button
          class={'nav-item' + (ui.page === 'extensions' ? ' active' : '')}
          title="Extensions"
          aria-label="Extensions"
          onClick={() => show('extensions')}
        >
          <Puzzle />
          <span class="nav-copy">Extensions</span>
          {ui.browser.connected && <i class="dot ok" />}
        </button>
        <button
          class={'nav-item' + (ui.page === 'settings' ? ' active' : '')}
          title="Settings (Ctrl+,)"
          aria-label="Settings"
          onClick={() => show('settings')}
        >
          <Settings2 />
          <span class="nav-copy">Settings</span>
          <kbd>Ctrl ,</kbd>
        </button>
        <button
          class="provider-indicator"
          aria-label="Provider settings"
          title={count + ' of ' + ui.profiles.length + ' providers configured'}
          onClick={() => show('settings')}
        >
          <i class={'dot' + (count ? ' ok' : '')} />
          <span class="nav-copy">
            {count} {count === 1 ? 'provider' : 'providers'} configured
          </span>
          <ChevronRight />
        </button>
      </div>
    </aside>
  )
}
function drag(e: MouseEvent) {
  if (e.button === 0 && e.detail === 1 && !(e.target as HTMLElement).closest('button')) post('drag')
}
function maximize(e: MouseEvent) {
  if (!(e.target as HTMLElement).closest('button')) post('maximize')
}

export function Titlebar() {
  const s = active()
  const tool = toolkit.find((t) => t.id === ui.tool)
  const chat = ui.page === 'chat'
  return (
    <header class="titlebar" onMouseDown={drag} onDblClick={maximize}>
      <div class="crumbs">
        {chat ? (
          <>
            <button class="crumb" onClick={() => modal({ kind: 'palette' })}>
              Sessions
            </button>
            <ChevronRight />
            <button
              class="crumb here clip"
              title="Session options"
              onClick={() => modal({ kind: 'rename', id: s.id })}
            >
              {title(s)}
            </button>
          </>
        ) : (
          <>
            <button class="crumb" onClick={() => selectTab(s.id)}>
              Workspace
            </button>
            <ChevronRight />
            <button class={'crumb clip' + (!tool ? ' here' : '')} onClick={() => show(ui.page)}>
              {labels[ui.page]}
            </button>
            {tool && (
              <>
                <ChevronRight />
                <span class="here clip">{tool.title}</span>
              </>
            )}
          </>
        )}
      </div>
      <div class="spacer" />
      {chat && (
        <IconButton
          label={s.private ? 'Private session' : 'Make session private'}
          active={s.private}
          onClick={() => {
            if (s.turns.length)
              return notify(
                s.private
                  ? 'Private session. Its history stays in memory.'
                  : 'Choose private mode in a new session before sending.',
              )
            s.private = !s.private
            draw(true)
            notify(
              s.private
                ? 'Private session. History stays in memory.'
                : 'This session will be saved locally.',
            )
          }}
        >
          <EyeOff />
        </IconButton>
      )}
      <IconButton label="Command palette (Ctrl+K)" onClick={() => modal({ kind: 'palette' })}>
        <Keyboard />
      </IconButton>
      <div class="window-buttons">
        <IconButton label="Minimize" onClick={() => post('minimize')}>
          <Minus />
        </IconButton>
        <IconButton label={ui.maximized ? 'Restore window' : 'Maximize'} onClick={() => post('maximize')}>
          {ui.maximized ? <Copy /> : <Square />}
        </IconButton>
        <IconButton label="Close Redloop" extra="quit" onClick={requestClose}>
          <X />
        </IconButton>
      </div>
    </header>
  )
}
export function Borders() {
  return !ui.maximized ? (
    <>
      {['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'].map((edge) => (
        <div
          key={edge}
          class={'resize ' + edge}
          onMouseDown={(e) => {
            if (e.button === 0) post('resize', { edge })
          }}
        />
      ))}
    </>
  ) : null
}
function SessionSettings({ s }: { s: Session }) {
  const locked = s.turns.some((t) => !t.direct)
  const [mode, setMode] = useState(s.economy == null ? 'default' : s.economy ? 'economy' : 'standard')
  const [name, setName] = useState(s.title)
  const [key, setKey] = useState(s.cacheKey || '')
  const [route, setRoute] = useState(s.martRoute || '')
  const [brief, setBrief] = useState(s.brief || '')
  return (
    <Dialog title="Session options" onClose={dismiss} extra="session-options">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (bytes(brief) > 256 * 1024) return notify('Keep the session brief under 256 KiB.')
          s.brief = brief.trim()
          s.title = name.trim()
          s.cacheKey = key
          s.martRoute = s.provider === 'martllm' && route ? route.trim() : undefined
          s.economy = mode === 'default' ? undefined : mode === 'economy'
          dismiss()
          draw(true)
        }}
      >
        <label class="form-label">
          Session name
          <input
            class="field"
            data-first
            placeholder="New session"
            value={name}
            maxLength={100}
            onInput={(e) => setName(e.currentTarget.value)}
          />
        </label>
        <div class="session-info">
          <strong>{profile(s.provider)?.name || 'Removed provider'}</strong>
          <code>{s.model}</code>
          <span>
            {s.private ? 'Private · Memory only' : 'Saved locally'} ·{' '}
            {s.research ? 'Research on' : 'Research off'}
          </span>
        </div>
        <div class="line-row">
          <span class="grow">Request limits</span>
          <Options
            label="Session request limits"
            value={mode}
            options={[
              ['default', 'Default · ' + (settings.economy ? 'Economy' : 'Standard')],
              ['economy', 'Economy'],
              ['standard', 'Standard'],
            ]}
            onChange={setMode}
          />
        </div>
        {(!locked || s.brief) && (
          <label class="form-label">
            Session brief (optional)
            <textarea
              class="field brief-input"
              rows={3}
              aria-label="Session brief"
              readOnly={locked}
              placeholder="Background or a rubric to reuse across reviews…"
              value={brief}
              onInput={(e) => setBrief(e.currentTarget.value)}
            />
            <span class="small muted">
              Included with the first parent message to {profile(s.provider)?.name || 'the session model'}
              . Stays fixed after sending. Subagents receive only their assigned task.
            </span>
          </label>
        )}
        {s.provider === 'martllm' && (
          <label class="form-label">
            MartLLM upstream route (optional)
            <input
              class="field mono"
              aria-label="MartLLM upstream route"
              value={route}
              disabled={locked}
              spellcheck={false}
              maxLength={64}
              pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,63}"
              title="Enter a MartLLM route ID made of letters, digits, dots, dashes and underscores."
              placeholder="Automatic · enter a route ID to pin"
              onInput={(e) => setRoute(e.currentTarget.value)}
            />
            <span class="small muted">
              Use a MartLLM provider route ID to pin parent requests and turn off fallback. Price and
              availability can change. The server determines cache hits.
            </span>
          </label>
        )}
        {(!locked || s.cacheKey) && (
          <label class="form-label">
            Cache label (optional)
            <input
              class="field mono"
              aria-label="Cache label"
              value={key}
              disabled={locked}
              maxLength={64}
              placeholder="e.g. review-v1"
              onInput={(e) => setKey(e.currentTarget.value)}
              pattern="[a-zA-Z0-9._\-]{1,64}"
              title="Use letters, digits, dots, dashes and underscores."
            />
            <span class="small muted">
              Sent as prompt_cache_key. Use a non-secret, stable label only if your provider supports it.
            </span>
          </label>
        )}
        {s.turns.length > 0 && (
          <button
            class="quiet reuse-setup"
            type="button"
            title="Reuse the model, route, tools, brief and cache label in a new tab without messages or files"
            onClick={() => reuseSetup(s)}
          >
            <Copy />
            New session with same setup
          </button>
        )}
        <div class="actions wrap">
          <button
            class="btn"
            type="button"
            onClick={() => {
              s.pinned = !s.pinned
              dismiss()
              draw(true)
            }}
          >
            {s.pinned ? <PinOff /> : <Pin />}
            {s.pinned ? 'Unpin' : 'Pin'} session
          </button>
          <button
            class="quiet danger"
            type="button"
            disabled={!!pending(s)}
            onClick={() => modal({ kind: 'delete', id: s.id })}
          >
            <Trash2 />
            Delete
          </button>
          <div class="spacer" />
          <button class="btn primary" type="submit">
            Save
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function Palette() {
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const s = active()
  const items = [
    { title: 'New session', detail: 'Ctrl N', icon: Plus, run: () => newSession() },
    {
      title: 'New private session',
      detail: 'Ctrl Shift N',
      icon: EyeOff,
      run: () => newSession(settings.provider, true),
    },
    {
      title: 'Choose model',
      detail: 'Ctrl M',
      icon: KeyRound,
      run: () => modal({ kind: 'model', id: s.id }),
    },
    ...(['Models', 'Memory', 'Agents', 'Report'] as const).map((page) => ({
      title: 'Project ' + page,
      detail: project().name,
      icon: FolderKanban,
      run: () => openProject(page),
    })),
    ...sortedTabs().map((t) => ({
      title: title(t),
      detail: 'Session · ' + (profile(t.provider)?.name || 'Removed provider'),
      icon: t.pinned ? Pin : MessageSquare,
      run: () => selectTab(t.id),
    })),
    ...navItems.map(({ page, icon }) => ({
      title: labels[page],
      detail: 'Workspace',
      icon,
      run: () => show(page),
    })),
    ...toolkit.map((t) => ({
      title: t.title,
      detail: 'Local tool',
      icon: t.icon,
      run: () => show('tools', t.id),
    })),
    {
      title: 'Session options',
      detail: 'F2',
      icon: SquarePen,
      run: () => modal({ kind: 'rename', id: s.id }),
    },
    {
      title: 'Extensions',
      detail: 'Browser tab · Chrome & Edge',
      icon: Puzzle,
      run: () => show('extensions'),
    },
    { title: 'Settings', detail: 'Ctrl ,', icon: Settings2, run: () => show('settings') },
    { title: 'Toggle sidebar', detail: 'Ctrl B', icon: PanelLeft, run: collapse },
  ].filter((item) => (item.title + ' ' + item.detail).toLowerCase().includes(query.trim().toLowerCase()))
  useEffect(() => {
    list.current?.children[cursor]?.scrollIntoView({ block: 'nearest' })
  }, [cursor])
  function invoke(index: number) {
    if (!items[index]) return
    dismiss()
    items[index].run()
  }
  return (
    <Dialog title="Search and commands" extra="palette" onClose={dismiss}>
      <label class="field-icon">
        <Search />
        <input
          data-first
          role="combobox"
          aria-label="Search sessions and commands"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls="choices"
          aria-activedescendant={items.length ? 'choice' + cursor : undefined}
          placeholder="Search sessions, tools or commands…"
          value={query}
          onInput={(e) => {
            setQuery(e.currentTarget.value)
            setCursor(0)
          }}
          onKeyDown={(e) => {
            if (!items.length || e.isComposing) return
            if (e.key === 'Enter') {
              e.preventDefault()
              invoke(cursor)
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setCursor((cursor + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length)
            }
          }}
        />
      </label>
      <div class="palette-items" ref={list} role="listbox" id="choices" aria-label="Commands">
        {items.map((item, i) => (
          <button
            type="button"
            key={item.title + i}
            id={'choice' + i}
            tabIndex={-1}
            role="option"
            aria-selected={cursor === i}
            onMouseMove={() => {
              if (cursor !== i) setCursor(i)
            }}
            onClick={() => invoke(i)}
          >
            <item.icon />
            <span class="grow clip">{item.title}</span>
            <small>{item.detail}</small>
          </button>
        ))}
      </div>
      {!items.length && <p class="muted">No matching sessions or commands.</p>}
      <p class="keys">
        <kbd>↑</kbd>
        <kbd>↓</kbd> Navigate <kbd>Enter</kbd> Open <kbd>Esc</kbd> Close
      </p>
    </Dialog>
  )
}
export function ModalLayer() {
  const m = ui.modal
  if (!m) return null
  if (m.kind === 'unsaved')
    return (
      <Dialog title="Some changes could not be saved" onClose={dismiss}>
        <p>{ui.storageError} Your previous saved copy is intact.</p>
        <div class="actions end">
          <button data-first class="btn" onClick={dismiss}>
            Keep working
          </button>
          <button class="btn destructive" onClick={() => post('close')}>
            Quit without saving
          </button>
        </div>
      </Dialog>
    )
  if (m.kind === 'palette') return <Palette />
  if (m.kind === 'provider') return <ProviderDialog {...m} />
  if (m.kind === 'prices') return <PricesDialog route={m.route} />
  if (m.kind === 'model') return <ModelSelect s={db.tabs.find((t) => t.id === m.id)!} />
  if (m.kind === 'rename') return <SessionSettings s={db.tabs.find((t) => t.id === m.id)!} />
  if (m.kind === 'probe')
    return (
      <Dialog title="Run a live cache test?" onClose={dismiss}>
        <p>
          Send up to <strong>{m.turns} synthetic requests</strong> to {profile(m.provider)?.name}. This
          uses API credit. No local files, session history or tools are included.
        </p>
        <p class="mono small">{m.model}</p>
        <p>
          {settings.stream ? 'Streaming with usage reporting.' : 'Non-streaming responses.'}{' '}
          {m.martRoute && 'Pinned route ' + m.martRoute + ' · No fallback.'}
        </p>
        <div class="actions end">
          <button data-first class="btn" onClick={dismiss}>
            Cancel
          </button>
          <button
            class="btn primary"
            onClick={() => startProbe(m.provider, m.model, m.turns, m.martRoute)}
          >
            Run paid test
          </button>
        </div>
      </Dialog>
    )
  const deleteSession = m.kind === 'delete' ? db.tabs.find((t) => t.id === m.id) : undefined
  const closing = m.kind === 'close'
  const tests = m.kind === 'clearTests'
  const action = closing
    ? 'Stop and quit'
    : tests
      ? 'Clear tests'
      : deleteSession
        ? 'Delete session'
        : 'Clear history'
  return (
    <Dialog title={action + '?'} onClose={dismiss}>
      <p>
        {closing
          ? 'Active requests will stop. Providers may charge for work already started.'
          : tests
            ? 'Remove saved cache diagnostics from this project. Chat sessions will be kept.'
            : deleteSession
              ? 'Remove “' +
                title(deleteSession) +
                '” and its messages from this device? This cannot be undone.'
              : 'Remove all sessions, notes, report drafts, local tool inputs and cache tests in ' +
                project().name +
                '? Daily spend totals are retained. This cannot be undone.'}
      </p>
      <div class="actions end">
        <button data-first class="btn" onClick={dismiss}>
          Cancel
        </button>
        <button
          class="btn destructive"
          onClick={() => {
            if (closing) closeNow()
            else if (tests) {
              db.probes = db.probes.filter((p) => !inProject(p))
              ui.filter = ''
              dismiss()
              draw(true)
            } else if (deleteSession) removeTab(deleteSession)
            else clearHistory()
          }}
        >
          {action}
        </button>
      </div>
    </Dialog>
  )
}

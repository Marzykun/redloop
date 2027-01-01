import {
  available,
  displayRoute,
  isFavorite,
  loading,
  loadAll,
  routes,
  routeId,
  supportsTools,
  type Route,
} from './catalog'
import { evidence, linkFile } from './evidence'
import { memo } from 'preact/compat'
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import {
  ArrowDown,
  ArrowUp,
  AtSign,
  FileLock2,
  Star,
  UsersRound,
  Wrench,
  X,
  BookOpen,
  Brain,
  ChevronDown,
  CircleAlert,
  Copy,
  FileCheck2,
  Globe,
  Paperclip,
  ScanEye,
  Square,
} from 'lucide-preact'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import {
  active,
  addDraft,
  bytes,
  cancel,
  copy,
  decide,
  directReply,
  economy,
  draw,
  finished,
  maxMessage,
  modal,
  notify,
  pending,
  pluginOn,
  openProject,
  ui,
  profile,
  services,
  show,
  submit,
  type Session,
  type Turn,
} from './store'
import { duration, Elapsed, IconButton, num } from './common'
import { ExchangeUsage } from './usage'
import { aggregate } from './metrics'
import { readText } from './inspect'

function Wordmark() {
  return (
    <svg class="wordmark" viewBox="0 0 45 10" role="img" aria-label="redloop">
      <g fill="var(--accent)">
        <path d="M0 2h2v1h1V2h2v2H3v1H2v3H0z" />
        <path fill-rule="evenodd" d="M6 3h1V2h4v1h1v3H8v.65h4V8H7V7H6zm2 .4v1.2h2V3.4z" />
        <path fill-rule="evenodd" d="M13 3h1V2h3V0h2v8h-5V7h-1zm2 .75V6.3h2V3.75z" />
      </g>
      <g fill="currentColor">
        <path d="M20 0h2v6.25h1V8h-2V7h-1z" />
        {[24, 31].map((x) => (
          <path
            key={x}
            transform={'translate(' + x + ' 2)'}
            fill-rule="evenodd"
            d="M0 1h1V0h4v1h1v4H5v1H1V5H0zm2 .75v2.5h2v-2.5z"
          />
        ))}
        <path fill-rule="evenodd" d="M38 2h5v1h1v4h-1v1h-3v2h-2zm2 1.75v2.5h2v-2.5z" />
      </g>
    </svg>
  )
}

// Render a small Markdown subset. Prevent images, resource loads, HTML controls
// and navigation. Copying a link is always an explicit user action.
function safeMarkdown(src: string) {
  const raw = marked.parse(src, { async: false, gfm: true, breaks: true })
  const fragment = DOMPurify.sanitize(raw, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: [
      'p',
      'strong',
      'em',
      'del',
      'code',
      'pre',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'br',
      'ul',
      'ol',
      'li',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
      'blockquote',
      'hr',
      'a',
    ],
    ALLOWED_ATTR: ['href'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  })
  if (!fragment) return null
  for (const a of fragment.querySelectorAll('a')) {
    const href = a.getAttribute('href') || ''
    a.removeAttribute('href')
    if (/^https?:\/\/[^\s]+$/i.test(href)) {
      a.setAttribute('title', 'Copy link · ' + href)
      a.setAttribute('role', 'button')
      a.setAttribute('tabindex', '0')
      a.dataset.link = href
    }
  }
  const container = document.createElement('div')
  container.append(fragment)
  return container.innerHTML
}
const Markdown = memo(function Markdown({ text }: { text: string }) {
  const html = useMemo(() => {
    if (text.length > 160_000) return null
    try {
      return safeMarkdown(text)
    } catch {
      return null
    }
  }, [text])
  if (html === null) return <div class="plain">{text}</div>
  const link = (e: Event) => {
    const el = (e.target as HTMLElement)?.closest<HTMLElement>('[data-link]')
    if (el?.dataset.link) {
      e.preventDefault()
      copy(el.dataset.link)
    }
  }
  return (
    <div
      class="prose"
      onClick={link}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') link(e)
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
})
function Approval({ turn, s }: { turn: Turn; s: Session }) {
  const a = turn.approval!
  const agent = a.name === 'delegate_task'
  const preview = typeof a.preview === 'string'
  const parent = profile(s.provider)?.name || s.provider
  const target = agent ? profile(String(a.args.provider))?.name || String(a.args.provider) : ''
  const title = agent
    ? 'Ask a subagent on ' + target + '?'
    : preview
      ? 'Share this excerpt with ' + parent + '?'
      : 'Allow a lookup on ' + services[a.name] + '?'
  const detail = agent
    ? turn.direct
      ? 'One request to ' +
        target +
        '. Only this task is sent. The reply stays out of the parent conversation.'
      : 'Only this task goes to the subagent. Its answer returns to ' +
        parent +
        '. Both providers may charge for the requests.'
    : preview
      ? 'Review the full excerpt. If approved, it becomes part of this conversation.'
      : 'The query goes to ' + services[a.name] + '. Its response returns to ' + parent + '.'
  return (
    <div class="approval">
      <strong>
        {agent ? <UsersRound /> : a.name === 'inspect_evidence' ? <FileLock2 /> : <Globe />}
        {title}
      </strong>
      {agent && (
        <div class="approval-route">
          {String(a.args.model)} ({target})
        </div>
      )}
      {preview && (
        <div class="approval-route">
          {services[a.name]} · {String(a.args.operation ?? a.args.view ?? 'text')}
        </div>
      )}
      <code dir="auto">
        {agent ? String(a.args.task) : (a.preview ?? JSON.stringify(a.args, null, 2))}
      </code>
      <p>{detail}</p>
      <div class="actions">
        <button class="btn" onClick={() => decide(turn, false)}>
          Deny
        </button>
        <button class="btn primary" onClick={() => decide(turn, true)}>
          Allow once
        </button>
      </div>
    </div>
  )
}

function Exchange({ turn, s }: { turn: Turn; s: Session }) {
  const u = aggregate(turn.usage)
  const author = turn.direct ?? s
  const p = profile(author.provider)
  const failed = turn.error || turn.cancelled
  return (
    <article class="exchange">
      <section class="user-message">
        <div class="plain">{turn.prompt}</div>
        <IconButton label="Copy message" onClick={() => copy(turn.prompt)}>
          <Copy />
        </IconButton>
      </section>
      <section class="assistant-message">
        <div class="response-head">
          <img src="./logo.svg" alt="" width="19" height="19" />
          <strong>{p?.name || 'Removed provider'}</strong>
          <span class="mono clip">{author.model}</span>
          {turn.direct && <span class="small muted">Direct reply</span>}
        </div>
        {(turn.thinkingMs != null || !!u.reasoning) && (
          <details class="thinking">
            <summary>
              <Brain />
              Thinking complete
              {turn.thinkingMs != null && turn.thinkingMs >= 100 ? ' · ' + duration(turn.thinkingMs) : ''}
              {u.reasoning != null ? ' · ' + num(u.reasoning) + ' tokens' : ''}
              <ChevronDown />
            </summary>
            <p>
              Reasoning is kept separate from the answer. Time covers the observed thinking phase. Token
              counts come from the provider.
            </p>
          </details>
        )}
        {turn.calls.map((call, i) => (
          <details key={i} class="thinking">
            <summary>
              {call.name === 'delegate_task' ? (
                <UsersRound />
              ) : call.name === 'inspect_evidence' ? (
                <FileLock2 />
              ) : (
                <Globe />
              )}
              {services[call.name]}{' '}
              {call.allowed
                ? call.name === 'delegate_task'
                  ? '· ' + call.text.split('\n')[0]
                  : ''
                : '· skipped'}
              <ChevronDown />
            </summary>
            <pre>{call.text}</pre>
          </details>
        ))}
        {turn.text &&
          (turn.phase ? <div class="plain streaming">{turn.text}</div> : <Markdown text={turn.text} />)}
        {turn.phase && turn.phase !== 'answering' && turn.phase !== 'approval' && (
          <div class="working" role="status">
            <i />
            {turn.phase === 'thinking'
              ? 'Thinking'
              : turn.phase === 'research'
                ? 'Looking up sources'
                : turn.phase === 'delegating'
                  ? 'Waiting for subagent'
                  : turn.phase === 'inspecting'
                    ? 'Inspecting locally'
                    : 'Waiting for response'}{' '}
            <Elapsed start={turn.startedThinking || turn.at} />
          </div>
        )}
        {turn.approval && <Approval turn={turn} s={s} />}
        {failed && (
          <div class="failure">
            <div class="line-row">
              <CircleAlert />
              <span>{turn.error || 'Stopped. This turn is excluded from follow-up requests.'}</span>
            </div>
            <button class="inline" onClick={() => addDraft(turn.prompt)}>
              Put message back in draft
            </button>
          </div>
        )}
        {finished(turn) && !turn.text.trim() && (
          <p class="muted">The provider returned no visible answer.</p>
        )}
        {!turn.phase && (
          <div class="response-foot">
            {turn.text && (
              <IconButton label="Copy answer" onClick={() => copy(turn.text)}>
                <Copy />
              </IconButton>
            )}
            {finished(turn) && turn.text && !s.private && (
              <IconButton
                label="Save answer to project memory"
                onClick={() => {
                  if (ui.noteDraft) {
                    openProject('Memory')
                    return notify('Save or cancel the unfinished note first.')
                  }
                  ui.noteDraft = {
                    id: crypto.randomUUID(),
                    title: (s.title || 'Chat note').slice(0, 120),
                    source:
                      (p?.name || 'Model') +
                      ' / ' +
                      author.model +
                      ' · ' +
                      new Date(turn.at).toLocaleString(),
                    text: turn.text,
                    at: Date.now(),
                    include: false,
                  }
                  openProject('Memory')
                }}
              >
                <BookOpen />
              </IconButton>
            )}
            <ExchangeUsage turn={turn} s={s} />
          </div>
        )}
      </section>
    </article>
  )
}
// Completed exchanges are immutable. Stream updates should only redraw the last response.
const PastExchange = memo(Exchange)
const scrollPosition = new Map<string, number>()
function Transcript({ s }: { s: Session }) {
  const ref = useRef<HTMLDivElement>(null)
  const [back, setBack] = useState(false)
  const last = s.turns.at(-1)!
  const keepBottom = () => {
    const node = ref.current!
    if (!scrollPosition.has(s.id)) node.scrollTop = node.scrollHeight
  }
  useLayoutEffect(() => {
    const node = ref.current!
    const position = scrollPosition.get(s.id)
    node.scrollTop = position ?? node.scrollHeight
    const observer = new ResizeObserver(keepBottom)
    observer.observe(node.firstElementChild!)
    return () => observer.disconnect()
  }, [s.id])
  useLayoutEffect(() => {
    keepBottom()
  }, [last.text, last.phase, last.calls.length])
  return (
    <>
      <div
        ref={ref}
        class="transcript"
        role="region"
        aria-label="Conversation"
        tabIndex={0}
        onScroll={(e) => {
          const node = e.currentTarget
          const up = node.scrollHeight - node.scrollTop - node.clientHeight > 65
          if (up) scrollPosition.set(s.id, node.scrollTop)
          else scrollPosition.delete(s.id)
          if (back !== up) setBack(up)
        }}
      >
        <div class="messages">
          {s.turns.map((turn) =>
            turn.phase ? (
              <Exchange key={turn.id} turn={turn} s={s} />
            ) : (
              <PastExchange key={turn.id} turn={turn} s={s} />
            ),
          )}
        </div>
      </div>
      {back && (
        <IconButton
          label="Jump to latest"
          extra="jump"
          onClick={() => {
            scrollPosition.delete(s.id)
            keepBottom()
          }}
        >
          <ArrowDown />
        </IconButton>
      )}
    </>
  )
}

function Composer({ s }: { s: Session }) {
  const input = useRef<HTMLTextAreaElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const current = pending(s)
  const p = profile(s.provider)
  const linked = useRef<HTMLInputElement>(null)
  const [dismissed, hideList] = useState(false)
  const [pick, setPick] = useState(0)
  const locked = s.turns.some((t) => !t.direct)
  const toolsOk = locked || supportsTools(s)
  const toolsOn = toolsOk && !!s.assist
  const local = evidence.get(s.id)
  const [inserting, insert] = useState(false)
  const [agentQuery, filter] = useState('')
  const prefix = s.draft.match(/^@([A-Za-z0-9_-]+)\/(\S+)\s/)
  const directed = prefix && available({ provider: routeId(prefix[1]), model: prefix[2] })
  const suggest =
    pluginOn('delegation') && (inserting || (!dismissed && s.draft.startsWith('@') && !directed))
  const query = inserting ? agentQuery : s.draft.slice(1).trim()
  const matches = suggest ? routes(query) : []
  // Pin the favorites, then interleave providers on an empty search.
  if (suggest && !query) {
    const index = new Map<string, number>()
    const ranks = new Map<Route, number>()
    for (const r of matches) {
      const n = index.get(r.provider) || 0
      ranks.set(r, n)
      index.set(r.provider, n + 1)
    }
    matches.sort((a, b) => ranks.get(a)! - ranks.get(b)!)
  }
  const rows = matches.sort((a, b) => Number(isFavorite(b)) - Number(isFavorite(a))).slice(0, 60)
  const pos = Math.min(pick, rows.length - 1)
  useLayoutEffect(() => {
    if (suggest) document.getElementById('agent-' + pos)?.scrollIntoView({ block: 'nearest' })
  }, [suggest, pos])
  useLayoutEffect(() => {
    if (suggest) loadAll()
  }, [suggest])
  const pickRoute = (r: Route) => {
    const start = '@' + profile(r.provider).name + '/' + r.model + ' '
    s.draft = start + (inserting ? s.draft.slice(directed ? prefix![0].length : 0) : '')
    insert(false)
    hideList(false)
    setPick(0)
    draw(true)
    requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.setSelectionRange(start.length, start.length)
    })
  }
  const addAgent = () => {
    if (s.draft.startsWith('@') && !directed) {
      hideList(false)
      input.current?.focus()
    } else if (!s.draft) {
      s.draft = '@'
      draw(true)
      hideList(false)
      input.current?.focus()
    } else {
      insert(true)
      filter('')
      setPick(0)
    }
  }
  const keys = (e: KeyboardEvent) => {
    if (!suggest || e.isComposing || e.shiftKey) return false
    if (e.key === 'Escape') {
      insert(false)
      hideList(true)
      input.current?.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (rows.length) setPick((pos + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length)
    } else if (e.key === 'Enter' || (e.key === 'Tab' && rows.length)) {
      if (!e.repeat && rows[pos]) pickRoute(rows[pos])
    } else return false
    e.preventDefault()
    return true
  }

  const disabled =
    !s.draft.trim() ||
    (s.draft.startsWith('@') && (!directed || !s.draft.slice(prefix![0].length).trim()))
  useLayoutEffect(() => {
    const el = input.current!
    el.style.height = '0px'
    el.style.height = el.scrollHeight + 'px'
  }, [s.draft])
  const send = () => {
    if (!s.draft.trim() || pending(s)) return
    scrollPosition.delete(s.id)
    submit(s)
    input.current?.focus()
  }
  const attach = async (f: File) => {
    try {
      const text = await readText(f, maxMessage)
      if (s !== active()) return notify('Attachment skipped because you switched sessions.')
      const draft = [s.draft, 'File: ' + f.name + '\n' + text].filter(Boolean).join('\n\n')
      if (bytes(draft) > maxMessage)
        return notify('Select a shorter excerpt. The draft limit is 256 KiB.')
      s.draft = draft
      draw(true)
      input.current?.focus()
      notify('File text added. Review it before sending.')
    } catch (err) {
      notify((err as Error).message)
    }
  }
  return (
    <div class="composer">
      {suggest && (
        <div class="agent-menu">
          <div class="line-row agent-top">
            <UsersRound />
            <strong>Subagent</strong>
            <span class="grow clip">Choose an enabled model</span>
            <kbd>↑ ↓</kbd>
            <kbd>Enter</kbd>
            <IconButton
              label="Dismiss subagent menu"
              onClick={() => {
                insert(false)
                hideList(true)
                input.current?.focus()
              }}
            >
              <X />
            </IconButton>
          </div>
          {inserting && (
            <input
              class="field"
              aria-label="Filter subagents"
              autoFocus
              value={agentQuery}
              placeholder="Provider or model…"
              onInput={(e) => {
                filter(e.currentTarget.value)
                setPick(0)
              }}
              onKeyDown={keys}
            />
          )}
          <div class="agent-rows" role="listbox" id="agent-options" aria-label="Subagent models">
            {rows.map((r, i) => (
              <button
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={i === pos}
                key={displayRoute(r)}
                id={'agent-' + i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pickRoute(r)}
              >
                <span class="agent-name">@{profile(r.provider).name}</span>
                <span class="clip grow">{r.model}</span>
                {isFavorite(r) && <Star fill="currentColor" />}
              </button>
            ))}
            {!rows.length && (
              <p class="small muted">
                {loading.size
                  ? 'Loading catalogs…'
                  : 'No enabled models match. Check your model settings.'}
              </p>
            )}
          </div>
          {matches.length > rows.length && (
            <small>
              Showing {rows.length} of {matches.length}. Type to narrow the list.
            </small>
          )}
        </div>
      )}
      {s.martRoute && !(directed && directReply(s)) && (
        <button
          type="button"
          class="agent-hint"
          title="MartLLM parent requests only. Fallback is off."
          onClick={() => modal({ kind: 'rename', id: s.id })}
        >
          Parent route · {s.martRoute} · Fallback off
        </button>
      )}
      {!!s.brief && !locked && (
        <button type="button" class="agent-hint" onClick={() => modal({ kind: 'rename', id: s.id })}>
          <BookOpen />
          Session brief included · Review
        </button>
      )}
      {local && (
        <div class="line-row link-chip">
          <FileLock2 />
          <span class="clip">{local.name}</span>
          <small>Local only</small>
          <IconButton
            label="Unlink local file"
            disabled={!!current}
            onClick={() => {
              evidence.delete(s.id)
              draw()
            }}
          >
            <X />
          </IconButton>
        </div>
      )}
      {economy(s) && (
        <button
          type="button"
          class="agent-hint"
          title="Change the economy setting for this session"
          onClick={() => modal({ kind: 'rename', id: s.id })}
        >
          Economy ·{' '}
          {directed && directReply(s)
            ? '384 subagent tokens'
            : '1,024 tokens per reply · 3 parent calls · 1 subagent'}
        </button>
      )}
      {directed && (
        <div class="agent-hint">
          <UsersRound />
          <span class="grow">
            {directReply(s)
              ? 'Only the subagent receives this task'
              : 'The parent reviews the subagent’s answer'}
          </span>
          <div class="segmented" aria-label="Reply mode">
            {([true, false] as const).map((direct) => (
              <button
                type="button"
                key={String(direct)}
                class={directReply(s) === direct ? 'on' : ''}
                aria-pressed={directReply(s) === direct}
                onClick={() => {
                  s.directReply = direct
                  draw(true)
                  input.current?.focus()
                }}
              >
                {direct ? 'Direct · 1 call' : 'Review · 2+'}
              </button>
            ))}
          </div>
        </div>
      )}
      <textarea
        id="draft"
        ref={input}
        rows={1}
        aria-label="Message"
        aria-autocomplete="list"
        aria-controls={suggest ? 'agent-options' : undefined}
        aria-activedescendant={suggest && pos >= 0 ? 'agent-' + pos : undefined}
        value={s.draft}
        spellcheck={false}
        placeholder={current ? 'Draft a follow-up…' : 'Ask anything…'}
        onInput={(e) => {
          s.draft = e.currentTarget.value
          hideList(false)
          insert(false)
          setPick(0)
          draw(true)
        }}
        onKeyDown={(e) => {
          if (keys(e)) return
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault()
            if (!e.repeat) send()
          }
        }}
      />
      <div class="composer-bar">
        <IconButton label="Add text file to draft" onClick={() => file.current?.click()}>
          <Paperclip />
        </IconButton>
        <input
          ref={file}
          type="file"
          hidden
          aria-label="Attach text"
          accept=".txt,.md,.log,.json,.sarif,.csv,.xml,.yaml,.yml,.toml,text/*,application/json"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (f) attach(f)
          }}
        />
        <IconButton
          label="Choose subagent (@)"
          disabled={!pluginOn('delegation')}
          active={!!directed || suggest}
          onClick={addAgent}
        >
          <AtSign />
        </IconButton>
        {toolsOn && pluginOn('inspection') && (
          <IconButton
            label="Link local evidence for tools"
            disabled={!!current}
            active={!!local}
            onClick={() => linked.current?.click()}
          >
            <FileLock2 />
          </IconButton>
        )}
        <input
          ref={linked}
          type="file"
          hidden
          aria-label="Link evidence"
          accept=".txt,.md,.log,.json,.sarif,.csv,.xml,.yaml,.yml,.toml,text/*,application/json"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (f) linkFile(s, f)
          }}
        />
        <div class="divider" />
        <button
          class="model-picker"
          aria-label="Choose model"
          title={(p?.name || 'Removed provider') + ' · ' + s.model}
          onClick={() => modal({ kind: 'model', id: s.id })}
        >
          <i class={p?.configured ? 'dot ok' : 'dot'} />
          <strong>{available(s) ? p?.name : 'Choose model'}</strong>
          {available(s) && <span class="model-name clip">{s.model}</span>}
          <ChevronDown />
        </button>
        <div class="spacer" />
        <button
          class={'research-mode tool-mode' + (toolsOn ? ' on' : '')}
          aria-pressed={toolsOn}
          aria-label="Agent tools"
          disabled={!toolsOk}
          title={
            !toolsOk
              ? 'This model reports text-only support. Use @ for a subagent.'
              : locked
                ? 'Start another session to change tools.'
                : 'Let the model request subagents, local inspection and browser excerpts'
          }
          onClick={() => {
            if (locked)
              return notify('Tools stay fixed for cache reuse. Start a new session to change them.')
            s.assist = !s.assist
            if (!s.assist) evidence.delete(s.id)
            draw(true)
          }}
        >
          <Wrench />
          <span>Tools</span>
        </button>
        <button
          class={'research-mode' + (toolsOk && s.research && pluginOn('research') ? ' on' : '')}
          aria-label="Research tools"
          aria-pressed={toolsOk && s.research && pluginOn('research')}
          disabled={!toolsOk || !pluginOn('research')}
          title={
            locked
              ? 'Tool selection stays fixed for cache reuse. Start a new session to change it.'
              : 'Allow the model to request public lookups with your approval'
          }
          onClick={() => {
            if (locked) return notify('Start a new session to change its research tools.')
            s.research = !s.research
            draw(true)
          }}
        >
          <Globe />
          <span>{toolsOk && s.research && pluginOn('research') ? 'Research on' : 'Research'}</span>
        </button>
        {current ? (
          <IconButton label="Stop request" extra="send stop" onClick={() => cancel(current.id)}>
            <Square fill="currentColor" />
          </IconButton>
        ) : (
          <IconButton label="Send message (Enter)" disabled={disabled} extra="send" onClick={send}>
            <ArrowUp />
          </IconButton>
        )}
      </div>
    </div>
  )
}
export function Chat() {
  const s = active()
  const empty = !s.turns.length
  return (
    <div
      class={'chat' + (empty ? ' welcome' : '')}
      key={s.id}
      role="tabpanel"
      id="conversation"
      aria-label={s.title || 'New session'}
    >
      {!empty && <Transcript s={s} />}
      <div class="compose-area">
        {empty && <Wordmark />}
        <Composer s={s} />
        {empty ? (
          <div class="quick">
            <button onClick={() => show('tools', 'sarif')}>
              <FileCheck2 />
              Review SARIF
            </button>
            <button onClick={() => show('tools', 'redact')}>
              <ScanEye />
              Redact text
            </button>
            <button onClick={() => show('research')}>
              <BookOpen />
              Find papers
            </button>
          </div>
        ) : (
          <div class="composer-caption">
            <span>{s.private ? 'Private session' : 'Saved locally'}</span>
            <span>Shift + Enter for a new line</span>
          </div>
        )}
      </div>
    </div>
  )
}

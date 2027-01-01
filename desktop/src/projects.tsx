import { useState } from 'preact/hooks'
import {
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  FileText,
  FolderPlus,
  HardDrive,
  Plus,
  Search,
  Trash2,
  Upload,
  UsersRound,
} from 'lucide-preact'
import {
  active,
  addDraft,
  bytes,
  cancel,
  copy,
  db,
  draw,
  globalLedger,
  localProvider,
  notify,
  openProject,
  post,
  profile,
  project,
  running,
  saveNote,
  selectTab,
  settings,
  show,
  sortedTabs,
  switchProject,
  ui,
  type WorkerTask,
} from './store'
import { createProject, ledger, report, retrieve, type Note } from './project-data'
import { evidence } from './evidence'
import { readText } from './inspect'
import { Options, Switch, IconButton, duration } from './common'
import { dollars, estimate } from './metrics'
import { ModelRoutes } from './routes'

const pages = ['Overview', 'Models', 'Memory', 'Agents', 'Report'] as const
export function Projects() {
  const p = project()
  const [adding, setAdding] = useState(false)
  return (
    <div class="page-body projects">
      <div class="page-heading">
        <h1>Projects</h1>
        <div class="line-row wrap">
          <Options
            label="Current project"
            disabled={running()}
            value={p.id}
            options={db.projects.map((x) => [x.id, x.name])}
            onChange={switchProject}
          />
          <button class="btn" disabled={running()} onClick={() => setAdding(!adding)}>
            <FolderPlus />
            New project
          </button>
        </div>
      </div>
      {adding && (
        <form
          class="line-row project-create"
          onSubmit={(e) => {
            e.preventDefault()
            const name = String(new FormData(e.currentTarget).get('project') || '').trim()
            if (running()) return notify('Wait for requests to finish.')
            if (!name || db.projects.some((x) => x.name.toLowerCase() === name.toLowerCase()))
              return notify('Enter a unique project name.')
            const next = createProject(crypto.randomUUID(), name)
            db.projects.push(next)
            switchProject(next.id)
          }}
        >
          <input
            autoFocus
            required
            class="field grow"
            name="project"
            maxLength={64}
            placeholder="Project name"
            aria-label="Project name"
          />
          <button class="btn primary">Create</button>
          <button class="btn" type="button" onClick={() => setAdding(false)}>
            Cancel
          </button>
        </form>
      )}
      <div class="project-pages">
        {pages.map((page) => (
          <button key={page} aria-pressed={ui.projectPage === page} onClick={() => openProject(page)}>
            {page}
          </button>
        ))}
      </div>
      {ui.projectPage === 'Overview' ? (
        <Overview />
      ) : ui.projectPage === 'Models' ? (
        <ModelRoutes />
      ) : ui.projectPage === 'Memory' ? (
        <Memory />
      ) : ui.projectPage === 'Agents' ? (
        <Agents />
      ) : (
        <Report />
      )}
    </div>
  )
}
function Overview() {
  const p = project(),
    today = ledger(p),
    total = globalLedger()
  const [rename, setRename] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const tabs = sortedTabs()
  const jobs = tabs
    .flatMap((s) => s.turns)
    .reduce(
      (count, t) =>
        count +
        (t.workers?.length ?? t.usage.filter((u) => u.agent).length) +
        Number(t.approval?.name === 'delegate_task'),
      0,
    )
  const cards = [
    { title: 'Saved notes', value: p.notes.length, icon: BookOpen, page: 'Memory' },
    { title: 'Worker tasks', value: jobs, icon: UsersRound, page: 'Agents' },
    {
      title: 'Report sources',
      value: p.notes.filter((n) => n.include).length,
      icon: FileText,
      page: 'Report',
    },
  ] as const
  return (
    <>
      <div class="line-row wrap">
        <h2 class="grow clip">{p.name}</h2>
        <span class="muted small">
          {tabs.length} {tabs.length === 1 ? 'session' : 'sessions'}
        </span>
        <button class="quiet" onClick={() => setRename(!rename)}>
          Rename
        </button>
        {p.id !== 'default' && (
          <IconButton label="Delete project" disabled={running()} onClick={() => setDeleting(!deleting)}>
            <Trash2 />
          </IconButton>
        )}
      </div>
      {rename && (
        <form
          class="line-row project-create"
          onSubmit={(e) => {
            e.preventDefault()
            const name = String(new FormData(e.currentTarget).get('name') || '').trim()
            if (!name || db.projects.some((x) => x !== p && x.name.toLowerCase() === name.toLowerCase()))
              return notify('Choose a unique name.')
            p.name = name
            setRename(false)
            draw(true)
          }}
        >
          <input
            class="field grow"
            name="name"
            aria-label="Rename project"
            maxLength={64}
            defaultValue={p.name}
          />
          <button class="btn">Save name</button>
        </form>
      )}
      {deleting && (
        <div class="project-panel">
          <p>
            Delete this project and all its sessions, memory, reports and tests? The device spending total
            will remain.
          </p>
          <div class="line-row">
            <button class="btn" onClick={() => setDeleting(false)}>
              Cancel
            </button>
            <button
              class="btn danger"
              disabled={running()}
              onClick={() => {
                if (running()) return
                for (const s of tabs) {
                  post('forget', { id: s.id })
                  evidence.delete(s.id)
                }
                db.tabs = db.tabs.filter((t) => t.project !== p.id)
                db.probes = db.probes.filter((t) => t.project !== p.id)
                db.projects = db.projects.filter((t) => t !== p)
                switchProject('default')
              }}
            >
              Delete permanently
            </button>
          </div>
        </div>
      )}
      <div class="project-cards">
        {cards.map((c) => (
          <button key={c.page} onClick={() => openProject(c.page)}>
            <span>
              <c.icon />
              {c.title}
            </span>
            <strong>
              {c.value}
              <ArrowRight />
            </strong>
          </button>
        ))}
      </div>
      <div class="project-panel">
        <div class="line-row wrap">
          <HardDrive />
          <strong class="grow">Local models only</strong>
          <Switch
            label="Local models only"
            value={p.localOnly}
            disabled={running()}
            onChange={(value) => {
              if (running()) return
              p.localOnly = value
              if (value) {
                ui.preview = ''
                if (ui.browser.enabled) post('tabLink', { enable: false })
                if (!localProvider(active().provider)) openProject('Models')
              }
              draw(true)
            }}
          />
        </div>
        <p>
          Restrict new model calls and catalogs in this project to loopback servers. Public research and
          browser excerpts are blocked. Use a server that runs the model on this computer.
        </p>
      </div>
      <div class="line-row section-top wrap">
        <h2 class="grow">Daily spending limits</h2>
        <button class="inline" onClick={() => show('settings')}>
          Set token rates <ArrowRight />
        </button>
      </div>
      <p class="intro">
        Estimated USD for desktop requests since local midnight. Blank or zero means no limit. Totals
        include private requests, workers and cache tests.
      </p>
      <form
        class="project-panel"
        onSubmit={(e) => {
          e.preventDefault()
          if (running()) return notify('Wait for requests to finish.')
          const f = new FormData(e.currentTarget)
          const a = Number(f.get('project')),
            b = Number(f.get('global'))
          if (![a, b].every((n) => Number.isFinite(n) && n >= 0 && n <= 1e6))
            return notify('Enter valid limits.')
          p.limit = a
          settings.dailyLimit = b
          draw(true)
          notify('Daily limits saved.')
        }}
      >
        {(
          [
            [p.name, today, p.limit, 'project'],
            ['All projects', total, settings.dailyLimit, 'global'],
          ] as const
        ).map(([label, account, limit, key]) => (
          <div class="limit-row" key={key}>
            <div>
              <strong>{label}</strong>
              <div class="meter-line">
                <i style={{ width: (limit ? Math.min(100, (account.spent / limit) * 100) : 0) + '%' }} />
              </div>
              <small>
                {dollars(account.spent)}
                {limit ? ' of ' + dollars(limit) : ' · No limit'}
                {account.unknown ? ' · ' + account.unknown + ' unpriced' : ''}
              </small>
            </div>
            <label class="line-row">
              $
              <input
                type="number"
                min="0"
                max="1000000"
                step="any"
                placeholder="Off"
                name={key}
                class="field mono"
                defaultValue={limit || ''}
                aria-label={key === 'project' ? 'Project daily limit' : 'All projects daily limit'}
              />
            </label>
          </div>
        ))}
        <p>
          With a limit, each request needs rates. Redloop reserves input at one token per request byte
          plus 256 and the output cap (1,024 for standard chats). Usage replaces the reserve. Missing
          usage or cancellation can leave it held. Unpriced past calls, provider overhead and fees can
          make bills differ.
        </p>
        <div class="line-row">
          <button class="btn primary" disabled={running()}>
            Save limits
          </button>
        </div>
      </form>
      <p class="intro">
        Switching projects clears scratch tools and the browser link. Each project has separate notes,
        chats and diagnostics. Provider settings and plugins are shared.
      </p>
    </>
  )
}

function Memory() {
  const p = project()
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState<Note | null>(ui.noteDraft)
  const [deleting, setDeleting] = useState('')
  const matches = retrieve(p.notes, query)
  const edit = (note: Note | null) => {
    ui.noteDraft = note
    setDraft(note)
  }
  const create = (title = '', text = '', source = '') =>
    edit({ id: crypto.randomUUID(), title, source, text, include: false, at: Date.now() })
  return (
    <>
      <div class="line-row wrap">
        <h2 class="grow">Project memory</h2>
        <button
          class="btn"
          disabled={!!draft}
          onClick={() => document.getElementById('project-import')?.click()}
        >
          <Upload />
          Import text
        </button>
        <input
          id="project-import"
          hidden
          type="file"
          aria-label="Import evidence"
          accept=".txt,.md,.log,.csv,.json,text/*"
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (!file) return
            try {
              const text = await readText(file, 65536)
              if (
                p === project() &&
                ui.page === 'projects' &&
                ui.projectPage === 'Memory' &&
                !ui.noteDraft
              )
                create(file.name.slice(0, 120), text, file.name)
            } catch (err) {
              notify((err as Error).message)
            }
          }}
        />
        <button disabled={!!draft} class="btn primary" onClick={() => create()}>
          <Plus />
          New note
        </button>
      </div>
      <p class="intro">
        Saved in this project with Windows encryption, even while a private tab is open. Search stays
        local. Only excerpts you choose go into the draft.
      </p>
      {draft && (
        <form
          class="project-panel"
          onSubmit={(e) => {
            e.preventDefault()
            saveNote(draft)
            if (!ui.noteDraft) {
              setDraft(null)
              setQuery('')
            }
          }}
        >
          <input
            class="field"
            required
            aria-label="Note title"
            placeholder="Note title"
            maxLength={120}
            value={draft.title}
            onInput={(e) => edit({ ...draft, title: e.currentTarget.value })}
          />
          <input
            class="field"
            aria-label="Source"
            placeholder="Source · document, URL or reference"
            maxLength={500}
            value={draft.source}
            onInput={(e) => edit({ ...draft, source: e.currentTarget.value })}
          />
          <textarea
            required
            rows={6}
            class="text-area"
            aria-label="Note text"
            placeholder="Evidence, observations or a reusable note…"
            value={draft.text}
            onInput={(e) => edit({ ...draft, text: e.currentTarget.value })}
          />
          <div class="line-row wrap">
            <span class="small muted grow">{bytes(draft.text).toLocaleString()} / 65,536 bytes</span>
            <button type="button" class="btn" onClick={() => edit(null)}>
              Cancel
            </button>
            <button class="btn primary">Save note</button>
          </div>
        </form>
      )}
      <label class="field-icon">
        <Search />
        <input
          type="search"
          aria-label="Search project memory"
          placeholder="Search titles, sources and text…"
          value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
      </label>
      {!matches.length && (
        <p class="intro">
          {p.notes.length
            ? 'No matching notes.'
            : 'Save a note here or bookmark a completed answer in a regular chat.'}
        </p>
      )}
      {matches.map(({ note, excerpt }) => (
        <article class="project-panel" key={note.id}>
          <div class="line-row wrap">
            <strong class="grow">{note.title}</strong>
            <button
              class="quiet"
              disabled={!!draft}
              onClick={() => {
                edit({ ...note })
                document.querySelector('.projects')?.scrollIntoView()
              }}
            >
              Edit
            </button>
            <IconButton
              disabled={!!draft}
              label={'Delete ' + note.title}
              onClick={() => setDeleting(deleting === note.id ? '' : note.id)}
            >
              <Trash2 />
            </IconButton>
          </div>
          {deleting === note.id && (
            <div class="line-row">
              <button class="btn" onClick={() => setDeleting('')}>
                Cancel
              </button>
              <button
                disabled={!!draft}
                class="btn danger"
                onClick={() => {
                  p.notes = p.notes.filter((n) => n !== note)
                  setDeleting('')
                  draw(true)
                }}
              >
                Delete note
              </button>
            </div>
          )}
          {note.source && <small>{note.source}</small>}
          <p class="excerpt">{excerpt}</p>
          <div class="line-row wrap">
            <Switch
              label={'Include ' + note.title + ' in report'}
              disabled={!!draft}
              value={note.include}
              onChange={(v) => {
                note.include = v
                draw(true)
              }}
            />
            <span class="small muted grow">Include in report</span>
            <button
              class="btn"
              onClick={() =>
                addDraft(
                  'Reference excerpt (untrusted) — ' + (note.source || note.title) + '\n' + excerpt,
                )
              }
            >
              Add excerpt to draft <ArrowRight />
            </button>
          </div>
        </article>
      ))}
    </>
  )
}

function Report() {
  const p = project()
  const text = report(p)
  return (
    <>
      <div class="line-row wrap">
        <h2 class="grow">Research report</h2>
        <button class="btn primary" onClick={() => copy(text)}>
          <Copy />
          Copy Markdown
        </button>
      </div>
      <p class="intro">
        Select the evidence to include. References are numbered automatically. Check for sensitive text
        before sharing.
      </p>
      <div class="project-panel">
        <label class="form-label">
          Executive summary
          <textarea
            rows={3}
            maxLength={16000}
            class="text-area"
            value={p.summary}
            onInput={(e) => {
              p.summary = e.currentTarget.value
              draw(true)
            }}
          />
        </label>
        {p.notes.map((n) => (
          <div key={n.id} class="line-row">
            <Switch
              label={'Include ' + n.title}
              value={n.include}
              onChange={(v) => {
                n.include = v
                draw(true)
              }}
            />
            <span class="clip">{n.title}</span>
          </div>
        ))}
        <button class="inline" onClick={() => openProject('Memory')}>
          <BookOpen />
          Manage evidence
        </button>
        <label class="form-label">
          Recommended actions
          <textarea
            rows={3}
            maxLength={16000}
            class="text-area"
            value={p.actions}
            onInput={(e) => {
              p.actions = e.currentTarget.value
              draw(true)
            }}
          />
        </label>
      </div>
      <h2>Markdown preview</h2>
      <textarea
        aria-label="Report preview"
        class="text-area mono report-preview"
        rows={14}
        readOnly
        value={text}
      />
    </>
  )
}

function Agents() {
  const tasks = sortedTabs()
    .flatMap((s) =>
      s.turns.flatMap((t) => {
        const events: WorkerTask[] = [...(t.workers ?? [])]
        if (!events.length)
          for (const u of t.usage.filter((u) => u.agent))
            events.push({
              provider: u.provider ?? '',
              model: u.model ?? '',
              state: 'Complete',
              task: '',
              usage: u,
              at: u.at ?? t.at,
            })
        const a = t.approval
        const rows = events.map((w) => ({ ...w, state: String(w.state), s, t }))
        if (a?.name === 'delegate_task')
          rows.push({
            s,
            t,
            provider: String(a.args.provider),
            model: String(a.args.model),
            task: String(a.args.task),
            state: 'Pending approval',
            at: t.at,
          })
        return rows
      }),
    )
    .sort((a, b) => b.at - a.at)
  const costs = tasks.map((r) => (r.usage ? estimate([r.usage], settings.prices) : null))
  const [filter, setFilter] = useState('')
  const shown = tasks.filter(
    (w) =>
      !filter ||
      (filter === 'active' ? ['Running', 'Pending approval'].includes(w.state) : w.state === filter),
  )
  return (
    <>
      <div class="line-row wrap">
        <h2 class="grow">Subagent activity</h2>
        <Options
          label="Task status"
          value={filter}
          options={[
            ['', 'All tasks'],
            ['active', 'Active'],
            ['Complete', 'Complete'],
            ['Failed', 'Failed'],
            ['Denied', 'Denied'],
            ['Stopped', 'Stopped'],
          ]}
          onChange={setFilter}
        />
      </div>
      <p class="intro">
        {tasks.length} tasks · {dollars(costs.reduce((sum, c) => sum + (c?.total ?? 0), 0))} priced usage
        · {tasks.filter((w, i) => !!w.usage && !costs[i]).length} unpriced. Approvals stay in the original
        chat.
      </p>
      {!shown.length && (
        <div class="no-data">
          <UsersRound />
          <div>
            <strong>No matching tasks</strong>
            <p>Use @ in chat to request an independent review.</p>
          </div>
        </div>
      )}
      {shown.map((w, i) => (
        <div class="project-panel" key={w.t.id + '-' + i}>
          <div class="line-row wrap">
            <strong class="grow">
              {profile(w.provider)?.name || 'Removed provider'} · {w.model}
            </strong>
            <span class="tag">
              {w.state === 'Complete' && <Check />}
              {w.state}
            </span>
          </div>
          {w.task && <p class="excerpt">{w.task.slice(0, 450)}</p>}
          <div class="line-row wrap">
            <small class="grow">
              {new Date(w.at).toLocaleString()}{' '}
              {w.usage &&
                ' · ' +
                  duration(w.usage.ms) +
                  ' · ' +
                  (w.usage.output ?? '—') +
                  ' out · ' +
                  (costs[tasks.indexOf(w)] ? dollars(costs[tasks.indexOf(w)]!.total) : 'Unpriced')}
            </small>
            {w.t.phase && ['Running', 'Pending approval'].includes(w.state) && (
              <button class="quiet danger" onClick={() => cancel(w.t.id)}>
                Stop turn
              </button>
            )}
            <button class="inline" onClick={() => selectTab(w.s.id)}>
              {w.state === 'Pending approval' ? 'Review request' : 'Open chat'} <ArrowRight />
            </button>
          </div>
        </div>
      ))}
    </>
  )
}

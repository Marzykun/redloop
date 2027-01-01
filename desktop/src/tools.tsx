import { useEffect, useRef, useState } from 'preact/hooks'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Boxes,
  ChevronRight,
  FileCheck2,
  FileKey2,
  FileSearch,
  FileText,
  Fingerprint,
  Globe,
  LockKeyhole,
  Clock3,
  ClipboardCheck,
  Gauge,
  Unlink,
  ScanEye,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-preact'
import {
  cancel,
  draw,
  lookup,
  services,
  show,
  ui,
  pluginOn,
  project,
  openProject,
  type Service,
  type InspectionId,
} from './store'
import { readText, type Report } from './inspect'
import { inspect } from './run-inspection'
import { Options, OutputActions, Switch } from './common'

export const toolkit = [
  {
    id: 'timeline',
    title: 'Event timeline',
    icon: Clock3,
    label: 'Build timeline',
    desc: 'Sort timestamped log lines in UTC and keep the original line numbers.',
  },
  {
    id: 'defang',
    title: 'Defang indicators',
    icon: Unlink,
    label: 'Defang text',
    desc: 'Make links, email addresses and IPv4 addresses safer to quote in reports.',
  },
  {
    id: 'cvss',
    title: 'CVSS calculator',
    icon: Gauge,
    label: 'Calculate score',
    desc: 'Calculate base severity from a supplied CVSS v3.1 vector.',
  },
  {
    id: 'redact',
    title: 'Redact text',
    icon: ScanEye,
    label: 'Redact',
    desc: 'Mask common secrets and identifiers before sharing notes or logs.',
  },
  {
    id: 'sarif',
    title: 'SARIF review',
    icon: FileCheck2,
    label: 'Review report',
    desc: 'Triage existing findings and compare them with a baseline.',
  },
  {
    id: 'decepticon',
    title: 'Decepticon reports',
    icon: ClipboardCheck,
    label: 'Review findings',
    desc: 'Turn completed Markdown findings into a local remediation checklist.',
  },
  {
    id: 'sbom',
    title: 'SBOM inventory',
    icon: Boxes,
    label: 'Read inventory',
    desc: 'Review licenses and versions in CycloneDX or SPDX JSON.',
  },
  {
    id: 'hash',
    title: 'File integrity',
    icon: Fingerprint,
    label: 'Calculate digest',
    desc: 'Check a file against a trusted SHA-256, SHA-384 or SHA-512 digest.',
  },
  {
    id: 'headers',
    title: 'HTTP headers',
    icon: ShieldCheck,
    label: 'Review headers',
    desc: 'Check browser security policies in a pasted response.',
  },
  {
    id: 'find',
    title: 'Evidence search',
    icon: FileSearch,
    label: 'Find matches',
    desc: 'Find exact text with line numbers and surrounding context.',
  },
] as const
const placeholders: Record<InspectionId, string> = {
  cvss: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',
  timeline: 'Paste logs with timestamps like 2026-12-31T08:00:00Z…',
  defang: 'Paste indicators or an excerpt for your report…',
  redact: 'Paste text, log lines or request headers…',
  sarif: 'Paste a SARIF 2.1.0 JSON report…',
  sbom: 'Paste a CycloneDX or SPDX 2.x JSON document…',
  hash: '',
  headers: 'Paste response headers, one per line…',
  find: 'Paste notes or load a UTF-8 text file…',
}
export function ToolDirectory() {
  const [query, setQuery] = useState('')
  const choices = toolkit.filter((t) =>
    (t.title + ' ' + t.desc).toLowerCase().includes(query.toLowerCase().trim()),
  )
  return (
    <div class="page-body">
      <div class="page-heading">
        <h1>Security tools</h1>
        <span class="local">
          <LockKeyhole />
          Local only
        </span>
      </div>
      <p class="intro">
        Inspect files and text on this device. Nothing is sent to a model unless you add it to a draft and
        send it.
      </p>
      <label class="field-icon">
        <Search />
        <input
          type="search"
          aria-label="Search security tools"
          placeholder="Find a tool…"
          value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
      </label>
      <div class="tool-grid">
        {choices.map((t) => (
          <button key={t.id} class="tool-tile" onClick={() => show('tools', t.id)}>
            <span class="emblem">
              <t.icon />
            </span>
            <div>
              <strong>{t.title}</strong>
              <p>{t.desc}</p>
            </div>
            <ChevronRight />
          </button>
        ))}
      </div>
      {!choices.length && (
        <p class="muted">
          No tools match.{' '}
          <button class="inline" onClick={() => setQuery('')}>
            Clear search
          </button>
        </p>
      )}
      <div class="line-row footer-row">
        <BookOpen />
        <span>Looking for papers or a public advisory?</span>
        <button class="inline" onClick={() => show('research')}>
          Open research <ArrowRight />
        </button>
      </div>
    </div>
  )
}
function Reader({
  onFile,
  title,
  binary = false,
}: {
  onFile: (file: File) => void
  title: string
  binary?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button type="button" class="btn" onClick={() => input.current?.click()}>
        <Upload />
        {title}
      </button>
      <input
        type="file"
        ref={input}
        hidden
        aria-label={title}
        accept={
          binary
            ? undefined
            : '.txt,.log,.md,.json,.sarif,.csv,.xml,.yaml,.yml,.toml,.http,.ndjson,.jsonl,.spdx,.cdx,text/*,application/json'
        }
        onChange={(e) => {
          const f = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (f) onFile(f)
        }}
      />
    </>
  )
}
function Results({ report }: { report: Report }) {
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(80)
  const [group, setGroup] = useState('')
  const groups = Array.from(new Set(report.rows.flatMap((r) => (r.group ? [r.group] : []))))
  const matches = report.rows.filter(
    (r) =>
      (!group || r.group === group) &&
      (!query ||
        [r.title, r.tag, r.detail, r.group].join(' ').toLowerCase().includes(query.trim().toLowerCase())),
  )
  const excerpt = matches.slice(0, limit)
  const output =
    report.text ??
    [
      report.summary,
      report.note,
      ...excerpt.map((r) => [r.title, r.tag, r.group, r.detail].filter(Boolean).join(' | ')),
    ]
      .filter(Boolean)
      .join('\n')
  return (
    <section class="results" aria-label="Results">
      <div class="line-row wrap">
        <h2>{report.summary}</h2>
        <OutputActions text={output} />
      </div>
      <p class="intro">{report.note}</p>
      {report.text !== undefined ? (
        <textarea
          readOnly
          class="text-area mono"
          aria-label="Output"
          rows={Math.min(15, Math.max(3, report.text.split('\n', 16).length + 2))}
          value={report.text}
        />
      ) : (
        <>
          <div class="line-row wrap">
            <label class="field-icon grow">
              <Search />
              <input
                aria-label="Filter results"
                placeholder="Filter by name, level or text…"
                type="search"
                value={query}
                onInput={(e) => {
                  setQuery(e.currentTarget.value)
                  setLimit(80)
                }}
              />
            </label>
            {groups.length > 1 && groups.length < 100 && (
              <Options
                label="Group"
                value={group}
                options={[['', 'All groups'], ...groups.map((g) => [g, g] as [string, string])]}
                onChange={(g) => {
                  setGroup(g)
                  setLimit(80)
                }}
              />
            )}
          </div>
          <p class="small muted">
            Showing {excerpt.length} of {matches.length} matching rows. Copy and draft include the visible
            rows.
          </p>
          <div class="result-list">
            {excerpt.map((r, i) => (
              <div key={i} class="result-item">
                <div class="line-row wrap">
                  <strong>{r.title}</strong>
                  <span class="tag">{r.tag}</span>
                </div>
                <p>{r.detail}</p>
                {r.group && r.group !== r.tag && <small>{r.group}</small>}
              </div>
            ))}
          </div>
          {excerpt.length < matches.length && (
            <button class="btn" onClick={() => setLimit(limit + 80)}>
              Show more
            </button>
          )}
        </>
      )}
    </section>
  )
}

export function Tool({ id }: { id: InspectionId }) {
  const tool = toolkit.find((t) => t.id === id)!
  const [value, setValue] = useState('')
  const [second, setSecond] = useState('')
  const [name, setName] = useState('')
  const [algorithm, setAlgorithm] = useState('SHA-256')
  const [toggle, setToggle] = useState(id === 'redact')
  const [file, setFile] = useState<File>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<Report>()
  const rev = useRef(0)
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])
  const stale = () => {
    stop.current?.()
    stop.current = null
    rev.current++
    setError('')
    setReport(undefined)
    setBusy(false)
  }
  const reset = () => {
    stale()
    setValue('')
    setSecond('')
    setFile(undefined)
    setName('')
  }
  const change = async (f: File, other = false) => {
    stale()
    const revision = rev.current
    if (id === 'hash') {
      setFile(f)
      return
    }
    try {
      const raw = await readText(f)
      if (revision !== rev.current) return
      if (other) setSecond(raw)
      else {
        setName(f.name)
        setValue(raw)
      }
    } catch (err) {
      if (revision === rev.current) setError((err as Error).message)
    }
  }
  function analyze() {
    stale()
    const revision = rev.current
    setBusy(true)
    try {
      stop.current = inspect({ id, value, secondary: second, algorithm, file, toggle }, (result) => {
        if (revision !== rev.current) return
        stop.current = null
        if ('report' in result) setReport(result.report)
        else setError(result.error)
        setBusy(false)
      })
    } catch {
      setBusy(false)
      setError('Cannot start the local inspection worker.')
    }
  }
  return (
    <div class="page-body local-tool">
      <button class="inline muted" onClick={() => show('tools')}>
        <ArrowLeft />
        All tools
      </button>
      <div class="page-heading">
        <h1>{tool.title}</h1>
        <span class="local">
          <LockKeyhole />
          Local only
        </span>
      </div>
      <p class="intro">{tool.desc} Inputs stay in memory until you clear them or quit.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          analyze()
        }}
      >
        <div class="line-row wrap">
          <Reader
            title={id === 'hash' ? 'Choose file' : 'Load file'}
            binary={id === 'hash'}
            onFile={(f) => change(f)}
          />
          <span class="small muted clip grow">
            {file?.name || name || (id === 'hash' ? 'Up to 64 MiB' : 'UTF-8 · Up to 8 MiB')}
          </span>
          <button type="button" class="quiet" onClick={reset}>
            <Trash2 />
            Clear
          </button>
        </div>
        {id !== 'hash' && (
          <textarea
            class="text-area mono"
            rows={7}
            aria-label="Input"
            spellcheck={false}
            placeholder={placeholders[id]}
            value={value}
            onInput={(e) => {
              stale()
              setValue(e.currentTarget.value)
              setName('')
            }}
          />
        )}
        {id === 'sarif' && (
          <>
            <div class="line-row">
              <strong class="grow">
                Baseline <span class="muted">(optional)</span>
              </strong>
              <Reader title="Load baseline" onFile={(f) => change(f, true)} />
            </div>
            <textarea
              class="text-area mono"
              rows={3}
              spellcheck={false}
              aria-label="Baseline"
              placeholder="Paste an earlier report to compare…"
              value={second}
              onInput={(e) => {
                stale()
                setSecond(e.currentTarget.value)
              }}
            />
          </>
        )}
        {id === 'hash' && (
          <div class="line-row wrap">
            <Options
              label="Digest algorithm"
              value={algorithm}
              options={['SHA-256', 'SHA-384', 'SHA-512'].map((v) => [v, v])}
              onChange={(v) => {
                stale()
                setAlgorithm(v)
              }}
            />
            <input
              class="field grow mono"
              value={second}
              aria-label="Expected digest"
              spellcheck={false}
              placeholder="Expected digest (optional)"
              onInput={(e) => {
                stale()
                setSecond(e.currentTarget.value)
              }}
            />
          </div>
        )}
        {id === 'find' && (
          <input
            class="field"
            value={second}
            aria-label="Search text"
            placeholder="Text to find"
            onInput={(e) => {
              stale()
              setSecond(e.currentTarget.value)
            }}
          />
        )}
        <div class="line-row wrap">
          <button
            type="submit"
            class="btn primary"
            disabled={busy || (id === 'hash' ? !file : !value.trim())}
          >
            {busy ? 'Working…' : tool.label}
            <ArrowRight />
          </button>
          {busy && (
            <button type="button" class="btn" onClick={stale}>
              Stop
            </button>
          )}
          {(id === 'redact' || id === 'find') && (
            <label class="inline-control">
              <Switch
                label={id === 'find' ? 'Match case' : 'Mask email addresses and IPv4'}
                value={toggle}
                onChange={(checked) => {
                  stale()
                  setToggle(checked)
                }}
              />
              {id === 'find' ? 'Match case' : 'Mask email addresses and IPv4'}
            </label>
          )}
        </div>
      </form>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      {report && <Results report={report} />}
    </div>
  )
}

export function Research() {
  if (!pluginOn('research'))
    return (
      <div class="page-body">
        <h1>Research</h1>
        <p class="intro">
          {project().localOnly
            ? 'Public lookups are unavailable in local-only projects.'
            : 'Public research is turned off in Extensions.'}
        </p>
        <button
          class="btn"
          onClick={() => (project().localOnly ? openProject('Overview') : show('extensions'))}
        >
          {project().localOnly ? 'Project overview' : 'Manage plugins'}
        </button>
      </div>
    )
  const l = ui.lookup
  const papers = l.service === 'paper_search'
  const setService = (s: Service) => {
    if (l.service === s || l.id) return
    l.service = s
    l.query = l.text = l.error = ''
    draw()
  }
  return (
    <div class="page-body">
      <div class="page-heading">
        <h1>Research</h1>
        <span class="local">
          <Globe />
          Public lookup
        </span>
      </div>
      <p class="intro">
        Search published work or retrieve an advisory by ID. These lookups use no model credits.
      </p>
      <div class="segmented">
        <button
          disabled={!!l.id}
          class={papers ? 'on' : ''}
          aria-pressed={papers}
          onClick={() => setService('paper_search')}
        >
          <BookOpen />
          Papers
        </button>
        <button
          disabled={!!l.id}
          class={!papers ? 'on' : ''}
          aria-pressed={!papers}
          onClick={() => setService('advisory_lookup')}
        >
          <FileKey2 />
          Advisories
        </button>
      </div>
      <form
        class="lookup-form"
        onSubmit={(e) => {
          e.preventDefault()
          lookup()
        }}
      >
        <div class="line-row">
          <label class="field-icon grow">
            <Search />
            <input
              aria-label={papers ? 'Search papers' : 'Advisory ID'}
              value={l.query}
              disabled={!!l.id}
              maxLength={papers ? 180 : 80}
              placeholder={papers ? 'Title, topic or author…' : 'Advisory ID, e.g. RUSTSEC-2020-0071'}
              onInput={(e) => {
                l.query = e.currentTarget.value
                l.text = l.error = ''
                draw()
              }}
            />
          </label>
          {l.id ? (
            <button type="button" class="btn" onClick={() => cancel(l.id)}>
              Stop
            </button>
          ) : (
            <button type="submit" class="btn primary" disabled={!l.query.trim()}>
              Look up <ArrowRight />
            </button>
          )}
        </div>
        <p class="small muted">
          Your {papers ? 'search terms go to Crossref' : 'advisory ID goes to OSV'}. Keep client names,
          secrets and private identifiers out of the query.
        </p>
      </form>
      {l.id && (
        <div class="working" role="status">
          <i />
          Searching {services[l.service]}…
        </div>
      )}
      {l.error && (
        <p role="alert" class="error">
          {l.error}
        </p>
      )}
      {l.text ? (
        <section class="results">
          <div class="line-row wrap">
            <h2>{services[l.service]}</h2>
            <OutputActions text={l.text} />
          </div>
          <pre class="lookup-result">{l.text}</pre>
          <p class="small muted">
            {papers
              ? 'Check the original paper before citing a claim.'
              : 'Check the advisory for the version and branch that apply to you.'}
          </p>
        </section>
      ) : (
        !l.id &&
        !l.error && (
          <>
            <h3>Try an example</h3>
            <div class="example-list">
              {(papers
                ? [
                    'Security warning usability',
                    'Software supply chain transparency',
                    'Privacy-preserving telemetry',
                  ]
                : ['RUSTSEC-2020-0071']
              ).map((term) => (
                <button
                  key={term}
                  onClick={() => {
                    l.query = term
                    draw()
                  }}
                >
                  <FileText />
                  {term}
                  <ArrowRight />
                </button>
              ))}
            </div>
          </>
        )
      )}
    </div>
  )
}

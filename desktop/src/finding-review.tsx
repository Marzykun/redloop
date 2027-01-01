import { useRef, useState } from 'preact/hooks'
import {
  ArrowLeft,
  Check,
  ClipboardCheck,
  Copy,
  LockKeyhole,
  Search,
  Trash2,
  Upload,
} from 'lucide-preact'
import { Options } from './common'
import { copy, show } from './store'
import { checklist, importFindings, levels, type Finding } from './findings'

function examples() {
  return [
    ['FIND-001', 'Medium', 'Review the retention period for archived logs'],
    ['FIND-002', 'High', 'Restore audit logging for administrative changes'],
    ['FIND-003', 'Low', 'Update the list of incident response contacts'],
    ['FIND-004', 'Medium', 'Review inactive service accounts'],
    ['FIND-005', 'Info', 'Document ownership of the recovery checklist'],
  ].map(
    ([id, severity, title]) =>
      new File(
        ['---\nid: ' + id + '\ntitle: ' + title + '\nseverity: ' + severity + '\n---\n'],
        id + '.md',
      ),
  )
}

export function FindingReview() {
  const input = useRef<HTMLInputElement>(null)
  const [items, setItems] = useState<Finding[]>([])
  const [busy, setBusy] = useState(false)
  const [sample, setSample] = useState(false)
  const [message, setMessage] = useState('')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [level, setLevel] = useState('')
  const resetFilters = () => {
    setQuery('')
    setStatus('')
    setLevel('')
  }
  const clear = () => {
    setItems([])
    setSample(false)
    setMessage('')
    resetFilters()
  }
  async function load(files: File[], demo = false) {
    if (!files.length || busy) return
    setBusy(true)
    setMessage('')
    try {
      const {
        items: next,
        added,
        duplicates,
        conflicts,
        invalid,
      } = await importFindings(files, sample ? [] : items)
      if (added) {
        setItems(next)
        setSample(demo)
        resetFilters()
      }
      setMessage(
        [
          invalid &&
            invalid +
              ' unsupported or unreadable. Choose individual Markdown findings with an ID and title.',
          duplicates && duplicates + ' already listed.',
          conflicts && conflicts + ' conflicting IDs. Kept the first version of each finding.',
        ]
          .filter(Boolean)
          .join(' '),
      )
    } catch (err) {
      setMessage((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const open = items.filter((t) => !t.resolved).length
  const remaining = items.filter(
    (t) => !t.resolved && (t.severity === 'Critical' || t.severity === 'High'),
  ).length
  const shown = items.filter(
    (t) =>
      (!level || t.severity === level) &&
      (!status || t.resolved === (status === 'resolved')) &&
      (t.id + ' ' + t.title).toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <div class="page-body local-tool finding-review">
      <button class="inline muted" onClick={() => show('tools')}>
        <ArrowLeft />
        All tools
      </button>
      <div class="page-heading">
        <h1>Decepticon reports</h1>
        <span class="local">
          <LockKeyhole />
          Local only
        </span>
      </div>
      <p class="intro">
        Review one assessment at a time. Redloop masks common secrets in titles, but sensitive details can
        remain. Clear the list before switching assessments.
      </p>
      <input
        hidden
        type="file"
        ref={input}
        aria-label="Finding files"
        accept=".md,.markdown"
        multiple
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? [])
          e.currentTarget.value = ''
          void load(files)
        }}
      />
      <div class="line-row wrap">
        <button class="btn primary" disabled={busy} onClick={() => input.current?.click()}>
          <Upload />
          {busy ? 'Reading…' : items.length && !sample ? 'Add findings' : 'Import findings'}
        </button>
        {items.length ? (
          <>
            {sample && <span class="tag">Sample data</span>}
            <span class="grow" />
            <button class="quiet" disabled={busy} onClick={clear}>
              <Trash2 />
              Clear
            </button>
          </>
        ) : (
          <button class="btn" disabled={busy} onClick={() => load(examples(), true)}>
            Try example
          </button>
        )}
      </div>
      {message && (
        <p class="finding-warning" role="status">
          {message}
        </p>
      )}
      {!items.length ? (
        <div class="no-data">
          <ClipboardCheck />
          <div>
            <strong>Select up to 100 Markdown files</strong>
            <p>
              Choose individual finding files such as FIND-001.md. Redloop reads the ID, title and
              severity from the header. Report bodies and evidence links are excluded.
            </p>
          </div>
        </div>
      ) : (
        <>
          <div class="finding-counts">
            <div>
              <span>Open</span>
              <strong>{open}</strong>
            </div>
            <div>
              <span>Open high or critical</span>
              <strong class={remaining ? 'priority' : ''}>{remaining}</strong>
            </div>
            <div>
              <span>Resolved</span>
              <strong>
                {items.length - open} / {items.length}
              </strong>
            </div>
          </div>
          <div class="line-row wrap">
            <label class="field-icon grow">
              <Search />
              <input
                type="search"
                aria-label="Search findings"
                placeholder="Search by ID or title…"
                value={query}
                onInput={(e) => setQuery(e.currentTarget.value)}
              />
            </label>
            <Options
              label="Severity"
              options={[['', 'All severities'], ...levels.map((l) => [l, l] as [string, string])]}
              value={level}
              onChange={setLevel}
            />
            <Options
              label="Review status"
              options={[
                ['', 'All statuses'],
                ['open', 'Open'],
                ['resolved', 'Resolved'],
              ]}
              value={status}
              onChange={setStatus}
            />
          </div>
          <section class="results" aria-label="Remediation checklist">
            <div class="line-row wrap">
              <h2>Findings · {shown.length}</h2>
              <button class="btn" disabled={!shown.length || busy} onClick={() => copy(checklist(shown))}>
                <Copy />
                Copy checklist
              </button>
            </div>
            <p class="intro">
              Copies only visible IDs, severities and statuses. Check off fixes you’ve verified. Progress
              clears when you quit.
            </p>
            {!shown.length && (
              <button class="inline" onClick={resetFilters}>
                No matches · Reset filters
              </button>
            )}
            {shown.map((t) => (
              <div key={t.id} class={'finding-row' + (t.resolved ? ' resolved' : '')}>
                <button
                  role="checkbox"
                  aria-label={'Resolved ' + t.id}
                  aria-checked={t.resolved}
                  disabled={busy}
                  onClick={() =>
                    setItems(
                      items.map((item) =>
                        item.id === t.id ? { ...item, resolved: !item.resolved } : item,
                      ),
                    )
                  }
                >
                  <span class="finding-check">{t.resolved && <Check />}</span>
                  <span>
                    <small class="mono">
                      {t.id}
                      {t.resolved ? ' · Resolved' : ''}
                    </small>
                    <span>{t.title}</span>
                  </span>
                </button>
                <span class="tag" data-level={t.severity}>
                  {t.severity}
                </span>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  )
}

// Local inspection only. These parsers never resolve paths, references or URLs.
export type Row = { title: string; detail: string; tag: string; group?: string }
export type Report = { summary: string; rows: Row[]; text?: string; note?: string }
const counts = (n: number, unit: string) => n.toLocaleString() + ' ' + unit + (n === 1 ? '' : 's')
const maxRows = 10_000
export const maxText = 8 * 1024 * 1024

export async function readText(file: File, limit = maxText) {
  if (file.size > limit) throw Error('Choose a file up to ' + (limit / 1024).toLocaleString() + ' KiB.')
  try {
    const value = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    if (!value.includes('\0')) return value
  } catch {
    /* Use a single safe error for binary input. */
  }
  throw Error('Choose a UTF-8 text file.')
}

export function redact(input: string, personal: boolean): Report {
  let hits = 0
  const mask = (prefix = '') => {
    hits++
    return prefix + '[REDACTED]'
  }
  // All values are synthetic replacements. No original samples in the summary.
  let text = input
    .replace(
      /-----BEGIN (?:[A-Z0-9 ]{0,50})PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9 ]{0,50})PRIVATE KEY-----|$)/gi,
      () => mask(),
    )
    .replace(
      /^([ \t]*(?:(?:proxy-)?authorization|cookie|set-cookie|x-api-key)[ \t]*:[ \t]*).*$/gim,
      (_, p) => mask(p),
    )
    .replace(/\b(?:Bearer|Basic)[ \t]+[A-Za-z0-9+./=_~-]+/gi, () => mask())
    .replace(
      /((?:^|[^a-z\d_])["']?(?:[a-z\d_-]{0,60}[_-])?(?:pass(?:word|wd)?|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret|authorization)["']?[ \t]{0,32}[:=][ \t]{0,32})("(?:[^"\\\r\n]|\\.)*(?:"|$)|'[^'\r\n]*(?:'|$)|[^\s&,;]+)/gim,
      (whole, p, value) => (value === '[REDACTED]' ? whole : mask(p)),
    )
    .replace(/\b(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-|AKIA|AIza)[\w-]{12,}/g, () => mask())
    .replace(/\beyJ[\w-]{4,}\.[\w-]+\.[\w-]+/g, () => mask())
  if (personal)
    text = text
      .replace(/\b[\w.+-]{1,100}@[\w.-]{1,190}\.[a-z]{2,20}\b/gi, () => mask())
      .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, () => mask())
  return {
    summary: counts(hits, 'replacement'),
    rows: [],
    text,
    note: 'Review the output before sharing. Pattern matching can miss secrets or mask harmless values.',
  }
}
export function findLines(input: string, query: string, exact: boolean): Report {
  if (!query.trim()) throw Error('Enter the text to find.')
  const needle = exact ? query : query.toLowerCase()
  const rows: Row[] = []
  let n = 0,
    matched = 0
  for (const match of input.matchAll(/[^\n]*(?:\n|$)/g)) {
    n++
    const line = match[0].trimEnd()
    const at = (exact ? line : line.toLowerCase()).indexOf(needle)
    if (at < 0) continue
    matched++
    const start = Math.max(0, at - 160)
    if (rows.length < 1000)
      rows.push({
        title: 'Line ' + n,
        detail:
          (start ? '…' : '') + line.slice(start, start + 480) + (line.length > start + 480 ? '…' : ''),
        tag: 'Match',
      })
  }
  return {
    summary: counts(matched, 'matching line'),
    rows,
    note: 'Literal search. Shows up to 1,000 lines with 480 characters of context each.',
  }
}

export async function digest(file: File, algorithm: string, expected: string): Promise<Report> {
  if (!['SHA-256', 'SHA-384', 'SHA-512'].includes(algorithm)) throw Error('Choose a supported digest.')
  if (file.size > 64 * 1024 * 1024) throw Error('Choose a file up to 64 MiB.')
  const comparison = expected.trim().toLowerCase()
  if (
    comparison &&
    (!/^[\da-f]+$/.test(comparison) || comparison.length !== Number(algorithm.slice(4)) / 4)
  )
    throw Error('Enter a full ' + algorithm + ' reference in hexadecimal.')
  const result = new Uint8Array(await crypto.subtle.digest(algorithm, await file.arrayBuffer()))
  const text = Array.from(result, (b) => b.toString(16).padStart(2, '0')).join('')
  return {
    summary: comparison
      ? comparison === text
        ? 'Digest matches'
        : 'Digest mismatch'
      : algorithm + ' digest',
    rows: [],
    text,
    note: 'Compare with a reference obtained from a trusted source. A match alone does not establish authenticity.',
  }
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const array = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : [])
const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 2048) : '')
function json(raw: string) {
  if (raw.length > maxText) throw Error('Choose a report up to 8 MiB.')
  try {
    return obj(JSON.parse(raw))
  } catch {
    throw Error('Could not read the JSON. Check that the entire report was supplied.')
  }
}

function findings(input: string) {
  const doc = json(input)
  if (doc.version !== '2.1.0' || !Array.isArray(doc.runs))
    throw Error('Expected a SARIF 2.1.0 JSON report with inline runs.')
  const records: { key: string; row: Row }[] = []
  for (const run of array(doc.runs)) {
    const tool = str(obj(obj(run.tool).driver).name)
    for (const item of array(run.results)) {
      if (records.length >= maxRows) throw Error('Choose a report with up to 10,000 results.')
      const physical = obj(array(item.locations)[0]?.physicalLocation)
      const path = str(obj(physical.artifactLocation).uri).replaceAll('\\', '/')
      const region = obj(physical.region)
      const line = typeof region.startLine === 'number' ? region.startLine : null
      const rule = str(item.ruleId) || str(obj(item.rule).id)
      const msg = obj(item.message)
      const message = str(msg.text) || str(msg.markdown) || str(msg.id)
      const level = str(item.level) || 'Unspecified'
      const fp = { ...obj(item.partialFingerprints), ...obj(item.fingerprints) }
      const parts = Object.keys(fp)
        .sort()
        .filter((k) => str(fp[k]))
        .map((k) => [k, str(fp[k])])
      const key = JSON.stringify([
        tool,
        rule,
        path,
        parts.length ? parts : [line, region.startColumn, message],
      ])
      const tag = level + (array(item.suppressions).length ? ' · Suppression recorded' : '')
      records.push({
        key,
        row: {
          title: [rule || 'No rule ID', path + (line ? ':' + line : '')].filter(Boolean).join('  ·  '),
          detail: message || 'No inline message',
          tag,
          group: tool || 'Unspecified tool',
        },
      })
    }
  }
  return records
}
export function sarif(input: string, baseline: string): Report {
  const current = findings(input)
  const compare = !!baseline.trim()
  const previous = compare ? findings(baseline) : []
  const byKey = new Map<string, Row[]>()
  for (const { key, row } of previous) {
    if (!byKey.has(key)) byKey.set(key, [])
    byKey.get(key)!.push(row)
  }
  let both = 0
  const rows = current.map(({ key, row }) => {
    if (compare) {
      const matched = !!byKey.get(key)?.pop()
      if (matched) both++
      row.group = matched ? 'In both' : 'Current only'
    }
    return row
  })
  for (const group of byKey.values())
    for (const row of group) rows.push({ ...row, group: 'Baseline only' })
  return {
    summary: compare
      ? current.length -
        both +
        ' current only · ' +
        both +
        ' in both · ' +
        (previous.length - both) +
        ' baseline only'
      : counts(current.length, 'inline result'),
    rows,
    note: compare
      ? 'Matched once per result by tool, rule, path and fingerprints, falling back to location and message. A missing match does not prove a fix.'
      : 'Includes suppression metadata. Levels are as provided. External files are never opened.',
  }
}
export function inventory(input: string): Report {
  const doc = json(input)
  const items: { name: string; version: string; license: string; id: string }[] = []
  let type = ''
  if (doc.bomFormat === 'CycloneDX' && Array.isArray(doc.components)) {
    type = 'CycloneDX'
    const queue = array(doc.components)
    for (let i = 0; i < queue.length; i++) {
      if (queue.length > maxRows) throw Error('Choose an inventory with up to 10,000 components.')
      const c = queue[i]
      for (const sub of array(c.components)) queue.push(sub)
      items.push({
        name: [str(c.group), str(c.name)].filter(Boolean).join('/'),
        version: str(c.version),
        license: array(c.licenses)
          .map((l) => str(l.expression) || str(obj(l.license).id) || str(obj(l.license).name))
          .filter(Boolean)
          .join(', '),
        id: str(c.purl) || str(c['bom-ref']),
      })
    }
  } else if (str(doc.spdxVersion).startsWith('SPDX-2.') && Array.isArray(doc.packages)) {
    type = 'SPDX'
    if (doc.packages.length > maxRows) throw Error('Choose an inventory with up to 10,000 packages.')
    for (const p of array(doc.packages)) {
      const license =
        [str(p.licenseDeclared), str(p.licenseConcluded)].find(
          (l) => l && l !== 'NOASSERTION' && l !== 'NONE',
        ) || ''
      items.push({ name: str(p.name), version: str(p.versionInfo), license, id: str(p.SPDXID) })
    }
  } else throw Error('Expected CycloneDX JSON components or an SPDX 2.x JSON package list.')
  const versions = new Map<string, Set<string>>()
  for (const item of items) {
    if (!versions.has(item.name)) versions.set(item.name, new Set())
    if (item.version) versions.get(item.name)!.add(item.version)
  }
  const multiple = [...versions.values()].filter((v) => v.size > 1).length
  const rows = items.map((p) => ({
    title: p.name || 'Unnamed package',
    tag: p.version || 'Version missing',
    detail: [p.license || 'License unspecified', p.id].filter(Boolean).join('  ·  '),
    group:
      versions.get(p.name)!.size > 1
        ? 'Multiple versions'
        : !p.version || !p.license
          ? 'Incomplete metadata'
          : 'Listed',
  }))
  return {
    summary:
      type +
      ' · ' +
      counts(rows.length, 'component') +
      ' · ' +
      multiple +
      ' multi-version · ' +
      items.filter((p) => !p.license).length +
      ' without license',
    rows,
    note: 'Names group components for review. Different versions may be intentional.',
  }
}

export function headers(input: string): Report {
  const map = new Map<string, string[]>()
  let n = 0
  for (const line of input.replaceAll('\r', '').trim().split('\n')) {
    if (!line) break
    if (/^https?:\/\//i.test(line))
      throw Error('Paste the response headers, not a URL. This tool works offline.')
    if (/^HTTP\/[\d.]+\s+\d+/i.test(line)) continue
    const pos = line.indexOf(':')
    if (pos <= 0 || !/^[a-zA-Z0-9-]+$/.test(line.slice(0, pos))) continue
    const name = line.slice(0, pos).toLowerCase()
    if (!map.has(name)) map.set(name, [])
    map.get(name)!.push(
      line
        .slice(pos + 1)
        .trim()
        .toLowerCase(),
    )
    n++
  }
  if (!n) throw Error('Paste a response header block with one header per line.')
  const rows: Row[] = []
  const check = (title: string, detail: string, test?: (v: string) => boolean) => {
    const values = map.get(title.toLowerCase())
    const tag = !values
      ? 'Missing'
      : values.length > 1 || !values[0] || (test && !test(values[0]))
        ? 'Review'
        : 'Present'
    rows.push({ title, detail, tag, group: tag })
  }
  check(
    'Strict-Transport-Security',
    'For HTTPS hosts, check a positive max-age and intended subdomain coverage.',
    (v) => /(?:^|;)\s*max-age\s*=\s*[1-9]\d*\s*(?:;|$)/.test(v),
  )
  check(
    'Content-Security-Policy',
    'Review the enforced policy for this document. Report-only policies do not enforce restrictions.',
  )
  check(
    'X-Content-Type-Options',
    'Use nosniff and serve each asset with the correct content type.',
    (v) => v === 'nosniff',
  )
  check(
    'Referrer-Policy',
    'Confirm how much URL information cross-origin requests may share.',
    (v) => !['unsafe-url', 'no-referrer-when-downgrade'].includes(v),
  )
  check('Permissions-Policy', 'Limit browser features to the origins that need them.')
  check('Cache-Control', 'Check whether the response contains private data that should not be stored.')
  const csp = map.get('content-security-policy') || []
  const framed =
    csp.some((x) => /(^|;)\s*frame-ancestors\s+\S+/.test(x)) ||
    map.get('x-frame-options')?.some((v) => v === 'deny' || v === 'sameorigin')
  rows.push({
    title: 'Framing policy',
    detail: 'Look for CSP frame-ancestors or a compatible X-Frame-Options value on rendered documents.',
    tag: framed ? 'Present' : 'Review',
    group: framed ? 'Present' : 'Review',
  })
  return {
    summary: counts(n, 'header') + ' · ' + rows.filter((r) => r.tag !== 'Present').length + ' to review',
    rows,
    note: 'For one browser document response. Presence does not validate a policy. Values and cookies are omitted from the summary.',
  }
}

// Preserve the submitted ordering for events at the same instant. Requiring
// an explicit offset avoids silently assigning the analyst's local timezone.
export function timeline(input: string): Report {
  const events: { time: number; line: number; detail: string }[] = []
  let number = 0,
    skipped = 0
  for (const match of input.matchAll(/[^\n]+|\n/g)) {
    const line = match[0]
    if (line === '\n') {
      number++
      continue
    }
    if (!line.trim()) continue
    const stamp = line.match(
      /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})\b/i,
    )?.[0]
    const time = stamp ? Date.parse(stamp) : NaN
    if (!Number.isFinite(time) || !stamp) {
      skipped++
      continue
    }
    if (events.length >= maxRows) throw Error('Use up to 10,000 timestamped events per review.')
    events.push({ time, line: number + 1, detail: line.replace(stamp, '').trim().slice(0, 500) })
  }
  events.sort((a, b) => a.time - b.time || a.line - b.line)
  return {
    summary: counts(events.length, 'timestamped event') + ' · ' + skipped + ' skipped',
    note: 'Times normalized to UTC. Lines without an explicit ISO date, time and zone are skipped. Review excerpts before sharing.',
    rows: events.map((e) => ({
      title: new Date(e.time).toISOString(),
      tag: 'Line ' + e.line,
      detail: e.detail,
      group: new Date(e.time).toISOString().slice(0, 10),
    })),
  }
}

export function defang(input: string): Report {
  let changed = 0
  const text = input.replace(
    /\bhttps?:\/\/[^\s<>"']+|\b(?:\d{1,3}\.){3}\d{1,3}\b|\b[\w.+-]{1,100}@[\w.-]{1,190}\.[a-z]{2,20}\b/gi,
    (match) => {
      changed++
      return match
        .replace(/^https?:\/\//i, (scheme) => (scheme.length === 8 ? 'hxxps[:]//' : 'hxxp[:]//'))
        .replaceAll('.', '[.]')
        .replaceAll('@', '[@]')
    },
  )
  return {
    summary: counts(changed, 'indicator') + ' rewritten',
    rows: [],
    text,
    note: 'Makes common web links, email addresses and IPv4 addresses less likely to become clickable. Review the text for sensitive data. No network requests are made.',
  }
}

// Base metrics only. FIRST CVSS v3.1, sections 5 and 7.1, 7.4 and Appendix A.
// https://www.first.org/cvss/v3.1/specification-document
export function cvss(input: string): Report {
  const notes =
    'CVSS v3.1 base severity from the supplied metrics. Assess exposure and business impact separately.'
  const impactValues = { H: 0.56, L: 0.22, N: 0 }
  const values: Record<string, Record<string, number>> = {
    AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 },
    AC: { L: 0.77, H: 0.44 },
    PR: { N: 0.85, L: 0.62, H: 0.27 },
    UI: { N: 0.85, R: 0.62 },
    S: { C: 1, U: 0 },
    C: impactValues,
    I: impactValues,
    A: impactValues,
  }
  const message = 'Use one complete CVSS:3.1 base vector with AV, AC, PR, UI, S, C, I and A only.'
  if (input.length > 240) throw Error(message)
  const [prefix, ...items] = input.trim().split('/')
  if (prefix !== 'CVSS:3.1' || items.length !== 8) throw Error(message)
  const fields = new Map<string, string>()
  for (const item of items) {
    if (!/^[A-Z]{1,2}:[A-Z]$/.test(item)) throw Error(message)
    const [key, value] = item.split(':')
    if (!Object.hasOwn(values, key) || !Object.hasOwn(values[key], value) || fields.has(key))
      throw Error(message)
    fields.set(key, value)
  }
  const changed = fields.get('S') === 'C'
  if (changed) values.PR = { N: 0.85, L: 0.68, H: 0.5 }
  const weight = (field: string) => values[field][fields.get(field)!]
  const iss = 1 - (1 - weight('C')) * (1 - weight('I')) * (1 - weight('A'))
  const impact = changed ? 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15 : 6.42 * iss
  const ease = 8.22 * weight('AV') * weight('AC') * weight('PR') * weight('UI')
  const unrounded = impact <= 0 ? 0 : Math.min(10, (impact + ease) * (changed ? 1.08 : 1))
  const score = Math.ceil(Math.round(unrounded * 100000) / 10000) / 10
  const severity =
    score === 0 ? 'None' : score < 4 ? 'Low' : score < 7 ? 'Medium' : score < 9 ? 'High' : 'Critical'
  return {
    summary: 'CVSS 3.1 · ' + score.toFixed(1) + ' / 10 · ' + severity,
    note: notes,
    rows: [
      {
        title: 'Impact',
        tag: Math.max(0, impact).toFixed(1),
        detail: 'Confidentiality, integrity and availability.',
      },
      {
        title: 'Exploitability',
        tag: ease.toFixed(1),
        detail: 'Calculated from the four supplied access metrics.',
      },
      {
        title: 'Scope',
        tag: changed ? 'Changed' : 'Unchanged',
        detail: 'The supplied scope affects the base score.',
      },
      {
        title: 'Base vector',
        tag: 'CVSS 3.1',
        detail:
          'CVSS:3.1/' +
          Object.keys(values)
            .map((key) => key + ':' + fields.get(key))
            .join('/'),
      },
    ],
  }
}

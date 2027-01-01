import { redact } from './inspect.ts'

export const levels = ['Critical', 'High', 'Medium', 'Low', 'Info', 'Unrated'] as const
export type Finding = {
  id: string
  title: string
  severity: (typeof levels)[number]
  resolved: boolean
}

export const maxFindings = 100
const headerLimit = 16 * 1024

// Only accept simple, top-level scalars. No general YAML loader, document
// rendering, linked evidence, or model input is involved.
function scalar(raw: string) {
  if (raw.startsWith('"')) {
    try {
      const s = JSON.parse(raw)
      return typeof s === 'string' ? s : ''
    } catch {
      return ''
    }
  }
  if (raw.startsWith("'"))
    return /^'(?:[^']|'')*'$/.test(raw) ? raw.slice(1, -1).replaceAll("''", "'") : ''
  if (/^[!&*|>{[\]]/.test(raw)) return ''
  return raw.replace(/\s+#.*$/, '').trim()
}

export function parseFinding(text: string): Finding | null {
  const lines = text
    .slice(0, headerLimit)
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
  if (lines[0]?.trimEnd() !== '---') return null
  const fields = new Map<string, string>()
  let closed = false
  for (const line of lines.slice(1)) {
    if (line.trimEnd() === '---') {
      closed = true
      break
    }
    const match = /^(id|finding_id|severity|title):[ \t]*(.*)$/i.exec(line)
    if (!match) continue
    const name = match[1].toLowerCase()
    if (fields.has(name) || match[2].length > 1024) return null
    fields.set(name, scalar(match[2].trim()))
  }
  if (!closed) return null
  const id = (fields.get('finding_id') ?? fields.get('id') ?? '').toUpperCase()
  if (!/^FIND-\d{3,9}$/.test(id)) return null
  if (fields.has('id') && fields.get('id')!.toUpperCase() !== id) return null
  const title = (fields.get('title') ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim()
  if (!title) return null
  const level = fields.get('severity')?.toLowerCase()
  const severity =
    level === 'informational' ? 'Info' : (levels.find((l) => l.toLowerCase() === level) ?? 'Unrated')
  const masked = redact(title, true).text!
  return {
    id,
    title: masked.length > 240 ? masked.slice(0, 239) + '…' : masked,
    severity,
    resolved: false,
  }
}

async function readFinding(file: File) {
  if (!/\.(md|markdown)$/i.test(file.name)) return null
  try {
    const bytes = new Uint8Array(await file.slice(0, headerLimit).arrayBuffer())
    // Decode only through a complete closing delimiter. Body bytes never
    // become part of the UI state, even for binary attachments.
    let start = 0
    for (let i = 0; i <= bytes.length; i++) {
      if (i < bytes.length && bytes[i] !== 10) continue
      if (i === bytes.length && file.size > bytes.length) break
      if (
        start &&
        bytes[start] === 45 &&
        bytes[start + 1] === 45 &&
        bytes[start + 2] === 45 &&
        bytes.subarray(start + 3, i).every((c) => c === 13 || c === 32 || c === 9)
      ) {
        return parseFinding(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, i)))
      }
      start = i + 1
    }
  } catch {
    // Never display OS errors that could contain source paths.
  }
  return null
}

export async function importFindings(files: File[], existing: Finding[]) {
  if (files.length > maxFindings) throw Error('Select up to 100 files at a time.')
  const byId = new Map(existing.map((item) => [item.id, item]))
  let invalid = 0,
    duplicates = 0,
    conflicts = 0
  for (const file of files) {
    const item = await readFinding(file)
    if (!item) {
      invalid++
      continue
    }
    const previous = byId.get(item.id)
    if (previous) {
      if (previous.title === item.title && previous.severity === item.severity) duplicates++
      else conflicts++
      continue
    }
    if (byId.size >= maxFindings)
      throw Error('This batch would exceed 100 findings. Import fewer files or clear the list.')
    byId.set(item.id, item)
  }
  const items = Array.from(byId.values()).sort(
    (a, b) =>
      levels.indexOf(a.severity) - levels.indexOf(b.severity) ||
      a.id.localeCompare(b.id, 'en', { numeric: true }),
  )
  return { items, added: items.length - existing.length, invalid, duplicates, conflicts }
}

// Deliberately omit all free text. Even masked titles can identify a customer.
export function checklist(items: Finding[]) {
  return [
    'Remediation checklist',
    ...items.map(
      (item) =>
        '- [' +
        (item.resolved ? 'x' : ' ') +
        '] ' +
        item.id +
        ' · ' +
        item.severity +
        ' · ' +
        (item.resolved ? 'Resolved' : 'Open'),
    ),
  ].join('\n')
}

import { readText, type Report } from './inspect'
import { inspect } from './run-inspection'
import { active, draw, notify, pending, post, type Session, type InspectionId } from './store'

export const evidence = new Map<string, { name: string; value: string }>()
export async function linkFile(s: Session, file: File) {
  try {
    const value = await readText(file)
    if (s !== active() || pending(s)) return notify('Link skipped because this session has changed.')
    evidence.set(s.id, { name: file.name, value })
    draw()
    notify('File linked locally. Review each excerpt before it leaves the device.')
  } catch (err) {
    notify((err as Error).message)
  }
}
const allowed = ['find', 'redact', 'headers', 'sarif', 'sbom', 'timeline', 'defang', 'cvss']
function excerpt(report: Report) {
  return [
    report.summary,
    report.note,
    report.text ??
      report.rows
        .slice(0, 25)
        .map((r) => [r.title, r.tag, r.detail].join(' · '))
        .join('\n'),
  ]
    .filter(Boolean)
    .join('\n')
}
export function processEvidence(s: Session, id: string, token: number, args: Record<string, unknown>) {
  const operation = String(args.operation)
  const value = typeof args.text === 'string' && args.text ? args.text : evidence.get(s.id)?.value
  const finish = (text: string) => post('inspection', { id, token, text: text.slice(0, 14000) })
  if (!value || !allowed.includes(operation))
    return finish('No matching linked document or unsupported operation.')
  try {
    inspect(
      {
        id: operation as InspectionId,
        value,
        secondary: typeof args.query === 'string' ? args.query.slice(0, 200) : '',
        toggle: operation === 'redact',
        algorithm: 'SHA-256',
      },
      (result) => {
        if (pending(s)?.id === id) finish('report' in result ? excerpt(result.report) : result.error)
      },
    )
  } catch {
    finish('Local inspection failed.')
  }
}

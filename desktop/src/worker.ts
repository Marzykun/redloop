import {
  digest,
  findLines,
  headers,
  inventory,
  maxText,
  redact,
  sarif,
  timeline,
  defang,
  cvss,
  type Report,
} from './inspect'
import type { InspectionId } from './store'

export type Input = {
  id: InspectionId
  value: string
  secondary: string
  file?: File
  toggle: boolean
  algorithm: string
}
export type Result = { report: Report } | { error: string }

async function analyze({ id, value, secondary, file, algorithm, toggle }: Input): Promise<Report> {
  if (value.length > maxText || secondary.length > maxText) throw Error('Choose up to 8 MiB per input.')
  switch (id) {
    case 'cvss':
      return cvss(value)
    case 'timeline':
      return timeline(value)
    case 'defang':
      return defang(value)
    case 'hash':
      if (!file) throw Error('Choose a file to verify.')
      return digest(file, algorithm, secondary)
    case 'redact':
      return redact(value, toggle)
    case 'headers':
      return headers(value)
    case 'sarif':
      return sarif(value, secondary)
    case 'sbom':
      return inventory(value)
    case 'find':
      return findLines(value, secondary, toggle)
  }
}
self.onmessage = async (e: MessageEvent<Input>) => {
  try {
    const report = await analyze(e.data)
    self.postMessage({ report })
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : 'Could not inspect this input.' })
  }
}

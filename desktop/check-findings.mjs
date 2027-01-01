import assert from 'node:assert/strict'
import { testWindow } from './fixture.mjs'
import { checklist, importFindings, parseFinding } from './src/findings.ts'

const doc = (id, title, level = 'Medium') =>
  '---\r\nid: ' +
  id +
  '\r\nseverity: ' +
  level +
  '\r\ntitle: ' +
  title +
  '\r\nevidence_pointer: https://evidence.invalid/file\r\n---\r\n## Evidence\r\nprivate-body'
const sample = doc('FIND-009', '"Review changes for demo@example.org"', 'HIGH')
const finding = parseFinding('\uFEFF' + sample)
assert.deepEqual(finding, {
  id: 'FIND-009',
  title: 'Review changes for [REDACTED]',
  severity: 'High',
  resolved: false,
})
assert.equal(parseFinding(sample.replace('id:', 'finding_id:')).id, 'FIND-009')
assert.equal(parseFinding(doc('FIND-101', "'Team''s notes'", 'custom')).title, "Team's notes")
assert.equal(parseFinding(doc('FIND-101', 'Name', 'unknown')).severity, 'Unrated')
assert.equal(parseFinding(doc('FIND-101', 'Name', 'Informational')).severity, 'Info')
assert.equal(parseFinding(doc('FIND-777', 'Bearer synthetic.key')).title, '[REDACTED]')
assert.equal(checklist([finding]), 'Remediation checklist\n- [ ] FIND-009 · High · Open')
for (const unsupported of [
  'plain text',
  '---\nid: FIND-001\ntitle: No closing delimiter',
  doc('FIND-003', '|'),
  doc('not-an-id', 'Report'),
  doc('FIND-003', '*alias'),
  sample.replace('severity:', 'id: FIND-009\nseverity:'),
  sample.replace('severity:', 'finding_id: FIND-010\nseverity:'),
  sample.replace('id:', '  id:'),
  sample.replace('title:', 'comment:'),
])
  assert.equal(parseFinding(unsupported), null)
const upload = (s, name = 'report.md') => new File([s], name)
const large = upload(sample + 'z'.repeat(65536))
const data = await importFindings(
  [
    large,
    upload(sample),
    upload(doc('FIND-009', 'Different')),
    upload(sample, 'other.json'),
    upload(sample.replace('title:', '#'.repeat(16384) + '\ntitle:')),
    upload(new Uint8Array([255, 254, 255])),
    upload(doc('FIND-010', 'Example', 'Critical')),
  ],
  [],
)
assert.deepEqual(
  data.items.map((i) => i.id),
  ['FIND-010', 'FIND-009'],
)
assert.equal(data.duplicates, 1)
assert.equal(data.invalid, 3)
assert.equal(data.conflicts, 1)
assert.equal(data.added, 2)
assert(!JSON.stringify(data).includes('private-body'))
assert(!JSON.stringify(data).includes('https:'))
await assert.rejects(importFindings(Array(101).fill(large), []), /100/)
const full = Array.from({ length: 100 }, (_, i) => ({ ...finding, id: 'FIND-' + (100 + i) }))
await assert.rejects(importFindings([large], full), /exceed/)
assert.equal(full.length, 100)

const { page, browser, errors, shot } = await testWindow({ width: 1000, height: 740 })
const click = (name) => page.getByRole('button', { name, exact: true }).click()
const tile = () => page.locator('.tool-tile').filter({ hasText: 'Decepticon reports' }).click()
const send = (...docs) =>
  page.getByLabel('Finding files').setInputFiles(
    docs.map((text, i) => ({
      name: 'synthetic-' + i + '.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(text),
    })),
  )
try {
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.copied = text
        },
      },
    }),
  )
  await click('Security tools')
  await tile()
  await click('Try example')
  await page.getByText('Sample data', { exact: true }).waitFor()
  await send(sample, doc('FIND-020', '<img src="https://evidence.invalid/img">', 'Low'), 'unsupported')
  await page.getByText('Review changes for [REDACTED]', { exact: true }).waitFor()
  assert.equal(await page.locator('.finding-row').count(), 2)
  assert.equal(await page.locator('.finding-row img').count(), 0)
  assert.match(await page.locator('.finding-warning').innerText(), /1 unsupported/)
  const done = page.getByRole('checkbox', { name: 'Resolved FIND-009', exact: true })
  await done.click()
  await send(sample)
  await page.getByText(/1 already listed/).waitFor()
  assert.equal(await done.getAttribute('aria-checked'), 'true')
  await page.getByLabel('Review status').selectOption('resolved')
  await click('Copy checklist')
  assert.equal(
    await page.evaluate(() => window.copied),
    'Remediation checklist\n- [x] FIND-009 · High · Resolved',
  )
  await page.getByLabel('Severity', { exact: true }).selectOption('Low')
  await click('No matches · Reset filters')
  await page.getByLabel('Search findings').fill('FIND-020')
  assert.equal(await page.locator('.finding-row').count(), 1)
  await page.getByLabel('Search findings').fill('')
  await page.setViewportSize({ width: 800, height: 600 })
  await shot('findings-narrow')
  assert(await page.locator('.finding-review').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await click('All tools')
  await tile()
  assert.equal(await done.getAttribute('aria-checked'), 'true')
  await click('Clear')
  await page.getByText('Try example', { exact: true }).waitFor()
  assert.equal(await page.locator('.finding-row').count(), 0)
  const requests = await page.evaluate(() => window.requests)
  assert.equal(requests.filter((r) => r.op === 'start' || r.op === 'lookup').length, 0)
  assert.doesNotMatch(JSON.stringify(requests), /private-body|FIND-009|demo@example|evidence.invalid/)
  assert.deepEqual(errors, [])
  console.log('Offline finding import, field limits, redaction, filters, checklist and privacy passed')
} finally {
  await browser.close()
}

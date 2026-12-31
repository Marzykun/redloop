import assert from 'node:assert/strict'
import {
  timeline,
  defang,
  cvss,
  redact,
  findLines,
  headers,
  digest,
  sarif,
  inventory,
  readText,
} from './src/inspect.ts'
import {
  aggregate,
  estimate,
  dollars,
  cacheSummary,
  cacheCounter,
  cacheExplanation,
  parentFollowups,
} from './src/metrics.ts'

const rates = { 'provider/m': { input: 1, cached: 0.25, output: 4 } }
const paid = { provider: 'provider', model: 'm', input: 1000000, cached: 500000, output: 100000 }
assert.deepEqual(estimate([paid], rates), { total: 1.025, discount: 0.375 })
assert.deepEqual(estimate([{ ...paid, prices: rates['provider/m'] }], {}), {
  total: 1.025,
  discount: 0.375,
})
assert.equal(estimate([paid, { ...paid, provider: 'unknown' }], rates), null)
assert.equal(estimate([{ ...paid, cached: null }], rates), null)
assert.equal(estimate([{ ...paid, cached: 1200000 }], rates), null)
assert.equal(estimate([{ ...paid, output: null }], rates), null)
assert.equal(
  estimate([{ ...paid, cached: null }], { 'provider/m': { input: 0, cached: 0, output: 0 } }).total,
  0,
)
assert.equal(dollars(0.000003), '<$0.00001')
assert.equal(dollars(0), '$0.00')
const first = { input: 500, cached: 0, prefix: 'first', provider: 'martllm', ms: 250 }
const continued = { ...first, input: 600, cached: 450, prefix: 'continued' }
const missing = { ...continued, cached: null }
const worker = { ...first, agent: true, prefix: 'worker' }
const mixed = [first, continued, missing]
assert.deepEqual(cacheSummary(mixed), {
  hits: 1,
  misses: 1,
  unknown: 1,
  read: 450,
  conflicts: 0,
  label: '1 hit · 1 miss · 1 unknown',
})
assert.equal(aggregate(mixed).percent, null)
assert.equal(aggregate([first, continued]).percent, (450 / 1100) * 100)
assert.match(cacheExplanation(mixed, [continued, missing]), /unknown/)
assert.match(cacheExplanation([worker], []), /Subagents/)
assert.match(cacheExplanation([first], []), /No follow-up/)
const miss = { ...continued, cached: 0 }
assert.match(cacheExplanation([first, miss], [miss]), /F2/)
assert.doesNotMatch(cacheExplanation([first, miss], [miss], 'chosen-route'), /Automatic/)
assert.deepEqual(parentFollowups([worker, first, continued, first, worker, missing]), [
  continued,
  missing,
])
const legacy = { input: 100, cached: 5 }
assert.deepEqual(parentFollowups([legacy, worker, legacy]), [legacy])
for (const bad of [
  { ...first, cached: 501 },
  { ...first, cached: -1 },
  { ...first, cacheField: 'inconsistent' },
]) {
  assert.equal(aggregate([bad]).percent, null)
  assert.equal(cacheSummary([bad]).unknown, 1)
  assert.equal(cacheSummary([bad]).hits, 0)
  assert.equal(cacheCounter(bad), 'Conflicting token counts')
}
const token = 'fictional.test.token'
const lines = [
  'Authorization: Bearer ' + token,
  'Cookie: s=fictional.c; lang=en',
  'export SERVICE_API_KEY="fictional.long.value"',
  'password=fictional.password',
  '{"access_token": "fictional.access", "name": "test"}',
  '-----BEGIN PRIVATE KEY-----\nfictional.key\n-----END PRIVATE KEY-----',
  'name@example.org login from 192.0.2.5',
]
const output = redact(lines.join('\n'), true)
assert.equal(redact(lines[0], true).summary, '1 replacement')
assert.equal(redact('log Authorization: Bearer abc', false).text, 'log Authorization: [REDACTED]')
for (const part of ['example.org', '192.0.2', 'fictional', 'lang=en']) assert(!output.text.includes(part))
assert.equal(redact('Keep the #42 reference', true).text, 'Keep the #42 reference')
assert.equal(redact('name@example.org', false).text, 'name@example.org')
assert.equal(findLines('first\nSECOND\nSecond', 'second', false).rows.length, 2)
assert.equal(findLines('first\nSECOND\nSecond', 'Second', true).rows[0].title, 'Line 3')
assert.equal(findLines('a\nb', '.*', true).rows.length, 0)
assert.throws(() => findLines('one', '', false))
const report = (entries) =>
  JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name: 'sample' } }, results: entries }] })
const entry = (n, fp) => ({
  ruleId: 'example',
  message: { text: 'Document metadata' },
  level: 'note',
  partialFingerprints: fp ? { sample: fp } : undefined,
  locations: [
    { physicalLocation: { artifactLocation: { uri: 'docs/a.txt' }, region: { startLine: n } } },
  ],
})
const before = report([entry(1, 'a'), entry(2, 'a'), entry(3)])
const after = report([entry(5, 'a'), entry(4)])
assert.deepEqual(
  sarif(after, before).rows.map((r) => r.group),
  ['In both', 'Current only', 'Baseline only', 'Baseline only'],
)
assert.throws(() => sarif('{}', ''))
assert.throws(() => sarif('not-json', ''))
assert.equal(sarif(report([]), '').rows.length, 0)
const cdx = {
  bomFormat: 'CycloneDX',
  components: [
    {
      name: 'demo',
      version: '1',
      licenses: [{ license: { id: 'MIT' } }],
      components: [{ name: 'demo', version: '2' }],
    },
  ],
}
assert.equal(inventory(JSON.stringify(cdx)).rows[0].group, 'Multiple versions')
assert.equal(inventory(JSON.stringify(cdx)).rows[0].detail, 'MIT')
const spdx = {
  spdxVersion: 'SPDX-2.3',
  packages: [{ name: 'fixture', licenseDeclared: 'NOASSERTION', versionInfo: '2.1' }],
}
assert.equal(inventory(JSON.stringify(spdx)).rows[0].group, 'Incomplete metadata')
assert.throws(() => inventory('{"type":"other"}'))
const policies = headers(
  'HTTP/2 200\nSet-Cookie: s=fictional\nX-Content-Type-Options: nosniff\nStrict-Transport-Security: max-age=0\n\nbody',
)
assert(!JSON.stringify(policies).includes('fictional'))
assert.equal(policies.rows.find((r) => r.title === 'X-Content-Type-Options').tag, 'Present')
assert.equal(policies.rows.find((r) => r.title === 'Strict-Transport-Security').tag, 'Review')
assert.throws(() => headers('https://example.org'))
const sample = new File(['abc'], 'sample.txt')
assert.equal(await readText(sample), 'abc')
await assert.rejects(() => readText(sample, 2))
await assert.rejects(() => readText(new File(['one\0two'], 'binary.dat')))
const sha = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
assert.equal((await digest(sample, 'SHA-256', sha)).summary, 'Digest matches')
assert.equal((await digest(sample, 'SHA-256', '0'.repeat(64))).summary, 'Digest mismatch')
await assert.rejects(() => digest(sample, 'SHA-256', '1234'))
assert.equal(
  aggregate([
    { input: 50, cached: 50 },
    { input: 950, cached: 50 },
  ]).percent,
  10,
)
assert.equal(aggregate([{ input: 200, cached: 0 }]).percent, 0)
assert.equal(aggregate([{ input: 200, cached: null }]).percent, null)
assert.equal(
  aggregate([
    { input: 10, cached: 1 },
    { input: null, cached: 1 },
  ]).percent,
  null,
)
const vector = 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H'
assert.match(cvss(vector).summary, /9\.8 .*Critical/)
assert.match(cvss(vector.replace('S:U', 'S:C')).summary, /10\.0 .*Critical/)
assert.match(cvss(vector.replace('C:H/I:H/A:H', 'C:N/I:N/A:N')).summary, /0\.0 .*None/)
assert.match(cvss('CVSS:3.1/AV:N/AC:L/PR:L/UI:R/S:C/C:L/I:L/A:N').summary, /5\.4 .*Medium/)
assert.throws(() => cvss(vector.replace('C:H', 'I:H')))
assert.throws(() => cvss(vector + '/E:F'))
assert.throws(() => cvss(vector.replace('3.1', '4.0')))
const times = timeline(
  '2026-12-02T10:40:00Z later\nno time\n2026-12-02T16:00:00+05:30 first\n2026-12-02T10:30:00Z tie\n2026-12-02T00:20:00 missing-zone',
)
assert.deepEqual(
  times.rows.map((r) => r.tag),
  ['Line 3', 'Line 4', 'Line 1'],
)
assert.equal(times.rows[0].title, '2026-12-02T10:30:00.000Z')
assert.equal(times.rows[0].detail, 'first')
assert.match(times.summary, /2 skipped/)
assert.equal(
  defang('https://example.org/alpha a@example.org 198.51.100.24').text,
  'hxxps[:]//example[.]org/alpha a[@]example[.]org 198[.]51[.]100[.]24',
)
const rate = aggregate([
  { input: 100, cached: 80, ms: 1000, output: 20, firstMs: 100, agent: true },
  { input: 200, cached: 128, ms: 2000, output: 100, firstMs: 240 },
])
assert.equal(rate.tps, 40)
assert.equal(rate.first, 240)
assert.equal(rate.total, 420)
assert.equal(aggregate([{ input: 3, cached: 0, ms: 0, output: 12 }]).tps, null)
console.log('Offline inspection and weighted usage checks passed')

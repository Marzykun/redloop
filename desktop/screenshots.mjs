// Reproduce the public screenshots with simulated usage, catalogs and evidence.
// This uses the same production UI as the desktop build with a mock IPC bridge.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { testWindow } from './fixture.mjs'

const directory = new URL('../docs/screenshots/', import.meta.url)
await mkdir(directory, { recursive: true })
const now = Date.now()
const provider = 'sable'
const model = 'deepseek-v4.1-flash-1214-uncensored'
const worker = 'deepseek/deepseek-r1'
const other = 'deepseek/deepseek-v3.2'
const favorites = [
  { provider: 'martllm', model: worker },
  { provider, model },
]
const usage = (input, cached, output, ms, reasoning = 0, offset = 0, agent = false) => ({
  input,
  cached,
  output,
  ms,
  reasoning,
  at: now - offset,
  firstMs: 612,
  agent,
  provider: agent ? 'martllm' : provider,
  model: agent ? worker : model,
})
const turn = (id, prompt, text, items, extra = {}) => ({
  id,
  at: now - 10000,
  prompt,
  text,
  usage: items,
  calls: [],
  ...extra,
})
const record = turn(
  'report',
  'Compare the two SARIF reports. What changed in the latest build?',
  [
    'The latest build has **two new findings**. Three earlier findings are gone and one is still open.',
    '## Changes since the baseline',
    '| Rule | Location | Status |\\n| --- | --- | --- |\\n| Sensitive data in logs | `src/audit.rs:86` | New |\\n| Missing file size limit | `src/import.rs:34` | New |\\n| Unpinned dependency | `Cargo.toml:18` | Unchanged |',
    'I’d check the **audit log** first. Replace the request body with a request ID, then add a test that confirms the log excludes personal fields.',
    'The comparison uses rule IDs and locations. A moved line can appear as a new finding.',
  ]
    .join('\n\n')
    .replaceAll('\\n', '\n'),
  [
    usage(3296, 0, 88, 1980, 40, 57000),
    usage(4340, 3072, 92, 1640, 40, 46000),
    usage(5312, 4096, 84, 1535, 30, 24000),
    usage(720, 0, 152, 2510, 64, 18000, true),
    usage(6048, 5120, 262, 3940, 82, 12000),
  ],
  {
    wallMs: 21360,
    thinkingMs: 2950,
    calls: [
      {
        name: 'inspect_evidence',
        allowed: true,
        text: 'Two new findings, one unchanged, three removed.',
      },
      {
        name: 'delegate_task',
        allowed: true,
        text: 'MartLLM / ' + worker + '\nReview the logging change first.',
      },
    ],
  },
)
const session = (id, title, pinned = false, turns = []) => ({
  id,
  title,
  pinned,
  private: false,
  at: now - Number(id) * 2000,
  provider,
  model,
  research: false,
  assist: true,
  draft: '',
  turns,
})
const tabs = [
  session('1', 'Build report comparison', true, [record]),
  {
    ...session('2', 'Release checklist', true, [
      turn(
        'checklist',
        'Summarize the review.',
        'Verify both changes before shipping.',
        [usage(1200, 0, 84, 1550, 0, 20000, true), usage(1750, 1024, 64, 1250, 0, 17000, true)].map(
          (u) => ({ ...u, agent: false }),
        ),
      ),
    ]),
    provider: 'martllm',
    model: worker,
  },
  session('3', 'Incident timeline'),
  session('4', 'Log redaction review'),
  session('5', 'Dependency inventory'),
  session('6', 'Reading list'),
]
const settings = {
  provider,
  theme: 'dark',
  motion: true,
  stream: true,
  privateDefault: false,
  overrides: {},
  collapsed: false,
  favorites,
  // Illustration only. These rates do not represent any provider's pricing.
  prices: {
    [provider + '/' + model]: { input: 1, cached: 0.25, output: 4 },
    ['martllm/' + worker]: { input: 2, cached: 0.5, output: 8 },
  },
  hidden: { martllm: [other, 'text-only'] },
  custom: {},
  catalogs: {
    sable: { at: now, models: [{ id: model, tools: true, context: 131072, implicitCache: true }] },
    martllm: {
      at: now,
      models: [
        worker,
        other,
        'deepseek/deepseek-v4.1-flash-1214-unrestricted',
        'openai/gpt-oss-120b',
        'qwen/qwen3-coder',
        'text-only',
      ].map((id, i) => ({ id, context: i < 2 ? 131072 : 65536, tools: id !== 'text-only' })),
    },
  },
}
const project = {
  id: 'default',
  name: 'Release review',
  limit: 3,
  localOnly: false,
  summary: 'Two new findings need review before the next release.',
  actions: 'Remove request bodies from logs and add a size check before reading imports.',
  notes: [
    {
      id: 'n1',
      title: 'Request logging',
      text: 'The audit logger receives the full request body. Keep only the request ID and add a regression test with synthetic fields.',
      source: 'Build 128 · src/audit.rs, line 86',
      at: now,
      include: true,
    },
    {
      id: 'n2',
      title: 'Import size limit',
      text: 'The importer reads the entire input before checking its length. Enforce a limit at the reader boundary.',
      source: 'Build 128 · src/import.rs, line 34',
      at: now,
      include: true,
    },
  ],
}
const initial = {
  version: 1,
  tabs,
  active: '1',
  settings,
  probes: [],
  projects: [project],
  current: 'default',
}
const { page, browser, errors } = await testWindow({ width: 1360, height: 880, initial })
const click = (name) => page.getByRole('button', { name, exact: true }).click()
const frame = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const save = async (name) => {
  await page.mouse.move(0, 0)
  await page.evaluate(() => document.fonts.ready)
  await frame()
  await page.screenshot({
    path: fileURLToPath(new URL(name + '.png', directory)),
    animations: 'disabled',
  })
}
try {
  await page.clock.setFixedTime(now)
  await page.locator('.exchange-usage').waitFor()
  await save('workspace')
  await click('Choose model')
  await click('MartLLM')
  await page.locator('.models-dialog .model-row').first().waitFor()
  await page.setViewportSize({ width: 1360, height: 940 })
  await save('models')
  await click('Manage models')
  await click('MartLLM')
  await page.locator('.catalog-settings .model-row').first().waitFor()
  await page.setViewportSize({ width: 1360, height: 1070 })
  await save('settings')
  await click('MartLLM')
  await click('Add provider')
  await page.locator('input[name="providerName"]').fill('LocalLab')
  await page.locator('input[name="base"]').fill('http://localhost:11434/v1')
  await page.locator('input[name="model"]').fill('local/reviewer')
  await save('custom-provider')
  await page.keyboard.press('Escape')
  await frame()
  await page.setViewportSize({ width: 1360, height: 880 })
  await page.getByRole('switch', { name: 'Economy mode' }).click()
  await page.getByRole('switch', { name: 'Direct replies for @mentions' }).click()
  await page.setViewportSize({ width: 1360, height: 900 })
  await page.locator('.scroll-page').evaluate((el) => el.scrollTo(0, 0))
  await save('costs')
  await click('Security tools')
  await page.locator('.tool-tile').first().waitFor()
  await page.setViewportSize({ width: 1360, height: 1020 })
  await save('tools')
  await page.locator('.tool-tile').filter({ hasText: 'Decepticon reports' }).click()
  await click('Try example')
  await page.getByRole('checkbox', { name: 'Resolved FIND-001' }).click()
  await page.setViewportSize({ width: 1360, height: 960 })
  await save('finding-review')
  await click('Cache usage')
  await page.locator('.usage-table').waitFor()
  await page.setViewportSize({ width: 1360, height: 960 })
  await save('usage')
  await page.setViewportSize({ width: 1360, height: 880 })
  await click('Extensions')
  await page.evaluate(() =>
    window.redloopEvent({
      type: 'browser',
      enabled: true,
      connected: true,
      researchBrowser: true,
      origin: 'https://www.first.org',
      directory: 'C:\\Redloop\\extension',
    }),
  )
  await page.getByRole('button', { name: 'Preview locally' }).waitFor()
  await save('extensions')
  await page.keyboard.press('Control+n')
  await page.locator('#draft').waitFor()
  await save('home')
  await page.locator('#draft').fill('@MartLLM deepseek')
  await page.locator('.agent-rows').waitFor()
  await save('subagents')
  await page
    .locator('#draft')
    .fill('@MartLLM/' + worker + ' List three checks for a safe dependency update.')
  await page.getByRole('button', { name: 'Direct · 1 call' }).waitFor()
  await save('direct')
  await click('Projects')
  await page.setViewportSize({ width: 1360, height: 1000 })
  await save('projects')
  await click('Memory')
  await save('memory')
  await click('Models')
  await save('recommendations')
  assert.equal(await page.evaluate(() => window.requests.filter((item) => item.op === 'start').length), 0)
  assert.deepEqual(errors, [])
  console.log('Captured fifteen views with synthetic data only.')
} finally {
  await browser.close()
}

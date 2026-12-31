import assert from 'node:assert/strict'
import { testWindow } from './fixture.mjs'

// No provider traffic. The stand-in IPC records the jobs for inspection.
const model = 'deepseek-v4.1-flash-1214-uncensored'
const test = (id, provider, model, counts) => ({
  id,
  provider,
  model,
  at: Date.now(),
  stream: true,
  turns: counts.length,
  usage: counts.map((cached, i) => ({
    provider,
    model,
    input: 1000 + 100 * i,
    cached,
    output: 2,
    ms: 500,
    correct: true,
    cacheField: cached == null ? 'unreported' : 'prompt_tokens_details.cached_tokens',
  })),
})
const initial = {
  version: 1,
  settings: { provider: 'sable', stream: true },
  tabs: [],
  active: '',
  probes: [
    test('other', 'martllm', 'deepseek/deepseek-r1', [0, 0, 0]),
    test('match', 'sable', model, [0, 800, 1000]),
    test('partial', 'sable', model, [0, 500, null]),
  ],
}
const { page, browser, errors, shot } = await testWindow({ initial })
const frame = () =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
const click = async (name) => {
  const dialog = page.locator('dialog[open]')
  const scope = (await dialog.count()) ? dialog : page
  await scope.getByRole('button', { name, exact: true }).click()
  await frame()
}
const press = async (key) => {
  await page.keyboard.press(key)
  await frame()
}
const latest = () => page.evaluate(() => window.requests.findLast((m) => m.op === 'start')?.job)
const dispatch = async (id, ...events) => {
  await page.evaluate(({ id, events }) => events.forEach((e) => window.redloopEvent({ ...e, id })), {
    id,
    events,
  })
  await frame()
}
const selection = page.getByRole('combobox', { name: 'Session or cache test' })
const draft = page.locator('#draft')
const route = page.getByLabel('MartLLM upstream route', { exact: true })
const insight = page.locator('.cache-insight')
try {
  assert.match(await page.locator('.session-meter').innerText(), /No requests yet/)
  await click('Session token usage')
  assert.equal(await selection.inputValue(), 'match')
  assert.match(await insight.innerText(), /2 hits · 1 miss/)
  assert.match(await page.locator('.metrics').innerText(), /78\.3%/)
  assert.match(
    await page.locator('.usage-table .bar-cell').last().getAttribute('title'),
    /Prior messages preserved .*usage\.prompt_tokens_details\.cached_tokens/,
  )
  await selection.selectOption('partial')
  await frame()
  assert.match(await insight.innerText(), /1 hit · 1 miss · 1 unknown/)
  assert.match(await insight.innerText(), /500 confirmed cached tokens/)
  assert.equal(await page.locator('.metrics strong').nth(2).innerText(), '—')
  await selection.selectOption('other')
  await frame()
  assert.match(await insight.innerText(), /3 misses/)
  assert.match(await insight.innerText(), /F2/)
  assert.equal(await latest(), undefined)
  await press('Escape')
  await click('Choose model')
  await click('MartLLM')
  await click('Use deepseek/deepseek-r1 (MartLLM)')
  await page.setViewportSize({ width: 960, height: 620 })
  await press('F2')
  const save = page.getByRole('button', { name: 'Save', exact: true })
  assert(
    await save.evaluate((b) => {
      const r = b.getBoundingClientRect()
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b
    }),
  )
  await route.fill('invalid route')
  assert.equal(await route.evaluate((e) => e.checkValidity()), false)
  await route.fill('venice')
  assert.equal(await route.evaluate((e) => e.checkValidity()), true)
  await page.getByLabel('Session brief', { exact: true }).fill('Local parent background')
  await click('Save')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByText('Parent route · venice · Fallback off', { exact: true }).waitFor()
  await click('Session token usage')
  assert.notEqual(await selection.inputValue(), 'other')
  assert.equal(await page.locator('.usage-table').count(), 0)
  await click('Review test')
  const confirm = page.locator('dialog[open]')
  assert.match(await confirm.innerText(), /Streaming with usage reporting/)
  assert.match(await confirm.innerText(), /Pinned route venice/)
  assert.match(await confirm.innerText(), /deepseek\/deepseek-r1/)
  assert.equal(await latest(), undefined)
  await click('Run paid test')
  const probe = await latest()
  assert.equal(probe.kind, 'probe')
  assert.equal(probe.model, 'deepseek/deepseek-r1')
  assert.equal(probe.martRoute, 'venice')
  assert.equal(probe.stream, true)
  assert(!('prior' in probe || 'prompt' in probe || 'brief' in probe || 'routes' in probe))
  await dispatch(
    probe.id,
    { type: 'usage', usage: { input: 1200, cached: 0, ms: 150 } },
    { type: 'usage', usage: { input: 1300, cached: 0, ms: 155 } },
    { type: 'done' },
  )
  assert.match(await insight.innerText(), /venice route/)
  assert.doesNotMatch(await insight.innerText(), /Automatic routing/)
  await press('Escape')
  const task = 'Summarize this synthetic case'
  const review = 'Sable / ' + model + '\nExample review'
  await draft.fill('@Sable/' + model + ' ' + task)
  await press('Enter')
  const first = await latest()
  assert.equal(first.prompt, task)
  assert.equal(first.martRoute, 'venice')
  assert.equal(first.delegate.provider, 'sable')
  assert(!first.direct)
  await dispatch(
    first.id,
    { type: 'tool', name: 'delegate_task', allowed: true, text: review },
    { type: 'delta', text: 'Reviewed.' },
    {
      type: 'usage',
      usage: {
        input: 90,
        output: 5,
        cached: 0,
        ms: 300,
        agent: true,
        prefix: 'worker',
        provider: 'sable',
      },
    },
    {
      type: 'usage',
      usage: { input: 400, output: 8, cached: 0, ms: 400, prefix: 'first', provider: 'martllm' },
    },
    { type: 'done' },
  )
  await press('F2')
  assert.equal(await route.isDisabled(), true)
  await click('Save')
  await draft.fill('One more question')
  await press('Enter')
  const second = await latest()
  assert.equal(second.martRoute, 'venice')
  assert.deepEqual(second.prior, [
    { role: 'user', content: task, review },
    { role: 'assistant', content: 'Reviewed.' },
  ])
  await dispatch(
    second.id,
    { type: 'delta', text: 'Another review.' },
    {
      type: 'usage',
      usage: { input: 500, output: 6, cached: 400, ms: 250, prefix: 'continued', provider: 'martllm' },
    },
    { type: 'done' },
  )
  await click('Session token usage')
  assert.match(await insight.innerText(), /1 of 1 follow-ups with confirmed reads/)
  assert.equal(await page.locator('.metrics strong').last().innerText(), '80%')
  assert.equal(await page.locator('.usage-table tbody tr').count(), 3)
  await press('Escape')
  await press('F2')
  await click('New session with same setup')
  await page.getByText('Parent route · venice · Fallback off', { exact: true }).waitFor()
  await click('Choose model')
  await click('Sable')
  await click('Use ' + model + ' (Sable)')
  assert.equal(await page.getByText(/Parent route · venice/).count(), 0)
  assert.deepEqual(errors, [])
  console.log('Cache diagnosis, stream settings, route scope and approved review replay passed')
} catch (e) {
  await shot('cache-failure')
  throw e
} finally {
  await browser.close()
}

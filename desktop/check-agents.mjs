import assert from 'node:assert/strict'
import { testWindow } from './fixture.mjs'
const { browser, page, errors, shot } = await testWindow()
const role = (type, name) => page.getByRole(type, { name, exact: true })
const click = async (name) => {
  const scoped = (await page.locator('dialog[open]').count()) ? page.locator('dialog[open]') : page
  await scoped.getByRole('button', { name, exact: true }).click()
  await frame()
}
const press = async (key) => {
  await page.keyboard.press(key)
  await frame()
}
const last = (op) => page.evaluate((op) => window.requests.findLast((item) => item.op === op), op)
const frame = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const dispatch = async (...events) => {
  await page.evaluate((es) => es.forEach((e) => window.redloopEvent(e)), events)
  await frame()
}
const draft = page.locator('#draft')
const r1 = 'deepseek/deepseek-r1 (MartLLM)'
try {
  await click('Choose model')
  assert.equal(await page.locator('.model-row').count(), 0)
  assert.equal(await page.locator('.provider-head').count(), 5)
  await click('MartLLM')
  await click('Favorite ' + r1)
  await page.locator('.favorites').waitFor()
  assert.equal(await page.locator('.favorite-pick').count(), 1)
  await click('Manage models')
  await click('MartLLM')
  const visible = role('switch', 'Enable ' + r1)
  await visible.click()
  await click('Hidden')
  assert.equal(await visible.getAttribute('aria-checked'), 'false')
  await press('Control+m')
  await click('MartLLM')
  await frame()
  assert.equal(await page.locator('.favorite-pick').count(), 0)
  assert.equal(await role('button', 'Use ' + r1).count(), 0)
  await click('Manage models')
  if ((await visible.count()) === 0) await click('MartLLM')
  await visible.click()
  await press('Control+m')
  await page.locator('.favorite-pick').click()
  await draft.waitFor()
  assert.match(await page.locator('.model-picker').innerText(), /deepseek-r1/)
  await press('Control+m')
  await click('Sable')
  await click('Use deepseek-v4.1-flash-1214-uncensored (Sable)')
  await press('F2')
  await role('textbox', 'Session brief').fill('Background for the parent only')
  await click('Save')
  await draft.fill('@MartLLM deepseek')
  await page.getByRole('option').first().waitFor()
  await frame()
  assert.match(await page.getByRole('option').first().innerText(), /deepseek-r1/)
  await shot('mentions')
  await press('Enter')
  await frame()
  assert.equal(await draft.inputValue(), '@MartLLM/deepseek/deepseek-r1 ')
  await page.keyboard.insertText('Summarize the policy')
  await press('Enter')
  await frame()
  const job = (await last('start')).job
  assert.deepEqual(job.delegate, { provider: 'martllm', model: 'deepseek/deepseek-r1' })
  assert.equal(job.prompt, 'Summarize the policy')
  assert.equal(job.brief, 'Background for the parent only')
  assert(job.assist && job.routes.length > 5)
  const { id } = job
  await dispatch({
    type: 'approval',
    id,
    name: 'delegate_task',
    token: 1,
    args: { ...job.delegate, task: job.prompt },
  })
  await page.getByText('Ask a subagent on MartLLM?').waitFor()
  await click('Allow once')
  assert.deepEqual(await last('approve'), { op: 'approve', id, token: 1, allow: true })
  await dispatch(
    { type: 'phase', id, phase: 'delegating' },
    {
      type: 'usage',
      id,
      usage: {
        provider: 'martllm',
        model: job.delegate.model,
        agent: true,
        input: 125,
        cached: 0,
        output: 25,
        ms: 500,
      },
    },
    {
      type: 'tool',
      id,
      name: 'delegate_task',
      allowed: true,
      text: 'MartLLM / deepseek/deepseek-r1\nTest opinion',
    },
    { type: 'delta', id, text: 'Final review' },
    {
      type: 'usage',
      id,
      usage: {
        input: 375,
        cached: 300,
        output: 75,
        ms: 1500,
        firstMs: 230,
        provider: 'sable',
        expiresAt: Date.now() + 120000,
      },
    },
    { type: 'done', id },
  )
  await page.getByText('50.0 tok/s', { exact: true }).first().waitFor()
  assert.match(await page.locator('.session-meter').innerText(), /600 tokens/)
  assert.match(await page.locator('.session-meter').innerText(), /Expires in/)
  await click('Session token usage')
  await role('combobox', 'Session or cache test').selectOption('provider-martllm')
  await frame()
  assert.equal(await page.locator('.usage-table tbody tr').count(), 1)
  assert.match(await page.locator('.metrics').innerText(), /125/)
  await press('Escape')
  await press('F2')
  await click('New session with same setup')
  await draft.waitFor()
  assert.equal(await page.locator('.exchange').count(), 0)
  await page.locator('input[aria-label="Link evidence"]').setInputFiles({
    name: 'local-only.log',
    mimeType: 'text/plain',
    buffer: Buffer.from('2026-12-01T00:00:01Z unpublished-test-value'),
  })
  await page.locator('.link-chip').waitFor()
  await draft.fill('Create a local timeline')
  await press('Enter')
  const check = (await last('start')).job
  assert.equal(check.evidence, true)
  assert.equal(check.brief, job.brief)
  assert.deepEqual(check.prior, [])
  assert(!JSON.stringify(check).includes('unpublished-test-value'))
  await dispatch({ type: 'inspect', id: check.id, token: 42, args: { operation: 'timeline' } })
  await page.waitForFunction(() => window.requests.some((r) => r.op === 'inspection'))
  const result = await last('inspection')
  assert.match(result.text, /unpublished-test-value/)
  await dispatch({
    type: 'approval',
    id: check.id,
    token: 42,
    name: 'inspect_evidence',
    args: { operation: 'timeline' },
    preview: result.text,
  })
  await page.getByText('Share this excerpt with Sable?').waitFor()
  // Persist an unrelated draft while this decision is pending.
  await draft.fill('While waiting')
  await page.waitForFunction(() =>
    window.requests.findLast((r) => r.op === 'save')?.state.tabs.some((t) => t.draft === 'While waiting'),
  )
  assert(!JSON.stringify(await last('save')).includes('unpublished-test-value'))
  await click('Deny')
  assert.equal((await last('approve')).allow, false)
  await dispatch({ type: 'done', id: check.id, cancelled: true })
  await click('Unlink local file')
  await click('Extensions')
  await role('switch', 'Enable browser connection').click()
  assert((await last('tabLink')).enable)
  await dispatch({
    type: 'browser',
    enabled: true,
    connected: true,
    origin: 'https://example.org',
    directory: 'C:\\Redloop\\extension',
  })
  await click('Preview locally')
  await page.locator('.tab-preview').waitFor()
  await shot('extensions')
  await dispatch({
    type: 'browser',
    enabled: true,
    connected: false,
    origin: '',
    directory: 'C:\\Redloop\\extension',
  })
  assert.equal(await page.locator('.tab-preview').count(), 0)
  await role('switch', 'Enable browser connection').click()
  assert.equal((await last('tabLink')).enable, false)
  await click('Close Redloop')
  const { state } = await last('save')
  assert.equal(state.settings.favorites.length, 1)
  assert(!JSON.stringify(state).includes('unpublished-test-value'))
  assert(!JSON.stringify(state).includes('Synthetic preview'))
  const again = await testWindow({ initial: state })
  try {
    await again.page.getByRole('button', { name: 'Choose model', exact: true }).click()
    await again.page.locator('.favorite-pick').waitFor()
    assert.equal(await again.page.locator('.model-row').count(), 0)
    assert.equal(
      await again.page.evaluate(
        () => window.requests.filter((r) => r.op === 'start' || r.op === 'catalog').length,
      ),
      0,
    )
    assert.deepEqual(again.errors, [])
  } finally {
    await again.browser.close()
  }
  assert.deepEqual(errors, [])
  console.log(
    'Catalog visibility, favorite persistence, delegation, usage, local consent and extensions passed',
  )
} catch (err) {
  await shot('agents-failure')
  console.error(errors)
  throw err
} finally {
  await browser.close()
}

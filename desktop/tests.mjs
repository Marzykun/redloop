import assert from 'node:assert/strict'
import { testWindow } from './fixture.mjs'
import './check-tools.mjs'

const { page, browser, errors, shot } = await testWindow()
const role = (type, name) => page.getByRole(type, { name, exact: true })
const click = async (name) => {
  await role('button', name).click()
  await tick()
}
const press = async (key) => {
  await page.keyboard.press(key)
  await tick()
}
const shown = (text) => page.getByText(text, { exact: true }).first().waitFor()
const tick = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const requests = (op) => page.evaluate((op) => window.requests.filter((m) => m.op === op), op)
const job = async () => (await requests('start')).at(-1).job
const events = async (id, ...events) => {
  await page.evaluate(
    ({ id, events }) => {
      for (const e of events) window.redloopEvent({ id, ...e })
    },
    { id, events },
  )
  await tick()
}
const usage = (input, cached) => ({
  type: 'usage',
  usage: { input, cached, output: 15, reasoning: 3, ms: 1210 },
})
const sendMessage = async (text) => {
  await page.locator('#draft').fill(text)
  await press('Enter')
  await tick()
  return job()
}
const noOverflow = async () => {
  await tick()
  const bad = await page
    .locator(
      'main, .sidebar, .compose-area, .composer-bar, .page-body, .dialog-body, .titlebar, .actions, .quick, .line-row, .chat',
    )
    .evaluateAll((nodes) =>
      nodes
        .filter((n) => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 2)
        .map((n) => [n.className, n.clientWidth, n.scrollWidth]),
    )
  assert.deepEqual(bad, [])
}
try {
  assert.equal((await requests('start')).length, 0)
  assert.equal(await page.getByRole('tab').count(), 1)
  await noOverflow()
  await shot('home')
  const duration = () =>
    page.locator('.tab-marker').evaluate((el) => getComputedStyle(el).transitionDuration)
  assert.equal(await duration(), '0s')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  assert.notEqual(await duration(), '0s')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await press('F2')
  await role('textbox', 'Cache label').fill('review-v1')
  await click('Save')
  await click('Choose model')
  await role('dialog', 'Choose model').waitFor()
  await noOverflow()
  await shot('models')
  await page.getByRole('button', { name: /^MartLLM/ }).click()
  await click('Use deepseek/deepseek-v4.1-flash-1214-unrestricted (MartLLM)')
  await shown('MartLLM')
  await click('Research tools')
  const primary = await sendMessage('Paper review')
  assert.equal(primary.provider, 'martllm')
  assert.equal(primary.research, true)
  assert.equal(primary.cacheKey, 'review-v1')
  assert.equal(primary.stream, true)
  assert.deepEqual(primary.prior, [])
  await events(primary.id, { type: 'phase', phase: 'thinking' })
  await page.getByText('Thinking', { exact: false }).first().waitFor()
  await press('Control+n')
  await tick()
  assert.equal(await page.getByRole('tab').count(), 2)
  assert.equal(await page.locator('#draft').inputValue(), '')
  await page.locator('#draft').fill('Local draft')
  await events(primary.id, usage(1200, 0), {
    type: 'approval',
    name: 'paper_search',
    token: 7,
    args: { query: 'security usability' },
  })
  await role('tab', 'Paper review · Approval needed').click()
  await tick()
  const marker = await page.locator('.tab-marker').boundingBox()
  const selected = await page.getByRole('tab', { selected: true }).boundingBox()
  assert.equal(marker.y, selected.y)
  await shown('Allow a lookup on Crossref?')
  await shot('approval')
  await click('Deny')
  assert.deepEqual((await requests('approve')).at(-1), {
    op: 'approve',
    id: primary.id,
    token: 7,
    allow: false,
  })
  await events(
    primary.id,
    { type: 'tool', allowed: false, name: 'paper_search', text: 'Denied' },
    { type: 'phase', phase: 'waiting' },
    { type: 'delta', text: '## Review\n\nA **sample** response\n\n' },
    {
      type: 'delta',
      text: '[Copy this link](https://example.org)\n\n<img src="https://example.invalid/a" onerror="window.bad=true"><script>window.bad=true</script>',
    },
    usage(1500, 1300),
    { type: 'done' },
  )
  await page.getByText(/Thinking complete.+6 tokens/).waitFor()
  assert.equal(await page.locator('.prose strong').innerText(), 'sample')
  assert.equal(await page.locator('.prose img, .prose script, .prose [href]').count(), 0)
  assert.equal(await page.evaluate(() => window.bad), undefined)
  await noOverflow()
  await shot('answer')
  await press('Control+Tab')
  await tick()
  assert.equal(await page.locator('#draft').inputValue(), 'Local draft')
  await press('F2')
  await page.getByPlaceholder('New session').fill('Reading list')
  await click('Save')
  await role('tab', 'Reading list').waitFor()
  await press('F2')
  await click('Pin session')
  await tick()
  assert.equal(await page.getByRole('tab').first().innerText(), 'Reading list')
  await page.getByRole('tab').first().focus()
  await press('End')
  await tick()
  assert.equal(await page.getByRole('tab', { selected: true }).innerText(), 'Paper review')
  const next = await sendMessage('Another question')
  assert.equal(next.parent, primary.id)
  assert.equal(next.cacheKey, primary.cacheKey)
  assert.deepEqual(
    next.prior.map((o) => o.role),
    ['user', 'assistant'],
  )
  await click('Stop request')
  assert.equal((await requests('cancel')).at(-1).id, next.id)
  await events(next.id, { type: 'done', cancelled: true })
  const last = await sendMessage('Third question')
  assert.equal(last.parent, primary.id)
  assert.equal(last.prior.length, 2)
  await events(last.id, { type: 'done', error: 'Payment required' })
  await shown('Payment required')
  await click('Choose model')
  await page.getByRole('button', { name: /^Sable/ }).click()
  await click('Use deepseek-v4.1-flash-1214-uncensored (Sable)')
  await tick()
  assert.equal(await page.getByRole('tab').count(), 3)
  assert.equal(await page.locator('.exchange').count(), 0)
  await press('Control+Shift+N')
  await role('tab', 'New session · Private').waitFor()
  await page.locator('#draft').fill('ephemeral fixture')
  await press('Control+k')
  await role('combobox', 'Search sessions and commands').fill('Redact')
  await shot('palette')
  await press('Enter')
  await role('heading', 'Redact text').waitFor()

  await role('textbox', 'Input').fill('Authorization: Bearer synthetic-secret\nOK')
  await click('Redact')
  await role('textbox', 'Output').waitFor()
  assert(!(await role('textbox', 'Output').inputValue()).includes('synthetic-secret'))
  await noOverflow()
  await shot('redact')
  await click('Add to draft')
  await page.locator('#draft').waitFor()
  assert((await page.locator('#draft').inputValue()).includes('[REDACTED]'))
  await click('Security tools')
  await shot('tools')
  await page.getByRole('button', { name: /CVSS calculator/ }).click()
  await role('textbox', 'Input').fill('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H')
  await click('Calculate score')
  await page.getByText('CVSS 3.1 · 9.8 / 10 · Critical').waitFor()
  await click('All tools')
  await page.getByRole('button', { name: /SARIF review/ }).click()
  const sarif = {
    version: '2.1.0',
    runs: [{ results: [{ ruleId: 'fixture', level: 'warning', message: { text: 'Synthetic note' } }] }],
  }
  await role('textbox', 'Input').fill(JSON.stringify(sarif))
  await role('textbox', 'Baseline').fill(JSON.stringify(sarif))
  await click('Review report')
  await shown('0 current only · 1 in both · 0 baseline only')
  await click('All tools')
  await page.getByRole('button', { name: /File integrity/ }).click()
  await page
    .locator('input[type=file][aria-label="Choose file"]')
    .setInputFiles({ name: 'test.txt', buffer: Buffer.from('abc'), mimeType: 'text/plain' })
  await click('Calculate digest')
  await role('textbox', 'Output').waitFor()
  assert((await role('textbox', 'Output').inputValue()).startsWith('ba7816bf'))
  assert.equal((await requests('start')).length, 3)
  await click('Research')
  await shot('research')
  await page.getByText('Security warning usability', { exact: true }).click()
  await click('Look up')
  const research = await job()
  assert.equal(research.kind, 'lookup')
  assert.equal(research.service, 'paper_search')
  assert.equal(research.provider, undefined)
  await events(research.id, { type: 'result', text: 'A synthetic paper' }, { type: 'done' })
  await shown('A synthetic paper')
  await click('Advisories')
  await role('textbox', 'Advisory ID').fill('RUSTSEC-2020-0071')
  await click('Look up')
  const lookup = await job()
  assert.equal(lookup.service, 'advisory_lookup')
  await events(lookup.id, { type: 'done', error: 'Offline' })
  await shown('Offline')
  await click('Cache usage')
  await role('combobox', 'Session or cache test').selectOption('all')
  await shown('Follow-ups')
  await shown('48.1%')
  await role('combobox', 'Session or cache test').selectOption('provider-martllm')
  await tick()
  await shown('2,700')
  assert.equal(await role('combobox', 'Test provider').inputValue(), 'martllm')
  await click('Review test')
  assert.equal((await requests('start')).length, 5)
  await click('Cancel')
  await click('Review test')
  await click('Run paid test')
  const probe = await job()
  assert.equal(probe.turns, 5)
  assert.equal(probe.kind, 'probe')
  assert(!('prior' in probe || 'prompt' in probe))
  for (const [i, cached] of [0, 640, 1408, 1536, 1536].entries()) {
    await events(probe.id, usage(1600 + 16 * i, cached), { type: 'check', correct: true })
  }
  await events(probe.id, { type: 'done' })
  await noOverflow()
  await shot('usage')
  assert.equal(await page.locator('.usage-table tbody tr').count(), 5)
  await click('Settings')
  await role('combobox', 'Appearance').selectOption('light')
  await role('switch', 'Smooth motion').click()
  await click('Refresh keys')
  assert.equal((await requests('refresh')).length, 1)
  await shot('settings-light')
  await press('Control+b')
  await tick()
  assert(await page.locator('.sidebar').evaluate((n) => n.clientWidth < 80))
  await press('Control+b')
  await page.setViewportSize({ width: 700, height: 500 })
  for (const button of ['Security tools', 'Research', 'Cache usage', 'Extensions', 'Settings']) {
    await click(button)
    await noOverflow()
  }
  await press('Escape')
  await page.locator('#draft').waitFor()
  await noOverflow()
  await shot('narrow')
  await page.evaluate(() => {
    window.rejectSave = true
  })
  await click('Close Redloop')
  await role('dialog', 'Some changes could not be saved').waitFor()
  assert.equal((await requests('close')).length, 0)
  await click('Keep working')
  await page.evaluate(() => {
    window.rejectSave = false
  })
  await click('Close Redloop')
  await tick()
  const state = (await requests('save')).at(-1).state
  assert(!JSON.stringify(state).includes('ephemeral fixture'))
  assert(!JSON.stringify(state).includes('synthetic-secret'))
  assert(state.tabs.every((t) => !t.private))
  assert.equal(state.probes.length, 1)
  assert.equal((await requests('close')).length, 1)
  assert.deepEqual(errors, [])
  const restored = await testWindow({ initial: state })
  try {
    assert.equal(await restored.page.getByRole('tab').count(), 3)
    assert.equal(await restored.page.locator('html').getAttribute('data-theme'), 'light')
    assert(await restored.page.locator('html').evaluate((el) => el.classList.contains('static')))
    assert.equal(
      await restored.page.evaluate(() => window.requests.filter((m) => m.op === 'start').length),
      0,
    )
    await restored.page.getByRole('button', { name: 'Settings', exact: true }).click()
    await restored.page.getByRole('button', { name: 'Clear history', exact: true }).click()
    await restored.page.getByRole('dialog').getByRole('button', { name: 'Clear history' }).click()
    await restored.page.locator('#draft').waitFor()
    assert.equal(await restored.page.getByRole('tab').count(), 1)
    const cleared = await restored.page.evaluate(
      () => window.requests.filter((m) => m.op === 'save').at(-1).state,
    )
    assert.equal(cleared.probes.length, 0)
    assert.equal(cleared.tabs.length, 1)
    assert.equal(cleared.tabs[0].turns.length, 0)
    assert.deepEqual(restored.errors, [])
  } finally {
    await restored.browser.close()
  }
  await import('./check-agents.mjs')
  await import('./check-providers.mjs')
  await import('./check-cache.mjs')
  await import('./check-findings.mjs')
  await import('./check-projects.mjs')
  console.log('Desktop interactions, privacy, layout, persistence and mock IPC passed')
} catch (error) {
  console.error(errors)
  await shot('failure')
  throw error
} finally {
  await browser.close()
}

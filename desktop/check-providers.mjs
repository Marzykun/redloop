import assert from 'node:assert/strict'
import { testWindow } from './fixture.mjs'

const { page, browser, errors, shot } = await testWindow({ width: 1100, height: 800 })
const by = (role, name, scope = page) => scope.getByRole(role, { name, exact: true })
const frame = () =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
const click = async (name, role = 'button') => {
  const dialog = page.locator('dialog[open]')
  await by(role, name, (await dialog.count()) ? dialog : page).click()
  await frame()
}
const input = (name) => page.locator('dialog[open] input[name="' + name + '"]')
const last = (op) => page.evaluate((op) => window.requests.findLast((r) => r.op === op), op)
const emit = async (...items) => {
  await page.evaluate((items) => items.forEach(window.redloopEvent), items)
  await frame()
}
const draft = page.locator('#draft')
const secret = 'temporary-private-fixture-token'
const custom = 'local/mini (ResearchBox)'
try {
  await click('Settings')
  await click('Add provider')
  await input('providerName').fill('Sable')
  await input('base').fill('http://localhost:11434/v1')
  await input('model').fill('local/mini')
  await input('token').fill(secret)
  await click('Save provider')
  await page.getByText('That provider name is already in use.').waitFor()
  assert.equal(await input('token').inputValue(), '')
  await input('providerName').fill('ResearchBox')
  await shot('provider-form')
  await click('Save provider')
  await click('ResearchBox')
  assert.equal(await page.getByText('remote-listed', { exact: true }).count(), 1)
  assert.equal(await page.getByText('local/mini', { exact: true }).count(), 1)
  await click('Update API key')
  await input('token').fill(secret)
  await click('Update key')
  await page.getByText('Windows protected', { exact: true }).waitFor()
  await click('Set rates for ' + custom)
  for (const [key, price] of Object.entries({ input: '4', cached: '1', output: '8' }))
    await input(key).fill(price)
  await click('Save rates')
  await click('Favorite ' + custom)
  await click('Economy mode', 'switch')
  await click('Direct replies for @mentions', 'switch')
  await shot('economy')
  await page.keyboard.press('Control+m')
  await page.locator('.favorite-pick').waitFor()
  assert.match(await page.locator('.favorite-pick').innerText(), /ResearchBox/)
  await page.keyboard.press('Escape')
  await frame()
  await click('New session')
  await draft.fill('Keep these notes private to the parent')
  await page.keyboard.press('Enter')
  await frame()
  const parent = (await last('start')).job
  assert(!parent.assist && !parent.research && parent.routes.length === 0)
  await emit(
    { type: 'delta', id: parent.id, text: 'Previous parent reply' },
    { type: 'done', id: parent.id },
  )
  await draft.fill('@ResearchBox mini')
  await page.getByRole('option').first().waitFor()
  await page.keyboard.press('Enter')
  await frame()
  assert.equal(await draft.inputValue(), '@ResearchBox/local/mini ')
  await page.keyboard.insertText('Independent short task')
  await frame()
  assert.equal(await by('button', 'Direct · 1 call').getAttribute('aria-pressed'), 'true')
  await click('Review · 2+')
  await click('Direct · 1 call')
  await shot('direct')
  await page.keyboard.press('Enter')
  await frame()
  const job = (await last('start')).job
  assert(job.direct && !job.assist && !job.research)
  assert.deepEqual(job.budget, { output: 1024, worker: 384, rounds: 3, workers: 1 })
  assert.deepEqual(job.delegate, { provider: 'custom-demo', model: 'local/mini' })
  assert.deepEqual(job.routes, [job.delegate])
  assert.deepEqual(job.prior, [])
  assert.equal(job.parent, '')
  assert(!JSON.stringify(job).includes('Previous parent reply'))
  const id = job.id
  await emit({
    type: 'approval',
    id,
    name: 'delegate_task',
    token: 1,
    args: { ...job.delegate, task: job.prompt },
  })
  await page.getByText(/One request to ResearchBox/).waitFor()
  await click('Allow once')
  assert.equal((await last('approve')).allow, true)
  await emit(
    {
      type: 'usage',
      id,
      usage: { ...job.delegate, agent: true, ms: 900, input: 1000, cached: 500, output: 100 },
    },
    { type: 'delta', id, text: 'Direct worker reply only' },
    { type: 'done', id },
  )
  assert.match(await page.locator('.assistant-message').last().innerText(), /ResearchBox/)
  assert.match(await page.locator('.exchange-usage').last().innerText(), /Est. \$0.00330/)
  assert.match(await page.locator('.session-meter').innerText(), /\$0.00150 saved/)
  await shot('meter-cost')
  await draft.fill('Continue normal chat')
  await page.keyboard.press('Enter')
  await frame()
  const continued = (await last('start')).job
  assert.equal(continued.parent, parent.id)
  assert.equal(continued.prior.length, 2)
  assert(!JSON.stringify(continued).includes('Direct worker reply only'))
  assert(!JSON.stringify(continued).includes('Independent short task'))
  await emit({ type: 'done', id: continued.id })
  await page.keyboard.press('F2')
  await by('combobox', 'Session request limits').selectOption('standard')
  await click('Save')
  await draft.fill('@ResearchBox/local/mini Standalone')
  await click('Review · 2+')
  await page.keyboard.press('Enter')
  await frame()
  const review = (await last('start')).job
  assert.equal(review.direct, false)
  assert.equal(review.budget, undefined)
  await emit({ type: 'done', id: review.id, cancelled: true })
  await click('Choose model')
  await page.locator('.favorite-pick').click()
  await frame()
  assert.match(await page.locator('.model-picker').innerText(), /local\/mini/)
  await draft.fill('Local question')
  await page.keyboard.press('Enter')
  await frame()
  const local = (await last('start')).job
  assert.equal(local.provider, 'custom-demo')
  await emit({ type: 'delta', id: local.id, text: 'Saved reply' }, { type: 'done', id: local.id })
  await click('Settings')
  await click('ResearchBox')
  await click('Remove provider')
  await click('Cancel')
  await click('Remove provider')
  await click('Remove provider')
  assert.equal(await by('button', 'ResearchBox').count(), 0)
  await click('Extensions')
  await emit({
    type: 'browser',
    researchBrowser: true,
    enabled: true,
    connected: false,
    origin: '',
    directory: 'C:\\app\\extension',
  })
  await click('Open Redloop Browser')
  assert.deepEqual(await last('openResearchBrowser'), { op: 'openResearchBrowser' })
  await click('Close Redloop')
  const saved = (await last('save')).state
  assert(!JSON.stringify(saved).includes(secret))
  assert.equal(saved.settings.favorites.length, 0)
  assert.equal(saved.settings.catalogs['custom-demo'], undefined)
  assert(saved.tabs.some((t) => t.turns.some((turn) => turn.text === 'Saved reply')))
  const restored = await testWindow({ initial: saved })
  try {
    await restored.page.getByText('Saved reply', { exact: true }).waitFor()
    await restored.page.locator('#draft').fill('After removal')
    await restored.page.keyboard.press('Enter')
    await restored.page.getByRole('dialog', { name: 'Choose model' }).waitFor()
    assert.equal(await restored.page.evaluate(() => window.requests.some((m) => m.op === 'start')), false)
    assert.deepEqual(restored.errors, [])
  } finally {
    await restored.browser.close()
  }
  assert.deepEqual(errors, [])
  console.log(
    'Custom provider management, exact @ routing, price estimates, cost limits, private direct replies and removal passed',
  )
} catch (e) {
  await shot('provider-failure')
  console.error(errors)
  throw e
} finally {
  await browser.close()
}

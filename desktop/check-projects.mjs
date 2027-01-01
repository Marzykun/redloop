import assert from 'node:assert/strict'
import { testWindow } from './fixture.mjs'
import { createProject, ledger, rankModels, reserveCost, retrieve, report } from './src/project-data.ts'

const model = 'deepseek-v4.1-flash-1214-uncensored'
const rate = { input: 1, cached: 0.5, output: 2 }
const prices = { ['sable/' + model]: rate }
const sample = { provider: 'sable', model, input: 1000, cached: 250, output: 100, ms: 2000 }
const data = [
  { ...sample, prefix: 'first' },
  { ...sample, cached: 500 },
  { ...sample, input: 3000, cached: 500 },
  { ...sample, model: 'fast', ms: 500, cached: null },
]
assert.equal(rankModels(data, prices, 'cache')[0].cache, 0.25)
assert.equal(rankModels(data, prices, 'speed')[0].model, 'fast')
const pins = [
  { ...sample, provider: 'martllm' },
  { ...sample, provider: 'martllm', martRoute: 'example', cached: 900 },
]
assert.deepEqual(
  rankModels(pins, {}, 'cache').map((r) => r.martRoute),
  ['example', undefined],
)
assert.equal(rankModels(data, prices, 'cost')[0].cost, 0.001375)
assert.equal(reserveCost(undefined, 1, 1), null)
assert.equal(reserveCost(rate, 1000, 500), 0.002)
const p = createProject('sample', 'Example')
ledger(p, 'a').spent = 3
assert.equal(ledger(p, 'b').spent, 0)
p.notes = [
  {
    title: 'Evidence',
    text: 'x'.repeat(1000) + 'keyword ![untrusted](file)',
    source: 'log.txt',
    include: true,
    at: 0,
  },
  { title: 'Private', text: 'hidden', include: false },
]
assert.match(retrieve(p.notes, 'keyword')[0].excerpt, /keyword/)
assert.doesNotMatch(report(p), /hidden|!\[untrusted\]/)
assert.match(report(p), /\[1\] log.txt/)
const initial = {
  version: 1,
  tabs: [],
  active: '',
  settings: { provider: 'sable', prices },
  probes: [{ id: 'legacy', provider: 'sable', model, turns: 2, at: 1, usage: data.slice(0, 2) }],
}
const { page, browser, errors, shot } = await testWindow({ initial })
const role = (r, name) => page.getByRole(r, { name, exact: true })
const click = (name) => role('button', name).click()
const field = (name) => page.getByLabel(name, { exact: true })
const last = (op) => page.evaluate((op) => window.requests.findLast((m) => m.op === op), op)
const send = (event) => page.evaluate((event) => window.redloopEvent(event), event)
async function newTab(page) {
  const previous = await page.locator('#draft').elementHandle()
  await page.keyboard.press('Control+n')
  await page.waitForFunction((draft) => !draft.isConnected, previous)
  await previous.dispose()
}
const submit = async (prompt) => {
  const draft = page.locator('#draft')
  await draft.fill(prompt)
  await draft.press('Enter')
  await page.waitForFunction(
    (s) => window.requests.findLast((m) => m.op === 'start')?.job.prompt === s,
    prompt,
  )
  return (await last('start')).job
}
let saved
try {
  await click('Projects')
  await click('Models')
  await field('Rank models by').selectOption('cache')
  await page.getByText('50.0%', { exact: true }).waitFor()
  await click('Use recommendation')
  await page.locator('#draft').fill('Personal draft')
  await click('Projects')
  await click('New project')
  await field('Project name').fill('Review')
  await click('Create')
  await field('Project daily limit').fill('0.003')
  await field('All projects daily limit').fill('0.004')
  await click('Save limits')
  await click('Models')
  await page.getByText('No measurements yet').waitFor()
  await click('Memory')
  await click('New note')
  await field('Note title').fill('Release')
  await field('Source').fill('sample.txt')
  await field('Note text').fill('Keep the changelog')
  await click('Save note')
  await role('switch', 'Include Release in report').click()
  await click('Report')
  await field('Executive summary').fill('Release summary')
  assert.match(
    await field('Report preview').inputValue(),
    /Release \[1\][\s\S]*Keep the changelog[\s\S]*\[1\] sample.txt/,
  )
  await click('Memory')
  await click('Add excerpt to draft')
  assert.match(await page.locator('#draft').inputValue(), /Keep the changelog/)
  assert.equal(await last('start'), undefined)
  const job = await submit('Sample')
  assert(job.metered)
  assert.deepEqual(job.prior, [])
  const reserve = { type: 'reserve', id: job.id, provider: 'sable', model, input: 1000, output: 500 }
  await send(reserve)
  assert.equal((await last('spend')).reason, 'ok')
  await newTab(page)
  const next = await submit('Other')
  await send({ ...reserve, id: next.id })
  assert.equal((await last('spend')).reason, 'limit')
  await send({ type: 'done', id: next.id, error: 'Limit' })
  await send({ type: 'usage', id: job.id, usage: sample })
  await send({
    type: 'approval',
    id: job.id,
    name: 'delegate_task',
    token: 1,
    args: { provider: 'sable', model, task: 'Check text' },
  })
  await click('Projects')
  await click('Agents')
  await click('Review request')
  await click('Allow once')
  await send({ ...reserve, input: 100 })
  assert.equal((await last('spend')).reason, 'ok')
  await send({ type: 'usage', id: job.id, usage: { ...sample, agent: true } })
  await send({ type: 'done', id: job.id })
  await click('Projects')
  await click('Agents')
  await page.getByText('Complete', { exact: true }).filter({ visible: true }).first().waitFor()
  await click('Extensions')
  await role('switch', 'Subagents plugin').click()
  await click('Projects')
  await click('Overview')
  await role('switch', 'Local models only').click()
  await click('Ollama')
  assert.equal(await page.locator('input[name=base]').inputValue(), 'http://127.0.0.1:11434/v1')
  await page.locator('input[name=model]').fill('local-demo')
  await click('Save provider')
  await click('local-demo')
  const local = await submit('Offline')
  assert(local.localOnly && local.metered)
  assert.deepEqual(local.routes, [])
  assert.deepEqual(local.disabled.sort(), ['browser', 'delegation', 'research'])
  await send({ ...reserve, id: local.id, provider: local.provider, model: local.model })
  assert.equal((await last('spend')).reason, 'ok')
  await send({
    type: 'usage',
    id: local.id,
    usage: { ...sample, provider: local.provider, model: local.model },
  })
  await send({ type: 'done', id: local.id })
  await click('Projects')
  await field('Current project').selectOption('default')
  await click('Memory')
  assert.equal(await page.getByText('Release', { exact: true }).count(), 0)
  await page.waitForFunction(
    () =>
      window.requests.findLast((r) => r.op === 'save')?.state.current === 'default' &&
      window.requests.findLast((r) => r.op === 'save')?.state.projects.length === 2,
  )
  saved = (await last('save')).state
  assert.equal(saved.projects[1].notes.length, 1)
  assert.equal(saved.settings.daily.spent, 0.00215)
  assert.equal(saved.tabs.find((t) => t.id === saved.active).draft, 'Personal draft')
  assert.deepEqual(errors, [])
} catch (e) {
  await shot('project-failure')
  throw e
} finally {
  await browser.close()
}
const restored = await testWindow({ initial: saved, width: 850, height: 640 })
try {
  const page = restored.page
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  await newTab(page)
  const ask = async (model, rejectSave = false) => {
    await page.locator('#draft').fill(model)
    await page.locator('#draft').press('Enter')
    await page.waitForFunction(
      (model) => window.requests.findLast((r) => r.op === 'start')?.job.prompt === model,
      model,
    )
    await page.evaluate(
      ({ model, rejectSave }) => {
        window.rejectSave = rejectSave
        const id = window.requests.findLast((r) => r.op === 'start').job.id
        window.redloopEvent({ type: 'reserve', id, provider: 'sable', model, input: 50, output: 50 })
      },
      { model, rejectSave },
    )
    return page.evaluate(() => {
      const { id, reason } = window.requests.findLast((r) => r.op === 'spend')
      window.redloopEvent({ type: 'done', id, error: 'Blocked' })
      return reason
    })
  }
  assert.equal(await ask('unknown'), 'rates')
  assert.equal(await ask(model, true), 'storage')
  await page.evaluate(() => (window.rejectSave = false))
  await click('Projects')
  await page.getByLabel('Current project').selectOption({ label: 'Review' })
  await click('Report')
  assert.match(await page.getByLabel('Report preview').inputValue(), /Release summary/)
  await click('Overview')
  await click('Delete project')
  await click('Delete permanently')
  await page.waitForFunction(
    () => window.requests.findLast((r) => r.op === 'save')?.state.projects.length === 1,
  )
  const state = await page.evaluate(() => window.requests.findLast((r) => r.op === 'save').state)
  assert.equal(state.settings.daily.spent, 0.00215)
  assert(!JSON.stringify(state).includes('Keep the changelog'))
  assert.deepEqual(restored.errors, [])
} finally {
  await restored.browser.close()
}
console.log(
  'Project migration, recommendations, memory, reports, local models, agents, plugins and spending guards passed',
)

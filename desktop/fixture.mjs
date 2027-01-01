import { chromium } from 'playwright-core'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

// Endpoint names and key status are simulated. No credentials or external traffic.
export async function testWindow({ width = 1280, height = 800, initial = null } = {}) {
  const executablePath = [
    process.env.REDLOOP_TEST_BROWSER,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/chromium',
  ].find((p) => p && existsSync(p))
  const browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(4000)
  await page.route(/^https?:\/\//, (r) => {
    errors.push('Unexpected network request')
    return r.abort()
  })
  await page.addInitScript((initial) => {
    const profiles = ['Abliteration', 'MartLLM', 'Sable', 'UncensoredLLM', 'Refuseless'].map(
      (name, i) => ({
        name,
        id: name.toLowerCase(),
        base: 'https://example.invalid/v1',
        configured: true,
        model: [
          'abliterated-model',
          'deepseek/deepseek-v4.1-flash-1214-unrestricted',
          'deepseek-v4.1-flash-1214-uncensored',
          'glm-5.3-flash-abliterated',
          'deepseek-v4.1-flash-abliterated',
        ][i],
      }),
    )
    const emit = (event) => queueMicrotask(() => window.redloopEvent(event))
    const link = {
      type: 'browser',
      enabled: false,
      connected: false,
      origin: '',
      directory: 'C:\\Redloop\\extension',
    }
    const extra = {
      sable: [],
      martllm: [
        'deepseek/deepseek-r1',
        'deepseek/deepseek-v3.2',
        'openai/gpt-oss-120b',
        'qwen/qwen3-coder',
        'text-only',
      ],
      abliteration: ['demo-analyst'],
      uncensoredllm: ['glm-5.3', 'qwen/qwen3.5'],
      refuseless: ['deepseek/chat'],
    }
    window.requests = []
    window.ipc = {
      postMessage(raw) {
        const msg = JSON.parse(raw)
        if (msg.op === 'providerChange') {
          const { action, id, name, base, model, key } = msg.change
          const target = id || 'custom-demo'
          if (action === 'add') {
            if (profiles.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
              emit({ type: 'providerChanged', error: 'That provider name is already in use.' })
              return
            }
            profiles.push({
              id: target,
              name,
              base,
              model,
              custom: true,
              configured: true,
              keyless: !key,
            })
            extra[target] = ['remote-listed']
          } else if (action === 'rotate') profiles.find((p) => p.id === id).keyless = !key
          else
            profiles.splice(
              profiles.findIndex((p) => p.id === id),
              1,
            )
          emit({ type: 'providerChanged', id: target, profiles: structuredClone(profiles) })
          return
        }
        window.requests.push(msg)
        if (msg.op === 'boot') {
          emit({ type: 'boot', profiles, state: initial })
          emit(link)
        }
        if (msg.op === 'catalog') {
          const p = profiles.find((p) => p.id === msg.id)
          const models = (p.custom ? extra[p.id] : [p.model, ...extra[p.id]]).map((id, k) => ({
            id,
            tools: id !== 'text-only',
            context: k < 2 ? 131072 : 65536,
            implicitCache: p.id === 'sable',
          }))
          emit({ type: 'catalog', provider: p.id, models })
        }
        if (msg.op === 'tabLink') emit({ ...link, enabled: msg.enable })
        if (msg.op === 'tabPreview')
          emit({ type: 'page', text: 'Synthetic preview, for local review only.' })
        if (msg.op === 'refresh')
          queueMicrotask(() => window.redloopEvent({ type: 'profiles', profiles }))
        if (msg.op === 'save')
          queueMicrotask(() =>
            window.redloopEvent(
              window.rejectSave
                ? {
                    type: 'storageError',
                    error: 'Simulated disk error',
                    quit: msg.quit,
                    revision: msg.revision,
                  }
                : { type: 'saved', quit: msg.quit, revision: msg.revision },
            ),
          )
      },
    }
  }, initial)
  await page.goto(new URL('./dist/index.html', import.meta.url).href)
  await page.waitForFunction(() => window.requests.some((m) => m.op === 'ready'))
  await page.evaluate(() => document.fonts.ready)
  await mkdir(new URL('./test-out/', import.meta.url), { recursive: true })
  const shot = async (name) =>
    page.screenshot({
      path: fileURLToPath(new URL('./test-out/' + name + '.png', import.meta.url)),
      animations: 'disabled',
    })
  return { page, browser, errors, shot }
}

// Test the installed, unmodified extension and native helper in a fresh
// disposable browser profile. No web requests, chat messages or model calls.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

if (process.platform !== 'win32') throw Error('This integration test needs the running Windows app.')
const root = join(process.env.LOCALAPPDATA, 'Programs', 'Redloop')
const extension = join(root, 'extension')
const executablePath = join(root, 'browser', 'chrome-win64', 'chrome.exe')
const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'))
const id = createHash('sha256')
  .update(Buffer.from(manifest.key, 'base64'))
  .digest('hex')
  .slice(0, 32)
  .replace(/./g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)))
assert.deepEqual(manifest.permissions.sort(), ['activeTab', 'nativeMessaging', 'scripting'])
assert.equal(manifest.host_permissions, undefined)
const context = await chromium.launchPersistentContext('', {
  executablePath,
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  args: ['--load-extension=' + extension, '--disable-background-networking'],
})
try {
  context.setDefaultTimeout(10000)
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'))
  assert.equal(new URL(worker.url()).hostname, id)
  const page = context.pages()[0] || (await context.newPage())
  await page.goto('chrome-extension://' + id + '/setup.html')
  await page.waitForSelector('[data-state="ready"],[data-state="offline"]')
  if ((await page.locator('#state').innerText()) !== 'Redloop is ready') {
    const detail = await page.evaluate(async () => {
      try {
        return (await chrome.runtime.sendNativeMessage('com.marzykun.redloop', { type: 'ping' }))?.type
      } catch (e) {
        return e.message
      }
    })
    throw Error('Installed native link probe failed. ' + detail)
  }
  await page.getByRole('button', { name: 'Check again' }).click()
  await page.waitForSelector('[data-state="ready"]')
  assert.equal(await page.evaluate(() => chrome.action.getBadgeText({})), '')
  assert.equal(await page.evaluate(() => chrome.runtime.id), id)
  assert.equal(await page.locator('kbd').innerText(), 'Alt+Shift+L')
  // A synthetic origin exercises the exact native port protocol. No tab
  // handle, host permission or content script is involved in this handshake.
  const handshake = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const port = chrome.runtime.connectNative('com.marzykun.redloop')
        const finish = (result) => {
          clearTimeout(timer)
          port.disconnect()
          resolve(result)
        }
        const timer = setTimeout(() => finish('timeout'), 5000)
        port.onMessage.addListener((message) => finish(message.type))
        port.onDisconnect.addListener(() => finish(chrome.runtime.lastError?.message || 'closed'))
        port.postMessage({ type: 'hello', origin: 'https://example.invalid' })
      }),
  )
  assert.equal(handshake, 'ready')
  await page.getByRole('button', { name: 'Check again' }).click()
  await page.waitForSelector('[data-state="ready"]')
  console.log(
    'Verified installed Tab Link, keyboard shortcut, three desktop pings and an isolated native handshake. No web page was read.',
  )
} finally {
  await context.close()
}

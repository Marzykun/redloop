// Standalone extension integration test. Requires Playwright's Chrome for Testing.
// The unpacked shipping manifest never has host permissions. A separate fixture
// may access a single intercepted page in a disposable, headless profile.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdtemp, readFile, writeFile, copyFile, mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'

const source = fileURLToPath(new URL('../extension', import.meta.url))
const manifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'))
assert.deepEqual(manifest.permissions.sort(), ['activeTab', 'nativeMessaging', 'scripting'])
assert.equal(manifest.host_permissions, undefined)
assert.equal(manifest.content_scripts, undefined)
const id = createHash('sha256')
  .update(Buffer.from(manifest.key, 'base64'))
  .digest('hex')
  .slice(0, 32)
  .replace(/./g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)))
const native = await readFile(new URL('../src/desktop/browser.rs', import.meta.url), 'utf8')
assert(native.includes('chrome-extension://' + id + '/'))
const root = await mkdtemp(join(tmpdir(), 'redloop-extension-'))
const extension = join(root, 'extension')
let context
try {
  await mkdir(extension)
  for (const name of [...Object.values(manifest.icons), manifest.options_page, 'setup.js'])
    await copyFile(join(source, name), join(extension, name))
  const script = await readFile(join(source, 'worker.js'), 'utf8')
  await writeFile(
    join(extension, 'manifest.json'),
    JSON.stringify({ ...manifest, host_permissions: ['https://example.invalid/*'] }),
  )
  // Replace only the toolbar gesture and native port. Script injection,
  // isolated-world extraction, tab changes and service workers are real.
  const prelude = [
    'globalThis.testMessages=[]',
    'chrome.action.onClicked.addListener=cb=>{globalThis.testClick=cb}',
    'chrome.runtime.connectNative=name=>{globalThis.testHost=name;return {',
    'onDisconnect:{addListener(cb){globalThis.testDisconnect=cb}},',
    'onMessage:{addListener(cb){globalThis.testReceive=cb}},',
    "postMessage(data){testMessages.push(data)},disconnect(){testMessages.push({type:'closed'})}}}",
  ].join('\n')
  await writeFile(join(extension, 'worker.js'), prelude + '\n' + script)
  context = await chromium.launchPersistentContext(join(root, 'profile'), {
    channel: 'chromium',
    headless: true,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [
      '--disable-extensions-except=' + extension,
      '--load-extension=' + extension,
      '--disable-background-networking',
    ],
  })
  context.setDefaultTimeout(10000)
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'))
  assert.equal(new URL(worker.url()).hostname, id)
  const page = context.pages()[0] || (await context.newPage())
  await context.route('**/*', (route) =>
    new URL(route.request().url()).host === 'example.invalid'
      ? route.fulfill({
          contentType: 'text/html',
          body:
            '<h1>Incident timeline</h1><p>Sample evidence</p><p hidden>hidden value</p><span style="opacity:0">invisible</span><form><span>personal details</span><input value="private"></form><div contenteditable>draft</div><p>Other text</p><h2>Limitations</h2><p>' +
            'A'.repeat(6400) +
            '</p>',
        })
      : route.abort(),
  )
  await page.goto('https://example.invalid/view?session=private')
  const hello = await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://example.invalid/*' })
    testClick(tab)
    return { host: testHost, hello: testMessages.at(-1) }
  })
  assert.deepEqual(hello, {
    host: 'com.marzykun.redloop',
    hello: { type: 'hello', origin: 'https://example.invalid' },
  })
  const read = async (view, query = '', offset = 0) =>
    worker.evaluate(
      async (args) => {
        await testReceive({ type: 'read', id: 111, ...args })
        return testMessages.at(-1)
      },
      { view, query, offset },
    )
  const content = await read('text')
  assert.equal(content.id, 111)
  assert.equal(content.text.length, 6000)
  assert.equal(content.more, 6000)
  assert(!/hidden value|invisible|personal details|private|draft/.test(content.text))
  assert.match(content.text, /Sample evidence/)
  assert.equal((await read('headings')).text, 'Incident timeline\nLimitations')
  assert.match((await read('find', 'SAMPLE')).text, /Sample evidence/)
  assert.match((await read('find', 'absent')).text, /No literal match/)
  assert.equal((await read('text', '', content.more)).more, null)
  const before = await worker.evaluate(() => testMessages.length)
  await read('click')
  await read('find', 'X'.repeat(181))
  assert.equal(await worker.evaluate(() => testMessages.length), before)
  await page.goto('https://example.invalid/different')
  assert.equal(await worker.evaluate(() => testMessages.at(-1).type), 'closed')
  console.log(
    'Browser worker, extension ID, bounded extraction, sensitive field exclusions and navigation disconnect passed',
  )
} finally {
  await context?.close()
  if (
    resolve(root).startsWith(resolve(tmpdir()) + '\\redloop-extension-') ||
    resolve(root).startsWith(resolve(tmpdir()) + '/redloop-extension-')
  )
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
}

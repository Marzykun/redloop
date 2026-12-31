import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const cargo = JSON.parse(
  execFileSync(
    'cargo',
    [
      'metadata',
      '--locked',
      '--offline',
      '--format-version',
      '1',
      '--filter-platform',
      'x86_64-pc-windows-gnu',
      '--features',
      'desktop',
    ],
    { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 },
  ),
)
const destination = 'build/Redloop'
const target = join(cargo.target_directory, 'release')
const metadata = cargo.packages.find((p) => p.name === 'webview2-com-sys')
const loader = join(dirname(metadata.manifest_path), 'x64', 'WebView2Loader.dll')
// Verified against the x64 loader in Microsoft's WebView2 SDK 1.0.3800.47.
// Recheck both binary and notices when updating the bindings.
const hash = createHash('sha256')
  .update(await readFile(loader))
  .digest('hex')
if (hash !== '86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5')
  throw Error('The WebView2 loader has changed. Verify its origin and update the notices.')
await mkdir(destination, { recursive: true })
await copyFile(loader, join(destination, 'WebView2Loader.dll'))
await copyFile(join(target, 'redloop-desktop.exe'), join(destination, 'Redloop.exe'))

await copyFile(join(target, 'redloop-browser.exe'), join(destination, 'redloop-browser.exe'))
await copyFile('LICENSE', join(destination, 'LICENSE'))
const extensions = join(destination, 'extension')
await mkdir(extensions, { recursive: true })
for (const file of [
  'manifest.json',
  'worker.js',
  'setup.html',
  'setup.js',
  'icon16.png',
  'icon32.png',
  'icon48.png',
  'icon128.png',
]) {
  await copyFile(join('extension', file), join(extensions, file))
}

const notices = []
async function add(label, path) {
  const content = await readFile(path, 'utf8')
  notices.push(label + '\n' + '='.repeat(72) + '\n' + content.trim() + '\n')
}
await add('Microsoft WebView2 Loader 1.0.3800.47', 'desktop/notices/WebView2-LICENSE.txt')
await add('Microsoft WebView2 notices', 'desktop/notices/WebView2-NOTICE.txt')
const npm = JSON.parse(await readFile('desktop/package.json', 'utf8'))
for (const [name, version] of Object.entries(npm.dependencies)) {
  const root = join('desktop/node_modules', name)
  await add(name + ' ' + version, join(root, 'LICENSE'))
  if (name === 'dompurify') await add(name + ' MPL 2.0', join(root, 'LICENSE-MPL'))
}
// Include license files supplied in the Windows dependency packages without
// embedding developer paths or machine-specific Cargo metadata.
for (const pkg of cargo.packages.filter((p) => p.source).sort((a, b) => a.name.localeCompare(b.name))) {
  const root = dirname(pkg.manifest_path)
  const label =
    pkg.name +
    ' ' +
    pkg.version +
    ' · ' +
    (pkg.license || 'See crate license') +
    '\nhttps://crates.io/crates/' +
    pkg.name +
    '/' +
    pkg.version
  const files = (await readdir(root, { withFileTypes: true })).filter(
    (f) => f.isFile() && /^(licen[cs]e|copying|notice|copyright|third.party)([.-]|$)/i.test(f.name),
  )
  if (!files.length) notices.push(label + '\n')
  for (const file of files) await add(label, join(root, file.name))
}
await writeFile(join(destination, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n'))
console.log('Prepared the Windows app and dependency notices.')

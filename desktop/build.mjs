import { build } from 'esbuild'
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { Resvg } from '@resvg/resvg-js'
await mkdir('dist', { recursive: true })
for (const file of ['logo.svg', 'index.html']) await copyFile('src/' + file, 'dist/' + file)
for (const name of ['geist', 'jetbrains-mono'])
  await copyFile(
    'node_modules/@fontsource-variable/' + name + '/files/' + name + '-latin-wght-normal.woff2',
    'dist/' + name + '.woff2',
  )
const svg = await readFile('src/logo.svg', 'utf8')
const render = (size) => new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render()
await writeFile('dist/icon.rgba', render(64).pixels)
const sizes = [16, 24, 32, 48, 64, 128, 256]
const pngs = sizes.map((n) => render(n).asPng())
const hdr = Buffer.alloc(6 + 16 * sizes.length)
hdr.writeUInt16LE(1, 2)
hdr.writeUInt16LE(sizes.length, 4)
let pos = hdr.length
pngs.forEach((p, i) => {
  const at = 6 + i * 16
  hdr[at] = hdr[at + 1] = sizes[i] % 256
  hdr.writeUInt16LE(1, at + 4)
  hdr.writeUInt16LE(32, at + 6)
  hdr.writeUInt32LE(p.length, at + 8)
  hdr.writeUInt32LE(pos, at + 12)
  pos += p.length
})
await writeFile('dist/redloop.ico', Buffer.concat([hdr, ...pngs]))
const worker = await build({
  entryPoints: ['src/worker.ts'],
  bundle: true,
  write: false,
  minify: true,
  target: 'chrome120',
  format: 'iife',
})
await build({
  define: { INSPECTION_BUNDLE: JSON.stringify(worker.outputFiles[0].text) },
  entryPoints: ['src/app.tsx'],
  outdir: 'dist',
  bundle: true,
  format: 'iife',
  minify: true,
  jsx: 'automatic',
  jsxImportSource: 'preact',
  target: 'chrome120',
  logLevel: 'info',
  legalComments: 'eof',
  external: ['./geist.woff2', './jetbrains-mono.woff2', './logo.svg'],
})

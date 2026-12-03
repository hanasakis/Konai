// Use the project's pinned Chromium renderer for SVG curves, paper grain and small-size media rules.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const file = fileURLToPath(import.meta.url)
const build = path.resolve(path.dirname(file), '../build')
const sizes = [16, 24, 32, 48, 64, 128, 256]
const require = createRequire(import.meta.url)

async function rasterize(svg, sizes) {
  const canvas = (width, height) => Object.assign(document.createElement('canvas'), { width, height })
  const sheet = canvas(880, 620)
  const ctx = sheet.getContext('2d')
  for (const [y, color] of [[0, '#fffaf0'], [310, '#30352f']]) {
    ctx.fillStyle = color
    ctx.fillRect(0, y, 880, 310)
  }
  const images = []
  const x = [32, 94, 163, 245, 338, 458, 607]
  for (const [i, size] of sizes.entries()) {
    const art = new Image()
    art.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace('width="256" height="256"', 'width="' + size + '" height="' + size + '"'))
    await art.decode()
    const tile = canvas(size, size)
    tile.getContext('2d').drawImage(art, 0, 0, size, size)
    images.push(tile.toDataURL().split(',')[1])
    for (const y of [0, 310]) ctx.drawImage(tile, x[i], y + Math.floor((310 - size) / 2))
  }
  return { images, sheet: sheet.toDataURL().split(',')[1] }
}

function writeIcons({ images, sheet }) {
  const directory = Buffer.alloc(6 + sizes.length * 16)
  directory.writeUInt16LE(1, 2)
  directory.writeUInt16LE(sizes.length, 4)
  let offset = directory.length
  const pngs = images.map((base64, i) => {
    const png = Buffer.from(base64, 'base64')
    const size = sizes[i], entry = 6 + i * 16
    directory[entry] = directory[entry + 1] = size % 256
    directory.writeUInt16LE(1, entry + 4)
    directory.writeUInt16LE(32, entry + 6)
    directory.writeUInt32LE(png.length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += png.length
    fs.writeFileSync(path.join(build, 'icon-' + size + '.png'), png)
    return png
  })
  fs.writeFileSync(path.join(build, 'icon.ico'), Buffer.concat([directory, ...pngs]))
  fs.writeFileSync(path.join(build, 'icon.png'), pngs.at(-1))
  fs.writeFileSync(path.join(build, 'icon-preview.png'), Buffer.from(sheet, 'base64'))
}

if (!process.versions.electron) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'konai-icon-build-'))
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  try {
    const run = spawnSync(require('electron'), ['--user-data-dir=' + profile, file], { env, stdio: 'inherit' })
    if (run.error) throw run.error
    process.exitCode = run.status ?? 1
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
  }
} else {
  const { app, BrowserWindow } = require('electron')
  app.disableHardwareAcceleration()
  app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
    await win.loadURL('about:blank')
    const svg = fs.readFileSync(path.join(build, 'icon.svg'), 'utf8')
    const result = await win.webContents.executeJavaScript('(' + rasterize.toString() + ')(' + JSON.stringify(svg) + ',' + JSON.stringify(sizes) + ')')
    writeIcons(result)
    console.log('Generated Konai strawberry icons: ' + sizes.join('/') + ' px.')
    app.exit(0)
  }).catch(err => {
    console.error(err)
    app.exit(1)
  })
}

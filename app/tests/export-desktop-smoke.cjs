// Run with node_modules/.bin/electron tests/export-desktop-smoke.cjs.
const { app, BrowserWindow } = require('electron')
const { build } = require('esbuild')
const { PDFDocument, PDFName, PDFDict } = require('pdf-lib')
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const assert = require('node:assert/strict')

const temp = mkdtempSync(join(tmpdir(), 'konai-export-test-'))
app.setPath('userData', join(temp, 'profile'))
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  let page
  try {
    const root = resolve(__dirname, '..')
    await build({ entryPoints: [join(root, 'src/main/export.ts')], platform: 'node', bundle: true,
      outfile: join(temp, 'main.cjs'), format: 'cjs', external: ['electron'] })
    await build({ entryPoints: [join(root, 'src/renderer/export.ts')], platform: 'browser', bundle: true,
      outfile: join(temp, 'renderer.js'), format: 'iife', globalName: 'testExport', loader: { '.css': 'text' },
      plugins: [{ name: 'vite-raw-css', setup(b) { b.onResolve({ filter: /\.css\?raw$/ },
        args => ({ path: resolve(args.resolveDir, args.path.slice(0, -4)) })) } }] })
    const { withExportHtml, printPdf, captureImage } = require(join(temp, 'main.cjs'))
    const folder = join(temp, '笔记 #3')
    mkdirSync(folder)
    writeFileSync(join(folder, '图 1.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="red"/></svg>')
    const base = pathToFileURL(join(root, 'src/renderer/public') + '/').href
    writeFileSync(join(temp, 'host.html'), '<!doctype html><base href="' + base + '"><script src="' + pathToFileURL(join(temp, 'renderer.js')).href + '"></script>')
    page = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
    page.webContents.on('console-message', event => { if (event.level === 'error') console.error(event.message) })
    await page.loadFile(join(temp, 'host.html'))
    const opts = { title: 'Print smoke', theme: 'github', dark: false, mathMode: 'svg', styled: true, docDir: folder, pageBreak: true }
    const result = await page.webContents.executeJavaScript('(async()=>{try {return await testExport.buildExportHtml(' +
      JSON.stringify('# One\n\nInline $x^2$ and ' + String.fromCharCode(96) + '$code$' + String.fromCharCode(96) + '\n\n![local](<图 1.svg>)\n\n# Two\n\n$$\na+b\n$$') + ',' + JSON.stringify(opts) + ')}catch(e){return {error:String(e.stack || e)}}})()')
    assert.equal(result.error, undefined)
    assert.equal((result.body.match(/<mjx-container/g) || []).length, 2, 'must render both equations offline')
    assert.match(result.body, /<code>\$code\$<\/code>/)
    console.log('Generated HTML with offline SVG equations and literal code.')
    const output = join(temp, 'result.pdf')
    let usedPath
    const pdfOpts = { ...opts, path: output, pageSize: 'A4', margin: { top: 10, bottom: 10, left: 10, right: 10 }, printBackground: true, bookmarks: true }
    const pdfResult = await withExportHtml(result.html, async htmlPath => {
      usedPath = htmlPath
      await captureImage(htmlPath, join(temp, 'page.png'), 800, 1000)
      console.log('Captured illustration.')
      return printPdf(htmlPath, pdfOpts, [])
    })
    assert.deepEqual(pdfResult.warnings, [])
    assert.equal(existsSync(usedPath), false)
    const pdf = await PDFDocument.load(readFileSync(output))
    assert.equal(pdf.getPageCount(), 2)
    const outlines = pdf.catalog.lookup(PDFName.of('Outlines'), PDFDict)
    assert.equal(outlines.lookup(PDFName.of('Count')).asNumber(), 2)
    const first = outlines.lookup(PDFName.of('First'), PDFDict)
    assert.equal(first.has(PDFName.of('First')), false, 'outline leaf must not reference itself')
    const second = outlines.lookup(PDFName.of('Last'), PDFDict)
    const target = second.lookup(PDFName.of('Dest')) || second.lookup(PDFName.of('A'), PDFDict).lookup(PDFName.of('D'))
    assert.equal(target.get(0).toString(), pdf.getPages()[1].ref.toString(), 'second heading must point to the second printed page')
    const image = require('electron').nativeImage.createFromPath(join(temp, 'page.png'))
    const pixels = image.toBitmap()
    let red = 0
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 15 && pixels[i+1] < 15 && pixels[i+2] > 240) red++
    assert.ok(red >= 1000, 'the red local illustration must appear in the rendered output')
    await assert.rejects(withExportHtml(result.html.replace(/<img src="[^"]+"/, '<img src="file:///missing-konai-fixture.png"'), async htmlPath => {
      usedPath = htmlPath
      return printPdf(htmlPath, pdfOpts, [])
    }), /无法加载本地图片/)
    assert.equal(existsSync(usedPath), false, 'cleanup on print error')
    console.log('PASS: Electron rendered two offline SVG equations, literal code, local image (' + red + ' red pixels), two PDF pages and two bookmarks; temporary print HTML removed on success and failure.')
  } finally { page?.destroy() }
}).then(() => app.exit(0), e => { console.error(e); app.exit(1) })
app.on('quit', () => {
  // Chromium releases some profile files only after shutdown; the artifacts still
  // have a unique OS temporary folder if Windows keeps the profile locked.
  try { rmSync(temp, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 }) } catch {}
})


import { BrowserWindow, app, shell } from 'electron'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import type { ExportPdfOptions, ExportDocxOptions } from '@shared/types'

export function ensureDir(p: string): void { mkdirSync(p, { recursive: true }) }

export function writeTextFile(path: string, content: string): void {
  ensureDir(join(path, '..'))
  writeFileSync(path, content, 'utf8')
}

export async function withExportHtml<T>(html: string, use: (htmlPath: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(app.getPath('temp'), 'konai-export-'))
  const path = join(dir, 'document.html')
  try {
    writeFileSync(path, html, 'utf8')
    return await use(path)
  } finally {
    rmSync(path, { force: true })
    rmdirSync(dir)
  }
}

function outputWindow(width = 800, height = 600): BrowserWindow {
  const win = new BrowserWindow({ show: false, width, height, webPreferences: {
    offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false,
  } })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', e => e.preventDefault())
  win.webContents.on('will-redirect', e => e.preventDefault())
  return win
}

async function loadOutput(win: BrowserWindow, path: string): Promise<void> {
  await win.loadFile(path)
  // Chromium can finish navigation while images and web fonts still await decoding.
  const broken = await win.webContents.executeJavaScriptInIsolatedWorld(1, [{ code:
    'Promise.all([document.fonts.ready, ...Array.from(document.images, i => i.decode().catch(() => {}))]).then(() => Array.from(document.images).filter(i => i.currentSrc.startsWith("file:") && !i.naturalWidth).map(i => i.alt || i.currentSrc))'
  }]) as string[]
  if (broken.length) throw new Error('无法加载本地图片：' + broken.join('，'))
}

export async function printPdf(htmlPath: string, opts: ExportPdfOptions, _bookmarks?: unknown): Promise<{ path: string; warnings: string[] }> {
  const win = outputWindow()
  try {
    await loadOutput(win, htmlPath)
    const mt = (opts.margin.top || 0) / 25.4
    const mb = (opts.margin.bottom || 0) / 25.4
    const ml = (opts.margin.left || 0) / 25.4
    const mr = (opts.margin.right || 0) / 25.4
    const header = opts.header ? templateHtml(opts.header, opts.title) : ''
    const footer = opts.footer ? templateHtml(opts.footer, opts.title) : ''
    const data = await win.webContents.printToPDF({
      pageSize: opts.pageSize as any,
      printBackground: !!opts.printBackground,
      margins: { top: mt, bottom: mb, left: ml, right: mr },
      headerTemplate: header || '<span></span>',
      footerTemplate: footer || '<span></span>',
      displayHeaderFooter: !!(header || footer),
      generateTaggedPDF: true,
      generateDocumentOutline: !!opts.bookmarks,
      preferCSSPageSize: false,
    } as any)
    ensureDir(join(opts.path, '..'))
    writeFileSync(opts.path, data)
    return { path: opts.path, warnings: [] }
  } finally {
    win.destroy()
  }
}

function templateHtml(t: string, title: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const body = esc(t)
    .replace(/\{\{page\}\}/g, '<span class="pageNumber"></span>')
    .replace(/\{\{total\}\}/g, '<span class="totalPages"></span>')
    .replace(/\{\{title\}\}/g, esc(title))
    .replace(/\{\{date\}\}/g, new Date().toISOString().slice(0, 10))
  return '<div style="font-size:9px;width:100%;padding:0 6mm;display:flex;justify-content:space-between;color:#666;">' + body + '</div>'
}

export async function detectPandoc(): Promise<{ found: boolean; version?: string; path?: string }> {
  return new Promise((resolve) => {
    execFile('pandoc', ['--version'], { timeout: 5000 }, (err: any, stdout: string) => {
      if (err) { resolve({ found: false }); return }
      const m = /pandoc\s+([\d.]+)/.exec(stdout || '')
      resolve({ found: true, version: m ? m[1] : undefined })
    })
  })
}

export async function captureImage(htmlPath: string, outPath: string, width: number, height: number): Promise<{ path: string }> {
  const win = outputWindow(Math.max(200, Math.ceil(width)), Math.max(200, Math.ceil(height)))
  try {
    await loadOutput(win, htmlPath)
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: Math.max(200, Math.ceil(width)), height: Math.max(200, Math.ceil(height)) })
    ensureDir(join(outPath, '..'))
    writeFileSync(outPath, img.toPNG())
    return { path: outPath }
  } finally {
    win.destroy()
  }
}

export async function exportDocx(opts: ExportDocxOptions): Promise<{ path: string; warnings: string[] }> {
  const { buildDocx } = await import('./docx-export')
  return buildDocx(opts)
}

export async function printHtml(html: string): Promise<{ ok: boolean }> {
  const win = outputWindow()
  try {
    return await withExportHtml(html, async tmp => {
      await loadOutput(win, tmp)
      const ok = await new Promise<boolean>(resolve => {
        win.webContents.print({ printBackground: false, silent: false }, success => resolve(success))
      })
      return { ok }
    })
  } catch { return { ok: false } } finally { win.destroy() }
}

export function openPath(p: string): void { shell.openPath(p).catch(() => { /* ignore */ }) }
export function showItemInFolder(p: string): void { shell.showItemInFolder(p) }
export function openExternal(target: string): void { shell.openExternal(target).catch(() => { /* ignore */ }) }
export function trashPath(p: string): void { shell.trashItem(p).catch(() => { /* ignore */ }) }

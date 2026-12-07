
import { app, BrowserWindow, ipcMain, dialog, protocol, shell, screen, nativeTheme } from 'electron'
import { join, resolve, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, readFileSync, mkdirSync, statSync } from 'node:fs'
import { isDocumentFile } from '@shared/documentFiles'
import {
  listDir, isVisibleFile, readFileSnapshot, writeFileAtomic, newFile, newFolder, renamePath, movePaths,
  trashPaths, undoTrash, watchWorkspace, saveDraft, listDrafts, readDraft, clearDraft,
  draftsDir, emptyTrashBackup,
} from './fs'
import { loadConfig, getConfig, saveConfig, addRecentFile, addRecentFolder, confDir } from './config'
import { quickOpen, findFileNames, globalSearch } from './search'
import { copyPastedImages, storePastedImage } from './pastedImages'
import { printPdf, printHtml, writeTextFile, detectPandoc, captureImage, exportDocx, openPath, showItemInFolder, openExternal, withExportHtml } from './export'
import { DocSnapshot, ExportPdfOptions, ExportDocxOptions, ExportImageOptions, Config } from '@shared/types'

const DEV_URL = process.env.ELECTRON_RENDERER_URL
let mainWindow: BrowserWindow | null = null
const openFiles = new Set<string>()
const readyWindows = new WeakSet<BrowserWindow>()
const canClose = new WeakSet<BrowserWindow>()
const fileQueue = new WeakMap<BrowserWindow, string[]>()
let recoveryOffered = false
// Electron's --user-data-dir can still isolate an individual test run.
if (app.getVersion().includes('-') && !app.commandLine.hasSwitch('user-data-dir')) {
  const profile = join(app.getPath('appData'), 'Konai Preview')
  mkdirSync(profile, { recursive: true })
  app.setPath('userData', profile)
}
function filesFromArgs(args: string[], cwd: string): string[] {
  return args.filter(a => !a.startsWith('-') && isDocumentFile(a)).map(a => resolve(cwd, a))
    .filter(p => { try { return statSync(p).isFile() } catch { return false } })
}
function deliverFile(win: BrowserWindow, path: string) {
  if (readyWindows.has(win)) win.webContents.send('konai:openFile', path)
  else fileQueue.get(win)?.push(path)
}

function createWindow(file?: string): BrowserWindow {
  const cfg = getConfig()
  const dark = cfg.followSystemTheme ? nativeTheme.shouldUseDarkColors : cfg.theme === 'night'
  const background = dark ? '#202523' : '#fdfefd'
  const win = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 760,
    minHeight: 480,
    title: 'Konai',
    backgroundColor: background,
    ...(process.platform === 'win32' ? {
      titleBarStyle: 'hidden' as const,
      titleBarOverlay: { height: 44, color: background, symbolColor: dark ? '#e1e6df' : '#272e2b' },
    } : {}),
    icon: app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(__dirname, '../../build/icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webviewTag: false,
    },
  })
  fileQueue.set(win, file ? [file] : [])
  if (!mainWindow) mainWindow = win
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  if (DEV_URL) win.loadURL(DEV_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
  win.on('close', event => {
    if (readyWindows.has(win) && !canClose.has(win) && !win.webContents.isCrashed()) {
      event.preventDefault()
      win.webContents.send('konai:closeRequested')
    }
  })
  win.on('closed', () => { if (mainWindow === win) mainWindow = BrowserWindow.getAllWindows().find(w => fileQueue.has(w) && w !== win) ?? null })
  return win
}

function sendToRenderer(channel: string, payload?: unknown): void {
  const wins = BrowserWindow.getAllWindows()
  for (const w of wins) w.webContents.send(channel, payload)
}

function registerIpc(): void {
  ipcMain.on('konai:rendererReady', event => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || !fileQueue.has(win)) return
    readyWindows.add(win)
    for (const path of fileQueue.get(win)!.splice(0)) deliverFile(win, path)
  })
  ipcMain.handle('app:finishClose', event => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win && fileQueue.has(win)) { canClose.add(win); setImmediate(() => { if (!win.isDestroyed()) win.close() }) }
  })
  ipcMain.handle('fs:listRecoveryDrafts', event => {
    if (recoveryOffered || event.sender !== mainWindow?.webContents) return []
    recoveryOffered = true
    return listDrafts()
  })
  ipcMain.handle('config:load', () => getConfig())
  ipcMain.handle('config:save', (_e, patch: Partial<Config>) => saveConfig(patch))

  ipcMain.handle('fs:listDir', (_e, path: string) => listDir(path, getConfig()))
  ipcMain.handle('fs:openFile', (_e, path: string) => {
    const snap = readFileSnapshot(path)
    openFiles.add(path)
    addRecentFile(path, snap.name)
    return snap
  })
  ipcMain.handle('fs:storePastedImage', (_e, path: string, bytes: Uint8Array, mime: string) => storePastedImage(path, bytes, mime))
  ipcMain.handle('fs:saveFile', async (_e, path: string, text: string, expectedText?: string, previousPath?: string) => {
    if (previousPath) await copyPastedImages(previousPath, path, text)
    const mtime = writeFileAtomic(path, text, expectedText)
    return { mtime }
  })
  ipcMain.handle('fs:newFile', (_e, dir: string, name: string) => newFile(dir, name))
  ipcMain.handle('fs:newFolder', (_e, dir: string, name: string) => newFolder(dir, name))
  ipcMain.handle('fs:rename', (_e, oldPath: string, newPath: string) => { renamePath(oldPath, newPath); return { ok: true } })
  ipcMain.handle('fs:move', (_e, paths: string[], targetDir: string) => { movePaths(paths, targetDir); return { ok: true } })
  ipcMain.handle('fs:trash', async (_e, paths: string[]) => trashPaths(paths))
  ipcMain.handle('fs:undoTrash', (_e, undoId: string) => undoTrash(undoId))
  ipcMain.handle('fs:emptyTrash', () => { emptyTrashBackup(); return { ok: true } })

  ipcMain.handle('fs:saveDraft', (_e, key: string, text: string, meta?: Parameters<typeof saveDraft>[2]) => { saveDraft(key, text, meta); return { ok: true } })
  ipcMain.handle('fs:listDrafts', () => listDrafts())
  ipcMain.handle('fs:readDraft', (_e, path: string) => readDraft(path))
  ipcMain.handle('fs:clearDraft', (_e, path: string) => { clearDraft(path); return { ok: true } })
  ipcMain.handle('fs:draftsDir', () => draftsDir())

  ipcMain.handle('fs:quickOpen', (_e, query: string, root: string, basenameOnly?: boolean) => {
    if (!basenameOnly) return quickOpen(query, root)
    const config = getConfig()
    return findFileNames(query, root, config.showHiddenFiles, name => isVisibleFile(name, config))
  })
  ipcMain.handle('fs:search', (_e, query: string, root: string, opts: any) => globalSearch(query, root, opts))

  ipcMain.handle('export:writeHtml', (_e, path: string, html: string) => { writeTextFile(path, html); return { path } })
  ipcMain.handle('export:pdf', async (_e, opts: ExportPdfOptions, bookmarks: Array<{ title: string; page: number }>, html: string) => {
    return withExportHtml(html, tmp => printPdf(tmp, opts, bookmarks))
  })
  ipcMain.handle('export:docx', async (_e, opts: ExportDocxOptions) => exportDocx(opts))
  ipcMain.handle('export:image', async (_e, opts: ExportImageOptions, html: string) => {
    return withExportHtml(html, tmp => captureImage(tmp, opts.path, opts.width, opts.height))
  })
  ipcMain.handle('export:detectPandoc', () => detectPandoc())

  ipcMain.handle('app:paste', (e) => { e.sender.paste() })
  ipcMain.handle('app:pickFolder', async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })
  ipcMain.handle('app:pickFile', async (_e, filters: any[]) => {
    const r = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'], filters })
    return r.canceled ? [] : r.filePaths
  })
  ipcMain.handle('app:showSaveDialog', async (_e, opts: any) => {
    const r = await dialog.showSaveDialog(opts || {})
    return r.canceled ? null : r.filePath
  })
  ipcMain.handle('app:showMessageBox', async (e, opts: any) => {
    const r = await dialog.showMessageBox(BrowserWindow.fromWebContents(e.sender)!, opts || {})
    return r.response
  })
  ipcMain.handle('app:confirm', async (e, message: string, detail?: string) => {
    const r = await dialog.showMessageBox(BrowserWindow.fromWebContents(e.sender)!, {
      type: 'question', buttons: ['取消', '确定'], defaultId: 1, cancelId: 0, message, detail,
    })
    return r.response === 1
  })

  ipcMain.handle('shell:openExternal', (_e, target: string) => { openExternal(target); return { ok: true } })
  ipcMain.handle('shell:showItemInFolder', (_e, p: string) => { showItemInFolder(p); return { ok: true } })
  ipcMain.handle('shell:openPath', (_e, p: string) => { openPath(p); return { ok: true } })
  ipcMain.handle('shell:openConfFolder', () => { openPath(confDir()); return { ok: true } })
  ipcMain.handle('shell:openThemeFolder', () => {
    const dir = join(app.getPath('userData'), 'themes')
    mkdirSync(dir, {recursive: true})
    openPath(dir)
    return { ok: true }
  })

  ipcMain.handle('app:setWindowStyle', (_e, style: string) => {
    const win = mainWindow
    if (!win) return { ok: true }
    if (style === 'seamless' || style === 'unibody') win.setBackgroundColor('#ffffff')
    else win.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#ffffff')
    return { ok: true }
  })
  ipcMain.handle('app:printHtml', async (_e, html: string) => printHtml(html))
  ipcMain.handle('app:userDataPath', () => app.getPath('userData'))
  ipcMain.handle('app:readTextIfExists', (_e, p: string) => {
    const path = resolve(p)
    if (dirname(path) !== join(app.getPath('userData'), 'themes') || !/\.user\.css$/i.test(basename(path))) return null
    try { return readFileSync(path, 'utf8') } catch { return null }
  })
  ipcMain.handle('app:setZoom', (e, factor: number) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (win) win.webContents.setZoomFactor(Math.min(3, Math.max(0.5, factor)))
    return { ok: true }
  })
  ipcMain.handle('app:windowAction', (e, action: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return { ok: true }
    if (action === 'minimize') win.minimize()
    else if (action === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize()
    else if (action === 'close') win.close()
    else if (action === 'fullscreen') win.setFullScreen(!win.isFullScreen())
    return { ok: true }
  })
  ipcMain.handle('app:newWindow', (_e, file?: string) => { createWindow(file); return { ok: true } })
  ipcMain.handle('app:openInNewWindow', (_e, file: string) => { createWindow(file); return { ok: true } })
  ipcMain.handle('app:checkUpdates', async () => {
    try {
      const res = await fetch('https://api.github.com/repos/hanasakis/Konai/releases/latest', { headers: { 'User-Agent': 'konai' } })
      if (!res.ok) return { ok: false, error: 'network' }
      const j = await res.json()
      return { ok: true, version: j.tag_name, url: j.html_url }
    } catch (e) { return { ok: false, error: String(e) } }
  })
  ipcMain.handle('app:listOpenFiles', () => Array.from(openFiles))
  ipcMain.handle('app:setTitle', (e, title: string) => { BrowserWindow.fromWebContents(e.sender)?.setTitle(title); return { ok: true } })
  ipcMain.handle('app:setCaptionColors', (e, color: string, symbolColor: string) => {
    if (process.platform !== 'win32' || ![color, symbolColor].every(c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c))) return
    BrowserWindow.fromWebContents(e.sender)?.setTitleBarOverlay({ color, symbolColor })
  })
  ipcMain.handle('app:theme', () => ({ shouldUseDarkColors: nativeTheme.shouldUseDarkColors, themeSource: nativeTheme.themeSource }))
  ipcMain.handle('app:screen', () => {
    const d = screen.getPrimaryDisplay()
    return { bounds: d.bounds, scaleFactor: d.scaleFactor }
  })
  const workspaceWatches = new WeakMap<Electron.WebContents, () => void>()
  ipcMain.handle('fs:watch', ({ sender }, root: string) => {
    workspaceWatches.get(sender)?.()
    const watcher = watchWorkspace(root, ev => {
      if (!sender.isDestroyed() && workspaceWatches.get(sender) === stop) sender.send('konai:fsEvent', ev)
    })
    function stop() {
      workspaceWatches.delete(sender)
      sender.removeListener('destroyed', stop)
      void watcher.close().catch(error => console.error('Konai 文件夹监听关闭失败', error))
    }
    workspaceWatches.set(sender, stop)
    sender.once('destroyed', stop)
    return { ok: true }
  })
  ipcMain.handle('fs:unwatch', ({ sender }) => { workspaceWatches.get(sender)?.(); return { ok: true } })
  ipcMain.handle('fs:addRecentFolder', (_e, path: string, name: string) => { addRecentFolder(path, name); return { ok: true } })
  ipcMain.handle('fs:openFolder', (_e, path: string) => { addRecentFolder(path, path.split(/[\\/]/).pop() || path); return { ok: true } })
  ipcMain.handle('fs:recent', () => ({ files: getConfig().recentFiles, folders: getConfig().recentFolders }))
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
const deferredFiles: string[] = []
app.on('open-file', (e, p) => { e.preventDefault(); if (mainWindow) deliverFile(mainWindow,p); else deferredFiles.push(p) })
app.on('second-instance', (_e, argv, cwd) => {
  const files = filesFromArgs(argv.slice(1), cwd)
  if (!app.isReady()) { deferredFiles.push(...files); return }
  const win = mainWindow ?? createWindow()
  for (const path of files) deliverFile(win,path)
  if (win.isMinimized()) win.restore()
  win.focus()
})
app.whenReady().then(() => {
  loadConfig()
  registerIpc()
  protocol.registerFileProtocol('konai-file', (req, cb) => {
    try { cb(fileURLToPath(req.url.replace(/^konai-file:/, 'file:'))) } catch { cb({ error: -6 }) }
  })
  const win = createWindow()
  for (const path of [...filesFromArgs(process.argv.slice(1), process.cwd()), ...deferredFiles.splice(0)]) deliverFile(win, path)
  nativeTheme.on('updated', () => sendToRenderer('konai:themeChanged', { shouldUseDarkColors: nativeTheme.shouldUseDarkColors }))
})

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
}

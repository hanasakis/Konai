
import React, { useEffect, useRef, useState } from 'react'
import { useStore, untitledDoc, DocState } from './store'
import { openDocument, reloadUnmodified, saveDocument, waitForSave, editDocument, persistDraft, discardDraft, recoverDrafts } from './documents'
import { isDocumentFile, DOCUMENT_EXTENSIONS } from '@shared/documentFiles'
import { MenuBar, MENUS } from './components/MenuBar'
import { Sidebar } from './components/Sidebar'
import { StatusBar } from './components/StatusBar'
import { EditorPane, editorRef, applyBlockEdit, applyTaskToggle } from './editor/EditorPane'
import { PreferencesDialog, ExportDialog, QuickOpenDialog, GlobalSearchDialog, AboutDialog, EmojiDialog } from './components/Dialogs'
import { SaveChangesDialog, type SaveChoice } from './components/SaveChangesDialog'
import { applyTheme, applyUserCss, isDarkTheme } from './theme/theme'
import { extractOutline, wordCount } from './editor/kernel'
import { buildExportHtml } from './export'
import { Config } from '@shared/types'

const K = (): any => (window as any).konai
const fileShortcuts = new Map(MENUS[0].children?.flatMap(item => item.shortcut && item.id?.startsWith('file.') ?
  [[item.shortcut.toLowerCase(), item.id] as const] : []))

export function App() {
  const config = useStore((s) => s.config)
  const folder = useStore((s) => s.folder)
  const files = useStore((s) => s.files)
  const tabs = useStore((s) => s.tabs)
  const activeTab = useStore((s) => s.activeTab)
  const mode = useStore((s) => s.mode)
  const dialog = useStore((s) => s.dialog)
  const readonly = useStore((s) => s.readonly)
  const focusMode = useStore((s) => s.focusMode)
  const typewriterMode = useStore((s) => s.typewriterMode)
  const outline = useStore((s) => s.outline)

  const [cursor, setCursor] = useState({ line: 1, col: 1 })
  const [toast, setToast] = useState<{ msg: string; actionLabel?: string; action?: () => void } | null>(null)
  const [exportFormat, setExportFormat] = useState<'pdf' | 'html' | 'htmlPlain' | 'docx' | 'image'>('pdf')
  const [systemDark, setSystemDark] = useState(false)
  const [zoom, setZoom] = useState(1)
  const closedRef = useRef<DocState[]>([])
  const toastTimer = useRef<any>(null)
  const lastUndoRef = useRef<string>('')
  const closing = useRef(false)
  const [savePrompt, setSavePrompt] = useState<{
    doc: DocState; resolve: (choice: SaveChoice) => void
  } | null>(null)
  const latestCommand = useRef(runCommand)
  latestCommand.current = runCommand

  const doc: DocState | null = activeTab >= 0 && activeTab < tabs.length ? tabs[activeTab] : null
  const dark = config.followSystemTheme ? systemDark : isDarkTheme(config.theme)

  const showToast = (msg: string, actionLabel?: string, action?: () => void) => {
    setToast({ msg, actionLabel, action })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 5000)
  }

  useEffect(() => {
    const api = K()
    if (!api) return
    Promise.resolve(api.config.load()).then((c: Config) => {
      useStore.getState().setConfigLocal(c)
      applyTheme(c.theme, c.followSystemTheme ? false : isDarkTheme(c.theme))
    }).catch(() => { /* ignore */ })
    Promise.resolve(api.app.theme()).then((t: any) => {
      setSystemDark(!!t && t.shouldUseDarkColors)
      const cfg = useStore.getState().config
      applyTheme(cfg.theme, cfg.followSystemTheme ? !!t && t.shouldUseDarkColors : isDarkTheme(cfg.theme))
    }).catch(() => { /* ignore */ })
    const offConfig = api.onConfig((c: Config) => { useStore.getState().setConfigLocal(c) })
    const offTheme = api.onThemeChanged(() => {
      Promise.resolve(api.app.theme()).then((t: any) => {
        setSystemDark(!!t && t.shouldUseDarkColors)
        const cfg = useStore.getState().config
        applyTheme(cfg.theme, cfg.followSystemTheme ? !!t && t.shouldUseDarkColors : isDarkTheme(cfg.theme))
      })
    })
    const offOpen = api.onOpenFile((p: string) => { openFile(p) })
    const offFs = api.onFsEvent((ev: any) => {
      if (ev && ev.path) {
        const st = useStore.getState()
        if (st.folder && ev.path.startsWith(st.folder)) refreshFiles()
        const d = st.tabs.find(t => t.path && t.path.toLowerCase() === ev.path.toLowerCase())
        if (d && (ev.type === 'change' || ev.type === 'unlink')) {
          if (!d.dirty && ev.type === 'change') reloadUnmodified(d.path).catch(() => {})
          else showToast('文件已被外部修改（当前有未保存更改）')
        }
      }
    })
    recoverDrafts().then(n => { if (n) showToast('已恢复 ' + n + ' 份草稿') }).catch(e => showToast('草稿恢复失败：' + String(e)))
    const offClose = api.onCloseRequested(async () => {
      if (closing.current) return
      closing.current = true
      try {
        const docs = useStore.getState().tabs.slice()
        for (const d of docs) if (!await confirmClose(d.id)) return
        const now = useStore.getState().tabs
        if (docs.length !== now.length || docs.some((d, i) => d.id !== now[i].id || d.version !== now[i].version)) return
        for (const d of now) await discardDraft(d)
        if (useStore.getState().tabs.every((d,i) => docs[i]?.id === d.id && docs[i]?.version === d.version)) await api.app.finishClose()
      } catch (e) { showToast('窗口仍然打开：' + String(e)) }
      finally { closing.current = false }
    })
    const onKey = (event: KeyboardEvent) => {
      if (closing.current || !event.ctrlKey || event.isComposing || event.altKey || event.metaKey || useStore.getState().dialog) return
      const command = fileShortcuts.get('ctrl+' + (event.shiftKey ? 'shift+' : '') + event.key.toLowerCase())
      if (!command) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) void latestCommand.current(command)
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      offConfig?.(); offTheme?.(); offOpen?.(); offFs?.(); offClose?.()
      if (toastTimer.current) clearTimeout(toastTimer.current)
    }
  }, [])

  useEffect(() => { applyTheme(config.theme, dark) }, [config.theme, dark, config.followSystemTheme])

  useEffect(() => {
    let alive = true
    const load = async () => {
      const base = await K().app.userDataPath()
      if (!alive || !base) return
      const themeDir = base + '/themes'
      const parts: string[] = []
      const b = await K().app.readTextIfExists(themeDir + '/base.user.css')
      if (b) parts.push(b)
      const tc = await K().app.readTextIfExists(themeDir + '/' + config.theme + '.user.css')
      if (tc) parts.push(tc)
      if (alive) applyUserCss(parts.join('\n'))
    }
    load()
    return () => { alive = false }
  }, [config.theme])
  useEffect(() => { K()?.app.setZoom(zoom) }, [zoom])

  useEffect(() => {
    const name = doc ? doc.name : '未命名'
    const mark = doc && doc.dirty ? '•' : ''
    K()?.app.setTitle(name + mark + ' - Konai')
  }, [doc?.name, doc?.dirty])

  useEffect(() => {
    if (!doc) { useStore.getState().setOutline([]); return }
    useStore.getState().setOutline(extractOutline(doc.text))
  }, [doc?.text])

  useEffect(() => {
    const mins = config.autoSaveTimer
    if (!mins || mins <= 0) return
    const t = setInterval(() => {
      const st = useStore.getState()
      for (const d of st.tabs) if (d.path && d.dirty) void saveDoc(d)
    }, mins * 60 * 1000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.autoSaveTimer])

  useEffect(() => {
    const persisted = new Map<string, DocState>()
    let running = false
    const tick = async () => {
      if (running) return
      running = true
      try {
        for (const id of useStore.getState().tabs.map(d => d.id)) {
          const d = useStore.getState().tabs.find(doc => doc.id === id)
          if (!d) continue
          if (d.dirty && d !== persisted.get(d.id)) {
            await persistDraft(d)
            persisted.set(d.id, d)
          } else if (!d.dirty && persisted.has(d.id)) {
            await discardDraft(d)
            persisted.delete(d.id)
          }
        }
        for (const id of persisted.keys()) if (!useStore.getState().tabs.some(d => d.id === id)) persisted.delete(id)
      } catch (e) { showToast('无法保存恢复草稿：' + String(e)) }
      finally { running = false }
    }
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [])

  async function refreshFiles() {
    const st = useStore.getState()
    if (!st.folder) { st.setFiles([]); return }
    try { st.setFiles(await K().fs.listDir(st.folder)) } catch { st.setFiles([]) }
  }

  async function openFolder(path: string) {
    const st = useStore.getState()
    st.setFolder(path)
    if (!st.config.sidebarVisible || st.config.sidebarTab !== 'file') {
      void st.saveConfig({ sidebarVisible: true, sidebarTab: 'file' })
    }
    try {
      st.setFiles(await K().fs.listDir(path))
      K().fs.watch(path)
      K().fs.openFolder(path)
    } catch { st.setFiles([]) }
  }

  async function openFile(path: string) {
    try { await openDocument(path) } catch (e) { showToast('无法打开文件：' + String(e)) }
  }

  async function saveDoc(d: DocState, as = false): Promise<boolean> {
    try {
      return await saveDocument(d.id, as)
    } catch (e) {
      if (String(e).includes('KONAI_FILE_CHANGED')) showToast('磁盘文件已改变，原文件已保留', '另存为', () => { void saveDoc(d, true) })
      else showToast('保存失败：' + String(e))
      return false
    }
  }

  async function confirmClose(id: string): Promise<boolean> {
      await waitForSave(id)
      const d = useStore.getState().tabs.find(tab => tab.id === id)
      if (!d) return true
      if (d.dirty) {
        const choice = await new Promise<SaveChoice>(resolve => setSavePrompt({ doc: d, resolve }))
        if (choice === 'cancel') return false
        if (choice === 'save' && !await saveDoc(d)) return false
        const current = useStore.getState().tabs.find(tab => tab.id === id)
        if (current && (choice === 'save' ? current.dirty : current.version !== d.version)) return false
      }
      return true
  }

  async function closeTab(id: string): Promise<boolean> {
    if (closing.current) return false
    closing.current = true
    try {
      if (!await confirmClose(id)) return false
      const d = useStore.getState().tabs.find(tab => tab.id === id)
      if (!d) return true
      await discardDraft(d)
      const st = useStore.getState()
      const i = st.tabs.findIndex(tab => tab.id === id)
      if (i < 0) return true
      if (st.tabs[i].version !== d.version) return false
      closedRef.current.unshift(d)
      st.closeTab(i)
      if (!useStore.getState().tabs.length) st.setTabs([untitledDoc()])
      return true
    } catch (e) { showToast('文档仍然打开：' + String(e)); return false }
    finally { closing.current = false }
  }

  async function runCommand(id: string) {
    const st = useStore.getState()
    const d = st.tabs[st.activeTab]
    const ed = editorRef.current
    switch (id) {
      case 'file.new': case 'file.newTab': {
        const nd = untitledDoc()
        st.setTabs([...st.tabs, nd]); st.setActiveTab(st.tabs.length)
        break
      }
      case 'file.newWindow': K().app.newWindow(); break
      case 'file.open': {
        const paths = await K().app.pickFile([{ name: 'Markdown', extensions: DOCUMENT_EXTENSIONS }])
        if (paths && paths.length) for (const p of paths) await openFile(p)
        break
      }
      case 'file.openFolder': {
        const p = await K().app.pickFolder()
        if (p) openFolder(p)
        break
      }
      case 'file.save': if (d) await saveDoc(d); break
      case 'file.saveAs': if (d) await saveDoc(d, true); break
      case 'export.html': setExportFormat('html'); st.setDialog('export'); break
      case 'export.htmlPlain': setExportFormat('htmlPlain'); st.setDialog('export'); break
      case 'export.pdf': setExportFormat('pdf'); st.setDialog('export'); break
      case 'export.docx': setExportFormat('docx'); st.setDialog('export'); break
      case 'export.image': setExportFormat('image'); st.setDialog('export'); break
      case 'file.preferences': st.setDialog('preferences'); break
      case 'file.print': {
        const st2 = useStore.getState()
        const d2 = st2.tabs[st2.activeTab]
        if (d2) {
          const res = await buildExportHtml(d2.text, { docDir: dirOf(d2.path), theme: st2.config.theme, dark, mathMode: 'svg', styled: true, title: d2.name, pageBreak: true })
          const p = await K().app.printHtml(res.html)
          showToast(p && p.ok ? '已发送到打印机' : '打印失败')
        }
        break
      }
      case 'file.closeTab': if (d) await closeTab(d.id); break
      case 'file.reopenClosed': {
        const last = closedRef.current.shift()
        if (last) { st.setTabs([...st.tabs, last]); st.setActiveTab(st.tabs.length) }
        break
      }
      case 'app.quit': K().app.windowAction('close'); break

      case 'edit.undo': ed?.undo(); break
      case 'edit.redo': ed?.redo(); break
      case 'edit.cut': {
        const sel = ed?.getSelectionRange()
        if (sel && sel.text) { try { await navigator.clipboard.writeText(sel.text) } catch { /* ignore */ }; ed?.deleteSelection() }
        break
      }
      case 'edit.copy': {
        const sel = ed?.getSelectionRange()
        const text = sel && sel.text ? sel.text : (d ? d.text : '')
        if (text) { try { await navigator.clipboard.writeText(text) } catch { /* ignore */ } }
        break
      }
      case 'edit.paste': {
        try { await ed?.pasteFromClipboard() } catch { showToast('无法读取剪贴板，请重试') }
        break
      }
      case 'edit.selectAll': if (ed) ed.view.dispatch({ selection: { anchor: 0, head: ed.view.state.doc.length } }); break
      case 'edit.undoDelete': {
        const id = lastUndoRef.current
        if (id) { await K().fs.undoTrash(id); refreshFiles(); lastUndoRef.current = ''; showToast('已撤销删除') }
        else showToast('没有可撤销的删除')
        break
      }
      case 'edit.find': ed?.openFind(); break
      case 'edit.replace': ed?.openFind(); break
      case 'edit.copyMarkdown': {
        const sel = ed?.getSelectionRange()
        const text = sel && sel.text ? sel.text : (d ? d.text : '')
        if (text) { try { await navigator.clipboard.writeText(text) } catch { /* ignore */ } }
        break
      }
      case 'edit.copyHtml': if (d) {
        const res = await buildExportHtml(d.text, { docDir: dirOf(d.path), theme: st.config.theme, dark, mathMode: 'svg', styled: false, title: d.name })
        try { await navigator.clipboard.writeText(res.html) } catch { /* ignore */ }
        break
      }
      case 'edit.copyPlainText': {
        const sel = ed?.getSelectionRange()
        const text = sel && sel.text ? sel.text : (d ? d.text : '')
        const plain = stripMarkdown(text)
        if (plain) { try { await navigator.clipboard.writeText(plain) } catch { /* ignore */ } }
        break
      }
      case 'edit.copyNoStyle': if (d) {
        const res = await buildExportHtml(d.text, { docDir: dirOf(d.path), theme: st.config.theme, dark, mathMode: 'svg', styled: false, title: d.name })
        try { await navigator.clipboard.writeText(res.body || res.html) } catch { /* ignore */ }
        break
      }
      case 'edit.readonly': st.setReadonly(!st.readonly); st.saveConfig({ readonlyMode: !st.readonly }); break

      case 'paragraph.h1': ed?.heading(1); break
      case 'paragraph.h2': ed?.heading(2); break
      case 'paragraph.h3': ed?.heading(3); break
      case 'paragraph.h4': ed?.heading(4); break
      case 'paragraph.h5': ed?.heading(5); break
      case 'paragraph.h6': ed?.heading(6); break
      case 'paragraph.increaseHeading': ed?.heading(Math.min(6, currentLevel(ed) + 1)); break
      case 'paragraph.decreaseHeading': ed?.heading(Math.max(1, currentLevel(ed) - 1)); break
      case 'paragraph.ul': ed?.insertBlock('ul'); break
      case 'paragraph.ol': ed?.insertBlock('ol'); break
      case 'paragraph.task': ed?.insertBlock('task'); break
      case 'paragraph.quote': ed?.insertBlock('quote'); break
      case 'paragraph.code': ed?.insertBlock('code'); break
      case 'paragraph.table': ed?.insertBlock('table'); break
      case 'paragraph.indent': ed?.indent(true); break
      case 'paragraph.outdent': ed?.indent(false); break
      case 'paragraph.toggleTask': ed?.toggleTask(); break

      case 'format.bold': ed?.wrap('**', '**'); break
      case 'format.italic': ed?.wrap('*', '*'); break
      case 'format.strike': ed?.wrap('~~', '~~'); break
      case 'format.code': ed?.wrap('\x60', '\x60'); break
      case 'format.link': ed?.link(); break
      case 'format.underline': ed?.wrap('<u>', '</u>'); break
      case 'format.highlight': ed?.wrap('==', '=='); break
      case 'format.emoji': st.setDialog('emoji'); break

      case 'view.source': st.setMode(st.mode === 'wysiwyg' ? 'source' : 'wysiwyg'); break
      case 'view.focus': st.setFocusMode(!st.focusMode); st.saveConfig({ focusMode: !st.focusMode }); break
      case 'view.typewriter': st.setTypewriterMode(!st.typewriterMode); st.saveConfig({ typewriterMode: !st.typewriterMode }); break
      case 'view.sidebar': st.saveConfig({ sidebarVisible: !st.config.sidebarVisible }); break
      case 'view.statusbar': st.saveConfig({ showStatusBar: !st.config.showStatusBar }); break
      case 'view.zoomIn': setZoom((z) => Math.min(3, +(z + 0.1).toFixed(2))); break
      case 'view.zoomOut': setZoom((z) => Math.max(0.5, +(z - 0.1).toFixed(2))); break
      case 'view.zoomReset': setZoom(1); break
      case 'view.fullscreen': K().app.windowAction('fullscreen'); break

      case 'theme.github': case 'theme.newsprint': case 'theme.night': case 'theme.pixyll': case 'theme.whitey':
        st.saveConfig({ theme: id.split('.')[1] }); break
      case 'theme.openFolder': K().shell.openThemeFolder(); break
      case 'theme.customCss': showToast('在主题文件夹中创建 base.user.css 或 <主题>.user.css'); break

      case 'help.about': st.setDialog('about'); break
      case 'help.checkUpdates': {
        const r = await K().app.checkUpdates()
        showToast(r && r.ok ? ('最新版本：' + (r.version || '未知')) : '检查更新失败（网络不可用）')
        break
      }
      case 'help.quickStart': {
        const nd = untitledDoc(); nd.text = QUICK_START; nd.savedText = QUICK_START; nd.dirty = false
        st.setTabs([...st.tabs, nd]); st.setActiveTab(st.tabs.length)
        break
      }
      case 'help.markdownReference': {
        const nd = untitledDoc(); nd.text = MD_REFERENCE; nd.savedText = MD_REFERENCE; nd.dirty = false
        st.setTabs([...st.tabs, nd]); st.setActiveTab(st.tabs.length)
        break
      }
      default: break
    }
  }

  function currentLevel(ed: any): number {
    if (!ed) return 1
    try {
      const line = ed.view.state.doc.lineAt(ed.view.state.selection.main.head)
      const m = /^(#{1,6})/.exec(line.text)
      return m ? m[1].length : 1
    } catch { return 1 }
  }

  const wc = doc ? wordCount(doc.text) : { words: 0, chars: 0, lines: 0 }

  return (
    <div className="konai-app">
      <MenuBar onCommand={(id) => runCommand(id)} caption={(doc?.name || '未命名') + (doc?.dirty ? ' •' : '')} />
      <div className="konai-main">
        <Sidebar
          folder={folder}
          files={files}
          activePath={doc ? doc.path : ''}
          config={config}
          outline={outline}
          tab={config.sidebarTab}
          onTab={(t) => useStore.getState().saveConfig({ sidebarTab: t })}
          onOpenFile={(p) => openFile(p)}
          onNavigate={(p) => { if (p) openFolder(p) }}
          onRefresh={() => refreshFiles()}
          onNewFile={async (dir, name) => { await K().fs.newFile(dir, name); refreshFiles() }}
          onNewFolder={async (dir, name) => { await K().fs.newFolder(dir, name); refreshFiles() }}
          onRename={async (oldP, newP) => { await K().fs.rename(oldP, newP); refreshFiles() }}
          onDelete={async (paths) => { const r = await K().fs.trash(paths); if (r && r.undoId) { lastUndoRef.current = r.undoId; showToast('已删除', '撤销', async () => { await K().fs.undoTrash(r.undoId); lastUndoRef.current = ''; refreshFiles(); showToast('已撤销删除') }) } else showToast('已删除'); refreshFiles() }}
          onJumpLine={(ln) => { const ed = editorRef.current; if (ed) { const line = ed.view.state.doc.line(Math.min(ln + 1, ed.view.state.doc.lines)); ed.view.dispatch({ selection: { anchor: line.from }, scrollIntoView: true }); ed.focus() } }}
        />
        <div className={'konai-editor-wrap' + (focusMode ? ' focus-mode' : '') + (typewriterMode ? ' typewriter-mode' : '')}>
          <div className="konai-tabs" role="group" aria-label="打开的文档">
            {tabs.map((t, i) => (
              <div key={t.id} className={'konai-tab' + (i === activeTab ? ' active' : '')}>
                <button type="button" className="konai-tab-open" aria-pressed={i === activeTab} title={t.path || t.name}
                  aria-label={t.name + (t.dirty ? '，未保存' : '')} onClick={() => useStore.getState().setActiveTab(i)}
                  onKeyDown={(e) => {
                    const index = e.key === 'ArrowLeft' ? (i + tabs.length - 1) % tabs.length : e.key === 'ArrowRight' ? (i + 1) % tabs.length :
                      e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1
                    if (index < 0) return
                    e.preventDefault()
                    useStore.getState().setActiveTab(index)
                    e.currentTarget.closest('.konai-tabs')?.querySelectorAll<HTMLButtonElement>('.konai-tab-open')[index]?.focus()
                  }}>
                  {t.dirty ? <span className="dot" aria-hidden="true" /> : null}
                  <span className="name">{t.name}</span>
                </button>
                <button type="button" className="close" aria-label={'关闭 ' + t.name} onClick={() => { void closeTab(t.id) }}>×</button>
              </div>
            ))}
            {!tabs.length ? <div className="konai-tabs-empty">未打开文档</div> : null}
          </div>
          {doc ? (
            <EditorPane
              documentId={doc.id}
              documentPath={doc.path}
              onError={showToast}
              openDocumentIds={tabs.map(t => t.id)}
              config={config}
              docDir={dirOf(doc.path)}
              text={doc.lineEnding === 'CRLF' ? doc.text.replace(/\r\n/g, '\n') : doc.text}
              mode={mode}
              onTextChange={(t) => editDocument(doc.id, t)}
              onCursor={(_p, line, col) => setCursor({ line, col })}
              onSave={() => saveDoc(doc)}
              onToggleSource={() => useStore.getState().setMode(mode === 'wysiwyg' ? 'source' : 'wysiwyg')}
              onQuickOpen={() => useStore.getState().setDialog('quickopen')}
              onEditBlock={(b, raw) => applyBlockEdit(editorRef.current, b, raw)}
              onToggleTask={(b, f, t, c) => applyTaskToggle(editorRef.current, f, t, c)}
              onJumpToLine={(ln) => { const ed = editorRef.current; if (ed) { const line = ed.view.state.doc.line(Math.min(ln + 1, ed.view.state.doc.lines)); ed.view.dispatch({ selection: { anchor: line.from } }); ed.focus() } }}
              readonly={readonly}
              onPreferences={() => useStore.getState().setDialog('preferences')}
              onDropFiles={async (filesAll) => { for (const path of filesAll.filter(isDocumentFile)) await openFile(path) }}
            />
          ) : (
            <div className="konai-empty" style={{ paddingTop: 80 }}>
              <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 8 }}>Konai</div>
              <div>新建文档、打开文件夹，或把 .md 文件拖入窗口开始。</div>
            </div>
          )}
        </div>
      </div>
      <StatusBar
        mode={mode}
        onToggleSource={() => useStore.getState().setMode(mode === 'wysiwyg' ? 'source' : 'wysiwyg')}
        words={wc.words} chars={wc.chars} lines={wc.lines}
        cursorLine={cursor.line} cursorCol={cursor.col}
        readonly={readonly} focusMode={focusMode} typewriterMode={typewriterMode}
        showStatus={config.showStatusBar}
        zoom={zoom} onZoom={setZoom}
        onToggleReadonly={() => useStore.getState().setReadonly(!readonly)}
        onToggleFocus={() => useStore.getState().setFocusMode(!focusMode)}
        onToggleTypewriter={() => useStore.getState().setTypewriterMode(!typewriterMode)}
      />

      {dialog === 'preferences' ? <PreferencesDialog config={config} onClose={() => useStore.getState().setDialog(null)} onChange={(p) => useStore.getState().saveConfig(p)} /> : null}
      {dialog === 'export' && doc ? <ExportDialog text={doc.text} title={doc.name} theme={config.theme} dark={dark} docDir={dirOf(doc.path)} initialFormat={exportFormat} onClose={() => useStore.getState().setDialog(null)} onToast={showToast} /> : null}
      {dialog === 'emoji' ? <EmojiDialog onClose={() => useStore.getState().setDialog(null)} onPick={(e) => { editorRef.current?.insertText(e); editorRef.current?.focus() }} /> : null}
      {dialog === 'quickopen' ? <QuickOpenDialog root={folder || ''} onClose={() => useStore.getState().setDialog(null)} onOpen={(p) => openFile(p)} /> : null}
      {dialog === 'search' ? <GlobalSearchDialog root={folder || ''} onClose={() => useStore.getState().setDialog(null)} onOpen={(p, line) => { openFile(p) }} /> : null}
      {dialog === 'about' ? <AboutDialog onClose={() => useStore.getState().setDialog(null)} /> : null}
      {savePrompt ? <SaveChangesDialog key={savePrompt.doc.id} name={savePrompt.doc.name} path={savePrompt.doc.path}
        onChoose={choice => { setSavePrompt(null); savePrompt.resolve(choice) }} /> : null}
      {toast ? <div className="konai-toast">{toast.msg}{toast.action && toast.actionLabel ? <button className="konai-toast-action" onClick={() => { toast.action?.(); setToast(null) }}>{toast.actionLabel}</button> : null}</div> : null}
    </div>
  )
}

export function stripMarkdown(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*\*([^*]*)\*\*\*/g, '$1')
    .replace(/\*\*([^*]*)\*\*/g, '$1')
    .replace(/\*([^*]*)\*/g, '$1')
    .replace(/~~([^~]*)~~/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*([-*+]|\d+\.)\s+/gm, '')
    .replace(/^\s*---+\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function dirOf(path: string): string {
  if (!path) return ''
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return i >= 0 ? path.slice(0, i) : ''
}

const QUICK_START = [
  '# 欢迎使用 Konai',
  '',
  'Konai 是一个**完全免费**、无激活、无遥测的 Markdown 编辑器。',
  '',
  '## 基本操作',
  '',
  '- 直接输入 Markdown，结果会实时渲染',
  '- 选中本文本，按 Ctrl+B 加粗、Ctrl+I 斜体',
  '- 使用左侧文件树打开文件夹',
  '- Ctrl+S 保存，Ctrl+P 快速打开',
  '- 文件 → 导出 → PDF / HTML / Word',
  '',
  '## 试试这些语法',
  '',
  '| 功能 | 状态 |',
  '| --- | --- |',
  '| 表格 | 可用 |',
  '| 代码高亮 | 可用 |',
  '',
  '- [x] 任务列表已完成',
  '- [ ] 点击左侧复选框切换',
  '',
  '\x60\x60\x60js',
  'function hello() { return "Konai"; }',
  '\x60\x60\x60',
  '',
  '行内数学 $E=mc^2$，块级数学：',
  '',
  '$$\\int_0^1 x^2 dx$$',
  '',
  '\x60\x60\x60mermaid',
  'graph LR; A[开始] --> B{判断}; B -->|是| C[结果一]; B -->|否| D[结果二]',
  '\x60\x60\x60',
  '',
  '> [!NOTE]',
  '> 这是一个提示块。',
  '',
  '脚注示例[^1]。',
  '',
  '[^1]: 这是脚注内容。',
].join('\n')

const MD_REFERENCE = [
  '# Markdown 参考',
  '',
  '## 标题',
  '',
  '\x60\x60\x60',
  '# 一级标题',
  '## 二级标题',
  '### 三级标题',
  '\x60\x60\x60',
  '',
  '## 强调',
  '',
  '**粗体** *斜体* ***粗斜体*** ~~删除线~~ \x60行内代码\x60',
  '',
  '## 列表',
  '',
  '1. 有序项',
  '2. 有序项',
  '   - 嵌套无序项',
  '',
  '- [ ] 未完成任务',
  '- [x] 已完成任务',
  '',
  '## 链接与图片',
  '',
  '[链接文字](https://example.com)',
  '',
  '![替代文字](image.png)',
  '',
  '## 代码块',
  '',
  '\x60\x60\x60python',
  'def f(x):',
  '    return x * 2',
  '\x60\x60\x60',
  '',
  '## 引用',
  '',
  '> 引用内容',
  '>> 嵌套引用',
  '',
  '## 表格',
  '',
  '| 左对齐 | 居中 | 右对齐 |',
  '| :--- | :---: | ---: |',
  '| a | b | c |',
  '',
  '## 数学',
  '',
  '行内 $a^2+b^2=c^2$，块级：',
  '',
  '$$\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$$',
  '',
  '## 其他',
  '',
  '- 分隔线：\x60---\x60',
  '- 脚注：\x60[^1]\x60 与 \x60[^1]: 定义\x60',
  '- 目录：\x60[toc]\x60',
  '- Emoji：\x60:smile:\x60',
  '- 高亮（需在偏好中开启）：\x60==高亮==\x60',
  '',
].join('\n')

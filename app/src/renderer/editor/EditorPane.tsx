
import React, { useLayoutEffect, useRef, useState } from 'react'
import { EditorViewWrapper, EditorHooks } from './EditorView'
import { Config } from '@shared/types'
import { isDocumentFile } from '@shared/documentFiles'
import { ContextMenu, MenuNode } from '../components/ContextMenu'

export const editorRef: { current: EditorViewWrapper | null } = { current: null }

interface Props {
  documentId: string
  documentPath?: string
  openDocumentIds: readonly string[]
  config: Config
  docDir: string
  text: string
  mode: 'wysiwyg' | 'source'
  onTextChange: (text: string) => void
  onCursor: (pos: number, line: number, col: number) => void
  onSave: () => void
  onToggleSource: () => void
  onQuickOpen: () => void
  onEditBlock: (block: any, raw: string) => void
  onToggleTask: (block: any, from: number, to: number, checked: boolean) => void
  onJumpToLine: (line: number) => void
  readonly: boolean
  onPreferences: () => void
  onError?: (message: string) => void
  onDropFiles?: (files: string[], first: string) => void
}

interface MenuState { x: number; y: number; nodes: MenuNode[]; title?: string }

async function readClipboard(): Promise<string> {
  try { return await navigator.clipboard.readText() } catch { return '' }
}

export function EditorPane(props: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const edRef = useRef<EditorViewWrapper | null>(null)
  const propsRef = useRef(props)
  propsRef.current = props
  const [menu, setMenu] = useState<MenuState | null>(null)

  async function pasteImages(files: File[]) {
    const ed = edRef.current
    if (!ed || ed.view.state.readOnly) return
    const { documentId, documentPath = '' } = propsRef.current
    const { doc, selection } = ed.view.state
    const targetUnchanged = () => edRef.current === ed && propsRef.current.documentId === documentId &&
      (propsRef.current.documentPath || '') === documentPath && !ed.view.state.readOnly &&
      ed.view.state.doc === doc && ed.view.state.selection.eq(selection)
    try {
      if (files.some(f => !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(f.type)))
        throw new Error('支持 PNG、JPEG、GIF 和 WebP 图片')
      if (files.some(f => f.size > 20 * 1024 * 1024)) throw new Error('每张图片最大为 20 MiB')
      const urls: string[] = []
      for (const file of files) {
        const bytes = new Uint8Array(await file.arrayBuffer())
        if (!targetUnchanged()) throw new Error('文档或选区已改变，请在目标位置重新粘贴')
        urls.push(await window.konai.fs.storePastedImage(documentPath, bytes, file.type))
      }
      if (!targetUnchanged()) throw new Error('文档或选区已改变，请在目标位置重新粘贴')
      ed.insertPastedImages(urls)
    } catch (error) {
      propsRef.current.onError?.('未能粘贴图片：' + (error instanceof Error ? error.message : String(error)))
    }
  }

  useLayoutEffect(() => {
    if (!hostRef.current) return
    const hooks: EditorHooks = {
      onChange: (t) => propsRef.current.onTextChange(t),
      onCursor: (p, l, c) => propsRef.current.onCursor(p, l, c),
      onSave: () => propsRef.current.onSave(),
      onToggleSource: () => propsRef.current.onToggleSource(),
      onQuickOpen: () => propsRef.current.onQuickOpen(),
      onEditBlock: (b, raw) => propsRef.current.onEditBlock(b, raw),
      onToggleTask: (b, f, t, c) => propsRef.current.onToggleTask(b, f, t, c),
      onJumpToLine: (l) => propsRef.current.onJumpToLine(l),
      onPreferences: () => propsRef.current.onPreferences(),
      onPasteImages: files => { void pasteImages(files) },
    }
    const ed = new EditorViewWrapper(hostRef.current, propsRef.current.config, propsRef.current.docDir, hooks)
    edRef.current = ed
    editorRef.current = ed
    return () => { ed.destroy(); edRef.current = null; editorRef.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useLayoutEffect(() => { edRef.current?.openDocument(props.documentId, props.text) }, [props.documentId, props.text])
  useLayoutEffect(() => { edRef.current?.releaseClosedDocuments(props.openDocumentIds) }, [props.openDocumentIds])
  useLayoutEffect(() => { setMenu(null) }, [props.documentId])
  useLayoutEffect(() => { edRef.current?.setConfig(props.config) }, [props.config])
  useLayoutEffect(() => { edRef.current?.setDocDir(props.docDir) }, [props.docDir])
  useLayoutEffect(() => { edRef.current?.setMode(props.mode) }, [props.mode])
  useLayoutEffect(() => { edRef.current?.setReadonly(props.readonly) }, [props.readonly])

  const selectionNodes = (): MenuNode[] => [
    { kind: 'item', id: 'clip.copy', label: '复制', icon: 'copy', shortcut: 'Ctrl+C' },
    { kind: 'item', id: 'clip.cut', label: '剪切', icon: 'cut', shortcut: 'Ctrl+X' },
    { kind: 'item', id: 'edit.paste', label: '粘贴', icon: 'paste', shortcut: 'Ctrl+V' },
    { kind: 'submenu', id: 'clip.paste', label: '粘贴为…', icon: 'paste', children: [
      { kind: 'item', id: 'paste.md', label: 'Markdown' },
      { kind: 'item', id: 'paste.text', label: '纯文本' },
      { kind: 'item', id: 'paste.html', label: 'HTML' },
    ] },
    { kind: 'item', id: 'clip.delete', label: '删除', icon: 'trash', danger: true },
    { kind: 'sep' },
    { kind: 'item', id: 'style.bold', label: '粗体', icon: 'bold', shortcut: 'Ctrl+B' },
    { kind: 'item', id: 'style.italic', label: '斜体', icon: 'italic', shortcut: 'Ctrl+I' },
    { kind: 'item', id: 'style.code', label: '行内代码', icon: 'code', shortcut: 'Ctrl+E' },
    { kind: 'item', id: 'style.link', label: '链接', icon: 'link', shortcut: 'Ctrl+K' },
    { kind: 'item', id: 'style.clear', label: '清除格式', icon: 'clear' },
    { kind: 'sep' },
    { kind: 'item', id: 'block.quote', label: '引用块', icon: 'quote' },
    { kind: 'item', id: 'block.ol', label: '有序列表', icon: 'ol' },
    { kind: 'item', id: 'block.ul', label: '无序列表', icon: 'ul' },
    { kind: 'item', id: 'block.task', label: '任务列表', icon: 'task' },
    { kind: 'sep' },
    { kind: 'submenu', id: 'heading.menu', label: '一级标题', icon: 'heading', children: [
      { kind: 'item', id: 'heading.1', label: '标题 1', shortcut: 'Alt+1' },
      { kind: 'item', id: 'heading.2', label: '标题 2', shortcut: 'Alt+2' },
      { kind: 'item', id: 'heading.3', label: '标题 3', shortcut: 'Alt+3' },
      { kind: 'item', id: 'heading.4', label: '标题 4', shortcut: 'Alt+4' },
      { kind: 'item', id: 'heading.5', label: '标题 5', shortcut: 'Alt+5' },
      { kind: 'item', id: 'heading.6', label: '标题 6', shortcut: 'Alt+6' },
      { kind: 'sep' },
      { kind: 'item', id: 'heading.up', label: '提高标题层级' },
      { kind: 'item', id: 'heading.down', label: '降低标题层级' },
    ] },
    { kind: 'submenu', id: 'insert.menu', label: '插入', children: [
      { kind: 'item', id: 'insert.table', label: '表格', icon: 'table' },
      { kind: 'item', id: 'insert.code', label: '代码块', icon: 'code' },
      { kind: 'item', id: 'insert.mathInline', label: '行内公式', icon: 'math' },
      { kind: 'item', id: 'insert.mathBlock', label: '块级公式', icon: 'math' },
      { kind: 'item', id: 'insert.mermaid', label: 'Mermaid', icon: 'mermaid' },
      { kind: 'item', id: 'insert.link', label: '链接', icon: 'link' },
      { kind: 'item', id: 'insert.image', label: '图片', icon: 'image' },
      { kind: 'item', id: 'insert.footnote', label: '脚注', icon: 'footnote' },
      { kind: 'item', id: 'insert.toc', label: '目录 [toc]', icon: 'toc' },
    ] },
  ]

  const defaultNodes = (): MenuNode[] => [
    { kind: 'item', id: 'clip.copy', label: '复制', icon: 'copy', shortcut: 'Ctrl+C' },
    { kind: 'item', id: 'clip.cut', label: '剪切', icon: 'cut', shortcut: 'Ctrl+X' },
    { kind: 'item', id: 'edit.paste', label: '粘贴', icon: 'paste', shortcut: 'Ctrl+V' },
    { kind: 'sep' },
    { kind: 'item', id: 'edit.selectAll', label: '全选', icon: 'select', shortcut: 'Ctrl+A' },
    { kind: 'item', id: 'edit.find', label: '查找', icon: 'search', shortcut: 'Ctrl+F' },
  ]

  const currentLevel = (): number => {
    const ed = edRef.current
    if (!ed) return 1
    try {
      const line = ed.view.state.doc.lineAt(ed.view.state.selection.main.head)
      const m = /^(#{1,6})/.exec(line.text)
      return m ? m[1].length : 1
    } catch { return 1 }
  }

  const runCommand = async (id: string) => {
    const ed = edRef.current
    if (!ed) return
    const sel = ed.getSelectionRange()
    const stateAtStart = ed.view.state
    const stillEditing = () => edRef.current === ed && propsRef.current.documentId === props.documentId && ed.view.state === stateAtStart
    switch (id) {
      case 'clip.copy': if (sel.text) { try { await navigator.clipboard.writeText(sel.text) } catch { /* ignore */ } } break
      case 'clip.cut':
        if (sel.text && !stateAtStart.readOnly) {
          try { await navigator.clipboard.writeText(sel.text) } catch { return }
          if (stillEditing()) ed.deleteSelection()
        }
        break
      case 'clip.delete': ed.deleteSelection(); break
      case 'edit.paste':
        try { await ed.pasteFromClipboard() } catch { propsRef.current.onError?.('无法读取剪贴板，请重试') }
        break
      case 'paste.md':
      case 'paste.text': { const t = await readClipboard(); if (t && stillEditing()) ed.insertText(t); break }
      case 'paste.html': {
        try {
          const items = await navigator.clipboard.read()
          const html = items.find(item => item.types.includes('text/html'))
          const t = html ? await (await html.getType('text/html')).text() : await readClipboard()
          if (t && stillEditing()) ed.insertText(t)
        } catch { return }
        break
      }
      case 'edit.selectAll': ed.view.dispatch({ selection: { anchor: 0, head: ed.view.state.doc.length } }); break
      case 'edit.find': ed.openFind(); break
      case 'style.bold': ed.wrap('**', '**'); break
      case 'style.italic': ed.wrap('*', '*'); break
      case 'style.code': ed.wrap('\x60', '\x60'); break
      case 'style.link': ed.link(); break
      case 'style.clear': ed.clearFormatting(); break
      case 'block.quote': ed.insertBlock('quote'); break
      case 'block.ul': ed.insertBlock('ul'); break
      case 'block.ol': ed.insertBlock('ol'); break
      case 'block.task': ed.insertBlock('task'); break
      case 'heading.1': ed.heading(1); break
      case 'heading.2': ed.heading(2); break
      case 'heading.3': ed.heading(3); break
      case 'heading.4': ed.heading(4); break
      case 'heading.5': ed.heading(5); break
      case 'heading.6': ed.heading(6); break
      case 'heading.up': ed.heading(Math.min(6, currentLevel() + 1)); break
      case 'heading.down': ed.heading(Math.max(1, currentLevel() - 1)); break
      case 'insert.table': ed.insertBlock('table'); break
      case 'insert.code': ed.insertBlock('code'); break
      case 'insert.mathInline': ed.insertInlineMath(); break
      case 'insert.mathBlock': ed.insertBlockMath(); break
      case 'insert.mermaid': ed.insertBlock('mermaid'); break
      case 'insert.link': ed.link(); break
      case 'insert.image': ed.insertText('![' + (sel.text || '图片') + '](image.png)'); break
      case 'insert.footnote': ed.insertFootnote(); break
      case 'insert.toc': ed.insertBlock('toc'); break
      default: break
    }
  }

  const openDropped = (first: string, files: string[]) => {
    if (propsRef.current.onDropFiles) propsRef.current.onDropFiles(files, first)
  }

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    const ed = edRef.current
    if (!ed) return
    const hasSel = ed.hasSelection()
    setMenu({
      x: e.clientX,
      y: e.clientY,
      nodes: hasSel ? selectionNodes() : defaultNodes(),
      title: hasSel ? '样式' : undefined,
    })
  }

  const onDragOver = (e: React.DragEvent) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy' }
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    const dt = e.dataTransfer
    if (!dt) return
    const files: string[] = []
    for (const file of dt.files) {
      const path = window.konai.app.getPath(file)
      if (typeof path === 'string' && path) files.push(path)
    }
    if (files.length) openDropped(files.find(isDocumentFile) ?? files[0], files)
  }

  return (
    <>
      <div className="konai-editor-host" data-mode={props.mode} ref={hostRef} onContextMenu={onContextMenu} onDragOver={onDragOver} onDrop={onDrop} />
      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          nodes={menu.nodes}
          title={menu.title}
          onCommand={(id) => { runCommand(id) }}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </>
  )
}

export function applyBlockEdit(ed: EditorViewWrapper | null, block: any, nextRaw: string): void {
  if (!ed) return
  const text = ed.getText()
  if (ed.view.state.readOnly || text.slice(block.from, block.to) !== block.raw) return
  if (block.raw === nextRaw) {
    ed.view.dispatch({ selection: { anchor: block.from } })
    ed.focus()
  } else ed.replaceRange(block.from, block.to, nextRaw)
}

export function applyTaskToggle(ed: EditorViewWrapper | null, from: number, to: number, checked: boolean): void {
  if (!ed) return
  ed.replaceRange(from, to, checked ? '[x] ' : '[ ] ')
}

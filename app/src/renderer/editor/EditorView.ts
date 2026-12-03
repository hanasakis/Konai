
import { EditorState, StateField, RangeSet, Compartment, StateEffect, type Extension } from '@codemirror/state'
import { EditorView as CMEditorView, keymap, lineNumbers, highlightActiveLine, highlightSpecialChars, drawSelection, dropCursor, rectangularSelection, crosshairCursor, placeholder } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab, undo, redo, isolateHistory } from '@codemirror/commands'
import { bracketMatching, indentOnInput, syntaxHighlighting, defaultHighlightStyle, StreamLanguage, LanguageSupport } from '@codemirror/language'
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { searchKeymap, highlightSelectionMatches, search, openSearchPanel } from '@codemirror/search'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'
import { DecorationSet } from '@codemirror/view'
import { buildDecorations, setWysiwyg, DecoContext } from './decorations'
import { Config } from '@shared/types'

export type EditMode = 'wysiwyg' | 'source'

export interface EditorHooks {
  onChange?: (text: string) => void
  onCursor?: (pos: number, line: number, col: number) => void
  onSave?: () => void
  onToggleSource?: () => void
  onEditBlock?: (block: any, raw: string) => void
  onToggleTask?: (block: any, from: number, to: number, checked: boolean) => void
  onJumpToLine?: (line: number) => void
  onQuickOpen?: () => void
  onPreferences?: () => void
  onPasteImages?: (files: File[]) => void
}

const konaiHighlight = HighlightStyle.define([
  { tag: t.heading, class: 'cm-konai-src-heading' },
  { tag: t.strong, class: 'cm-konai-src-strong' },
  { tag: t.emphasis, class: 'cm-konai-src-em' },
  { tag: t.strikethrough, class: 'cm-konai-src-strike' },
  { tag: t.link, class: 'cm-konai-src-link' },
  { tag: t.monospace, class: 'cm-konai-src-code' },
  { tag: t.keyword, class: 'cm-konai-src-keyword' },
  { tag: t.comment, class: 'cm-konai-src-comment' },
])

function showDecoError(e: any): void {
  try {
    let el = document.getElementById('konai-deco-error')
    if (!el) {
      el = document.createElement('div')
      el.id = 'konai-deco-error'
      el.style.cssText = 'position:fixed;top:40px;left:8px;right:8px;z-index:9999;background:#fff3f3;color:#b31d28;border:1px solid #b31d28;padding:8px;font:12px monospace;white-space:pre-wrap;'
      document.body.appendChild(el)
    }
    el.textContent = 'decoration error: ' + ((e && e.stack) || String(e))
  } catch { /* ignore */ }
}

const allowWysiwyg = new Compartment()
const allowEdit = new Compartment()
const allowNumbers = new Compartment()
const allowSpell = new Compartment()

export class EditorViewWrapper {
  view: CMEditorView
  private ctx: DecoContext
  private hooks: EditorHooks
  private mode: EditMode = 'wysiwyg'
  private config: Config
  private extensions: Extension
  private documentId: string | null = null
  private documents = new Map<string, { state: EditorState; top: number; left: number }>()
  private composing = false
  private destroyed = false
  private readonlyMode = false
  private lastText = ''

  constructor(host: HTMLElement, config: Config, docDir: string, hooks: EditorHooks = {}) {
    this.config = config
    this.hooks = hooks
    this.ctx = {
      config, docDir, theme: config.theme,
      onEditBlock: (b, raw) => this.hooks.onEditBlock?.(b, raw),
      onToggleTask: (b, from, to, checked) => this.hooks.onToggleTask?.(b, from, to, checked),
      onJumpToLine: (ln) => this.hooks.onJumpToLine?.(ln),
    }
    const self = this
    const decoField = StateField.define<DecorationSet>({
      create: (state) => self.mode === 'source' ? RangeSet.empty : buildDecorations(state, self.ctx),
      update(value, tr) {
        if (self.mode === 'source') return RangeSet.empty as DecorationSet
        if (self.composing) return value.map(tr.changes)
        if (!tr.docChanged && !tr.selection && !tr.effects.some((e) => e.is(setWysiwyg))) return value
        // Revealing Markdown on mouse-down moves the glyphs before the drag
        // reaches them. Keep the original layout throughout pointer selection.
        if (!tr.docChanged && !tr.effects.length && tr.isUserEvent('select.pointer')) return value
        try { return buildDecorations(tr.state, self.ctx) } catch (e) { showDecoError(e); return RangeSet.empty }
      },
      provide: (f) => CMEditorView.decorations.from(f),
    })

    this.extensions = [
        lineNumbers(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        autocompletion(),
        rectangularSelection(),
        crosshairCursor(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        search(),
        markdown({ base: markdownLanguage, addKeymap: true }),
        syntaxHighlighting(konaiHighlight),
        keymap.of([
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          ...completionKeymap,
          indentWithTab,
          { key: 'Mod-b', run: () => this.wrapSelection('**', '**'), preventDefault: true },
          { key: 'Mod-i', run: () => this.wrapSelection('*', '*'), preventDefault: true },
          { key: 'Mod-e', run: () => this.wrapSelection('\x60', '\x60'), preventDefault: true },
          { key: 'Mod-k', run: () => this.insertLink(), preventDefault: true },
          { key: 'Mod-/', run: () => { this.hooks.onToggleSource?.(); return true }, preventDefault: true },
          { key: 'Alt-1', run: () => this.setHeading(1), preventDefault: true },
          { key: 'Alt-2', run: () => this.setHeading(2), preventDefault: true },
          { key: 'Alt-3', run: () => this.setHeading(3), preventDefault: true },
          { key: 'Alt-4', run: () => this.setHeading(4), preventDefault: true },
          { key: 'Alt-5', run: () => this.setHeading(5), preventDefault: true },
          { key: 'Alt-6', run: () => this.setHeading(6), preventDefault: true },
          { key: 'Alt-ArrowUp', run: () => this.moveBlock(-1), preventDefault: true },
          { key: 'Alt-ArrowDown', run: () => this.moveBlock(1), preventDefault: true },
          { key: 'Mod-Enter', run: () => { this.hooks.onSave?.(); return true }, preventDefault: true },
          { key: 'Mod-s', run: () => { this.hooks.onSave?.(); return true }, preventDefault: true },
          { key: 'Mod-p', run: () => { this.hooks.onQuickOpen?.(); return true }, preventDefault: true },
          { key: 'Mod-,', run: () => { this.hooks.onPreferences?.(); return true }, preventDefault: true },
          { key: 'Tab', run: (v) => this.indentLine(v, true), preventDefault: true },
          { key: 'Shift-Tab', run: (v) => this.indentLine(v, false), preventDefault: true },
        ]),
        allowWysiwyg.of(decoField),
        allowEdit.of(EditorState.readOnly.of(false)),
        EditorState.transactionFilter.of(tr => tr.docChanged && tr.startState.readOnly ? [] : tr),
        allowNumbers.of([]),
        CMEditorView.domEventHandlers({
          paste: (event, view) => {
            const files = Array.from(event.clipboardData?.files ?? []).filter(f => f.type.startsWith('image/'))
            if (!files.length || !this.hooks.onPasteImages) return false
            event.preventDefault()
            if (!view.state.readOnly) this.hooks.onPasteImages(files)
            return true
          },
        }),
        CMEditorView.domEventObservers({
          click: (event, view) => {
            if (event.button === 0 && view.state.selection.main.empty && !this.composing && this.mode === 'wysiwyg')
              view.dispatch({ effects: setWysiwyg.of(true) })
          },
          compositionstart: () => { this.composing = true },
          compositionend: () => {
            this.composing = false
            queueMicrotask(() => {
              if (!this.destroyed && !this.composing) this.view.dispatch({ effects: setWysiwyg.of(true) })
            })
          },
        }),
        CMEditorView.updateListener.of((u) => {
          if (u.docChanged) {
            this.lastText = u.state.doc.toString()
            this.hooks.onChange?.(this.lastText)
          }
          if (u.selectionSet || u.docChanged) {
            const pos = u.state.selection.main.head
            const line = u.state.doc.lineAt(pos)
            this.hooks.onCursor?.(pos, line.number, pos - line.from + 1)
          }
        }),
        CMEditorView.theme({}),
    ]
    const state = EditorState.create({ extensions: this.extensions })
    this.view = new CMEditorView({ state, parent: host })
  }

  getText(): string { return this.view.state.doc.toString() }
  openDocument(id: string, text: string): void {
    if (id === this.documentId && text === this.lastText) return
    if (this.documentId !== null && id !== this.documentId) {
      this.documents.set(this.documentId, { state: this.view.state, top: this.view.scrollDOM.scrollTop, left: this.view.scrollDOM.scrollLeft })
    }
    const cached = id !== this.documentId ? this.documents.get(id) : undefined
    const restore = cached && cached.state.doc.toString() === text ? cached : undefined
    this.documents.delete(id)
    this.documentId = id
    this.lastText = text
    this.composing = false
    this.view.setState(restore?.state ?? EditorState.create({ doc: text, extensions: this.extensions }))
    this.view.dispatch({ effects: [
      setWysiwyg.of(true), allowEdit.reconfigure(EditorState.readOnly.of(this.readonlyMode)),
    ] })
    const restoreScroll = () => {
      if (this.documentId !== id || this.destroyed) return
      this.view.scrollDOM.scrollTo({ top: restore?.top ?? 0, left: restore?.left ?? 0, behavior: 'instant' })
    }
    restoreScroll()
    this.view.requestMeasure({ read: () => null, write: restoreScroll })
    const pos = this.view.state.selection.main.head
    const line = this.view.state.doc.lineAt(pos)
    this.hooks.onCursor?.(pos, line.number, pos - line.from + 1)
  }
  releaseClosedDocuments(openIds: readonly string[]): void {
    for (const id of this.documents.keys()) if (!openIds.includes(id)) this.documents.delete(id)
  }
  replaceRange(from: number, to: number, text: string): void {
    this.view.dispatch({ changes: { from, to, insert: text } })
  }
  getSelection(): string { return this.view.state.sliceDoc(this.view.state.selection.main.from, this.view.state.selection.main.to) }

  setConfig(config: Config): void {
    this.config = config
    this.ctx.config = config
    this.ctx.theme = config.theme
    this.view.dispatch({ effects: [setWysiwyg.of(true)] })
  }
  setTheme(theme: string): void {
    this.ctx.theme = theme
    this.view.dispatch({ effects: [setWysiwyg.of(true)] })
  }
  setDocDir(dir: string): void {
    this.ctx.docDir = dir
    this.view.dispatch({ effects: [setWysiwyg.of(true)] })
  }

  setMode(mode: EditMode): void {
    this.mode = mode
    this.view.dispatch({ effects: [setWysiwyg.of(true)] })
    this.view.focus()
  }
  getMode(): EditMode { return this.mode }

  undo(): void { undo(this.view) }
  redo(): void { redo(this.view) }

  wrap(before: string, after: string): void { this.wrapSelection(before, after) }
  link(): void { this.insertLink() }
  heading(level: number): void { this.setHeading(level) }
  move(dir: number): void { this.moveBlock(dir) }
  indent(indent: boolean): void { this.indentLine(this.view, indent) }

  insertBlock(kind: string): void {
    const v = this.view
    const sel = v.state.selection.main
    const selected = v.state.sliceDoc(sel.from, sel.to)
    const line = v.state.doc.lineAt(sel.head)
    const insertAt = sel.empty ? line.from : sel.from
    let text = ''
    if (kind === 'ul') text = (line.text ? '\n' : '') + '- ' + selected
    else if (kind === 'ol') text = (line.text ? '\n' : '') + '1. ' + selected
    else if (kind === 'task') text = (line.text ? '\n' : '') + '- [ ] ' + selected
    else if (kind === 'quote') text = (line.text ? '\n' : '') + '> ' + selected
    else if (kind === 'code') text = (line.text ? '\n' : '') + '\x60\x60\x60\n' + selected + '\n\x60\x60\x60'
    else if (kind === 'table') text = (line.text ? '\n' : '') + '| 列1 | 列2 | 列3 |\n| --- | --- | --- |\n|  |  |  |'
    else if (kind === 'hr') text = (line.text ? '\n' : '') + '---'
    else if (kind === 'mermaid') text = (line.text ? '\n' : '') + '\x60\x60\x60mermaid\n' + 'graph LR\n  A[开始] --> B[结束]\n' + '\x60\x60\x60'
    else if (kind === 'toc') text = (line.text ? '\n' : '') + '[toc]'
    else return
    v.dispatch({ changes: { from: insertAt, to: sel.empty ? insertAt : sel.to, insert: text }, selection: { anchor: insertAt + text.length } })
  }

  getSelectionRange(): { from: number; to: number; text: string } {
    const s = this.view.state.selection.main
    return { from: s.from, to: s.to, text: this.view.state.sliceDoc(s.from, s.to) }
  }
  hasSelection(): boolean { return !this.view.state.selection.main.empty }

  deleteSelection(): void {
    const s = this.view.state.selection.main
    if (s.empty) return
    this.view.dispatch({ changes: { from: s.from, to: s.to, insert: '' }, selection: { anchor: s.from }, userEvent: 'edit.block' })
  }

  insertText(text: string): void {
    const s = this.view.state.selection.main
    this.view.dispatch({ changes: { from: s.from, to: s.to, insert: text }, selection: { anchor: s.from + text.length }, userEvent: 'edit.block' })
  }

  async pasteFromClipboard(): Promise<void> {
    if (this.view.state.readOnly) return
    this.focus()
    await window.konai.app.paste()
  }

  insertPastedImages(urls: string[]): void {
    const { doc, selection, readOnly } = this.view.state
    if (readOnly || !urls.length) return
    const { from, to } = selection.main
    // Keep each image in its own paragraph and leave the caret below the preview.
    const before = doc.sliceString(Math.max(0, from - 2), from)
    const after = doc.sliceString(to, Math.min(doc.length, to + 2))
    const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
    const images = urls.map(url => '![图片](' + url + ')').join('\n\n')
    const tail = !after || after.startsWith('\n') ? '\n' : '\n\n'
    const insert = lead + images + tail
    this.view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length },
      userEvent: 'input.paste', annotations: isolateHistory.of('full'), scrollIntoView: true })
  }

  clearFormatting(): void {
    const s = this.view.state.selection.main
    if (s.empty) return
    const raw = this.view.state.sliceDoc(s.from, s.to)
    const cleaned = raw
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
    this.view.dispatch({ changes: { from: s.from, to: s.to, insert: cleaned }, selection: { anchor: s.from, head: s.from + cleaned.length }, userEvent: 'edit.block' })
  }

  insertInlineMath(): void { this.wrap(String.fromCharCode(36), String.fromCharCode(36)) }
  insertBlockMath(): void {
    const s = this.view.state.selection.main
    const sel = this.view.state.sliceDoc(s.from, s.to) || 'E=mc^2'
    const d = String.fromCharCode(36)
    const text = (this.view.state.doc.lineAt(s.head).text ? '\n' : '') + d + d + '\n' + sel + '\n' + d + d
    this.view.dispatch({ changes: { from: s.from, to: s.to, insert: text }, selection: { anchor: s.from + text.length } })
  }
  insertFootnote(): void {
    const v = this.view
    const s = v.state.selection.main
    const ref = '[^1]'
    const insertAt = s.from
    const def = '\n\n[^1]: '
    const end = v.state.doc.length
    v.dispatch({ changes: [ { from: insertAt, to: s.to, insert: ref }, { from: end, insert: def } ], selection: { anchor: insertAt + ref.length } })
  }

  openFind(): void { openSearchPanel(this.view) }

  private wrapSelection(before: string, after: string): boolean {
    const v = this.view
    const sel = v.state.selection.main
    const selected = v.state.sliceDoc(sel.from, sel.to)
    const tr = v.state.update({
      changes: { from: sel.from, to: sel.to, insert: before + selected + after },
      selection: { anchor: sel.from + before.length, head: sel.from + before.length + selected.length },
      userEvent: 'edit.block',
    })
    v.dispatch(tr)
    return true
  }

  private insertLink(): boolean {
    const v = this.view
    const sel = v.state.selection.main
    const selected = v.state.sliceDoc(sel.from, sel.to) || 'link'
    const tr = v.state.update({
      changes: { from: sel.from, to: sel.to, insert: '[' + selected + '](https://)' },
      selection: { anchor: sel.from + selected.length + 3 },
    })
    v.dispatch(tr)
    return true
  }

  private setHeading(level: number): boolean {
    const v = this.view
    const line = v.state.doc.lineAt(v.state.selection.main.head)
    const text = line.text
    const m = /^(#{1,6})[ \t]*/.exec(text)
    const cur = m ? m[1].length : 0
    const hashes = '#'.repeat(level)
    if (cur === level) {
      v.dispatch({ changes: { from: line.from, to: line.to, insert: text.replace(/^#{1,6}[ \t]+/, '') } })
    } else if (cur > 0) {
      v.dispatch({ changes: { from: line.from, to: line.from + m![0].length, insert: hashes + ' ' } })
    } else {
      v.dispatch({ changes: { from: line.from, insert: hashes + ' ' } })
    }
    return true
  }

  private moveBlock(dir: number): boolean {
    const v = this.view
    const line = v.state.doc.lineAt(v.state.selection.main.head)
    const target = line.number + dir
    if (target < 1 || target > v.state.doc.lines) return true
    const other = v.state.doc.line(target)
    const thisText = line.text
    const otherText = other.text
    v.dispatch({
      changes: [
        { from: line.from, to: line.to, insert: otherText },
        { from: other.from, to: other.to, insert: thisText },
      ],
      selection: { anchor: other.from + (v.state.selection.main.head - line.from) },
    })
    return true
  }

  private indentLine(v: CMEditorView, indent: boolean): boolean {
    const line = v.state.doc.lineAt(v.state.selection.main.head)
    if (indent) v.dispatch({ changes: { from: line.from, insert: '  ' } })
    else {
      const m = /^ {1,2}\t?/.exec(line.text)
      if (m) v.dispatch({ changes: { from: line.from, to: line.from + m[0].length } })
    }
    return true
  }

  focus(): void { this.view.focus() }

  setReadonly(v: boolean): void {
    this.readonlyMode = v
    this.view.dispatch({ effects: [allowEdit.reconfigure(EditorState.readOnly.of(!!v)), setWysiwyg.of(true)] })
  }

  toggleTask(): void {
    const v = this.view
    const line = v.state.doc.lineAt(v.state.selection.main.head)
    const m = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)\[([ xX])\](\s*)/.exec(line.text)
    if (m) {
      const checked = m[4].toLowerCase() === 'x'
      const marker = line.from + m[1].length + m[2].length + m[3].length + 1
      v.dispatch({ changes: { from: marker, to: marker + 1, insert: checked ? ' ' : 'x' }, userEvent: 'input.task' })
      return
    }
    const lm = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(.*)$/.exec(line.text)
    if (lm) {
      const insert = lm[1] + lm[2] + lm[3] + '[ ] ' + lm[4]
      v.dispatch({ changes: { from: line.from, to: line.to, insert }, selection: { anchor: line.from + insert.length } })
      return
    }
    this.insertBlock('task')
  }

  destroy(): void { this.destroyed = true; this.documents.clear(); this.view.destroy() }
}

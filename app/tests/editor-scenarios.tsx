import React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { EditorPane, editorRef, applyBlockEdit, applyTaskToggle } from '../src/renderer/editor/EditorPane'
import { EditorViewWrapper } from '../src/renderer/editor/EditorView'
import { type Config } from '../src/shared/types'

const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message) }
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 24))
const config = { theme: 'github' } as Config

async function run() {
  const root = createRoot(document.getElementById('root')!)
  const texts: Record<string, string> = { A: '中文标题\n\n- [ ] 买菜\n\n**段尾**', B: '第二篇' }
  const errors: string[] = []
  const noop = () => {}
  function show(id: string) {
    flushSync(() => root.render(<EditorPane config={config} documentId={id} openDocumentIds={Object.keys(texts)}
      docDir="" text={texts[id]} mode="wysiwyg" readonly={false} onTextChange={t => { texts[id] = t }} onError={m => errors.push(m)}
      onSave={noop} onToggleSource={noop} onQuickOpen={noop} onCursor={noop} onJumpToLine={noop} onPreferences={noop}
      onEditBlock={(b, raw) => applyBlockEdit(editorRef.current, b, raw)}
      onToggleTask={(_, f, t, c) => applyTaskToggle(editorRef.current, f, t, c)} />))
  }
  show('A')
  const ed = editorRef.current as EditorViewWrapper
  const select = (anchor: number, head = anchor) => ed.view.dispatch({ selection: { anchor, head } })
  select(2)
  ed.insertText('稿')
  show('A')
  assert(ed.view.state.selection.main.head === 3 && ed.getText().startsWith('中文稿标题'), 'React echo moved caret')
  select(1, 4)
  show('B')
  ed.insertText('新')
  ed.undo()
  ed.undo()
  assert(ed.getText() === '第二篇', 'cross-document undo')
  show('A')
  assert(ed.getSelection() === '文稿标', 'restored selection differs')
  select(ed.getText().indexOf('买菜'))
  ed.toggleTask()
  assert(ed.getText().includes('- [x] 买菜'), 'task lost its label')
  ed.undo()
  assert(ed.getText().includes('- [ ] 买菜'), 'task undo')
  select(0)
  assert(document.querySelector('.cm-konai-strong')?.textContent === '段尾', 'inactive bold span')
  select(ed.getText().indexOf('段尾') + 1)
  assert(!document.querySelector('.cm-konai-strong') && ed.view.contentDOM.innerText.includes('**段尾**'), 'active Markdown not exposed')
  ed.setMode('source')
  assert(!document.querySelector('.cm-konai-task'), 'source mode has task widget')
  ed.setMode('wysiwyg')
  assert(document.querySelector('.cm-konai-task'), 'hybrid mode did not render task')
  select(0, 3)
  const beforeCut = ed.getText()
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(Error('denied')) } })
  ed.view.contentDOM.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  await tick()
  const cut = Array.from(document.querySelectorAll<HTMLElement>('.konai-ctx-row')).find(row => row.textContent?.includes('剪切'))
  assert(cut, 'selection menu omitted cut')
  cut!.click()
  await tick()
  assert(ed.getText() === beforeCut && ed.getSelectionRange().text.length === 3, 'cut denial deleted selection')
  texts.paste = '替换'
  show('paste')
  select(0, 2)
  const mixed = new DataTransfer()
  mixed.items.add('alternate text', 'text/plain')
  mixed.items.add(new File([new Uint8Array([1])], 'screenshot.png', { type: 'image/png' }))
  const insert = () => ed.view.contentDOM.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: mixed }))
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='
  let storeImage = async () => image
  Object.assign(window, { konai: { fs: { storePastedImage: () => storeImage() } } })
  insert()
  for (let i = 0; i < 40 && !ed.getText().includes('!['); i++) await tick()
  assert(ed.getText().includes(image) && !ed.getText().includes('alternate text'), 'mixed clipboard pasted fallback text')
  ed.undo()
  assert(ed.getText() === '替换', 'mixed clipboard undo lost selected text')
  let finish!: (url: string) => void
  const started = new Promise<void>(resolve => { storeImage = () => new Promise<string>(done => { finish = done; resolve() }) })
  insert()
  await started
  show('B')
  finish(image)
  await tick()
  assert(ed.getText() === '第二篇' && texts.paste === '替换' && errors.some(m => m.includes('重新粘贴')), 'delayed paste changed another document')
  const oversized = new DataTransfer()
  oversized.items.add(new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' }))
  let wroteLarge = false
  storeImage = async () => { wroteLarge = true; return image }
  ed.view.contentDOM.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: oversized }))
  await tick()
  assert(!wroteLarge && ed.getText() === '第二篇' && errors.some(m => m.includes('20')), 'oversized image was stored or silently ignored')
  texts.inline = '正文 **甲段** 中 **乙段** 与 $x+1$\n\n# 标题 **丙段** 和 **丁段**'
  show('inline')
  const strongText = () => Array.from(ed.view.contentDOM.querySelectorAll('.cm-konai-strong'), n => n.textContent).join(',')
  const inside = (s: string) => texts.inline.indexOf(s) + 1
  select(inside('甲段'))
  assert(ed.view.contentDOM.innerText.includes('**甲段**') && strongText() === '乙段,丙段,丁段', 'editing one bold span exposed its siblings')
  assert(ed.view.contentDOM.querySelector('.cm-konai-math-inline'), 'editing bold exposed unrelated inline math')
  select(inside('乙段'), inside('乙段') + 1)
  assert(strongText() === '甲段,丙段,丁段' && ed.view.contentDOM.innerText.includes('**乙段**'), 'range selection did not switch the active inline span')
  select(inside('丙段'))
  assert(strongText() === '甲段,乙段,丁段' && ed.view.contentDOM.innerText.includes('# 标题 **丙段**'), 'heading prefix and sibling spans did not render independently')
  select(0)
  assert(strongText() === '甲段,乙段,丙段,丁段', 'leaving bold did not restore both rendered spans')
  texts.C = '首段\n\n| A | B |\n| --- | ---: |\n| **原样** | 值 |'
  show('C')
  assert(document.querySelector('.cm-konai-table strong')?.textContent === '原样', 'table omitted inline formatting')
  document.querySelector<HTMLElement>('[data-act="col-after"]')!.click()
  assert(ed.getText().includes('| A |  | B |') && ed.getText().includes('| **原样** |  | 值 |'), 'table inserted column only in DOM')
  const cell = document.querySelectorAll<HTMLElement>('.cm-konai-table tbody td')[1]
  cell.textContent = '甲|乙'
  cell.dispatchEvent(new InputEvent('input', { bubbles: true }))
  assert(ed.getText().includes('甲\\|乙'), 'table escaped pipe')
  select(0)
  ed.setReadonly(true)
  ed.insertText('禁止')
  assert(!ed.getText().includes('禁止'), 'readonly command mutated document')
  ed.setReadonly(false)
  const saved = ed.getText()
  show('B')
  delete texts.C
  show('B')
  texts.C = saved
  show('C')
  ed.undo()
  assert(ed.getText() === saved, 'closed session retains old undo')
  texts.D = Array.from({length: 220}, (_, i) => '段落' + i).join('\n\n')
  show('D')
  await tick()
  ed.view.scrollDOM.scrollTop = 760
  await tick()
  const top = ed.view.scrollDOM.scrollTop
  assert(top > 400, 'long document did not scroll')
  show('B')
  await tick()
  show('D')
  await tick()
  assert(Math.abs(ed.view.scrollDOM.scrollTop - top) < 40, 'scroll anchor not restored: '+top+' -> '+ed.view.scrollDOM.scrollTop)
  texts.IME = '**前后**'
  show('IME')
  select(3)
  ed.focus()
  const compositionEvents: string[] = []
  for (const name of ['compositionstart','compositionupdate','compositionend']) {
    ed.view.contentDOM.addEventListener(name, () => compositionEvents.push(name))
  }
  Object.assign(window, {finishEditorComposition: async () => {
    await tick()
    show('IME')
    assert(compositionEvents.includes('compositionstart') && compositionEvents.includes('compositionend'), 'IME events missing')
    assert(ed.getText() === '**前中文后**', 'IME duplicated or displaced candidate: ' + ed.getText())
    assert(ed.view.state.selection.main.head === 5, 'IME misplaced caret')
    root.unmount()
  }})
  return ['input echo', 'isolated undo and selection', 'task', 'active Markdown', 'independent inline previews', 'source mode',
    'clipboard failure', 'mixed clipboard', 'paste interrupted by tab change', 'oversized image', 'table edits and round trip', 'read-only', 'close/reopen', 'scroll restoration']
}

Object.assign(window, { runEditorScenarios: run })

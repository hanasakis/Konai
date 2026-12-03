import { docFromSnapshot, untitledDoc, useStore, type DocState } from './store'
import type { DocSnapshot } from '@shared/types'

const store = useStore.getState
const byId = (id: string) => store().tabs.find(d => d.id === id)
const samePath = (a: string, b: string) => a.replaceAll('/', '\\').toLowerCase() === b.replaceAll('/', '\\').toLowerCase()
const byPath = (path: string) => store().tabs.find(d => d.path && samePath(d.path, path))
function patch(id: string, fields: Partial<DocState>) {
  const i = store().tabs.findIndex(d => d.id === id)
  if (i >= 0) store().updateTab(i, fields)
}

function focus(id: string) { store().setActiveTab(store().tabs.findIndex(d => d.id === id)) }
function add(doc: DocState) {
  const tabs = store().tabs
  const replace = tabs.length === 1 && !tabs[0].path && !tabs[0].dirty && !tabs[0].text
  store().setTabs(replace ? [doc] : [...tabs, doc])
  focus(doc.id)
}

export async function openDocument(path: string) {
  const existing = byPath(path)
  if (existing) { focus(existing.id); return }
  const opened: DocSnapshot = await window.konai.fs.openFile(path)
  const concurrent = byPath(opened.path)
  if (concurrent) focus(concurrent.id)
  else add(docFromSnapshot(opened))
}

export async function reloadUnmodified(path: string) {
  const doc = byPath(path)
  if (!doc || doc.dirty) return
  const opened: DocSnapshot = await window.konai.fs.openFile(path)
  const current = byId(doc.id)
  if (current?.version === doc.version && !current.dirty && current.path === doc.path) {
    patch(doc.id, { ...opened, savedText: opened.text, version: current.version + 1 })
  }
}

export function editDocument(id: string, input: string) {
  const doc = byId(id)
  if (!doc) return
  const text = doc.lineEnding === 'CRLF' ? input.replace(/\r?\n/g, '\r\n') : input
  if (text !== doc.text) patch(id, { text, version: doc.version + 1, dirty: text !== doc.savedText })
}

const saving = new Map<string, Promise<boolean>>()
export function saveDocument(id: string, as = false): Promise<boolean> {
  const previous = saving.get(id)
  const next = (previous ?? Promise.resolve()).catch(() => false).then(async () => {
    const original = byId(id)
    if (!original) return false
    const fs = window.konai.fs
    const path: string | null = as || !original.path ? await window.konai.app.showSaveDialog({
      defaultPath: original.path || original.name, filters: [{ name: 'Markdown', extensions: ['md'] }],
    }) : original.path
    if (!path) return false
    const doc = byId(id)
    if (!doc) return false
    const owner = byPath(path)
    if (owner && owner.id !== id) throw new Error('目标文件已在另一标签页打开，请选择其他文件')
    const expected = doc.path && samePath(path, doc.path) ? doc.savedText : undefined
    const { mtime } = await fs.saveFile(path, doc.text, expected, as ? doc.path : undefined)
    const current = byId(id)
    if (!current) return true
    const dirty = current.version !== doc.version && current.text !== doc.text
    patch(id, { path, name: path.split(/[\\/]/).pop() || path, savedText: doc.text, dirty, mtime })
    if (!dirty) await discardDraft(doc)
    return true
  })
  saving.set(id, next)
  void next.finally(() => { if (saving.get(id) === next) saving.delete(id) }).catch(() => {})
  return next
}

export async function waitForSave(id: string) {
  const pending = saving.get(id)
  if (pending) await pending
}

export async function discardDraft(d: DocState) {
  await window.konai.fs.clearDraft(d.id)
  if (d.legacyDraftKey) await window.konai.fs.clearDraft(d.legacyDraftKey)
}

export async function persistDraft(d: DocState) {
  const { path, name, lineEnding, savedText, mtime } = d
  await window.konai.fs.saveDraft(d.id, d.text, { path, name, lineEnding, savedText, mtime })
}

export async function recoverDrafts(): Promise<number> {
  const drafts = await window.konai.fs.listRecoveryDrafts()
  let count = 0
  for (const entry of drafts) {
    const text = await window.konai.fs.readDraft(entry.key)
    if (typeof text !== 'string') continue
    const legacy = typeof entry.savedText !== 'string'
    const doc = untitledDoc()
    // Legacy drafts have no trusted disk snapshot. Restore a separate copy.
    if (!legacy && byId(entry.key)) continue
    if (!legacy) doc.id = entry.key
    else doc.legacyDraftKey = entry.key
    doc.path = !legacy && entry.path && !byPath(entry.path) ? entry.path : ''
    doc.name = entry.name || entry.path?.split(/[\\/]/).pop() || doc.name
    doc.text = text
    doc.savedText = legacy ? '' : entry.savedText
    doc.lineEnding = entry.lineEnding === 'CRLF' ? 'CRLF' : 'LF'
    doc.mtime = entry.mtime || 0
    doc.dirty = true
    add(doc)
    if (legacy) {
      // The original recovery file is kept until the replacement is durable.
      await persistDraft(doc)
      await window.konai.fs.clearDraft(entry.key)
      patch(doc.id, { legacyDraftKey: undefined })
    }
    count++
  }
  return count
}

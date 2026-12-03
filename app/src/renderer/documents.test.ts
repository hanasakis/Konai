import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { useStore, untitledDoc } from './store'
import { openDocument, saveDocument, editDocument, persistDraft, recoverDrafts } from './documents'
import { readFileSnapshot, writeFileAtomic, readDraft, clearDraft, listDrafts, saveDraft } from '../main/fs'
import { storePastedImage } from '../main/pastedImages'

const disk = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({ app: { getPath: () => disk.dir }, shell: {} }))

const api = {
  fs: { openFile: readFileSnapshot, saveFile: vi.fn(async (path: string, text: string, before?: string) =>
    ({ mtime: writeFileAtomic(path, text, before) })), readDraft, saveDraft, clearDraft, listRecoveryDrafts: listDrafts },
  app: { showSaveDialog: vi.fn<() => Promise<string | null>>() },
}
beforeEach(() => {
  disk.dir = mkdtempSync(join(tmpdir(), 'konai-doc-test-'))
  vi.stubGlobal('window', { konai: api })
  useStore.getState().setTabs([untitledDoc()])
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  rmSync(disk.dir, { recursive: true, force: true })
})

it('keeps dirty text on repeated open and preserves external changes on disk', async () => {
  const file = join(disk.dir, 'settings.md')
  writeFileSync(file, 'original')
  await openDocument(file)
  const doc = useStore.getState().tabs[0]
  editDocument(doc.id, 'my change')
  writeFileSync(file, 'external change')
  await openDocument(file)
  await expect(saveDocument(doc.id)).rejects.toThrow('KONAI_FILE_CHANGED')
  expect(readFileSync(file, 'utf8')).toBe('external change')
  expect(useStore.getState().tabs).toMatchObject([{ id: doc.id, text: 'my change', dirty: true }])
})

it('serializes consecutive saves and keeps edits made during the first write dirty', async () => {
  const file = join(disk.dir, 'notes.md')
  writeFileSync(file, 'start')
  await openDocument(file)
  const { id } = useStore.getState().tabs[0]
  editDocument(id, 'first')
  const began = Promise.withResolvers<void>()
  const go = Promise.withResolvers<void>()
  api.fs.saveFile.mockImplementationOnce(async (path, text, before) => {
    began.resolve()
    await go.promise
    return { mtime: writeFileAtomic(path, text, before) }
  })
  const first = saveDocument(id)
  await began.promise
  editDocument(id, 'second')
  const second = saveDocument(id)
  go.resolve()
  await first
  await second
  expect(api.fs.saveFile.mock.calls.map(call => [call[1],call[2]])).toEqual([['first','start'],['second','first']])
  expect(readFileSync(file, 'utf8')).toBe('second')
  expect(useStore.getState().tabs[0].dirty).toBe(false)
})

it('recovers two untitled drafts independently, then Save As changes only the chosen tab', async () => {
  const a = untitledDoc(), b = untitledDoc()
  useStore.getState().setTabs([a,b])
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64')
  const imageNote = '乙\n\n![图片](' + await storePastedImage('', png, 'image/png') + ')\n\n'
  editDocument(a.id, '甲')
  editDocument(b.id, imageNote)
  for (const d of useStore.getState().tabs) await persistDraft(d)
  useStore.getState().setTabs([untitledDoc()])
  expect(await recoverDrafts()).toBe(2)
  const file = join(disk.dir, 'second.md')
  api.app.showSaveDialog.mockResolvedValueOnce(file)
  expect(await saveDocument(b.id)).toBe(true)
  expect(readFileSync(file, 'utf8')).toBe(imageNote)
  expect(useStore.getState().tabs.find(d => d.id === a.id)).toMatchObject({ path: '', text: '甲', dirty: true })
  expect(listDrafts().map(d => d.key)).toEqual([a.id])
})

it('imports a 1.x path-keyed recovery file as a separate document and recovers it only once', async () => {
  const file = join(disk.dir, 'real.md')
  writeFileSync(file, 'current disk file')
  saveDraft(file, 'older recovery copy')
  expect(await recoverDrafts()).toBe(1)
  const recovered = useStore.getState().tabs[0]
  expect(recovered).toMatchObject({ name: 'real.md', path: '', text: 'older recovery copy', dirty: true })
  expect(listDrafts().map(d => d.key)).toEqual([recovered.id])
  useStore.getState().setTabs([untitledDoc()])
  expect(await recoverDrafts()).toBe(1)
  expect(readFileSync(file, 'utf8')).toBe('current disk file')
})

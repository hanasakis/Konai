import { once } from 'node:events'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'
import { watchWorkspace } from './fs'

vi.mock('electron', () => ({ app: {}, shell: {} }))

it('keeps the other workspace active when a window closes its watcher', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'konai-watch-'))
  const dirs = ['first', 'second'].map(name => join(scratch, name))
  dirs.forEach(dir => mkdirSync(dir))
  const events: string[][] = [[], []]
  const watchers = dirs.map((dir, i) => watchWorkspace(dir, event => events[i].push(event.path)))
  try {
    await Promise.all(watchers.map(w => once(w, 'ready')))
    const doc = dirs.map(dir => join(dir, 'same-name.md'))
    doc.forEach(path => writeFileSync(path, 'start'))
    await vi.waitFor(() => expect(events).toEqual([[doc[0]], [doc[1]]]))
    await watchers[0].close()
    doc.forEach(path => writeFileSync(path, 'changed'))
    await vi.waitFor(() => expect(events).toEqual([[doc[0]], [doc[1], doc[1]]]))
  } finally {
    await Promise.all(watchers.map(w => w.close()))
    rmSync(scratch, { recursive: true, force: true })
  }
})

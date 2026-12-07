import { expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findFileNames } from './search'

it('finds nested filenames after unrelated entries, ignoring parent names, content and hidden files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'konai-name-search-'))
  try {
    const folder = join(root, '项目')
    await mkdir(folder)
    await Promise.all(Array.from({ length: 101 }, (_, i) => writeFile(join(folder, i + '.md'), '项目')))
    const file = join(folder, '项目记录.md')
    await writeFile(file, '')
    await writeFile(join(folder, '.项目隐藏.md'), '')
    await writeFile(join(folder, '项目图片.png'), '')
    const found = await findFileNames('项目', root, false, name => name.endsWith('.md'))
    expect(found.map(item => item.path)).toEqual([file])
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})

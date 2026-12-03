import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { storePastedImage, copyPastedImages } from './pastedImages'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+i+V8AAAAASUVORK5CYII=', 'base64')
let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'konai-paste-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

it('keeps untitled pictures portable and rejects a mismatched file type', async () => {
  expect(await storePastedImage('', png, 'image/png')).toBe('data:image/png;base64,' + png.toString('base64'))
  await expect(storePastedImage('', png, 'image/jpeg')).rejects.toThrow()
})

it('carries real links across Save As, leaves unrelated examples alone, and never replaces different bytes', async () => {
  const original = join(dir, '原 #100%', 'a.md'), next = join(dir, 'another folder', 'b.md')
  const url = await storePastedImage(original, png, 'image/png')
  const text = '![](' + url + ')\n\n`![](assets/konai-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.png)`'
  const copied = join(dir, 'another folder', url)
  await copyPastedImages(original, next, text)
  await copyPastedImages(original, next, text)
  expect(await readFile(copied)).toEqual(png)
  await writeFile(copied, 'different image')
  await expect(copyPastedImages(original, next, text)).rejects.toThrow('同名图片')
  expect(await readFile(copied, 'utf8')).toBe('different image')
})

import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import MarkdownIt, { type Token } from 'markdown-it'

const maxBytes = 20 * 1024 * 1024

// Match only links created by this app. Other local images remain user-managed.
const managedUrl = /^assets\/konai-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.(?:png|jpg|gif|webp)$/
const parser = new MarkdownIt()

function imageFormat(bytes: Buffer) {
  if (bytes.length > 24 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && bytes.toString('ascii', 12, 16) === 'IHDR') return ['image/png', 'png']
  if (bytes.length > 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return ['image/jpeg', 'jpg']
  if (bytes.length > 13 && ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))) return ['image/gif', 'gif']
  if (bytes.length > 16 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return ['image/webp', 'webp']
}

export async function storePastedImage(docPath: string, input: Uint8Array, type: string): Promise<string> {
  if (!(input instanceof Uint8Array) || !input.byteLength) throw new Error('剪贴板中的图片为空')
  if (input.byteLength > maxBytes) throw new Error('单张粘贴图片不能超过 20 MiB')
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  const format = imageFormat(bytes)
  if (!format || (type && type.toLowerCase() !== format[0])) throw new Error('无法识别图片；请使用 PNG、JPEG、GIF 或 WebP')
  if (!docPath) return 'data:' + format[0] + ';base64,' + bytes.toString('base64')
  if (!isAbsolute(docPath)) throw new Error('无效的文档路径')
  const dir = dirname(docPath)
  const url = 'assets/konai-' + randomUUID() + '.' + format[1]
  await mkdir(join(dir, 'assets'), { recursive: true })
  await writeFile(join(dir, url), bytes, { flag: 'wx' })
  return url
}

// Save As keeps the same Markdown, so undo and the saved text snapshot stay in sync.
export async function copyPastedImages(oldPath: string, newPath: string, markdown: string) {
  if (!oldPath || !markdown.includes('assets/konai-') || resolve(dirname(oldPath)) === resolve(dirname(newPath))) return
  const urls = new Set<string>()
  function visit(tokens: Token[]) {
    for (const token of tokens) {
      const url = token.type === 'image' && token.attrGet('src')
      if (typeof url === 'string' && managedUrl.test(url)) urls.add(url)
      if (token.children) visit(token.children)
    }
  }
  visit(parser.parse(markdown, {}))
  if (!urls.size) return
  await mkdir(join(dirname(newPath), 'assets'), { recursive: true })
  for (const url of urls) {
    const from = join(dirname(oldPath), url), to = join(dirname(newPath), url)
    try { await copyFile(from, to, constants.COPYFILE_EXCL) }
    catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      const [a, b] = await Promise.all([stat(from), stat(to)])
      if (!a.isFile() || !b.isFile() || a.size !== b.size || a.size > maxBytes ||
          !(await readFile(from)).equals(await readFile(to))) {
        throw new Error('目标文件夹中已有不同内容的同名图片：' + url)
      }
    }
  }
}

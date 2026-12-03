import MarkdownIt, { type MarkdownIt as Parser, type Token } from 'markdown-it'
import { escapeHtml, highlightCode, mathToHtml, renderMath, renderMermaid, sanitizeHtml } from './render'
import { themeCss } from './theme/theme'
import { stripInline, slugify } from './editor/kernel'

export interface ExportRenderOptions {
  docDir: string
  theme: string
  dark: boolean
  mathMode: 'svg' | 'latex'
  pageBreak?: boolean
}

export interface ExportResult {
  html: string
  body?: string
  bookmarks: Array<{ title: string; id: string; level: number }>
}

function installMath(md: Parser): void {
  md.block.ruler.before('fence', 'math_block', (state, start, end, silent) => {
    if (state.sCount[start] - state.blkIndent >= 4) return false
    const lineAt = (i: number) => state.src.slice(state.bMarks[i] + state.tShift[i], state.eMarks[i])
    const line = lineAt(start).trimEnd()
    const close = line.startsWith('$$') ? '$$' : line.startsWith('\\[') ? '\\]' : ''
    if (!close) return false
    let last = start
    let tex = line.slice(2)
    if (tex.endsWith(close)) tex = tex.slice(0, -2)
    else {
      if (tex.trim()) return false
      while (++last < end && lineAt(last).trimEnd() !== close) {
        if (!state.isEmpty(last) && state.sCount[last] < state.blkIndent) return false
      }
      if (last >= end) return false
      tex = state.getLines(start + 1, last, state.blkIndent, false)
    }
    if (!silent) {
      const token = state.push('math_block', '', 0)
      token.content = tex.trim()
      token.map = [start, last + 1]
      state.line = last + 1
    }
    return true
  }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] })

  md.inline.ruler.before('escape', 'math_inline', (state, silent) => {
    const { src, pos, posMax } = state
    const open = src.startsWith('\\(', pos) ? '\\(' : src[pos] === '$' ? '$' : ''
    if (!open || !src[pos + open.length] || /\s/.test(src[pos + open.length])) return false
    const close = open === '$' ? '$' : '\\)'
    let i = pos + open.length
    while (i < posMax && src[i] !== '\n') {
      if (src.startsWith(close, i)) {
        if (i === pos + open.length || /\s/.test(src[i - 1]) || (open === '$' && /\d/.test(src[i + 1] || ''))) return false
        if (!silent) state.push('math_inline', '', 0).content = src.slice(pos + open.length, i)
        state.pos = i + close.length
        return true
      }
      if (src[i] === '\\') i++
      i++
    }
    return false
  })
}

function installFootnotes(md: Parser, notes: Map<string, { index: number; text: string }>): void {
  md.block.ruler.before('reference', 'footnote_def', (state, line, end, silent) => {
    const first = state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line])
    const match = /^\[\^([^\]]+)\]:[ \t]*(.*)/.exec(first)
    if (!match || state.sCount[line] - state.blkIndent >= 4) return false
    if (silent) return true
    const id = match[1].toLowerCase()
    let last = line + 1
    while (last < end && !state.isEmpty(last) && state.sCount[last] >= state.blkIndent + 4) last++
    const continuation = state.getLines(line + 1, last, state.blkIndent + 4, false)
    notes.set(id, { index: notes.get(id)?.index ?? notes.size + 1, text: [match[2], continuation].filter(Boolean).join('\n') })
    state.line = last
    return true
  }, { alt: ['paragraph', 'reference'] })
  md.inline.ruler.before('link', 'footnote_ref', (state, silent) => {
    if (!state.src.startsWith('[^', state.pos)) return false
    const match = /^\[\^([^\]\n]+)\]/.exec(state.src.slice(state.pos, state.posMax))
    const note = match && notes.get(match[1].toLowerCase())
    if (!match || !note) return false
    if (!silent) state.push('footnote_ref', '', 0).content = String(note.index)
    state.pos += match[0].length
    return true
  })
  md.renderer.rules.footnote_ref = (tokens, idx) => '<sup class="konai-fn-ref">[' + tokens[idx].content + ']</sup>'
}

// A saved HTML file and Chromium's temporary print document both need ordinary URLs.
export function exportImageUrl(src: string, dir: string): string {
  if (!src || /^(?:data:image\/|https?:|file:)/i.test(src)) return src
  const path = src.replace(/\\/g, '/')
  if (/^[a-z]:\//i.test(path)) return new URL('file:///' + path).href
  if (path.startsWith('//')) return new URL('file:' + path).href
  if (/^[a-z][a-z\d+.-]*:/i.test(path)) return ''
  if (!dir) return path
  const base = dir.replace(/\\/g, '/').replace(/\/?$/, '/')
  const encoded = base.split('/').map((part, i) => i === 0 && /^[a-z]:$/i.test(part) ? part : encodeURIComponent(part)).join('/')
  const url = 'file:' + (base.startsWith('//') ? '' : base.startsWith('/') ? '//' : '///') + encoded
  return new URL(path, url).href
}

const diagramLanguages = new Set(['mermaid', 'flow', 'sequence', 'zenuml', 'gantt', 'graph', 'diagrams'])

export async function renderExportBody(text: string, opts: ExportRenderOptions) {
  const md = new MarkdownIt({ html: true, linkify: true })
  const notes = new Map<string, { index: number; text: string }>()
  const bookmarks: ExportResult['bookmarks'] = []
  const ids = new Set<string>()
  installMath(md)
  installFootnotes(md, notes)
  md.renderer.rules.heading_open = (tokens, i, options, _env, self) => {
    const token = tokens[i]
    const title = stripInline(tokens[i + 1]?.content || '')
    const baseId = slugify(title) || 'section'
    let id = baseId
    for (let n = 1; ids.has(id); n++) id = baseId + '-' + n
    ids.add(id)
    token.attrSet('id', id)
    const level = Number(token.tag.slice(1))
    if (level <= 3) {
      token.attrSet('data-konai-bm', '1')
      bookmarks.push({ title, id, level })
    }
    return self.renderToken(tokens, i, options)
  }
  const imageRule = md.renderer.rules.image!
  md.renderer.rules.image = (tokens, i, options, env, self) => {
    const token = tokens[i]
    token.attrSet('src', exportImageUrl(String(token.attrGet('src') || ''), opts.docDir))
    return imageRule(tokens, i, options, env, self)
  }
  md.renderer.rules.html_inline = md.renderer.rules.html_block = (tokens, i) => sanitizeHtml(tokens[i].content)
  const linkRule = md.renderer.rules.link_open
  md.renderer.rules.link_open = (tokens, i, options, env, self) => {
    if (/^https?:/i.test(String(tokens[i].attrGet('href') || ''))) {
      tokens[i].attrSet('target', '_blank')
      tokens[i].attrSet('rel', 'noopener noreferrer')
    }
    return linkRule ? linkRule(tokens, i, options, env, self) : self.renderToken(tokens, i, options)
  }
  const rendered = new Map<Token, string>()
  md.renderer.rules.math_inline = md.renderer.rules.math_block = (tokens, i) => rendered.get(tokens[i]) || ''
  md.renderer.rules.fence = (tokens, i) => rendered.get(tokens[i]) ??
    highlightCode(tokens[i].content.replace(/\n$/, ''), tokens[i].info.trim().split(/\s+/)[0]) + '\n'

  // Rendering math and diagrams is async. Store their output on the exact token
  // before running the synchronous renderer; no sentinel can collide with user text.
  const env = {}
  const tokens = md.parse(text, env)
  let diagramId = 0
  async function prepare(items: Token[]): Promise<void> {
    for (const token of items) {
      if (token.children) await prepare(token.children)
      if (token.type === 'math_inline' || token.type === 'math_block') {
        const display = token.type === 'math_block'
        const tag = display ? 'div' : 'span'
        let html = mathToHtml(token.content, display)
        if (opts.mathMode === 'svg') {
          try {
            const el = await renderMath(token.content, display)
            if (el.querySelector('svg')) html = el.outerHTML
          } catch { /* Keep readable TeX if a font or extension fails to load. */ }
        }
        rendered.set(token, '<' + tag + ' class="konai-math ' + (display ? 'konai-math-block' : 'konai-math-inline') + '">' + html + '</' + tag + '>')
      } else if (token.type === 'fence' && diagramLanguages.has(token.info.trim().toLowerCase())) {
        const el = await renderMermaid(token.content, 'export' + diagramId++, opts.dark ? 'dark' : 'default')
        rendered.set(token, el.outerHTML + '\n')
      }
    }
  }
  await prepare(tokens)
  let body = md.renderer.render(tokens, md.options, env)
    .replace(/<li>\s*\[([ xX])\]\s*/g, (_, c) => '<li class="konai-task-li"><input type="checkbox" disabled' + (c.toLowerCase() === 'x' ? ' checked' : '') + '> ')
    .replace(/<blockquote>\s*<p>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/gi, (_, kind) =>
      '<blockquote class="konai-alert konai-alert-' + kind.toLowerCase() + '"><p class="konai-alert-label">' + kind.toUpperCase() + '</p><p>')
  if (notes.size) {
    const list = Array.from(notes, ([id, note]) => '<li id="fn:' + escapeHtml(id) + '">' + escapeHtml(note.text) + '</li>').join('')
    body += '<section class="konai-footnotes"><hr><ol>' + list + '</ol></section>'
  }
  return { body, bookmarks }
}

export function buildHtmlDocument(body: string, css: string, title: string, pageBreak: boolean, theme = '', dark = false): string {
  const printCss = pageBreak ? '@media print { .konai-doc h1 { break-before:page } .konai-doc h1:first-child { break-before:auto } }' : ''
  const policy = "default-src 'none'; img-src data: file: https: http:; style-src 'unsafe-inline'; font-src data: file:; base-uri 'none'; form-action 'none'"
  return '<!doctype html><html data-konai-theme="' + escapeHtml(theme) + '" data-konai-mode="' + (dark ? 'dark' : 'light') + '"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + escapeHtml(title) + '</title><style>' + css.replace(/<\/style/gi, '<\\/style') + '\n' + printCss + '\n.konai-doc{max-width:var(--konai-content-width);margin:0 auto;padding:24px 32px 60px}</style></head><body><main class="konai-doc">' + body + '</main></body></html>'
}

export function exportCss(theme: string): string {
  const userCss = typeof document !== 'undefined' && document.documentElement.dataset.konaiTheme === theme
    ? document.getElementById('konai-user-css')?.textContent || '' : ''
  return themeCss(theme) + '\n' + userCss
}

export async function buildExportHtml(text: string, opts: ExportRenderOptions & { title: string; styled: boolean }): Promise<ExportResult> {
  const { body, bookmarks } = await renderExportBody(text, opts)
  return { body, bookmarks, html: buildHtmlDocument(body, opts.styled ? exportCss(opts.theme) : '', opts.title, !!opts.pageBreak, opts.theme, opts.dark) }
}

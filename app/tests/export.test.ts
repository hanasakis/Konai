import { describe, expect, it, vi } from 'vitest'
import { buildExportHtml, exportImageUrl, renderExportBody } from '../src/renderer/export'

const opts = { theme: 'night', dark: true, mathMode: 'latex' as const, docDir: 'C:\\我的笔记\\#1' }

describe('Markdown export', () => {
  it('keeps code, prices and escaped dollars intact alongside inline and display equations', async () => {
    const tick = String.fromCharCode(96)
    const markdown = ['Inline $x^2$ and \\(a+b\\); costs $10 or $20. Escape \\$5.',
      '', '$$', 'f(x)', '$$', '', tick + '$code$' + tick,
      '', '~~~text', '$$not an equation$$', '[^sample]: code only', '~~~'].join('\n')
    const { body } = await renderExportBody(markdown, opts)
    expect(body.match(/class="konai-math konai-math-inline"/g)).toHaveLength(2)
    expect(body.match(/class="konai-math konai-math-block"/g)).toHaveLength(1)
    expect(body).toContain('costs $10 or $20. Escape $5.')
    expect(body).toContain('<code>$code$</code>')
    expect(body).toContain('$$not an equation$$')
    expect(body).not.toContain('konai-footnotes')
  })

  it('writes document-relative images as browser-readable URLs, even when the output folder differs', async () => {
    const { body } = await renderExportBody('![图](<图片/示意 图.png>)', opts)
    expect(body).toContain('src="file:///C:/%E6%88%91%E7%9A%84%E7%AC%94%E8%AE%B0/%231/%E5%9B%BE%E7%89%87/%E7%A4%BA%E6%84%8F%20%E5%9B%BE.png"')
    expect(exportImageUrl('../figure.png', '/notes/a')).toBe('file:///notes/figure.png')
    expect(exportImageUrl('https://example.org/a.png', opts.docDir)).toBe('https://example.org/a.png')
  })

  it('keeps bookmarks tied to actual headings, removes scripts and includes the active theme override', async () => {
    vi.stubGlobal('document', { documentElement: { dataset: { konaiTheme: 'night' } }, getElementById: () => ({ textContent: '.konai-doc{line-height:2.25}' }) })
    try {
      const r = await buildExportHtml('# One\n\n~~~md\n# Fake\n~~~\n\n# One\n\nText[^1]\n\n[^1]: Note\n\n<script>bad()</script>',
        { ...opts, styled: true, title: 'A & B' })
      expect(r.bookmarks.map(b => b.id)).toEqual(['one', 'one-1'])
      expect(r.body).toContain('<sup class="konai-fn-ref">[1]</sup>')
      expect(r.html).toContain('data-konai-theme="night" data-konai-mode="dark"')
      expect(r.html).toContain('.konai-doc{line-height:2.25}')
      expect(r.html).not.toContain('bad()')
      expect(r.html).toContain('A &amp; B')
    } finally { vi.unstubAllGlobals() }
  })
})

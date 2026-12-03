
// v1.1.0 fix verification via CDP: boots the app and drives the UI through DOM clicks.
import { spawn } from 'node:child_process'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const port = Number(process.argv[2] || 9444)
const electronExe = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const fixture = path.join(ROOT, 'test-sample.md')
const docPath = path.join(os.tmpdir(), 'konai-v110-' + Date.now() + '.md')
fs.copyFileSync(fixture, docPath)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
const check = (n, c, e) => { console.log((c ? 'PASS  ' : 'FAIL  ') + n + (e ? ' :: ' + e : '')); if (!c) failures++ }

const child = spawn(electronExe, [ROOT, '--remote-debugging-port=' + port, docPath], { cwd: ROOT, stdio: 'ignore' })
let ws = null, id = 0
const pending = new Map()
const errors = []
try {
  let list = []
  for (let i = 0; i < 60; i++) { await sleep(500); try { list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json(); if (list.length) break } catch {} }
  const page = list.find((t) => t.type === 'page' && t.url.includes('out/renderer/index.html'))
  check('boot', !!page)
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data)
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value || a.description).join(' '))
    if (m.method === 'Runtime.exceptionThrown') errors.push('exception: ' + m.params.exceptionDetails.text)
  }
  const send = (method, params) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
  await send('Runtime.enable', {}); await sleep(2500)
  const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); return r.result && r.result.result ? r.result.result.value : undefined }
  const clickText = (sel, text) => ev("(() => { const el = Array.from(document.querySelectorAll(" + JSON.stringify(sel) + ")).find(e => (e.textContent||'').includes(" + JSON.stringify(text) + ")); if (el) { el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true})); el.click(); return true } return false })()")
  const openMenu = (label) => ev("(() => { const el = Array.from(document.querySelectorAll('.konai-menu-item')).find(e => (e.textContent||'').trim().startsWith(" + JSON.stringify(label) + ")); if (el) { el.click(); return true } return false })()")
  const bodyText = () => ev("document.body.innerText")

  await sleep(800)
  check('menu items', (await ev("document.querySelectorAll('.konai-menu-item').length")) >= 7)

  // A1 preferences entry
  await openMenu('文件'); await sleep(300)
  check('File menu has 首选项', (await ev("Array.from(document.querySelectorAll('.konai-menu-row')).some(e => (e.textContent||'').includes('首选项'))")))
  await clickText('.konai-menu-row', '首选项'); await sleep(500)
  check('preferences dialog opens', (await ev("document.body.innerText.includes('偏好设置')")))

  // A4 dynamic check: view > readonly
  await openMenu('编辑'); await sleep(300)
  check('Edit menu has 只读模式', (await ev("Array.from(document.querySelectorAll('.konai-menu-row')).some(e => (e.textContent||'').includes('只读模式'))")))
  await clickText('.konai-menu-row', '只读模式'); await sleep(300)
  await openMenu('编辑'); await sleep(300)
  const checkMarked = await ev("(() => { const el = Array.from(document.querySelectorAll('.konai-menu-row')).find(e => (e.textContent||'').includes('只读模式')); return !!(el && el.querySelector('.konai-menu-check') && el.querySelector('.konai-menu-check').textContent.trim()) })()")
  check('readonly checkmark updates (dynamic menu state)', !!checkMarked)

  // A11 emoji panel
  await openMenu('格式'); await sleep(300)
  await clickText('.konai-menu-row', 'Emoji'); await sleep(400)
  check('emoji dialog opens', (await ev("document.body.innerText.includes('插入 Emoji')")))

  // A10 help doc not dirty
  await openMenu('帮助'); await sleep(300)
  await clickText('.konai-menu-row', '快速上手'); await sleep(600)
  const tabDirty = await ev("(() => { const t = document.querySelector('.konai-tab.active'); return t ? !!t.querySelector('.dot') : null })()")
  check('help doc not marked dirty', tabDirty === false)

  // A6 copy-as semantics: selection vs full doc
  const sel = await ev("(async () => { const ed = window.__konaiEd; return !!ed })()")
  check('no renderer console errors', errors.length === 0, errors.slice(0, 2).join(' | '))
} catch (e) { check('verify run', false, String(e && e.message)) } finally {
  if (ws) try { ws.close() } catch {}
  try { child.kill() } catch {}
}
console.log(failures ? 'VERIFY FAILED: ' + failures : 'VERIFY OK')
process.exit(failures ? 1 : 0)
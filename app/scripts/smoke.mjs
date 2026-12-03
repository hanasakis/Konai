
// Konai automated smoke test (CDP). Boots the app, checks chrome + editor,
// opens a document, saves, and fails on any renderer console error.
import { spawn } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const port = Number(process.argv[2] || 9333)
const fixture = process.argv[3] || path.join(ROOT, 'test-sample.md')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'konai-preview-smoke-'))
const profile = path.join(temp, 'profile')
const docPath = path.join(temp, '写作样例.md')
const second = path.join(temp, '第二份文档.text')
fs.copyFileSync(fixture, docPath)
fs.writeFileSync(second, '第二份原文')
const packaged = process.env.KONAI_SMOKE_EXE
const electronExe = packaged || path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const env = {...process.env}
delete env.ELECTRON_RUN_AS_NODE

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function start(files = [docPath], primary = true) {
  return spawn(electronExe, [...(packaged ? [] : [ROOT]), '--user-data-dir=' + profile, ...(primary ? ['--remote-debugging-port=' + port] : []), ...files], { cwd: ROOT, stdio: 'ignore', windowsHide: true, env })
}

async function targets() {
  const res = await fetch('http://127.0.0.1:' + port + '/json/list')
  return res.json()
}

let failures = 0
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (extra ? ' :: ' + extra : ''))
  if (!cond) failures++
}

const child = start()
let ws = null
let id = 0
const pending = new Map()
const consoleErrors = []

try {
  let list = []
  for (let i = 0; i < 60; i++) {
    await sleep(500)
    try { list = await targets(); if (list.length) break } catch { /* retry */ }
  }
  const page = list.find((t) => t.type === 'page' && t.url.includes('out/renderer/index.html'))
  check('renderer target found', !!page, page ? page.url : 'none')
  if (!page) throw new Error('no renderer target')

  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data)
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
    if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error')) {
      consoleErrors.push((m.params.args || []).map((a) => a.value || a.description).join(' '))
    }
    if (m.method === 'Runtime.exceptionThrown') {
      consoleErrors.push('exception: ' + (m.params.exceptionDetails && m.params.exceptionDetails.text))
    }
  }
  const send = (method, params) => new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })) })
  await send('Runtime.enable', {})
  await send('Page.enable', {})

  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.result && r.result.exceptionDetails) return { error: r.result.exceptionDetails.text }
    return r.result && r.result.result ? r.result.result.value : undefined
  }

  // let the editor settle
  await sleep(2500)

  const menuCount = await evalJs("document.querySelectorAll('.konai-menu-item').length")
  check('menu bar items >= 7', menuCount >= 7, 'count=' + menuCount)

  const hasEditor = await evalJs("!!document.querySelector('.konai-editor-host .cm-content')")
  check('editor content present', !!hasEditor)

  const menuLabels = await evalJs("Array.from(document.querySelectorAll('.konai-menu-item')).map(e=>e.textContent).join('|')")
  check('menu labels include 文件/编辑/段落/格式/视图/主题/帮助', ['文件','编辑','段落','格式','视图','主题','帮助'].every((s) => String(menuLabels).includes(s)), String(menuLabels))

  check('launch opens the supplied document', await evalJs("document.querySelector('.konai-tab.active .name')?.textContent") === path.basename(docPath))
  check('test uses isolated profile', path.resolve(await evalJs("window.konai.app.userDataPath()")).toLowerCase() === profile.toLowerCase())

  await sleep(1200)
  const bodyText = await evalJs("(document.querySelector('.konai-editor-host .cm-content')||{}).textContent || ''")
  const expected = fs.readFileSync(fixture,'utf8').split(/\r?\n/)[0].replace(/^#+\s*/, '')
  check('editor renders document content', String(bodyText).includes(expected), String(bodyText).slice(0, 40))

  const until = async (fn) => { for (let n = 0; n < (packaged ? 200 : 80); n++) { if (await fn()) return true; await sleep(120) } return false }
  const active = () => evalJs("document.querySelector('.konai-tab.active .name')?.textContent")
  start([second], false)
  check('running process opens .text in a second tab', await until(async () => (await active()) === path.basename(second)))
  await evalJs("document.querySelector('.cm-content').focus()")
  await send('Input.insertText', {text: '本次增补'})
  check('input marks active document unsaved', await until(() => evalJs("!!document.querySelector('.konai-tab.active .dot')")))
  start([docPath], false)
  check('reopen switches to first tab', await until(async () => (await active()) === path.basename(docPath)))
  start([second], false)
  check('reopen restores pending edits without duplicate tab', await until(async () => (await active()) === path.basename(second) && await evalJs("document.querySelector('.cm-content').textContent.includes('本次增补') && [...document.querySelectorAll('.konai-tab .name')].filter(t=>t.textContent==='第二份文档.text').length===1")))
  for (const type of ['rawKeyDown','keyUp']) await send('Input.dispatchKeyEvent', {type, key:'s', code:'KeyS', modifiers:2, windowsVirtualKeyCode:83})
  check('Ctrl+S writes the actual active file', await until(() => fs.readFileSync(second,'utf8').includes('本次增补')))
  check('first file was untouched', fs.readFileSync(docPath).equals(fs.readFileSync(fixture)))
  if (process.env.KONAI_SMOKE_SCREENSHOT) {
    start([docPath], false)
    await until(async () => (await active()) === path.basename(docPath))
    await sleep(700)
    const shot = await send('Page.captureScreenshot', {format:'png'})
    fs.writeFileSync(process.env.KONAI_SMOKE_SCREENSHOT, Buffer.from(shot.result.data, 'base64'))
  }

  await evalJs("var __m=document.querySelectorAll('.konai-menu-item'); if(__m[0]) __m[0].click(); 'ok'")
  await sleep(400)
  const menuHtml = await evalJs("document.body.innerHTML")
  check('preferences entry present in File menu', String(menuHtml).includes('首选项'))
  await evalJs("var __m=document.querySelectorAll('.konai-menu-item'); if(__m[0]) __m[0].click(); 'ok'")

  check('no renderer console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '))
  // A portable process is started by a separate extraction stub. Ask the
  // actual editor to exit, so both unpacked and portable runs release it.
  await evalJs("setTimeout(() => window.konai.app.windowAction('close'), 100); true")
  check('clean window can close normally', await until(async () => { try { return !(await targets()).some(t=>t.id===page.id) } catch { return true } }))
} catch (e) {
  check('smoke run completed', false, String(e && e.message))
} finally {
  if (ws) try { ws.close() } catch { /* ignore */ }
  try { child.kill() } catch { /* ignore */ }
}

console.log(failures ? ('SMOKE FAILED: ' + failures) : 'SMOKE OK')
process.exit(failures ? 1 : 0)

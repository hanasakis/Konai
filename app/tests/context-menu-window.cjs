// Run with electron tests/context-menu-window.cjs after building the app.
// KONAI_TEST_ASAR optionally targets the app.asar from a packaged release.
const { app, BrowserWindow } = require('electron')
const { mkdtempSync, writeFileSync, readFileSync, mkdirSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const temp = mkdtempSync(path.join(tmpdir(), 'konai-menu-test-'))
const profile = path.join(temp, 'profile')
mkdirSync(profile)
app.commandLine.appendSwitch('user-data-dir', profile)
app.setPath('userData', profile)
const fixture = path.join(temp, 'menu.md')
writeFileSync(fixture, Array(60).fill('菜单定位测试。'.repeat(14)).join('\n\n'))
process.argv.push(fixture)
require(path.join(process.env.KONAI_TEST_ASAR || path.join(__dirname, '..'), 'out/main/index.js'))

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function wait(fn, why) {
  for (let i = 0; i < 120; i++) {
    const result = await fn()
    if (result) return result
    await delay(35)
  }
  throw Error(why)
}
const root = '.konai-ctx'
const sub = '.konai-ctx-sub'
function row(menu, name) {
  return `[...document.querySelectorAll('${menu} .konai-ctx-row')].find(e => e.querySelector('.konai-ctx-label')?.textContent === ${JSON.stringify(name)})`
}

app.whenReady().then(async () => {
  const win = await wait(() => BrowserWindow.getAllWindows()[0], 'no app window')
  const c = win.webContents
  const js = expr => c.executeJavaScript(expr)
  const dev = c.debugger
  dev.attach('1.3')
  const send = (method, args) => dev.sendCommand(method, args)
  const move = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  const click = async (x, y, button) => {
    for (const type of ['mousePressed', 'mouseReleased'])
      await send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 })
  }
  const key = async (key, code, modifiers, keyCode) => {
    for (const type of ['rawKeyDown', 'keyUp'])
      await send('Input.dispatchKeyEvent', { type, key, code, modifiers, windowsVirtualKeyCode: keyCode })
  }
  const rect = expr => js(`(${expr})?.getBoundingClientRect().toJSON()`)
  const menu = sel => `document.querySelector('${sel}')`
  const frame = () => js('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))')
  const check = (ok, why) => { if (!ok) failures.push(why) }
  const failures = []
  const layout = async (width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await frame()
  }
  await wait(async () => (await js("document.querySelector('.konai-tab.active .name')?.textContent")) === 'menu.md', 'fixture not open')
  const open = async (x, y) => {
    await js("document.querySelector('.cm-content').focus()")
    await key('a', 'KeyA', 2, 65)
    await click(x, y, 'right')
    await wait(() => rect(row(root, '插入')), 'selection menu missing')
    await frame()
  }
  const hover = async (name, childName, { goLeft = false, scroll = false } = {}) => {
    const target = row(root, name)
    if (scroll) {
      const host = await rect(menu(root))
      const x = host.left + 35, y = Math.min(host.bottom - 20, 430)
      await move(x, y)
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaY: 540, deltaX: 0 })
      await frame()
    }
    const r = await rect(target)
    const host = await rect(menu(root))
    const {w, h} = await js('({w:innerWidth,h:innerHeight})')
    const y = (r.top + r.bottom) / 2, center = (r.left + r.right) / 2
    if (y < 0 || y >= h) { check(false, name + ': parent unreachable'); return }
    await move(center, y)
    await wait(() => rect(row(sub, childName)), 'no ' + childName + ' submenu')
    await frame()
    const s = await rect(menu(sub))
    const first = await rect(`document.querySelector('${sub} .konai-ctx-row')`)
    console.log(`${w}x${h} ${name}: row=${r.top}..${r.bottom}, submenu=${s.top}..${s.bottom}, first=${first.top}, x=${s.left}`)
    if (r.top + s.height <= h - 10) check(Math.abs(first.top - r.top) < 10, name + ': first option is not at the trigger row')
    check(s.top <= y && s.bottom >= y, name + ': straight horizontal move misses submenu')
    check(s.bottom <= h && s.top >= 0 && s.left >= 0 && s.right <= w, name + ': submenu clipped')
    check(goLeft ? s.right <= host.left + 12 : s.left >= host.right - 12, name + ': wrong opening side')
    const x = goLeft ? s.right - 15 : s.left + 15
    for (let i = 1; i <= 6; i++) await move(center + (x-center)*i/6, y)
    const hit = await js(`document.elementFromPoint(${x}, ${y})?.closest('${sub}') ? 'submenu' : document.elementFromPoint(${x}, ${y})?.outerHTML.slice(0,180)`)
    check(hit === 'submenu', name + ': pointer cannot enter submenu; hit ' + hit + ', final row/panel: ' + JSON.stringify([await rect(target),await rect(menu(sub))]))
  }
  try {
    await layout(1150, 1150)
    await open(395, 142)
    for (const [name, child] of [['粘贴为…','Markdown'],['一级标题','标题 1'],['插入','表格']])
      await hover(name, child)
    if (process.env.KONAI_MENU_SCREENSHOT) writeFileSync(process.env.KONAI_MENU_SCREENSHOT, Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data, 'base64'))
    await key('Escape','Escape',0,27)
    await layout(1150, 810)
    await open(395, 650)
    await hover('插入','表格')
    await key('Escape','Escape',0,27)
    await layout(805, 480)
    await open(695, 352)
    const shortHost = await rect(menu(root))
    check(shortHost.top >= 0 && shortHost.bottom <= 480, 'short window: root clipped')
    await hover('插入','表格', {goLeft:true, scroll:true})
    const last = await rect(row(sub,'目录 [toc]'))
    if (last && last.bottom <= 480) {
      await click((last.left+last.right)/2,(last.top+last.bottom)/2,'left')
      await wait(() => js("!document.querySelector('.konai-ctx')"), 'command did not close menu')
      await key('s','KeyS',2,83)
      await wait(() => readFileSync(fixture,'utf8').toLowerCase().includes('[toc]'), 'submenu command did not reach saved Markdown')
    } else check(false, 'short window: final insert command cannot be clicked')
    assert.deepEqual(failures, [])
    console.log('PASS: 3 row anchors, direct pointer entry, short right-edge window, click and save')
  } finally { dev.detach() }
}).then(() => app.exit(0)).catch(e => { console.error(e); app.exit(1) })

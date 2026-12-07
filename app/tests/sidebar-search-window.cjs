// Run with Electron after building. Set KONAI_TEST_ASAR to test the packaged app.
const { app, BrowserWindow, dialog } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'konai-sidebar-'))
const profile = path.join(tmp, 'profile'), folder = path.join(tmp, 'notes')
fs.mkdirSync(path.join(profile, 'conf'), { recursive: true })
fs.writeFileSync(path.join(profile, 'conf/conf.user.json'), JSON.stringify({ sidebarVisible: true, sidebarTab: 'file', autoSaveTimer: 0 }))
fs.mkdirSync(folder)
for (let i = 0; i < 60; i++) fs.writeFileSync(path.join(folder, 'file-' + i + '.md'), '# Note ' + i)
fs.mkdirSync(path.join(folder, 'subfolder'))
fs.writeFileSync(path.join(folder, 'subfolder', '海边随记.md'), '# A short note')
const note = path.join(folder, '沿海旅行手记.md')
const intro = [
  ['沿海旅行手记', '坐早班车来到海边，沿着防波堤走到灯塔。把今天走过的路和沿途的发现记在这里。'],
  ['从小站出发', '从车站出来，街角的面包店刚刚开门。顺着坡道往下，已经能听见海浪的声音。'],
  ['午后的港湾', '退潮时可以沿着旧码头走一圈。从石阶回到岸上，去找地图上标记的那片松林。'],
  ['回程路线', '回程走山腰的小径，日落前去东侧的观景台。'],
]
const target = '灯塔旁的观景台'
const original = Array.from({ length: 60 }, (_, i) => {
  const [title, para] = intro[i] || [i === 48 ? target : '路标 ' + i, '沿途观察与路线记录。']
  return (i ? '## ' : '# ') + title + '\n\n' + para + '\n'
}).join('\n')
fs.writeFileSync(note, original)
app.commandLine.appendSwitch('user-data-dir', profile)
app.setPath('userData', profile)
process.argv.push(note)
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
require(path.join(process.env.KONAI_TEST_ASAR || path.join(__dirname, '..'), 'out/main/index.js'))
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(fn, label) {
  for (let i = 0; i < 100; i++) {
    const result = await fn()
    if (result) return result
    await pause(40)
  }
  throw new Error(label)
}

async function run() {
  const win = await until(() => BrowserWindow.getAllWindows()[0], 'window not created')
  const c = win.webContents
  c.setBackgroundThrottling(false)
  c.debugger.attach('1.3')
  const js = expr => c.executeJavaScript(expr)
  const wait = (expr, label) => until(() => js('!!(' + expr + ')'), label)
  const send = (method, args) => c.debugger.sendCommand(method, args)
  const q = sel => 'document.querySelector(' + JSON.stringify(sel) + ')'
  const input = q('.konai-sidebar input[type=search]')
  const visible = '!!(' + input + '?.getClientRects().length)'
  const wheel = async (sel, deltaY) => {
    const pt = await js('(()=>{const r=' + q(sel) + '.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()')
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pt })
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...pt, deltaX: 0, deltaY })
    await pause(180)
  }
  const escape = async () => {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    }
  }
  const changeTab = tab => js('[...document.querySelectorAll(".konai-sidebar-tab")].find(e=>e.textContent===' + JSON.stringify(tab) + ').click()')
  const reveal = async list => {
    await wheel(list, -120)
    await wait(visible + ' && document.activeElement===' + input, list + ' top wheel did not focus sidebar search')
  }

  await wait(q('.konai-tab.active') + '?.innerText.includes("沿海旅行手记.md")', 'initial note not opened')
  await wait(q('.konai-file-list .konai-btn'), 'open folder button missing')
  await js(q('.konai-file-list .konai-btn') + '.click()')
  await wait('document.querySelectorAll(".konai-file-row").length > 50', 'test folder not open')
  await wheel('.cm-scroller', -120)
  assert.equal(await js(visible), false, 'scrolling in editor opened sidebar search')

  for (const [tab, list] of [['文件', '.konai-file-list'], ['大纲', '.konai-outline-list']]) {
    await changeTab(tab)
    await wait(q(list) + '?.scrollHeight > ' + q(list) + '?.clientHeight', tab + ' fixture must overflow')
    await wheel(list, 540)
    const previous = await js(q(list) + '.scrollTop')
    assert.ok(previous > 160, tab + ' list did not scroll down')
    await wheel(list, -80)
    const current = await js(q(list) + '.scrollTop')
    assert.ok(current > 0 && current < previous, tab + ' list did not scroll up normally')
    assert.equal(await js(visible), false, tab + ' search opened mid-list')
    await js(q(list) + '.scrollTop=0')
    await reveal(list)
    await wheel(list, 120)
    await wait('!(' + visible + ')', tab + ' empty search did not hide when scrolled down')
    await js(q(list) + '.scrollTop=0')
    await reveal(list)
    await escape()
    await wait('!(' + visible + ') && !!' + q(list), tab + ' Escape did not restore list')
    console.log('PASS: top wheel search, mid-list scrolling, Escape in ' + tab)
  }
  await reveal('.konai-outline-list')
  await send('Input.insertText', { text: '灯塔' })
  await wait('document.querySelectorAll(".konai-outline-item").length===1 && ' + q('.konai-outline-item') + '.textContent===' + JSON.stringify(target), 'outline search did not filter to a single heading')
  if (process.env.KONAI_SIDEBAR_SCREENSHOT) {
    fs.writeFileSync(process.env.KONAI_SIDEBAR_SCREENSHOT, (await c.capturePage()).toPNG())
  }
  await wheel('.konai-outline-list', 120)
  assert.equal(await js(input + '?.value'), '灯塔', 'scroll erased a nonempty query')
  await js(q('.konai-outline-item') + '.click()')
  await wait(q('.konai-statusbar') + '.innerText.includes("第 193 行")', 'selected result did not move caret to Heading 48')
  await changeTab('文件')
  await wait('!(' + visible + ') && !!' + q('.konai-file-list'), 'switching tabs should close search')
  await js(q('.konai-file-list') + '.scrollTop=0')
  await reveal('.konai-file-list')
  await send('Input.insertText', { text: '海边' })
  const result = '[...document.querySelectorAll(".konai-sidebar button,.konai-sidebar [role=button]")].find(e=>e.textContent.includes("海边随记.md"))'
  await wait(result, 'did not find a Markdown file in a collapsed subfolder')
  await js(result + '.click()')
  await wait(q('.konai-tab.active') + '.textContent.includes("海边随记.md")', 'file search selection did not open note')
  console.log('PASS: nonempty query survives scrolling, outline result selects the real line, file search opens a nested note')
  assert.equal(fs.readFileSync(note, 'utf8'), original)
}
app.whenReady().then(run).then(() => app.exit(0), err => { console.error(err); app.exit(1) })

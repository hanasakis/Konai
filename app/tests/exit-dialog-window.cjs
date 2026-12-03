// Run with electron tests/exit-dialog-window.cjs; KONAI_TEST_ASAR uses a packaged renderer.
const { app, BrowserWindow, dialog } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'konai-close-'))
const profile = path.join(folder, 'profile')
fs.mkdirSync(path.join(profile, 'conf'), { recursive: true })
fs.writeFileSync(path.join(profile, 'conf/conf.user.json'), JSON.stringify({ theme: 'github', followSystemTheme: false }))
app.commandLine.appendSwitch('user-data-dir', profile)
app.setPath('userData', profile)
const note = path.join(folder, '十二月手记.md')
const original = '# 冬日手记\n\n窗边的草莓长出了新叶。'
fs.writeFileSync(note, original)
process.argv.push(note)
require(path.join(process.env.KONAI_TEST_ASAR || path.join(__dirname, '..'), 'out/main/index.js'))

const delay = ms => new Promise(r => setTimeout(r, ms))
async function until(f, label) {
  for (let n = 0; n < 120; n++) { const result = await f(); if (result) return result; await delay(50) }
  throw Error('Timed out: ' + label)
}
const modal = "document.querySelector('dialog[open][role=alertdialog]')"
const dirty = "document.querySelectorAll('.konai-tab .dot').length"
const scratch = '草莓手帐：记下今天的新发现。'

async function run() {
  const win = await until(() => BrowserWindow.getAllWindows()[0], 'window')
  const c = win.webContents, js = s => c.executeJavaScript(s)
  const wait = (s, label) => until(() => js(s), label)
  await wait("document.querySelector('.cm-content')?.innerText.includes('窗边')", 'test document opened')
  // Keep Electron alive long enough to inspect disk after the real app window closes.
  const keeper = new BrowserWindow({ show: false })
  c.debugger.attach('1.3')
  const send = (method, params) => c.debugger.sendCommand(method, params)
  const key = async (key, code, vk, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', {
      type, key, code, modifiers, windowsVirtualKeyCode: vk,
      ...(type === 'keyDown' && key === 'Enter' ? { text: '\r' } : {}),
    })
  }
  const frame = () => js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
  const edit = async text => {
    await js("document.querySelector('.cm-content').focus()")
    await key('End', 'End', 35, 2)
    await send('Input.insertText', { text })
    await wait("document.querySelector('.konai-tab.active .dot') !== null", 'dirty active document')
  }
  const ask = async (name, native = true) => {
    if (native) win.close()
    else await js("document.querySelector('.konai-tab.active button.close').click()")
    await wait(modal + '?.textContent.includes(' + JSON.stringify(name) + ')', 'prompt identifies ' + name)
    assert.ok(await js(modal + ".matches(':modal')"), 'dialog makes background inert')
    assert.equal(await js('document.activeElement.textContent.trim()'), '保存')
  }
  const choose = label => js('Array.from(' + modal + '.querySelectorAll("button")).find(b=>b.textContent.trim()===' + JSON.stringify(label) + ').click()')
  const dismissed = () => wait('!' + modal, 'prompt dismissed')
  const escape = async () => { await key('Escape', 'Escape', 27); await dismissed() }
  function disk() { return fs.readFileSync(note, 'utf8') }
  const capture = async tone => {
    await frame()
    if (process.env.KONAI_EXIT_SCREENSHOTS_PREFIX) {
      await wait("!document.querySelector('.konai-toast')", 'transient notices cleared for screenshot')
      const png = await send('Page.captureScreenshot', { format: 'png' })
      fs.writeFileSync(process.env.KONAI_EXIT_SCREENSHOTS_PREFIX + '-' + tone + '.png', Buffer.from(png.data, 'base64'))
    }
    return js('getComputedStyle(' + modal + ').backgroundColor')
  }

  await edit('写作中。')
  await ask('十二月手记.md')
  const light = await capture('light')
  win.close()
  await frame()
  for (let i = 0; i < 5; i++) {
    await key('Tab', 'Tab', 9); assert.ok(await js(modal + '.contains(document.activeElement)'), 'Tab stays in the prompt')
  }
  const tabsBefore = await js("document.querySelectorAll('.konai-tab').length")
  await key('n', 'KeyN', 78, 2)
  assert.equal(await js("document.querySelectorAll('.konai-tab').length"), tabsBefore)
  await escape()
  assert.equal(await js(dirty), 1)
  assert.equal(disk(), original)
  console.log('PASS repeated close, focus trap, background shortcut blocked, Escape preserves edits')

  fs.writeFileSync(note, '外部软件保存的版本')
  await ask('十二月手记.md', false); await choose('保存')
  await wait("document.body.innerText.includes('磁盘文件已改变')", 'real conflict shown')
  assert.equal(disk(), '外部软件保存的版本')
  assert.equal(await js(dirty), 1)
  fs.writeFileSync(note, original)
  console.log('PASS a failed save keeps the document and external file intact')

  await key('n', 'KeyN', 78, 2)
  await wait("document.querySelector('.konai-tab.active')?.textContent.includes('未命名')", 'new tab')
  await edit(scratch)
  await ask('未命名.md', false)
  await choose('取消'); await dismissed()
  await js("[...document.querySelectorAll('.konai-menu-item')].find(b=>b.textContent==='主题').click()")
  await js("[...document.querySelectorAll('.konai-menu-row')].find(b=>b.querySelector('.konai-menu-label')?.textContent==='Night').click()")
  await wait("document.documentElement.dataset.konaiTheme==='night'", 'dark theme')
  await ask('未命名.md', false)
  // Replace only the OS file picker. The document save and close flows are real.
  let saveAsCalls = 0
  dialog.showSaveDialog = async () => { saveAsCalls++; return { canceled: true } }
  await key('Enter', 'Enter', 13)
  await until(() => saveAsCalls === 1, 'Enter activates save')
  await dismissed()
  assert.equal(await js(dirty), 2)
  assert.ok(await js("document.querySelector('.cm-content').textContent.includes(" + JSON.stringify(scratch) + ")"))
  console.log('PASS themed surfaces, Cancel, Enter to save and canceled Save As retain both dirty tabs')

  await ask('十二月手记.md')
  assert.notEqual(await capture('dark'), light, 'dialog must follow the selected theme')
  await choose('放弃更改')
  await wait(modal + "?.textContent.includes('未命名.md')", 'next dirty tab')
  await choose('取消'); await dismissed()
  assert.equal(await js(dirty), 2, 'canceling later must retain earlier discarded edits')
  assert.equal(disk(), original)
  await ask('十二月手记.md'); await choose('保存')
  await wait(modal + "?.textContent.includes('未命名.md')", 'next tab after saving')
  assert.ok(disk().includes('写作中。'))
  await choose('放弃更改')
  await until(() => win.isDestroyed(), 'window actually closed')
  assert.equal(saveAsCalls, 1, 'discard did not invoke another file picker')
  console.log('PASS multi-document cancel preserves edits, then save writes disk and discard closes')
  keeper.destroy()
}
app.whenReady().then(run).then(() => app.exit(0)).catch(e => { console.error(e); app.exit(1) })

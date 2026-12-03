// electron tests/image-paste-window.cjs; KONAI_TEST_ASAR optionally targets a release.
// Clipboard events carry private DataTransfer objects; the OS clipboard is never read or changed.
const { app, BrowserWindow, dialog, nativeImage } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'konai-paste-'))
const profile = path.join(tmp, 'profile')
fs.mkdirSync(path.join(profile, 'conf'), { recursive: true })
fs.writeFileSync(path.join(profile, 'conf/conf.user.json'), JSON.stringify({ autoSaveTimer: 0 }))
app.commandLine.appendSwitch('user-data-dir', profile)
app.setPath('userData', profile)
const original = '# 写作笔记\n\n记录这次粘贴：'
const file = path.join(tmp, '图片 # 笔记.md'), untitled = path.join(tmp, '新建手记.md')
fs.writeFileSync(file, original)
process.argv.push(file)
require(path.join(process.env.KONAI_TEST_ASAR || path.join(__dirname, '..'), 'out/main/index.js'))
const delay = ms => new Promise(r => setTimeout(r, ms))
async function until(fn, message) {
  for (let i = 0; i < 120; i++) { const v = await fn(); if (v) return v; await delay(40) }
  throw Error(message)
}
async function run() {
  const win = await until(() => BrowserWindow.getAllWindows()[0], 'no window')
  const c = win.webContents
  c.setBackgroundThrottling(false)
  const js = expr => c.executeJavaScript(expr)
  const wait = (expr, hint) => until(() => js(expr), hint)
  const frame = () => js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))')
  c.debugger.attach('1.3')
  const send = (method, params) => c.debugger.sendCommand(method, params)
  const key = async (key, code, vk, modifiers = 2) => {
    for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, modifiers })
  }
  const focus = () => js("document.querySelector('.cm-content').focus()")
  const clickMenu = async (menu, item) => {
    await js("[...document.querySelectorAll('.konai-menu-item')].find(e=>e.textContent===" + JSON.stringify(menu) + ").click()")
    await js("[...document.querySelectorAll('.konai-menu-row')].find(e=>e.querySelector('.konai-menu-label')?.textContent===" + JSON.stringify(item) + ").click()")
  }
  await wait("document.querySelector('.cm-content')?.textContent.includes('记录这次粘贴')", 'document not opened')
  const fixture = await js(`(()=>{const c=document.createElement('canvas');c.width=172;c.height=70;
    const x=c.getContext('2d');x.fillStyle='#dc5367';x.fillRect(0,0,86,70);
    x.fillStyle='#7da375';x.fillRect(86,0,86,70);return c.toDataURL('image/png').split(',')[1]})()`)
  const transfer = (type, active = false) => js(`(()=>{
    const data=new DataTransfer();
    if(${type === 'text'}) data.setData('text/plain','普通文字');
    else {const bytes=Uint8Array.from(atob(${JSON.stringify(fixture)}), c=>c.charCodeAt(0));
      data.items.add(new File([bytes],'clipboard.png',{type:'image/png'}));}
    const node=${active ? 'document.activeElement' : "document.querySelector('.cm-content')"};
    node.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  })()`)
  const imageCount = () => js("Array.from(document.querySelectorAll('.cm-content img')).filter(i=>i.naturalWidth===172&&i.naturalHeight===70).length")
  const preview = async () => {
    try { await until(async()=> (await imageCount()) > 0, 'a 172 x 70 image must decode in preview') }
    catch (e) {
      console.error('Preview failed:', await js(`({ content: document.querySelector('.cm-content')?.innerHTML.slice(0,1200),
        images:[...document.querySelectorAll('.cm-content img')].map(i=>[i.src.slice(0,250),i.complete,i.naturalWidth]),
        message:document.querySelector('.konai-toast')?.textContent })`), 'assets:',
        fs.existsSync(path.join(tmp,'assets')) ? fs.readdirSync(path.join(tmp,'assets')) : [])
      throw e
    }
  }
  const tabName = () => js("document.querySelector('.konai-tab.active .name')?.textContent")
  const read = p => fs.readFileSync(p,'utf8')
  const verifyPng = bytes => {
    const bitmap = nativeImage.createFromBuffer(bytes)
    assert.deepEqual(bitmap.getSize(), { width: 172, height: 70 })
    // Electron returns native BGRA on Windows.
    const pix = bitmap.toBitmap()
    assert.deepEqual([...pix.subarray(0, 4)], [0x67,0x53,0xdc,255])
    assert.deepEqual([...pix.subarray(400, 404)], [0x75,0xa3,0x7d,255])
  }
  await verifyUntitled()
  await js("[...document.querySelectorAll('.konai-tab-open')].find(t=>t.querySelector('.name')?.textContent===" + JSON.stringify(path.basename(file)) + ").click()")
  await until(async () => (await tabName()) === path.basename(file), 'return to original named document')
  await focus(); await key('End', 'End', 35)
  await transfer('text')
  await wait("document.querySelector('.cm-content').textContent.includes('普通文字')", 'plain text paste')
  await key('s','KeyS',83)
  await until(() => read(file) === original + '普通文字', 'plain text unchanged on disk')
  await clickMenu('编辑','只读模式')
  await transfer('image'); await frame()
  assert.equal(await imageCount(), 0)
  assert.equal(fs.existsSync(path.join(tmp,'assets')), false)
  await clickMenu('编辑','只读模式')
  await focus()
  await transfer('image')
  await preview()
  await key('z','KeyZ',90)
  await until(async() => await imageCount() === 0, 'one undo removes pasted image')
  await key('y','KeyY',89); await preview()
  await key('s','KeyS',83)
  const saved = await until(() => read(file).match(/!\[[^\]]*\]\((assets\/[^)]+\.png)\)/), 'relative image reference on disk')
  const asset = path.resolve(tmp, saved[1])
  verifyPng(fs.readFileSync(asset))
  assert.ok(read(file).includes(original + '普通文字'))
  console.log('PASS: plain text, read-only, image bytes, preview, one-step undo/redo, relative asset')

  async function closeAndOpen(p) {
    await js("document.querySelector('.konai-tab.active button.close').click()")
    await until(async () => (await tabName()) !== path.basename(p), 'close tab after saving')
    win.webContents.send('konai:openFile', p)
    await until(async () => (await tabName()) === path.basename(p), 'reopen using the saved file')
    // The active line reveals Markdown. Move to the following blank line.
    await focus(); await key('End','End',35)
    await preview()
  }
  await closeAndOpen(file)
  const moved = path.join(tmp, '跨目录 # 归档', '副本.md')
  fs.mkdirSync(path.dirname(moved))
  dialog.showSaveDialog = async()=>({ canceled:false, filePath:moved })
  await clickMenu('文件','另存为…')
  await until(async () => (await tabName()) === path.basename(moved), 'Save As across directories')
  verifyPng(fs.readFileSync(path.join(path.dirname(moved),saved[1])))
  await closeAndOpen(moved)
  const rect = await js(`(()=>{
    const image = document.querySelector('.cm-content .cm-konai-img')
    image.scrollIntoView({block:'nearest'})
    const {x,y,width,height} = image.getBoundingClientRect()
    return {x,y,width,height,viewport:innerWidth}
  })()`)
  await frame()
  const png = Buffer.from((await send('Page.captureScreenshot', {format:'png'})).data, 'base64')
  const screen = nativeImage.createFromBuffer(png), screenWidth = screen.getSize().width
  const scale = screenWidth / rect.viewport, painted = screen.toBitmap()
  for (const [at,color] of [[0.25,[0x67,0x53,0xdc]],[0.75,[0x75,0xa3,0x7d]]]) {
    const x = Math.round((rect.x + rect.width * at) * scale)
    const y = Math.round((rect.y + rect.height / 2) * scale)
    const index = (y * screenWidth + x) * 4
    assert.ok(color.every((b,i)=>Math.abs(painted[index+i]-b)<=2),'pasted image must paint the original colors on screen')
  }
  if (process.env.KONAI_PASTE_SCREENSHOT) fs.writeFileSync(process.env.KONAI_PASTE_SCREENSHOT, png)
  console.log('PASS: named relative image survives close/reopen and Save As across directories')
  async function verifyUntitled() {
    await key('n','KeyN',78)
    await until(async()=>await tabName()==='未命名.md','new document')
    await focus()
    // Only substitute Chromium's access to the real clipboard. UI command, preload,
    // main IPC, paste handler, cursor position and the subsequent save are exercised.
    let menuCalls = 0
    c.paste = () => { menuCalls++; void transfer('image', true) }
    await js("document.querySelector('.cm-content').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:320,clientY:150}))")
    const pasteRow = "[...document.querySelectorAll('.konai-ctx .konai-ctx-row')].find(e=>e.querySelector('.konai-ctx-label')?.textContent==='粘贴')"
    await wait(pasteRow + ' !== undefined', 'right-click menu Paste')
    await js(pasteRow + '.click()')
    await until(() => menuCalls === 1, 'right-click Paste reaches the active webContents')
    await preview()
    await key('z','KeyZ',90)
    await until(async () => await imageCount() === 0, 'undo removes the untitled paste')
    await clickMenu('编辑','粘贴')
    await until(() => menuCalls === 2, 'Edit/Paste reaches the active webContents')
    await preview()
    dialog.showSaveDialog = async()=>({ canceled:false,filePath:untitled })
    await key('s','KeyS',83)
    const embedded = await until(()=>fs.existsSync(untitled) && read(untitled).match(/!\[[^\]]*\]\(data:image\/png;base64,([A-Za-z0-9+/=]+)\)/), 'untitled image stored inside saved Markdown')
    verifyPng(Buffer.from(embedded[1], 'base64'))
    await closeAndOpen(untitled)
    console.log('PASS: context and menu Paste, untitled image survives first save and reopen')
  }
}
app.whenReady().then(run).then(()=>app.exit(0)).catch(e=>{console.error(e); app.exit(1)})

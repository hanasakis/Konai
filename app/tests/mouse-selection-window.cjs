// Launch with electron tests/mouse-selection-window.cjs. KONAI_TEST_ASAR targets a release.
const {app, BrowserWindow} = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'konai-drag-'))
app.commandLine.appendSwitch('user-data-dir', profile)
app.setPath('userData', profile)
const wrapped = '段首' + '这段普通文字需要换行。'.repeat(11) + '段尾'
const sample = ['# 欢迎使用 Konai','','Konai 是一个**完全免费**、无激活、无遥测的 Markdown 编辑器。','','## 基本操作','',
  '- 直接输入 Markdown，结果会实时渲染','- 选中本文本，按 Ctrl+B 加粗、Ctrl+I 斜体','- 使用左侧文件树打开文件夹',
  '- Ctrl+S 保存，Ctrl+P 快速打开','- 文件 → 导出 → PDF / HTML / Word','','## 试试这些语法','',
  '| 功能 | 状态 |','| --- | --- |','| 表格 | 可用 |','| 代码高亮 | 可用 |','','- [x] 任务列表已完成','- [ ] 点击左侧复选框切换',
  '','表格之后还有普通段落，滚动后仍可按字选择。','',wrapped,'',...Array(30).fill('用于让测试文档可以滚动。')].join('\n')
const file = path.join(profile,'selection.md')
fs.writeFileSync(file,sample)
process.argv.push(file)
require(path.join(process.env.KONAI_TEST_ASAR || path.join(__dirname,'..'),'out/main/index.js'))
const delay = ms => new Promise(r=>setTimeout(r,ms))
const until = async f => { for(let i=0;i<100;i++){const v=await f();if(v)return v;await delay(50)};throw Error('timeout') }

app.whenReady().then(async()=>{
  const win=await until(()=>BrowserWindow.getAllWindows()[0])
  const c=win.webContents, js=s=>c.executeJavaScript(s)
  c.setBackgroundThrottling(false)
  await until(()=>js("document.querySelector('.cm-content')?.innerText.includes('文件树')"))
  c.debugger.attach('1.3')
  const send=(key,v)=>c.debugger.sendCommand(key,v)
  await send('Emulation.setDeviceMetricsOverride',{width:1320,height:970,deviceScaleFactor:1,mobile:false})
  const frame=()=>js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))')
  await frame()
  // Coordinates come from the actual glyph on screen, independent of the editor's position lookup.
  const point = (text, after=false) => js(`(()=>{
    const w=document.createTreeWalker(document.querySelector('.cm-content'),NodeFilter.SHOW_TEXT);
    for(let n;n=w.nextNode();){let i=n.data.indexOf(${JSON.stringify(text)}); if(i<0)continue;
      i+=${after ? text.length-1 : 0};const r=new Range();r.setStart(n,i);r.setEnd(n,i+1);
      const box=r.getBoundingClientRect();return {x:${after?'box.right-0.75':'box.left+0.75'},y:box.top+box.height/2};
    }throw Error('Missing visible text: '+${JSON.stringify(text)})})()`)
  const mouse=(type,p,buttons=0)=>send('Input.dispatchMouseEvent',{type,...p,buttons,button:type==='mouseMoved'?'none':'left',clickCount:type==='mouseMoved'?0:1})
  async function drag(start,end) {
    await mouse('mouseMoved',start)
    await mouse('mousePressed',start,1)
    // A slow drag must not reflow out from under a held button.
    await frame()
    for(let i=1;i<=12;i++)await mouse('mouseMoved',{x:start.x+(end.x-start.x)*i/12,y:start.y+(end.y-start.y)*i/12},1)
    await frame()
    const held=await js('getSelection().toString()')
    await mouse('mouseReleased',end)
    await frame()
    // Exercise the editor's copy handler with a private DataTransfer, leaving the system clipboard alone.
    const copy=await js(`(()=>{const data=new DataTransfer(); document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:data}));return data.getData('text/plain')})()`)
    return {held, copy, selected:await js('getSelection().toString()'), bands:await js("[...document.querySelectorAll('.cm-selectionBackground')].map(e=>{const b=e.getBoundingClientRect();return [b.left,b.right,b.top,b.bottom]})")}
  }
  const errors=[]
  async function check(label,a,b,expected,reverse=false) {
    const p=await point(a), q=await point(b,true)
    const {held,copy,selected,bands}=await drag(reverse?q:p,reverse?p:q)
    const yMatches=[p,q].every(pt=>bands.some(([l,r,t,b])=>pt.y>=t-1&&pt.y<=b+1))
    const ok=held===expected&&selected===expected&&copy===expected&&yMatches
    if(!ok) {
      errors.push(label)
      console.error(label,{expected,held,selected,copy,bands,start:p,end:q})
    }
    if(ok&&label==='list forward'&&process.env.KONAI_SELECTION_SCREENSHOT) {
      const screenshot=await c.capturePage(undefined,{stayHidden:true,stayAwake:true})
      assert.ok(!screenshot.isEmpty(),'selection screenshot must have pixels')
      fs.writeFileSync(process.env.KONAI_SELECTION_SCREENSHOT,screenshot.toPNG())
    }
  }
  await check('list forward','直接输入','Markdown，结果','直接输入 Markdown，结果')
  await check('list reverse','选中本文本','Ctrl+B 加粗','选中本文本，按 Ctrl+B 加粗',true)
  await check('cross list','结果会','选中本文本','结果会实时渲染\n- 选中本文本')
  await check('styled heading','基本','操作','基本操作')
  await check('list after heading','使用左侧','打开文件夹','使用左侧文件树打开文件夹')
  await check('inside bold text','全免','免','全免')
  const last=await point('表格之后')
  await send('Input.dispatchMouseEvent',{type:'mouseWheel', x:550,y:720,deltaX:0,deltaY:Math.max(300,last.y-430)})
  let previousScroll=0, steadyFrames=0
  await until(async()=>{
    const current=await js("document.querySelector('.cm-scroller').scrollTop")
    steadyFrames=current>100&&current===previousScroll?steadyFrames+1:0
    previousScroll=current
    return steadyFrames>=3
  })
  await frame()
  // Leaving a hovered table must not move the paragraph the user is aiming at.
  const tableCell=await js(`(()=>{const box=document.querySelector('.cm-content table td').getBoundingClientRect();
    return {x:box.left+box.width/2,y:box.top+box.height/2}})()`)
  await mouse('mouseMoved',tableCell)
  await frame()
  await check('paragraph after a scrolled table','表格之后','普通段落','表格之后还有普通段落')
  assert.ok((await point('段尾',true)).y>(await point('段首')).y,'fixture must soft-wrap before the last glyph')
  await check('soft wrapped paragraph','段首','段尾',wrapped)
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:550,y:500,deltaX:0,deltaY:-2400})
  await until(()=>js("document.querySelector('.cm-scroller').scrollTop === 0"))
  await frame()
  const heading=await point('基本')
  await mouse('mouseMoved',heading)
  await mouse('mousePressed',heading,1)
  await mouse('mouseReleased',heading)
  await until(()=>js("[...document.querySelectorAll('.cm-line')].some(line=>line.innerText.includes('## 基本操作'))"))
  assert.deepEqual(errors,[])
  console.log('PASS: all eight mouse selections, clipboard payloads, highlight positions and click-to-reveal heading.')
  c.debugger.detach()
}).then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1)})

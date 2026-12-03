// Run from app with node_modules/.bin/electron tests/editor-window.cjs.
// Exercise the actual EditorPane and CodeMirror view in a separate Chromium profile.
const { app, BrowserWindow } = require('electron')
const { build } = require('esbuild')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')

app.setPath('userData', mkdtempSync(path.join(tmpdir(), 'konai-editor-test-')))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } })
  try {
    const { outputFiles } = await build({
      entryPoints: [path.join(__dirname, 'editor-scenarios.tsx')], bundle: true, write: false,
      format: 'iife', platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' },
      alias: { '@shared': path.resolve(__dirname, '../src/shared') },
    })
    await win.loadURL('data:text/html,<style>.cm-editor{height:240px}.cm-scroller{overflow:auto}</style><div id="root"></div>')
    await win.webContents.executeJavaScript(outputFiles[0].text)
    const steps = await win.webContents.executeJavaScript('window.runEditorScenarios()')
    const debuggerApi = win.webContents.debugger
    debuggerApi.attach('1.3')
    await debuggerApi.sendCommand('Input.imeSetComposition', {text: 'zhong', selectionStart: 5, selectionEnd: 5})
    await debuggerApi.sendCommand('Input.imeSetComposition', {text: '中文', selectionStart: 2, selectionEnd: 2})
    await debuggerApi.sendCommand('Input.insertText', {text: '中文'})
    await win.webContents.executeJavaScript('window.finishEditorComposition()')
    debuggerApi.detach()
    steps.push('Chromium IME composition and commit')
    console.log('PASS', steps.join(', '))
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
}).catch(error => { console.error(error); app.exit(1) })

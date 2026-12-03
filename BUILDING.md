# 构建 Konai

在 Windows x64 上使用 Node.js 24 和 npm 11。以下 PowerShell 命令从仓库根目录开始。首次安装依赖及打包可能需要联网下载 Electron 和打包工具。

```powershell
cd app
npm ci
npm run dev
```

开发窗口关闭后，仍在 `app` 目录中运行以下命令。Electron 测试需要桌面会话，使用临时数据目录。

```powershell
npm run typecheck
npm test
npm run build
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
.\node_modules\.bin\electron.cmd tests\editor-window.cjs
.\node_modules\.bin\electron.cmd tests\mouse-selection-window.cjs
.\node_modules\.bin\electron.cmd tests\exit-dialog-window.cjs
.\node_modules\.bin\electron.cmd tests\image-paste-window.cjs
.\node_modules\.bin\electron.cmd tests\export-desktop-smoke.cjs
```

`npm test` 覆盖解析、文件及文档状态；桌面测试检查编辑交互、鼠标实际指向的字与选中和复制的文字是否一致，以及含公式、代码和本地图片的导出与 PDF 书签。`npm run build` 生成 `out\` 下的主进程、预加载和界面代码。完成打包后，设置 `$env:KONAI_TEST_ASAR=(Resolve-Path 'dist/win-unpacked/resources/app.asar').Path` 可用同一拖选脚本复测交付版本。

图片粘贴桌面测试使用独立的测试数据，不读写宿主剪贴板。要验证原生 Ctrl+V，可在关闭剪贴板重定向的一次性 Windows Sandbox 内运行 [图片粘贴脚本](app/tests/windows-image-paste-guest.ps1)：将解包版的副本只读映射到 `C:\KonaiInput`，将脚本及其结果目录映射到 `C:\KonaiCheck`，并在沙盒登录用户的桌面会话中用 `powershell.exe -STA` 执行脚本。

## 打包 Windows x64

```powershell
npm run verify:cleanroom
npm run verify:licenses
npm run dist
```

`app\dist\` 将包含 `Konai-Setup-2.0.0-x64.exe`（安装版）和 `Konai-portable-2.0.0-x64.exe`（单文件便携版）。如只需调试解包后的程序，可在 `app` 目录运行 `npm run dist:dir`，再打开 `dist\win-unpacked\Konai.exe`。完整打包配置见 [electron-builder.yml](app/electron-builder.yml)。

安装、同版本重装和卸载在一次性 Windows Sandbox 中验收；[沙盒内测试脚本](app/tests/windows-installer-guest.ps1)会为测试用户写入文件关联并安装、卸载程序，仅供沙盒使用。已验证范围见[版本说明](release-notes.md)。净室记录和依赖许可见[资源来源](ASSET_PROVENANCE.md)与[第三方许可](app/THIRD_PARTY_LICENSES.md)。

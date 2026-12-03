# Konai Preview 应用源码

`app` 是 Konai Preview 的 Electron、React 和 TypeScript 工程。在本目录执行 `npm ci` 后运行 `npm run dev`，即可打开开发窗口。安装应用和试写文档请看[用户指南](../README.md)。

| 要改的部分 | 入口 |
| --- | --- |
| 编辑器、源码模式、任务与表格交互 | [renderer/editor](src/renderer/editor) |
| 文档的打开、保存、冲突和恢复 | [documents.ts](src/renderer/documents.ts)、[文件读写](src/main/fs.ts) |
| 窗口、系统对话框和渲染进程可用的接口 | [主进程](src/main/index.ts)、[预加载](src/preload/index.ts) |
| Windows 安装及便携包命名 | [electron-builder.yml](electron-builder.yml) |

`npm run typecheck` 检查类型，`npm test` 跑单元测试；真实编辑窗口、导出与打包的复现命令见[构建说明](../BUILDING.md)，本次实测范围见[版本说明](../release-notes.md)。

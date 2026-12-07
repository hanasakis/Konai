# Konai 2.0.1

Konai 是一款免费的 Windows x64 本地 Markdown 编辑器。打开就能写，点击正文可编辑 Markdown 标记，移开光标即可看到排版。笔记保存在你选定的 `.md` 文件里。

## 选择运行方式

[GitHub Releases · v2.0.1](https://github.com/hanasakis/Konai/releases/tag/v2.0.1) 提供以下两个文件，按需下载一个：

| 需要什么 | 使用哪个文件 |
| --- | --- |
| 安装到电脑、使用开始菜单或资源管理器的“打开方式” | [Konai-Setup-2.0.1-x64.exe](https://github.com/hanasakis/Konai/releases/download/v2.0.1/Konai-Setup-2.0.1-x64.exe)，双击后按向导安装。 |
| 无需安装，直接运行 | [Konai-portable-2.0.1-x64.exe](https://github.com/hanasakis/Konai/releases/download/v2.0.1/Konai-portable-2.0.1-x64.exe)，双击即可。 |

需要通过包管理器下载时，可从 [GitHub Packages](https://github.com/hanasakis/Konai/packages) 获取 npm 包 `@hanasakis/konai@2.0.1`（源：`https://npm.pkg.github.com`）。包中附带与 Releases 相同的 Windows 免安装程序。

安装版把 Konai 加入“打开方式”候选。想让双击 `.md` 打开它，可在 Windows 的“打开方式”中自行设为默认。便携版也可以从 PowerShell 打开指定文档，例如 `& '.\Konai-portable-2.0.1-x64.exe' 'D:\笔记\第一篇.md'`。需要第二个窗口时，在应用中按 `Ctrl+Shift+N`。

## 侧栏查找

选择“视图 → 侧边栏”。在“文件”或“大纲”列表滚到顶部后，再向上滚一下，即可输入关键词。文件页按文件名查找当前文件夹及子目录，没有打开文件夹时查找当前和最近文件；大纲页只筛选当前笔记里的标题。点结果即可打开文件或跳到标题。搜索框为空时向下滚即可收起，也可以按 Esc 或点 ×。键盘操作时，将焦点放在侧栏内并按 Ctrl+F 可进入同一查找框。

## 写第一篇笔记

1. 在空白页输入 `# 标题`，按回车继续写。默认在正文中即可编辑 Markdown；选择“视图 → 源码模式”可查看原文。
2. 按 `Ctrl+S`，选一个自己容易找到的目录。已有笔记可用 `Ctrl+O` 打开；按 `Ctrl+Shift+O` 打开整个文件夹，侧栏会列出其中的文档。仓库里附有一篇[试写样稿](docs/写作试用.md)。
3. 需要交付时，选择“文件 → 导出”，再选 PDF、HTML、Word 或图片。文档引用本地图片时，保存和搬移笔记都请保留图片与 `.md` 的相对位置。

截图后，点一下要插图的位置，按 `Ctrl+V`，或选“编辑 → 粘贴”或正文右键菜单里的“粘贴”。每张图片最大 20 MiB。已保存的笔记把图片放在同目录的 `assets` 文件夹；在资源管理器中搬移笔记时，一起带上这个文件夹。未命名笔记可直接贴图，首次保存时图片已包含在 Markdown 文件里。

## 从旧版升级

从 Konai 1.x 升级：先保存笔记、退出旧版，再运行安装包。正式版沿用 `%APPDATA%\Konai` 数据目录，原有 `.md` 文档可以直接打开。

从 Konai Preview 升级：在预览版中把未命名或待恢复的草稿保存成 `.md`，退出后用正式版打开。预览版的设置、主题和草稿保留在 `%APPDATA%\Konai Preview`，不会自动导入。

安装版和便携版共用正式版数据目录。偏好设置位于 `conf\conf.user.json`；自定义样式放在 `themes\base.user.css` 或 `themes\<主题名>.user.css`；恢复草稿放在 `drafts\`。建议定期备份笔记及其 `assets` 图片文件夹。

本次改动见[版本说明](release-notes.md)；从源码运行见[构建说明](BUILDING.md)。

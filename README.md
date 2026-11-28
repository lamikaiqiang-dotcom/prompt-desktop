# Prompt 桌面版

给 Obsidian 用户的本地提示词库：随采随取，数据 100% 留在你手里。

一个 Electron 桌面应用：从本地 Markdown 词库中检索、复制、新增和编辑 Prompt，并以悬浮球、托盘和快捷键快速唤出。

启动后自动打开主窗口，并在桌面右下角显示始终置顶的悬浮球。单击悬浮球打开主窗口，按住悬浮球拖动可以调整位置，程序会记住最后位置；右键悬浮球打开托盘菜单。关闭主窗口只会隐藏，需从托盘菜单选择「退出」才能完全结束。

## 目录结构

```
Prompt 桌面版/
├── main.js              主进程（悬浮球 + 托盘 + 主窗口 + 内置本地服务）
├── preload.js           渲染层桥接（文件夹、快捷键和词库变更通知）
├── lib/prompt-store.js  数据层：解析/写入 提示词库 里的 md，内置 127.0.0.1:37241 服务
├── renderer/            桌面端界面
├── assets/              图标 + 生成脚本
└── package.json
```

## 数据源

唯一真源是上一级的 `提示词库/` 文件夹（`../提示词库`），一个 Prompt 一个 md 文件。
首次启动会自动探测 `../提示词库`；找不到时会在 `%APPDATA%\PromptDesktop\提示词库` 创建本地词库。通过托盘菜单「选择提示词库位置…」可以切换到 Obsidian 中的现有文件夹，配置保存在 `%APPDATA%\PromptDesktop\settings.json`。

## 开发模式运行

```powershell
npm install        # 首次
npm start
```

> 若在 WorkBuddy / 带 `ELECTRON_RUN_AS_NODE` 的环境里启动，需先清掉该变量：
> `$env:ELECTRON_RUN_AS_NODE=$null; $env:NODE_OPTIONS=$null; npm start`
> 或直接双击 `启动 Prompt 桌面版.cmd`（已内置处理）。

## 自检

```powershell
node_modules\.bin\electron . --smoke
```

会打开主窗口、读回渲染结果（应显示「本地词库 · N 条」）后自动退出。

## 打包安装包

```powershell
npm run dist
```

产出 NSIS 安装器 `dist/Prompt 桌面版 Setup 0.2.0.exe`，免安装程序位于 `dist/win-unpacked/Prompt 桌面版.exe`。免安装版需保留整个 `win-unpacked` 文件夹。打包使用本机 `node_modules/electron/dist`，不重复下载 Electron。

## 阶段边界

当前为「初步产品」（阶段 1 MVP）：能安装、运行、检索、复制、新增与编辑，数据落在本地 Markdown 文件中。
未做：授权激活码、Mac 版、云端备份（均属后续阶段）。

## 自动刷新

桌面版通过同一个 Markdown 文件夹与 Obsidian 衔接。右上角刷新按钮重新读取本地词库；文件夹中的 Markdown 新增、修改、删除后通常约 1 秒自动刷新。


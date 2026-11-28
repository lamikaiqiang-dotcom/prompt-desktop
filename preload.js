"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const ballApi = {
  open: () => ipcRenderer.send("ball:open"),
  contextMenu: () => ipcRenderer.send("ball:context-menu"),
  startDrag: () => ipcRenderer.send("ball:drag-start"),
  moveDrag: () => ipcRenderer.send("ball:drag-move"),
  endDrag: () => ipcRenderer.send("ball:drag-end")
};

// 主窗口用（选择文件夹 / 打开数据目录 / 监听库路径变化）
const desktopApi = {
  selectFolder: () => ipcRenderer.invoke("desktop:select-folder"),
  openPromptsDir: () => ipcRenderer.send("desktop:open-prompts-dir"),
  getConfig: () => ipcRenderer.invoke("desktop:get-config"),
  getConnection: () => ipcRenderer.invoke("desktop:get-connection"),
  getShortcut: () => ipcRenderer.invoke("desktop:get-shortcut"),
  setShortcut: (shortcut) => ipcRenderer.invoke("desktop:set-shortcut", shortcut),
  hideWindow: () => ipcRenderer.send("desktop:hide-window"),
  onFocusSearch: (callback) => {
    ipcRenderer.on("desktop:focus-search", () => callback());
  },
  onLibraryChanged: (callback) => {
    ipcRenderer.on("desktop:library-changed", () => callback());
  },
  onShortcutChanged: (callback) => {
    ipcRenderer.on("desktop:shortcut-changed", (event, shortcut) => callback(shortcut));
  }
};

contextBridge.exposeInMainWorld("ballApi", ballApi);
contextBridge.exposeInMainWorld("desktopApi", desktopApi);

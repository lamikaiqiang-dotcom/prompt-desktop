"use strict";

const { app, BrowserWindow, Tray, Menu, dialog, ipcMain, nativeImage, shell, screen, globalShortcut } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { createStore } = require("./lib/prompt-store");

const PORT = 37241;
const HOST = "127.0.0.1";
const API_TOKEN = crypto.randomUUID();

let store = null;
let server = null;
let tray = null;
let ballWindow = null;
let mainWindow = null;
let isQuitting = false;
let libraryTimer = null;
let lastLibrarySignature = null;
let ballPositionTimer = null;
let ballDragState = null;

// 轮询文件签名，兼容 Obsidian 临时文件替换保存和文件夹重新创建。
function librarySignature() {
  try {
    return store.promptsDir + fs.readdirSync(store.promptsDir).filter(name => /\.md$/i.test(name)).sort().map(name => {
      const stat = fs.statSync(path.join(store.promptsDir, name));
      return `${name}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
    }).join('|');
  } catch { return null; }
}

function stopLibraryWatch() {
  if (!libraryTimer) return;
  clearInterval(libraryTimer);
  libraryTimer = null;
}

function checkLibraryChanged() {
  const next = librarySignature();
  if (next === lastLibrarySignature) return false;
  lastLibrarySignature = next;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("desktop:library-changed");
  }
  return true;
}

function watchLibrary() {
  if (lastLibrarySignature === null) lastLibrarySignature = librarySignature();
  if (libraryTimer) return;
  libraryTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) {
      stopLibraryWatch();
      return;
    }
    checkLibraryChanged();
  }, 1000);
}

const userDataDir = () => path.join(app.getPath("appData"), "PromptDesktop");
const settingsPath = () => path.join(userDataDir(), "settings.json");

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsPath(), "utf8"));
  } catch {
    return {};
  }
}

function writeSettings(settings) {
  fs.mkdirSync(userDataDir(), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), "utf8");
}

const DEFAULT_SHORTCUT = "Control+Shift+P";

function getShortcut() {
  const settings = readSettings();
  return settings.shortcut || DEFAULT_SHORTCUT;
}

function tryRegisterShortcut(shortcut) {
  try {
    const ok = globalShortcut.register(shortcut, () => showMainWindow(true));
    console.log(ok ? `快捷键已注册：${shortcut}` : `快捷键注册失败（可能被占用）：${shortcut}`);
    return ok;
  } catch (error) {
    console.error(`快捷键无效：${shortcut}`);
    return false;
  }
}

function registerShortcut() {
  return tryRegisterShortcut(getShortcut());
}

function reRegisterShortcut(newShortcut) {
  const previousShortcut = getShortcut();
  globalShortcut.unregisterAll();
  const ok = tryRegisterShortcut(newShortcut);
  if (!ok) {
    if (previousShortcut) tryRegisterShortcut(previousShortcut);
    return false;
  }
  const settings = readSettings();
  settings.shortcut = newShortcut;
  writeSettings(settings);
  if (tray) tray.setContextMenu(buildTrayMenu());
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("desktop:shortcut-changed", newShortcut);
  }
  return true;
}

function resolveDefaultPromptsDir() {
  // 开发模式：项目根目录上一级的「提示词库」；打包后：安装目录内也可能存在
  const candidates = [
    path.join(__dirname, "..", "提示词库"),
    path.join(process.cwd(), "..", "提示词库")
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) return candidate;
    } catch { /* ignore */ }
  }
  return null;
}

function resolvePromptsDir() {
  const settings = readSettings();
  if (settings.promptsDir && fs.existsSync(settings.promptsDir)) {
    return settings.promptsDir;
  }
  const defaults = resolveDefaultPromptsDir();
  if (defaults) return defaults;
  return null;
}

function loadIcon(candidates) {
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      const img = nativeImage.createFromPath(file);
      if (!img.isEmpty()) return img;
    }
  }
  return nativeImage.createEmpty();
}

function loadTrayIcon() {
  return loadIcon([
    path.join(__dirname, "assets", "tray-32.png"),
    path.join(__dirname, "assets", "tray-16.png"),
    path.join(__dirname, "assets", "icon-256.png")
  ]);
}

function loadWindowIcon() {
  return loadIcon([
    path.join(__dirname, "assets", "icon-256.png"),
    path.join(__dirname, "assets", "tray-32.png"),
    path.join(__dirname, "assets", "tray-16.png")
  ]);
}

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: "打开 Prompt 库", click: () => showMainWindow() },
    { label: `唤出快捷键：${getShortcut().replace(/Control/g, "Ctrl")}`, enabled: false },
    {
      label: "设置唤出快捷键…",
      click: () => showSettingsWindow()
    },
    {
      label: "打开提示词库文件夹",
      click: () => { if (store && fs.existsSync(store.promptsDir)) shell.openPath(store.promptsDir); }
    },
    {
      label: "选择提示词库位置…",
      click: () => selectPromptDir()
    },
    { type: "separator" },
    {
      label: "开机自启",
      type: "checkbox",
      checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked })
    },
    { type: "separator" },
    { label: "退出", click: () => { isQuitting = true; app.quit(); } }
  ]);
}

function createTray() {
  tray = new Tray(loadTrayIcon());
  tray.setToolTip("Prompt 库");
  tray.setContextMenu(buildTrayMenu());
  tray.on("double-click", () => showMainWindow());
}

const BALL_SIZE = 64;

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function clampBallPosition(x, y) {
  const roundedX = Math.round(x);
  const roundedY = Math.round(y);
  const display = screen.getDisplayMatching({ x: roundedX, y: roundedY, width: BALL_SIZE, height: BALL_SIZE });
  const area = display.workArea;
  return {
    x: clamp(roundedX, area.x, area.x + area.width - BALL_SIZE),
    y: clamp(roundedY, area.y, area.y + area.height - BALL_SIZE)
  };
}

function resolveBallPosition() {
  const settings = readSettings();
  const saved = settings.ballPosition;
  const fallbackDisplay = screen.getPrimaryDisplay();
  const fallbackArea = fallbackDisplay.workArea;
  if (!saved || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) {
    return {
      x: fallbackArea.x + fallbackArea.width - 84,
      y: fallbackArea.y + fallbackArea.height - 116
    };
  }

  return clampBallPosition(saved.x, saved.y);
}

function saveBallPosition() {
  if (!ballWindow || ballWindow.isDestroyed()) return;
  const [x, y] = ballWindow.getPosition();
  const settings = readSettings();
  settings.ballPosition = { x, y };
  writeSettings(settings);
}

function createBallWindow() {
  if (ballWindow && !ballWindow.isDestroyed()) return ballWindow;
  ballWindow = new BrowserWindow({
    width: BALL_SIZE,
    height: BALL_SIZE,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  ballWindow.loadFile(path.join(__dirname, "renderer", "ball.html"));
  const position = resolveBallPosition();
  ballWindow.setBounds({ x: position.x, y: position.y, width: BALL_SIZE, height: BALL_SIZE });
  ballWindow.setAlwaysOnTop(true, "floating");
  ballWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
  ballWindow.once("ready-to-show", () => ballWindow && ballWindow.showInactive());
  ballWindow.on("move", () => {
    clearTimeout(ballPositionTimer);
    ballPositionTimer = setTimeout(saveBallPosition, 300);
  });
  ballWindow.on("closed", () => {
    clearTimeout(ballPositionTimer);
    ballDragState = null;
    ballWindow = null;
  });
  return ballWindow;
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 440,
    height: 760,
    minWidth: 340,
    minHeight: 480,
    title: "Prompt 库",
    icon: loadWindowIcon(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow.loadFile(path.join(__dirname, "renderer", "sidepanel.html"));
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.on("show", () => watchLibrary());
  mainWindow.on("hide", () => stopLibraryWatch());
  mainWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on("closed", () => {
    stopLibraryWatch();
    mainWindow = null;
  });
}

function showMainWindow(focusSearch = false) {
  const isNew = !mainWindow;
  if (isNew) createMainWindow();
  mainWindow.show();
  mainWindow.focus();
  watchLibrary();
  if (!isNew) checkLibraryChanged();
  if (focusSearch) {
    const send = () => { if (mainWindow) mainWindow.webContents.send("desktop:focus-search"); };
    if (mainWindow.webContents.isLoading()) {
      mainWindow.webContents.once("did-finish-load", send);
    } else {
      send();
    }
  }
}

let settingsWindow = null;
function showSettingsWindow() {
  if (settingsWindow) { settingsWindow.show(); settingsWindow.focus(); return; }
  settingsWindow = new BrowserWindow({
    width: 400,
    height: 280,
    resizable: false,
    title: "设置",
    parent: mainWindow || undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  settingsWindow.loadFile(path.join(__dirname, "renderer", "settings.html"));
  settingsWindow.on("closed", () => { settingsWindow = null; });
}

async function selectPromptDir() {
  const result = await dialog.showOpenDialog({
    title: "选择提示词库文件夹",
    buttonLabel: "使用此文件夹",
    properties: ["openDirectory", "createDirectory"]
  });
  if (result.canceled || !result.filePaths.length) return null;
  const dir = result.filePaths[0];
  store.setPromptsDir(dir);
  const settings = readSettings();
  settings.promptsDir = dir;
  writeSettings(settings);
  if (mainWindow && !mainWindow.isDestroyed()) {
    lastLibrarySignature = librarySignature();
    mainWindow.webContents.send("desktop:library-changed");
  }
  console.log(`提示词库已切换到：${dir}`);
  return dir;
}

function setupIpc() {
  ipcMain.on("ball:open", () => showMainWindow(true));
  ipcMain.on("ball:context-menu", () => {
    if (tray) tray.popUpContextMenu(buildTrayMenu());
  });
  ipcMain.on("ball:drag-start", () => {
    if (!ballWindow || ballWindow.isDestroyed()) return;
    const cursor = screen.getCursorScreenPoint();
    const bounds = ballWindow.getBounds();
    ballDragState = {
      startCursorX: cursor.x,
      startCursorY: cursor.y,
      originX: bounds.x,
      originY: bounds.y,
      moved: false
    };
  });
  ipcMain.on("ball:drag-move", () => {
    if (!ballDragState || !ballWindow || ballWindow.isDestroyed()) return;
    const cursor = screen.getCursorScreenPoint();
    const x = Math.round(ballDragState.originX + (cursor.x - ballDragState.startCursorX));
    const y = Math.round(ballDragState.originY + (cursor.y - ballDragState.startCursorY));
    ballDragState.moved = true;
    ballWindow.setBounds({ x, y, width: BALL_SIZE, height: BALL_SIZE });
  });
  ipcMain.on("ball:drag-end", () => {
    if (!ballDragState) return;
    const { moved } = ballDragState;
    ballDragState = null;
    if (!moved || !ballWindow || ballWindow.isDestroyed()) return;
    const bounds = ballWindow.getBounds();
    const clamped = clampBallPosition(bounds.x, bounds.y);
    if (clamped.x !== bounds.x || clamped.y !== bounds.y) {
      ballWindow.setBounds({ x: clamped.x, y: clamped.y, width: BALL_SIZE, height: BALL_SIZE });
    }
    clearTimeout(ballPositionTimer);
    saveBallPosition();
  });
  ipcMain.handle("desktop:select-folder", () => selectPromptDir());
  ipcMain.handle("desktop:get-config", () => ({ promptsDir: store.promptsDir, dataDir: store.dataDir }));
  ipcMain.handle("desktop:get-connection", () => ({ baseUrl: `http://${HOST}:${PORT}`, token: API_TOKEN }));
  ipcMain.on("desktop:open-prompts-dir", () => {
    if (fs.existsSync(store.promptsDir)) shell.openPath(store.promptsDir);
  });
  ipcMain.on("desktop:hide-window", () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
  });
  ipcMain.handle("desktop:get-shortcut", () => ({ shortcut: getShortcut() }));
  ipcMain.handle("desktop:set-shortcut", (event, shortcut) => {
    const normalized = String(shortcut || "").trim();
    if (!normalized) return { ok: false, error: "快捷键不能为空" };
    const ok = reRegisterShortcut(normalized);
    return ok ? { ok: true, shortcut: normalized } : { ok: false, error: "快捷键无效或已被占用" };
  });
}

function startServer() {
  const promptsDir = resolvePromptsDir() || path.join(userDataDir(), "提示词库");
  fs.mkdirSync(promptsDir, { recursive: true });
  store = createStore({
    host: HOST,
    port: PORT,
    promptsDir,
    dataDir: path.join(userDataDir(), "data"),
    apiToken: API_TOKEN
  });
  const settings = readSettings();
  if (settings.promptsDir !== promptsDir) {
    settings.promptsDir = promptsDir;
    writeSettings(settings);
  }
  server = store.start((error) => {
    const detail = error.code === "EADDRINUSE"
      ? `本地服务端口 ${HOST}:${PORT} 已被其他程序占用，无法读写本地提示词库。请关闭占用该端口的程序后重试。`
      : `本地提示词服务启动失败：${error.message}`;
    if (!process.argv.includes("--smoke")) {
      dialog.showErrorBox("Prompt 库服务启动失败", detail);
    }
  });
  return store.promptsDir;
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => showMainWindow());

  app.whenReady().then(() => {
    app.setAppUserModelId("com.promptdesktop.app");
    Menu.setApplicationMenu(null);
    const promptsDir = startServer();
    watchLibrary();
    registerShortcut();
    setupIpc();
    createTray();
    createBallWindow();
    showMainWindow();
    console.log(`启动完成，提示词库：${promptsDir}`);

    // 自检模式：`electron . --smoke` 打开主窗口，读回渲染结果后自动退出，供无人工验证。
    if (process.argv.includes("--smoke")) {
      mainWindow.webContents.on("console-message", (event, level, message) => {
        if (typeof message === "string") console.log("RENDERER:", message);
      });
      mainWindow.webContents.once("did-finish-load", () => {
        setTimeout(async () => {
          try {
            const status = await mainWindow.webContents.executeJavaScript(
              "document.querySelector('#status')?.textContent || ''"
            );
            const count = await mainWindow.webContents.executeJavaScript(
              "document.querySelector('#result-count')?.textContent || ''"
            );
            const ballClick = ballWindow && !ballWindow.isDestroyed()
              ? await ballWindow.webContents.executeJavaScript(
                  "document.querySelector('#open-button')?.click(); Boolean(window.ballApi && typeof window.ballApi.startDrag === 'function' && typeof window.ballApi.moveDrag === 'function' && typeof window.ballApi.endDrag === 'function')"
                )
              : false;
            console.log("SMOKE_STATUS:", status);
            console.log("SMOKE_COUNT:", count);
            console.log("SMOKE_BALL:", {
              api: ballClick,
              mainVisible: mainWindow.isVisible(),
              alwaysOnTop: Boolean(ballWindow && !ballWindow.isDestroyed() && ballWindow.isAlwaysOnTop())
            });
          } catch (error) {
            console.log("SMOKE_EVAL_ERROR:", error.message);
          }
          app.quit();
        }, 2500);
      });
    }
  });

  app.on("activate", () => {
    if (!mainWindow) showMainWindow();
    if (!ballWindow) createBallWindow();
  });

  app.on("before-quit", () => { isQuitting = true; });

  app.on("will-quit", () => {
    stopLibraryWatch();
    clearTimeout(ballPositionTimer);
    globalShortcut.unregisterAll();
    if (server && server.listening) server.close();
  });

  app.on("window-all-closed", () => {
    // 常驻托盘，不退出；仅在显式退出时结束
    if (isQuitting) app.quit();
  });
}

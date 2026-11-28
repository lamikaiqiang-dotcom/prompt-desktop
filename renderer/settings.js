"use strict";

const THEME_STORAGE_KEY = "promptDesktopTheme";

try {
  if (localStorage.getItem(THEME_STORAGE_KEY) === "dark") {
    document.documentElement.dataset.theme = "dark";
  }
} catch { /* ignore */ }

const input = document.getElementById("shortcut-input");
const status = document.getElementById("shortcut-status");
const save = document.getElementById("save-button");

function display(shortcut) {
  return String(shortcut || "").replace(/Control/g, "Ctrl");
}

function normalize(shortcut) {
  return String(shortcut || "").replace(/Ctrl/gi, "Control").trim();
}

if (window.desktopApi && typeof window.desktopApi.getShortcut === "function") {
  window.desktopApi.getShortcut().then((r) => {
    if (r && r.shortcut) input.value = display(r.shortcut);
  });
}

document.querySelectorAll(".preset-button").forEach((button) => {
  button.addEventListener("click", () => {
    input.value = button.dataset.shortcut || "";
    status.textContent = "点击「保存并生效」后应用";
    status.className = "";
    input.focus();
  });
});

save.addEventListener("click", async () => {
  const value = normalize(input.value);
  if (!value) {
    status.textContent = "快捷键不能为空";
    status.className = "err";
    return;
  }
  if (!window.desktopApi || typeof window.desktopApi.setShortcut !== "function") {
    status.textContent = "当前环境不支持修改快捷键";
    status.className = "err";
    return;
  }
  const result = await window.desktopApi.setShortcut(value);
  status.textContent = result.ok ? `已保存并生效：${display(result.shortcut)}` : result.error || "保存失败";
  status.className = result.ok ? "ok" : "err";
});

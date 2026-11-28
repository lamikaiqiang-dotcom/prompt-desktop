"use strict";

const STORAGE_KEY = "localPrompts";
const THEME_STORAGE_KEY = "promptDesktopTheme";
const CATEGORIES = ["全部", "问清问题", "学习", "解决问题", "决策", "认识自己", "其他"];

const MOON_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';
const SUN_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>';

const state = {
  prompts: [],
  category: "全部",
  query: "",
  editingId: null,
  online: false,
  expandedIds: new Set()
};

const $ = (selector) => document.querySelector(selector);
let connection = null;

function applyTheme(theme) {
  const normalized = theme === "dark" ? "dark" : "warm";
  if (normalized === "dark") {
    document.documentElement.dataset.theme = "dark";
  } else {
    delete document.documentElement.dataset.theme;
  }
  const btn = $("#theme-button");
  if (btn) {
    btn.innerHTML = normalized === "dark" ? SUN_ICON : MOON_ICON;
    btn.title = normalized === "dark" ? "切换到暖纸浅色模式" : "切换到 Obsidian 暗色模式";
    btn.setAttribute("aria-label", btn.title);
  }
}

function initTheme() {
  let saved = "warm";
  try {
    saved = localStorage.getItem(THEME_STORAGE_KEY) || "warm";
  } catch { /* ignore */ }
  applyTheme(saved);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function highlightSearch(value, query) {
  const escaped = escapeHtml(value);
  const trimmed = String(query || "").trim();
  if (!trimmed) return escaped;
  const escapedPattern = escapeHtml(trimmed).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escapedPattern) return escaped;
  return escaped.replace(new RegExp(`(${escapedPattern})`, "gi"), '<mark class="search-mark">$1</mark>');
}

function formatPromptText(value, query) {
  const highlighted = highlightSearch(value, query);
  return highlighted.replace(/〖([^〗]+)〗/g, '<span class="var-pill">〖$1〗</span>');
}

function getAuthor(prompt) {
  return prompt.author || String(prompt.source || "").split(" / ")[0] || "未注明作者";
}

function getSafeSourceUrl(value) {
  const url = String(value || "").trim();
  return /^https?:\/\//i.test(url) ? url : "";
}

function setStatus(message, kind = "") {
  const element = $("#status");
  element.textContent = message;
  element.className = `status ${kind}`.trim();
  const dot = $("#status-dot");
  if (dot) dot.className = `status-dot ${kind}`.trim();
}

async function fetchJson(path, options = {}) {
  if (!connection) connection = await window.desktopApi.getConnection();
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${connection.token}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2200);
  try {
    const response = await fetch(`${connection.baseUrl}${path}`, { ...options, headers, signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function getLocalPrompts() {
  try {
    const prompts = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(prompts) ? prompts : [];
  } catch {
    return [];
  }
}

function setLocalPrompts(prompts) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(prompts));
}

async function loadLibrary() {
  try {
    const library = await fetchJson("/api/library");
    state.prompts = Array.isArray(library.prompts) ? library.prompts : [];
    state.online = true;
    await setLocalPrompts(state.prompts);
    setStatus(`本地词库 · ${state.prompts.length} 条`, "online");
  } catch {
    state.prompts = await getLocalPrompts();
    state.online = false;
    setStatus("本地词库连接失败 · 当前显示上次缓存，请重试刷新", "offline");
  }
  render();
}

function visiblePrompts() {
  const query = state.query.trim().toLowerCase();
  return state.prompts.filter((prompt) => {
    const categoryMatch = state.category === "全部" || prompt.category === state.category;
    if (!categoryMatch) return false;
    if (!query) return true;
    const haystack = [prompt.title, prompt.description, prompt.text, ...(prompt.tags || [])].join(" ").toLowerCase();
    return haystack.includes(query);
  });
}

function renderCategories() {
  const dynamic = state.prompts.map((prompt) => prompt.category).filter(Boolean);
  const categories = [...new Set([...CATEGORIES, ...dynamic])];
  $("#category-list").innerHTML = categories.map((category) => `
    <button class="category-button ${category === state.category ? "active" : ""}" data-category="${escapeHtml(category)}" type="button">${escapeHtml(category)}</button>
  `).join("");
  $("#prompt-category").innerHTML = categories.filter((category) => category !== "全部").map((category) => `
    <option value="${escapeHtml(category)}">${escapeHtml(category)}</option>
  `).join("");
}

function updateResultCount(count) {
  const headerCount = $("#header-count");
  if (headerCount) {
    headerCount.textContent = state.prompts.length ? `${state.prompts.length} 条` : "";
  }
  const el = $("#result-count");
  if (!el) return;
  const filtering = state.query.trim() !== "" || state.category !== "全部";
  if (filtering) {
    el.textContent = `找到 ${count} 条`;
    el.hidden = false;
  } else {
    el.hidden = true;
  }
}

function renderCards() {
  const prompts = visiblePrompts();
  updateResultCount(prompts.length);
  if (!prompts.length) {
    $("#prompt-list").innerHTML = $("#empty-template").innerHTML;
    return;
  }
  const q = state.query.trim();
  $("#prompt-list").innerHTML = prompts.map((prompt) => {
    const expanded = state.expandedIds.has(prompt.id);
    const tags = (prompt.tags || [])
      .filter(Boolean)
      .map((tag) => `<span class="tag">#${highlightSearch(tag, q)}</span>`)
      .join("");
    const description = prompt.description
      ? `<p class="card-description">${highlightSearch(prompt.description, q)}</p>`
      : "";
    const snippetText = prompt.text.replace(/\s*\n+\s*/g, " ");
    const sourceUrl = getSafeSourceUrl(prompt.sourceUrl);
    return `
      <article class="prompt-card${expanded ? " is-expanded" : ""}" data-id="${escapeHtml(prompt.id)}">
        <div class="card-head">
          <div class="card-head-main">
            <h2 class="card-title">${highlightSearch(prompt.title, q)}</h2>
            ${description}
          </div>
          <button class="copy-button" data-action="copy" type="button">复制</button>
        </div>
        ${expanded ? "" : `<div class="card-snippet" data-action="expand" title="点击展开全文">${formatPromptText(snippetText, q)}</div>`}
        <div class="card-foot">
          <div class="card-meta-tags">
            <span class="category-label"><span class="category-dot" aria-hidden="true"></span>${escapeHtml(prompt.category || "其他")}</span>
            ${tags}
          </div>
          <button class="expand-button" data-action="expand" type="button">${expanded ? "收起 ▴" : "全文 ▾"}</button>
        </div>
        <div class="card-detail" ${expanded ? "" : "hidden"}>
          <pre class="prompt-preview">${formatPromptText(prompt.text, q)}</pre>
          <div class="card-detail-foot">
            <p class="card-source">作者：${escapeHtml(getAuthor(prompt))}${sourceUrl ? ` · <a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener">查看来源</a>` : ""}</p>
            <div class="card-actions-secondary">
              <button data-action="edit" type="button">编辑</button>
              <button data-action="delete" type="button">删除</button>
            </div>
          </div>
        </div>
      </article>
    `;
  }).join("");
}

function render() {
  renderCategories();
  renderCards();
}

function syncSearchControls() {
  const hasQuery = state.query.length > 0;
  const clearBtn = $("#clear-search-button");
  const kbd = $("#shortcut-kbd");
  if (clearBtn) clearBtn.hidden = !hasQuery;
  if (kbd) kbd.hidden = hasQuery || !kbd.textContent;
}

function openEditor(prompt = null) {
  state.editingId = prompt?.id || null;
  $("#list-view").hidden = true;
  $("#editor").hidden = false;
  $("#editor-title").textContent = prompt ? "编辑 Prompt" : "新增 Prompt";
  $("#prompt-title").value = prompt?.title || "";
  $("#prompt-category").value = prompt?.category || (state.category === "全部" ? "学习" : state.category);
  $("#prompt-description").value = prompt?.description || "";
  $("#prompt-tags").value = (prompt?.tags || []).join(", ");
  $("#prompt-author").value = prompt?.author || "";
  $("#prompt-source-url").value = prompt?.sourceUrl || "";
  $("#prompt-text").value = prompt?.text || "";
  $("#prompt-text").focus();
}

function closeEditor() {
  state.editingId = null;
  $("#editor").hidden = true;
  $("#list-view").hidden = false;
  $("#prompt-form").reset();
  const moreFields = $("#editor .more-fields");
  if (moreFields) moreFields.open = false;
}

function formPayload() {
  const form = new FormData($("#prompt-form"));
  const text = String(form.get("text") || "").trim();
  let title = String(form.get("title") || "").trim();
  if (!title && text) {
    const firstLine = text.split(/\n|。|！|？|!|\?|\./)[0].trim();
    title = firstLine.slice(0, 40) || "未命名提示词";
  }
  return {
    title,
    category: String(form.get("category") || "其他").trim(),
    description: String(form.get("description") || "").trim(),
    tags: String(form.get("tags") || "").split(/[,，]/).map((tag) => tag.trim()).filter(Boolean),
    author: String(form.get("author") || "").trim(),
    sourceUrl: String(form.get("sourceUrl") || "").trim(),
    text
  };
}

async function savePrompt(event) {
  event.preventDefault();
  const payload = formPayload();
  if (!payload.title || !payload.text) return;

  if (state.online) {
    const path = state.editingId ? `/api/prompts/${encodeURIComponent(state.editingId)}` : "/api/prompts";
    const method = state.editingId ? "PUT" : "POST";
    try {
      await fetchJson(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      closeEditor();
      await loadLibrary();
      return;
    } catch {
      state.online = false;
      setStatus("保存失败 · 本地服务可能已停止", "offline");
    }
  }

  const now = new Date().toISOString();
  const localPrompt = {
    id: state.editingId || `local-${crypto.randomUUID()}`,
    ...payload,
    createdAt: state.editingId ? (state.prompts.find((item) => item.id === state.editingId)?.createdAt || now) : now,
    updatedAt: now
  };
  const next = state.editingId
    ? state.prompts.map((item) => item.id === state.editingId ? localPrompt : item)
    : [localPrompt, ...state.prompts];
  state.prompts = next;
  await setLocalPrompts(next);
  closeEditor();
  setStatus("已暂存在此应用 · 尚未写入 Markdown，请恢复连接后重新保存", "offline");
  render();
}

async function deletePrompt(prompt) {
  if (!confirm(`确定删除“${prompt.title}”吗？删除本地文件前会自动备份。`)) return;
  if (state.online) {
    try {
      await fetchJson(`/api/prompts/${encodeURIComponent(prompt.id)}`, { method: "DELETE" });
      state.expandedIds.delete(prompt.id);
      await loadLibrary();
      return;
    } catch {
      setStatus("删除失败 · 本地服务可能已停止", "offline");
    }
  }
  const next = state.prompts.filter((item) => item.id !== prompt.id);
  state.prompts = next;
  state.expandedIds.delete(prompt.id);
  await setLocalPrompts(next);
  render();
}

async function copyPrompt(prompt, button) {
  try {
    await navigator.clipboard.writeText(prompt.text);
    button.textContent = "已复制 ✓";
    button.classList.add("copied");
    setTimeout(() => {
      if (!button.isConnected) return;
      button.textContent = "复制";
      button.classList.remove("copied");
    }, 1200);
  } catch {
    setStatus("复制失败 · 请重试", "offline");
  }
}

async function refreshLibrary() {
  await loadLibrary();
}

initTheme();

$("#theme-button").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "warm" : "dark";
  try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch { /* ignore */ }
  applyTheme(next);
});

$("#search-input").addEventListener("input", (event) => {
  state.query = event.target.value;
  syncSearchControls();
  renderCards();
});

$("#clear-search-button").addEventListener("click", () => {
  state.query = "";
  $("#search-input").value = "";
  syncSearchControls();
  renderCards();
  $("#search-input").focus();
});

$("#category-list").addEventListener("click", (event) => {
  const button = event.target.closest("[data-category]");
  if (!button) return;
  state.category = button.dataset.category;
  render();
});

$("#category-list").addEventListener("wheel", (event) => {
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
    $("#category-list").scrollLeft += event.deltaY;
    event.preventDefault();
  }
}, { passive: false });

$("#new-button").addEventListener("click", () => openEditor());
$("#back-button").addEventListener("click", closeEditor);
$("#cancel-button").addEventListener("click", closeEditor);
$("#prompt-form").addEventListener("submit", savePrompt);
$("#sync-button").addEventListener("click", refreshLibrary);

$("#insert-var-button").addEventListener("click", () => {
  const textarea = $("#prompt-text");
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? textarea.value.length;
  const selected = textarea.value.slice(start, end);
  const inner = selected || "待替换内容";
  const snippet = `〖${inner}〗`;
  textarea.value = textarea.value.slice(0, start) + snippet + textarea.value.slice(end);
  textarea.focus();
  textarea.setSelectionRange(start + 1, start + 1 + inner.length);
});

$("#prompt-list").addEventListener("click", async (event) => {
  const actionEl = event.target.closest("[data-action]");
  if (!actionEl) return;
  const card = actionEl.closest("[data-id]");
  const prompt = state.prompts.find((item) => item.id === card?.dataset.id);
  if (!prompt) return;
  const action = actionEl.dataset.action;
  if (action === "copy") await copyPrompt(prompt, actionEl);
  if (action === "edit") openEditor(prompt);
  if (action === "delete") await deletePrompt(prompt);
  if (action === "expand") {
    if (state.expandedIds.has(prompt.id)) {
      state.expandedIds.delete(prompt.id);
    } else {
      state.expandedIds.add(prompt.id);
    }
    renderCards();
  }
});

window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.isComposing) return;
  const editor = $("#editor");
  if (editor && !editor.hidden) {
    event.preventDefault();
    closeEditor();
    return;
  }
  if (window.desktopApi && typeof window.desktopApi.hideWindow === "function") {
    event.preventDefault();
    window.desktopApi.hideWindow();
  }
});

loadLibrary();

// ===== 桌面端交互 =====
if (window.desktopApi) {
  // 快捷键唤出后聚焦搜索框
  if (typeof window.desktopApi.onFocusSearch === "function") {
    window.desktopApi.onFocusSearch(() => {
      const editor = $("#editor");
      if (editor && !editor.hidden) return;
      const input = $("#search-input");
      if (input) { input.focus(); input.select(); }
    });
  }
  // 把词库路径 + 快捷键收进「打开文件夹」按钮与搜索框提示里
  const refreshInfoBar = async () => {
    const btn = $("#open-folder-button");
    const kbd = $("#shortcut-kbd");
    const parts = [];
    if (typeof window.desktopApi.getConfig === "function") {
      const config = await window.desktopApi.getConfig();
      if (config && config.promptsDir) parts.push(config.promptsDir);
    }
    if (typeof window.desktopApi.getShortcut === "function") {
      const r = await window.desktopApi.getShortcut();
      if (r && r.shortcut) {
        const displayShortcut = r.shortcut.replace(/Control/g, "Ctrl");
        parts.push(`按 ${displayShortcut} 随时唤出`);
        if (kbd) kbd.textContent = displayShortcut;
      }
    }
    if (btn) btn.title = parts.join("\n");
    syncSearchControls();
  };
  refreshInfoBar();
  // 打开所在文件夹
  if (typeof window.desktopApi.openPromptsDir === "function") {
    const openBtn = $("#open-folder-button");
    if (openBtn) openBtn.addEventListener("click", () => window.desktopApi.openPromptsDir());
  }
  // 词库路径切换后自动刷新
  if (typeof window.desktopApi.onLibraryChanged === "function") {
    window.desktopApi.onLibraryChanged(() => {
      loadLibrary();
      refreshInfoBar();
    });
  }
  // 快捷键修改后刷新提示
  if (typeof window.desktopApi.onShortcutChanged === "function") {
    window.desktopApi.onShortcutChanged(() => refreshInfoBar());
  }
  // 顶部「更改路径」按钮
  if (typeof window.desktopApi.selectFolder === "function") {
    const folderBtn = $("#change-folder-button");
    if (folderBtn) {
      folderBtn.hidden = false;
      folderBtn.addEventListener("click", async () => { await window.desktopApi.selectFolder(); });
    }
  }
}

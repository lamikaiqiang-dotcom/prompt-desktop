const STORAGE_KEY = "localPrompts";
const CATEGORIES = ["全部", "问清问题", "学习", "解决问题", "决策", "认识自己", "其他"];

const state = {
  prompts: [],
  category: "全部",
  query: "",
  editingId: null,
  online: false
};

const $ = (selector) => document.querySelector(selector);
let connection = null;

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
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
  element.className = `status ${kind}`;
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
  const primary = categories.slice(0, 4);
  const more = categories.slice(4);
  $("#category-list").innerHTML = primary.map((category) => `
    <button class="category-button ${category === state.category ? "active" : ""}" data-category="${escapeHtml(category)}" type="button">${escapeHtml(category)}</button>
  `).join("") + (more.length ? `<select class="category-more ${more.includes(state.category) ? "active" : ""}" aria-label="更多分类"><option value="" disabled ${more.includes(state.category) ? "" : "selected"}>更多</option>${more.map(category => `<option value="${escapeHtml(category)}" ${state.category === category ? "selected" : ""}>${escapeHtml(category)}</option>`).join("")}</select>` : "");
  $("#prompt-category").innerHTML = categories.filter((category) => category !== "全部").map((category) => `
    <option value="${escapeHtml(category)}">${escapeHtml(category)}</option>
  `).join("");
}

function updateResultCount(count) {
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
  $("#prompt-list").innerHTML = prompts.map((prompt) => {
    const tags = (prompt.tags || []).filter(Boolean).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("");
    const description = prompt.description ? `<p class="card-description">${escapeHtml(prompt.description)}</p>` : "";
    const noDescClass = prompt.description ? "" : " no-desc";
    return `
      <article class="prompt-card${noDescClass}" data-id="${escapeHtml(prompt.id)}">
        <div class="card-meta"><span class="category-label">${escapeHtml(prompt.category || "其他")}</span></div>
        <h2 class="card-title">${escapeHtml(prompt.title)}</h2>
        ${description}
        <div class="card-actions">
          <button class="copy-button" data-action="copy" type="button">复制</button>
          <button class="expand-button" data-action="expand" type="button">全文 ▾</button>
        </div>
        <div class="card-detail" hidden>
          <pre class="prompt-preview">${escapeHtml(prompt.text)}</pre>
          <div class="tag-list">${tags}</div>
          <p class="card-source">作者：${escapeHtml(getAuthor(prompt))}${getSafeSourceUrl(prompt.sourceUrl) ? ` · <a href="${escapeHtml(getSafeSourceUrl(prompt.sourceUrl))}" target="_blank" rel="noopener">查看来源</a>` : ""}</p>
          <div class="card-actions-secondary">
            <button data-action="edit" type="button">编辑</button>
            <button data-action="delete" type="button">删除</button>
          </div>
          <div class="card-detail-actions">
            <button class="copy-button" data-action="copy" type="button">复制 Prompt</button>
            <button class="expand-button" data-action="expand" type="button">收起 ▴</button>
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

function openEditor(prompt = null) {
  state.editingId = prompt?.id || null;
  $("#editor").hidden = false;
  $("#editor-title").textContent = prompt ? "编辑 Prompt" : "新增 Prompt";
  $("#prompt-title").value = prompt?.title || "";
  $("#prompt-category").value = prompt?.category || (state.category === "全部" ? "学习" : state.category);
  $("#prompt-description").value = prompt?.description || "";
  $("#prompt-tags").value = (prompt?.tags || []).join(", ");
  $("#prompt-author").value = prompt ? getAuthor(prompt) : "";
  $("#prompt-source-url").value = prompt?.sourceUrl || "";
  $("#prompt-text").value = prompt?.text || "";
  $("#prompt-title").focus();
}

function closeEditor() {
  state.editingId = null;
  $("#editor").hidden = true;
  $("#prompt-form").reset();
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
    tags: String(form.get("tags") || "").split(",").map((tag) => tag.trim()).filter(Boolean),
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
      await loadLibrary();
      return;
    } catch {
      setStatus("删除失败 · 本地服务可能已停止", "offline");
    }
  }
  const next = state.prompts.filter((item) => item.id !== prompt.id);
  state.prompts = next;
  await setLocalPrompts(next);
  render();
}

async function copyPrompt(prompt, button) {
  try {
    await navigator.clipboard.writeText(prompt.text);
    const original = button.textContent;
    button.textContent = "已复制 ✓";
    setTimeout(() => { button.textContent = original; }, 1200);
  } catch {
    setStatus("复制失败 · 请重试", "offline");
  }
}

async function refreshLibrary() {
  await loadLibrary();
}

$("#category-list").addEventListener("change", (event) => {
  if (!event.target.matches(".category-more")) return;
  state.category = event.target.value;
  render();
});
$("#search-input").addEventListener("input", (event) => { state.query = event.target.value; renderCards(); });
$("#category-list").addEventListener("click", (event) => {
  const button = event.target.closest("[data-category]");
  if (!button) return;
  state.category = button.dataset.category;
  render();
});
$("#new-button").addEventListener("click", () => openEditor());
$("#cancel-button").addEventListener("click", closeEditor);
$("#prompt-form").addEventListener("submit", savePrompt);
$("#sync-button").addEventListener("click", refreshLibrary);
$("#prompt-list").addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const card = button.closest("[data-id]");
  const prompt = state.prompts.find((item) => item.id === card?.dataset.id);
  if (!prompt) return;
  if (button.dataset.action === "copy") await copyPrompt(prompt, button);
  if (button.dataset.action === "edit") openEditor(prompt);
  if (button.dataset.action === "delete") await deletePrompt(prompt);
  if (button.dataset.action === "expand") {
    const detail = card.querySelector(".card-detail");
    if (!detail) return;
    const opening = detail.hidden;
    detail.hidden = !opening;
    card.querySelectorAll("[data-action='expand']").forEach((btn) => {
      btn.textContent = opening ? "收起 ▴" : "全文 ▾";
    });
  }
});

loadLibrary();

// ===== 桌面端交互 =====
if (window.desktopApi) {
  // 快捷键唤出后聚焦搜索框
  if (typeof window.desktopApi.onFocusSearch === "function") {
    window.desktopApi.onFocusSearch(() => {
      const input = $("#search-input");
      if (input) { input.focus(); input.select(); }
    });
  }
  // 把词库路径 + 快捷键收进「打开文件夹」按钮的提示里
  const refreshInfoBar = async () => {
    const btn = $("#open-folder-button");
    if (!btn) return;
    const parts = [];
    if (typeof window.desktopApi.getConfig === "function") {
      const config = await window.desktopApi.getConfig();
      if (config && config.promptsDir) parts.push(config.promptsDir);
    }
    if (typeof window.desktopApi.getShortcut === "function") {
      const r = await window.desktopApi.getShortcut();
      if (r && r.shortcut) parts.push(`按 ${r.shortcut.replace(/Control/g, "Ctrl")} 随时唤出`);
    }
    btn.title = parts.join("\n");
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
  // 主窗口顶部加「更改路径」按钮
  if (typeof window.desktopApi.selectFolder === "function") {
    const actions = document.querySelector(".topbar-actions") || document.querySelector(".topbar");
    if (actions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "icon-button";
      btn.title = "更改提示词库位置";
      btn.textContent = "📁";
      btn.style.fontSize = "14px";
      btn.addEventListener("click", async () => { await window.desktopApi.selectFolder(); });
      actions.appendChild(btn);
    }
  }
}

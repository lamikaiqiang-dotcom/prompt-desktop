"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 37241;

function cleanText(value, max = 100000) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function parseScalar(raw) {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  if (value.startsWith('"') && value.endsWith('"')) {
    try { return JSON.parse(value); } catch { return value.slice(1, -1); }
  }
  if (value.startsWith("[")) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map((item) => String(item));
    } catch { /* 数组解析失败则按普通字符串处理 */ }
  }
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  return value;
}

function parsePromptFile(filePath) {
  const content = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  const lines = content.split(/\r?\n/);
  const metadata = {};
  let body = content.trim();

  if (lines.length > 0 && lines[0].trim() === "---") {
    let end = -1;
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === "---") { end = i; break; }
    }
    if (end >= 0) {
      for (let i = 1; i < end; i++) {
        const match = lines[i].match(/^\s*([^:#][^:]*):\s*(.*)$/);
        if (!match) continue;
        const key = match[1].trim();
        if (!match[2].trim()) {
          const items = [];
          while (i + 1 < end && /^\s+-\s+/.test(lines[i + 1])) {
            items.push(parseScalar(lines[++i].replace(/^\s+-\s+/, "")));
          }
          metadata[key] = items.length ? items : "";
        } else metadata[key] = parseScalar(match[2]);
      }
      body = lines.slice(end + 1).join("\n").trim();
    }
  }

  const title = cleanText(metadata.title, 80) || path.basename(filePath, ".md");
  const id = cleanText(metadata.id, 200) || path.basename(filePath, ".md");
  const tags = Array.isArray(metadata.tags)
    ? metadata.tags.map((tag) => cleanText(tag, 40)).filter(Boolean).slice(0, 20)
    : [];
  const author = cleanText(Array.isArray(metadata.author) ? metadata.author.join(', ') : metadata.author, 200);

  return {
    id,
    title,
    category: cleanText(metadata.category, 40) || "其他",
    description: cleanText(metadata.description, 160),
    tags,
    author,
    source: author,
    sourceUrl: cleanText(metadata.sourceUrl || metadata.source || metadata.url, 1000),
    text: body,
    createdAt: cleanText(metadata.createdAt, 100),
    updatedAt: cleanText(metadata.updatedAt, 100),
    _file: filePath
  };
}

function quote(value) {
  const text = String(value ?? "");
  return '"' + text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r/g, "").replace(/\n/g, "\\n") + '"';
}

function serializePrompt(prompt) {
  const now = new Date().toISOString();
  const tags = Array.isArray(prompt.tags)
    ? prompt.tags.map((tag) => cleanText(tag, 40)).filter(Boolean).slice(0, 20)
    : [];
  const lines = [
    "---",
    `id: ${quote(prompt.id)}`,
    `title: ${quote(prompt.title)}`,
    `category: ${quote(cleanText(prompt.category, 40) || "其他")}`,
    `tags: ${JSON.stringify(tags)}`,
    `description: ${quote(cleanText(prompt.description, 160))}`,
    `author: ${quote(cleanText(prompt.author, 200))}`,
    `sourceUrl: ${quote(cleanText(prompt.sourceUrl, 1000))}`,
    `createdAt: ${quote(prompt.createdAt || now)}`,
    `updatedAt: ${quote(now)}`,
    "---",
    "",
    cleanText(prompt.text)
  ];
  return lines.join("\n") + "\n";
}

function safeFileName(title) {
  const name = String(title ?? "").trim().replace(/[<>:"/\\|?*]/g, "_").trim();
  return name || "未命名提示词";
}

function writeFileAtomic(file, content) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, content, "utf8");
  fs.renameSync(temporary, file);
}

function cleanPrompt(input, previous = {}) {
  const title = cleanText(input.title, 80);
  const text = cleanText(input.text);
  if (!title || !text) throw new Error("title 和 text 不能为空");
  const now = new Date().toISOString();
  const tags = Array.isArray(input.tags)
    ? input.tags.map((tag) => cleanText(tag, 40)).filter(Boolean).slice(0, 20)
    : [];
  return {
    id: previous.id || input.id || crypto.randomUUID(),
    title,
    category: cleanText(input.category, 40) || "其他",
    description: cleanText(input.description, 160),
    tags,
    author: cleanText(input.author, 200) || cleanText(previous.author, 200) || cleanText(input.source, 200),
    sourceUrl: cleanText(input.sourceUrl, 1000),
    text,
    createdAt: previous.createdAt || input.createdAt || now,
    updatedAt: now
  };
}

function createStore(options = {}) {
  const host = options.host || DEFAULT_HOST;
  const port = Number(options.port ?? DEFAULT_PORT);
  const apiToken = String(options.apiToken || crypto.randomUUID());
  let dataDir = path.resolve(options.dataDir || path.join(process.cwd(), "data"));
  let promptsDir = path.resolve(options.promptsDir || path.join(process.cwd(), "提示词库"));

  function ensureDataDir() {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  function readPrompts() {
    if (!fs.existsSync(promptsDir)) return [];
    const names = fs.readdirSync(promptsDir).filter((name) => /\.md$/i.test(name));
    const prompts = [];
    for (const name of names) {
      const filePath = path.join(promptsDir, name);
      try {
        const prompt = parsePromptFile(filePath);
        if (prompt.text) prompts.push(prompt);
      } catch { /* 跳过无法解析的文件 */ }
    }
    return prompts;
  }

  function publicPrompts() {
    return readPrompts().map(({ _file, ...rest }) => rest);
  }

  function findPromptById(id) {
    return readPrompts().find((prompt) => prompt.id === id) || null;
  }

  function writePromptFile(prompt, existingPath) {
    if (!fs.existsSync(promptsDir)) fs.mkdirSync(promptsDir, { recursive: true });
    let target = existingPath || null;
    if (!target) {
      const base = safeFileName(prompt.title);
      target = path.join(promptsDir, `${base}.md`);
      let counter = 2;
      while (fs.existsSync(target)) {
        try {
          const existing = parsePromptFile(target);
          if (existing && existing.id === prompt.id) break;
        } catch { /* 忽略解析失败，继续找新名字 */ }
        target = path.join(promptsDir, `${base} (${counter}).md`);
        counter++;
      }
    }
    writeFileAtomic(target, serializePrompt(prompt));
    return target;
  }

  function deletePromptFile(id) {
    const prompt = findPromptById(id);
    if (!prompt || !prompt._file) return false;
    const backupDir = path.join(dataDir, "backup");
    fs.mkdirSync(backupDir, { recursive: true });
    const backupName = `${Date.now()}_${path.basename(prompt._file)}`;
    fs.copyFileSync(prompt._file, path.join(backupDir, backupName));
    fs.unlinkSync(prompt._file);
    return true;
  }

  function sendJson(response, status, payload) {
    const body = JSON.stringify(payload);
    response.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(body),
      "Access-Control-Allow-Origin": "null",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
      "Cache-Control": "no-store"
    });
    response.end(body);
  }

  function sendError(response, status, message) {
    sendJson(response, status, { ok: false, error: message });
  }

  function readBody(request) {
    return new Promise((resolve, reject) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk) => {
        body += chunk;
        if (body.length > 120000) reject(new Error("请求内容过大"));
      });
      request.on("end", () => {
        try { resolve(body ? JSON.parse(body) : {}); }
        catch { reject(new Error("请求不是有效 JSON")); }
      });
      request.on("error", reject);
    });
  }

  function route(request, response) {
    const url = new URL(request.url, `http://${host}:${port}`);
    const pathname = url.pathname;

    if (request.method === "OPTIONS") return sendJson(response, 204, {});
    if (request.headers.authorization !== `Bearer ${apiToken}`) {
      return sendError(response, 401, "未授权访问");
    }
    if (request.method === "GET" && pathname === "/api/health") {
      return sendJson(response, 200, { ok: true, service: "prompt-library", host, port, dataDir, promptsDir });
    }
    if (request.method === "GET" && pathname === "/api/library") {
      return sendJson(response, 200, { ok: true, prompts: publicPrompts() });
    }
    if (request.method === "POST" && pathname === "/api/prompts") {
      return readBody(request).then((input) => {
        const prompt = cleanPrompt(input);
        const file = writePromptFile(prompt, null);
        return sendJson(response, 201, { ok: true, prompt, file: path.basename(file) });
      }).catch((error) => sendError(response, 400, error.message));
    }
    if (pathname.startsWith("/api/prompts/")) {
      const id = decodeURIComponent(pathname.slice("/api/prompts/".length));
      const existing = findPromptById(id);
      if (request.method === "PUT") {
        if (!existing) return sendError(response, 404, "Prompt 不存在");
        return readBody(request).then((input) => {
          const prompt = cleanPrompt({ ...existing, ...input, id }, existing);
          const file = writePromptFile(prompt, existing._file);
          return sendJson(response, 200, { ok: true, prompt, file: path.basename(file) });
        }).catch((error) => sendError(response, 400, error.message));
      }
      if (request.method === "DELETE") {
        if (!existing) return sendError(response, 404, "Prompt 不存在");
        const removed = existing;
        const ok = deletePromptFile(id);
        if (!ok) return sendError(response, 500, "删除失败");
        return sendJson(response, 200, { ok: true, removed: { id: removed.id, title: removed.title } });
      }
    }
    return sendError(response, 404, "接口不存在");
  }

  function start() {
    ensureDataDir();
    const server = http.createServer((request, response) => {
      try {
        Promise.resolve(route(request, response)).catch((error) => sendError(response, 500, error.message));
      } catch (error) {
        sendError(response, 500, error.message);
      }
    });
    server.listen(port, host, () => {
      const address = server.address();
      const listeningPort = typeof address === "object" && address ? address.port : port;
      console.log(`Prompt 库服务已启动：http://${host}:${listeningPort}`);
      console.log(`提示词库目录：${promptsDir}`);
      console.log(`数据目录：${dataDir}`);
    });
    return server;
  }

  return {
    start,
    setPromptsDir(dir) { promptsDir = path.resolve(dir); },
    setDataDir(dir) { dataDir = path.resolve(dir); ensureDataDir(); },
    get promptsDir() { return promptsDir; },
    get dataDir() { return dataDir; },
    get host() { return host; },
    get port() { return port; },
    readPrompts,
    publicPrompts
  };
}

module.exports = { createStore, parsePromptFile, serializePrompt, cleanPrompt };

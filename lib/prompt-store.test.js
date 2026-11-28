const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parsePromptFile, serializePrompt, createStore } = require('./prompt-store');

test('普通 Markdown、Obsidian 属性与标准字段回读', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-import-'));
  try {
    const file = path.join(root, '普通笔记.md');
    fs.writeFileSync(file, '# 我的指令\n完整正文');
    assert.equal(parsePromptFile(file).title, '普通笔记');
    assert.equal(parsePromptFile(file).text, '# 我的指令\n完整正文');
    fs.writeFileSync(file, '\uFEFF---\ntitle: "带\\\"引号"\ntags:\n  - 学习\n  - "思考"\nauthor:\n  - 小明\nurl: https://example.com\n---\n仅提示词正文');
    const parsed = parsePromptFile(file);
    assert.equal(parsed.title, '带"引号');
    assert.deepEqual(parsed.tags, ['学习', '思考']);
    assert.equal(parsed.author, '小明');
    assert.equal(parsed.sourceUrl, 'https://example.com');
    assert.equal(parsed.text, '仅提示词正文');
    fs.writeFileSync(file, serializePrompt({ ...parsed, title: '引号"和反斜线\\', tags: [] }));
    assert.equal(parsePromptFile(file).title, '引号"和反斜线\\');
    const store = createStore({ promptsDir: root, dataDir: path.join(root, 'data') });
    assert.equal(store.publicPrompts().length, 1);
    fs.renameSync(file, path.join(root, '普通笔记.MD'));
    assert.equal(store.publicPrompts().length, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('本地接口必须鉴权，并能完成新增、读取和删除', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-api-'));
  const promptsDir = path.join(root, 'prompts');
  const dataDir = path.join(root, 'data');
  const token = 'test-token';
  fs.mkdirSync(promptsDir, { recursive: true });
  const store = createStore({ host: '127.0.0.1', port: 0, promptsDir, dataDir, apiToken: token });
  const server = store.start();

  try {
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const unauthorized = await fetch(`${baseUrl}/api/library`);
    assert.equal(unauthorized.status, 401);

    const createdResponse = await fetch(`${baseUrl}/api/prompts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '接口测试', category: '学习', text: '测试正文' })
    });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();

    const libraryResponse = await fetch(`${baseUrl}/api/library`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const library = await libraryResponse.json();
    assert.equal(library.prompts.length, 1);
    assert.equal(library.prompts[0].title, '接口测试');

    const deletedResponse = await fetch(`${baseUrl}/api/prompts/${encodeURIComponent(created.prompt.id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(deletedResponse.status, 200);
    assert.equal(store.publicPrompts().length, 0);
    assert.equal(fs.readdirSync(path.join(dataDir, 'backup')).length, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parsePromptFile, serializePrompt, cleanPrompt, createStore } = require('./prompt-store');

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

test('保留 Obsidian 自定义 frontmatter 属性、流式数组、大写 .MD 后缀与清空 author', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-obsidian-'));
  const promptsDir = path.join(root, 'prompts');
  const dataDir = path.join(root, 'data');
  const token = 'obsidian-token';
  fs.mkdirSync(promptsDir, { recursive: true });

  const flowUnquoted = path.join(promptsDir, '无引号数组.md');
  fs.writeFileSync(flowUnquoted, '---\ntags: [学习, 思考]\n---\n无引号标签正文\n');
  assert.deepEqual(parsePromptFile(flowUnquoted).tags, ['学习', '思考']);

  const flowSingleQuoted = path.join(promptsDir, '单引号数组.md');
  fs.writeFileSync(flowSingleQuoted, "---\ntags: ['提问', '复盘,总结', 'it''s ok']\n---\n单引号标签正文\n");
  assert.deepEqual(parsePromptFile(flowSingleQuoted).tags, ['提问', '复盘,总结', "it's ok"]);

  const upperFile = path.join(promptsDir, '大写后缀笔记.MD');
  fs.writeFileSync(upperFile, [
    '---',
    'category: 学习',
    'tags: [提问, 复盘]',
    'author: 原作者',
    'aliases:',
    '  - 别名一',
    '  - 别名二',
    'type: prompt',
    'status: active',
    'cssclasses: [card, wide]',
    '---',
    '原始正文'
  ].join('\n'));

  const parsedUpper = parsePromptFile(upperFile);
  assert.equal(parsedUpper.title, '大写后缀笔记');
  assert.equal(parsedUpper.id, '大写后缀笔记');
  assert.deepEqual(parsedUpper.tags, ['提问', '复盘']);
  assert.equal(parsedUpper.author, '原作者');

  const cleared = cleanPrompt({ ...parsedUpper, author: '' }, parsedUpper);
  assert.equal(cleared.author, '');

  const store = createStore({ host: '127.0.0.1', port: 0, promptsDir, dataDir, apiToken: token });
  const server = store.start();
  try {
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const updateResponse = await fetch(`${baseUrl}/api/prompts/${encodeURIComponent('大写后缀笔记')}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '大写后缀笔记',
        category: '决策',
        tags: ['提问', '复盘'],
        author: '',
        text: '更新后的正文'
      })
    });
    assert.equal(updateResponse.status, 200);
    const updated = await updateResponse.json();
    assert.equal(updated.prompt.author, '');
    assert.equal(updated.prompt._extraFrontmatter, undefined);
    assert.equal(updated.prompt._file, undefined);

    const savedContent = fs.readFileSync(upperFile, 'utf8');
    assert.match(savedContent, /^aliases:\n  - 别名一\n  - 别名二$/m);
    assert.match(savedContent, /^type: prompt$/m);
    assert.match(savedContent, /^status: active$/m);
    assert.match(savedContent, /^cssclasses: \[card, wide\]$/m);
    assert.equal(parsePromptFile(upperFile).author, '');
    assert.equal(parsePromptFile(upperFile).text, '更新后的正文');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('端口冲突时通过错误回调容错而不抛出未捕获异常', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-port-'));
  const promptsDir1 = path.join(root, 'p1');
  const promptsDir2 = path.join(root, 'p2');
  fs.mkdirSync(promptsDir1, { recursive: true });
  fs.mkdirSync(promptsDir2, { recursive: true });

  const store1 = createStore({ host: '127.0.0.1', port: 0, promptsDir: promptsDir1, dataDir: path.join(root, 'd1'), apiToken: 't1' });
  const server1 = store1.start();
  try {
    await new Promise((resolve, reject) => {
      server1.once('listening', resolve);
      server1.once('error', reject);
    });
    const occupiedPort = server1.address().port;

    const store2 = createStore({ host: '127.0.0.1', port: occupiedPort, promptsDir: promptsDir2, dataDir: path.join(root, 'd2'), apiToken: 't2' });
    let capturedError = null;
    const server2 = store2.start((error) => { capturedError = error; });
    await new Promise((resolve) => server2.once('error', resolve));
    assert.ok(capturedError);
    assert.equal(capturedError.code, 'EADDRINUSE');
  } finally {
    await new Promise((resolve) => server1.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

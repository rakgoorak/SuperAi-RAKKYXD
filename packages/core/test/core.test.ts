import test from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { BashTool } from '../src/tools/BashTool.js';
import { ViewFileTool, WriteFileTool, ReplaceFileContentTool, GlobSearchTool, GrepSearchTool } from '../src/tools/FileTools.js';
import { GitTool } from '../src/tools/GitTool.js';
import { createProvider } from '../src/providers/index.js';
import { AgentLoop } from '../src/agent/AgentLoop.js';
import { BrowserLoginManager } from '../src/providers/BrowserLogin.js';

test('BashTool executes commands cleanly', async () => {
  const tool = new BashTool();
  const isWindows = process.platform === 'win32';
  const command = isWindows ? 'echo CORE_TOOL_OK' : 'echo CORE_TOOL_OK';
  const result = await tool.execute({ command });
  assert.ok(result.success);
  assert.ok(result.output.includes('CORE_TOOL_OK'));
});

test('FileTools reads and writes files', async () => {
  const tempFile = path.join(os.tmpdir(), `test-file-${Date.now()}.txt`);
  const writeTool = new WriteFileTool();
  const viewTool = new ViewFileTool();

  const writeRes = await writeTool.execute({ filePath: tempFile, content: 'Testing 1 2 3' }, { cwd: os.tmpdir() });
  assert.ok(writeRes.success);

  const viewRes = await viewTool.execute({ filePath: tempFile }, { cwd: os.tmpdir() });
  assert.ok(viewRes.success);
  assert.ok(viewRes.output.includes('Testing 1 2 3'));

  if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
});

test('createProvider instantiates MockProvider', async () => {
  const provider = createProvider({ provider: 'mock' });
  const response = await provider.generate([{ role: 'user', content: 'hello' }]);
  assert.ok(response.text.length > 0);
});

test('AgentLoop processes turn with mock provider', async () => {
  const provider = createProvider({ provider: 'mock' });
  const loop = new AgentLoop(
    { id: 'agent-1', name: 'Tester', role: 'Tester Agent', systemPrompt: 'You test things.' },
    provider,
    []
  );
  const result = await loop.run('Write a function', { cwd: process.cwd() });
  assert.ok(result.success);
  assert.ok(result.output);
});

test('BrowserLoginManager initializes correctly', () => {
  const manager = new BrowserLoginManager();
  assert.ok(manager);
});

test('file tools stay in the project folder, links included', async () => {
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'superai-tools-')), cwd = path.join(base, 'project'), secret = path.join(base, 'secret.txt');
  try {
    await fsp.mkdir(cwd); await fsp.writeFile(secret, 'key');
    await fsp.symlink(base, path.join(cwd, 'out'), 'junction');
    const outside = [secret, '../secret.txt', 'out/secret.txt', ...(process.platform === 'win32' ? ['\\\\server\\share\\x', '//server/share/x'] : ['/etc/hosts'])];
    for (const filePath of outside) {
      assert.match((await new ViewFileTool().execute({ filePath }, { cwd })).error || '', /outside the project/, filePath);
      assert.match((await new WriteFileTool().execute({ filePath, content: 'x' }, { cwd })).error || '', /outside the project/, filePath);
      assert.match((await new ReplaceFileContentTool().execute({ filePath, targetContent: 'key', replacementContent: 'x' }, { cwd })).error || '', /outside the project/, filePath);
    }
    assert.equal(await fsp.readFile(secret, 'utf8'), 'key');
    assert.equal((await new WriteFileTool().execute({ filePath: 'new/deep/a.txt', content: 'price: X' }, { cwd })).success, true);
    // "$&" and "$1" are plain text in a replacement.
    assert.equal((await new ReplaceFileContentTool().execute({ filePath: path.join(cwd, 'new', 'deep', 'a.txt'), targetContent: 'X', replacementContent: "$& $1 $'" }, { cwd })).success, true);
    assert.equal(await fsp.readFile(path.join(cwd, 'new/deep/a.txt'), 'utf8'), "price: $& $1 $'");
  } finally { await fsp.rm(base, { recursive: true, force: true }); }
});

test('glob and text search find what was asked for', async () => {
  const cwd = await fsp.mkdtemp(path.join(os.tmpdir(), 'superai-search-'));
  try {
    for (const [name, text] of [['a.ts', 'call foo(1)'], ['src/b.ts', 'x'], ['src/c.json', '{}'], ['src/deep/d.tsx', 'y'], ['big.txt', 'foo('.repeat(700_000)]]) {
      await fsp.mkdir(path.dirname(path.join(cwd, name)), { recursive: true }); await fsp.writeFile(path.join(cwd, name), text);
    }
    const glob = async (pattern: string) => (await new GlobSearchTool().execute({ pattern }, { cwd })).metadata!.files.sort();
    assert.deepEqual(await glob('**/*.ts'), ['a.ts', 'src/b.ts']);
    assert.deepEqual(await glob('*.ts'), ['a.ts', 'src/b.ts']);
    assert.deepEqual(await glob('src/*.{ts,json}'), ['src/b.ts', 'src/c.json']);
    assert.deepEqual(await glob('src/**'), ['src/b.ts', 'src/c.json', 'src/deep/d.tsx']);
    assert.equal((await new GrepSearchTool().execute({ query: 'foo(' }, { cwd })).output, 'a.ts:1: call foo(1)');
  } finally { await fsp.rm(cwd, { recursive: true, force: true }); }
});

test('git gets a commit message exactly as written, and keeps a worktree with unsaved work', async () => {
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'superai-git-')), cwd = path.join(base, 'repo'), tree = path.join(base, 'tree');
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
  try {
    await fsp.mkdir(cwd); git('init', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@example.test'); git('config', 'commit.gpgsign', 'false');
    await fsp.writeFile(path.join(cwd, 'a.txt'), '1');
    const tool = new GitTool(), message = 'fix "quotes" & %PATH% $(whoami) `id`\n\nแก้ไข';
    assert.equal((await tool.execute({ action: 'commit', message }, { cwd })).error, undefined);
    assert.equal(git('log', '-1', '--format=%B'), message);
    assert.equal((await tool.execute({ action: 'create_worktree', path: tree, branchName: '--detach' }, { cwd })).success, false);
    assert.equal((await tool.execute({ action: 'create_worktree', path: tree, branchName: 'side' }, { cwd })).success, true);
    await fsp.writeFile(path.join(tree, 'work.txt'), 'unsaved');
    assert.equal((await tool.execute({ action: 'remove_worktree', path: tree }, { cwd })).success, false);
    assert.equal(await fsp.readFile(path.join(tree, 'work.txt'), 'utf8'), 'unsaved');
  } finally { await fsp.rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

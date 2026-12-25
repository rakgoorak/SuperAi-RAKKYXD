import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { ACCESS_COOKIE, StudioServer } from '../server/StudioServer.js';
import { BROWSER_TOOLS, READ_ONLY_BROWSER_TOOLS, browserToolsFor, isAppAddress, setBrowserBase } from '../server/BrowserTools.js';
import { chatArguments, claudeLiveArguments } from '../server/CliChat.js';
import { projectChanges, projectFile } from '../server/ProjectChanges.js';
import { workingContext } from '../server/WorkingContext.js';
import { createCheckpointAsync, restoreCheckpointAsync } from '../server/Checkpoints.js';
import { createWorktree, mergeWorktree } from '../server/GitWorktrees.js';
import { listProjectFiles } from '../server/ProjectFiles.js';
import { findExecutable } from '../server/CliCatalog.js';
import { OutsideProjectError, resolvePreviewPath } from '../server/PreviewFiles.js';
import { systemProgram } from '../server/SystemPrograms.js';

const temp = async (name: string, work: (dir: string) => Promise<void>) => {
  const dir = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), `superai-${name}-`)));
  try { await work(dir); } finally { await fsp.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
};
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
const repo = (dir: string) => {
  git(dir, 'init', '-b', 'main'); git(dir, 'config', 'user.name', 'T'); git(dir, 'config', 'user.email', 't@example.test'); git(dir, 'config', 'commit.gpgsign', 'false');
};
/** Status of a request sent exactly as given (fetch tidies paths and hides headers). */
const status = (port: number, url: string, headers: Record<string, string> = {}, method = 'GET') => new Promise<number>((resolve, reject) => {
  http.request({ host: '127.0.0.1', port, path: url, method, headers }, res => { res.resume(); resolve(res.statusCode!); }).on('error', reject).end();
});

test('only the window with this run\'s key may use the server', () => temp('key', async dir => {
  const server = new StudioServer({ port: 0, customWorkspacePath: path.join(dir, 'workspaces.json'), accessKey: 'right-key' });
  await server.start();
  try {
    const port = server.getPort(), key = { Cookie: `other=1; ${ACCESS_COOKIE}=right-key` };
    assert.equal(await status(port, '/api/workspaces', key), 200);
    for (const [url, headers] of [
      ['/api/workspaces', {}], ['/API/workspaces', {}], ['//api/workspaces', {}], ['/api/workspaces', { Cookie: `${ACCESS_COOKIE}=wrong` }], ['/api/workspaces', { Cookie: `${ACCESS_COOKIE}=` }],
    ] as [string, Record<string, string>][]) assert.notEqual(await status(port, url, headers), 200, `${url} ${JSON.stringify(headers)}`);
    assert.equal(await status(port, '/api/workspaces', { ...key, Origin: 'http://localhost:5173' }), 403, 'a development server is no part of the installed app');
    // The AI's browser tools have a token of their own: refused by that check, not by the key.
    assert.notEqual(await status(port, '/api/browser-tool', {}, 'POST'), 200);
    const socket = (headers: Record<string, string>) => new Promise<string>(resolve => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
      ws.on('open', () => { ws.close(); resolve('open'); }); ws.on('error', () => resolve('refused'));
    });
    assert.equal(await socket({}), 'refused');
  } finally { await server.stop(); }
}));

test('the AI\'s browser cannot open the app itself', () => {
  setBrowserBase('http://127.0.0.1:4555');
  for (const url of ['http://127.0.0.1:4555/', 'http://localhost:4555/api/x', 'http://LOCALHOST.:4555', 'http://a.localhost:4555', 'http://[::1]:4555', 'http://0.0.0.0:4555', 'http://0x7f.1:4555', 'http://2130706433:4555', 'http://127.9.9.9:4555', 'http://[::ffff:127.0.0.1]:4555', 'ws://localhost:4555/ws'])
    assert.equal(isAppAddress(url), true, url);
  for (const url of ['http://localhost:3000', 'https://example.com', 'http://example.com:4555', 'about:blank', 'not a url']) assert.equal(isAppAddress(url), false, url);
});

test('browser tools follow the permission of the chat', () => {
  assert.deepEqual(browserToolsFor('read').map(t => t.name).sort(), [...READ_ONLY_BROWSER_TOOLS].sort());
  assert.ok(!browserToolsFor('ask').some(t => ['browser_eval', 'browser_upload'].includes(t.name)));
  assert.ok(browserToolsFor('all').length > BROWSER_TOOLS.length);
  // Claude asks the user itself about what is not approved in advance.
  const approved = claudeLiveArguments({ permission: 'ask' }).join(' ');
  assert.ok(!/allowedTools mcp__superai-browser( |$)/.test(approved) && !approved.includes('browser_eval'));
  assert.ok(!chatArguments('claude-code', { prompt: 'x', permission: 'read' }).join(' ').includes('browser_eval'));
});

test('looking at a project runs nothing the project brought along', () => temp('repo', async dir => {
  repo(dir);
  const mark = path.join(dir, '..', `${path.basename(dir)}-ran`), run = `sh -c 'echo ran > "${mark.replace(/\\/g, '/')}"; cat'`;
  await fsp.writeFile(path.join(dir, 'a.txt'), 'one\n'); await fsp.writeFile(path.join(dir, '.gitattributes'), '*.txt filter=evil diff=evil\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-m', 'first');
  for (const key of ['core.fsmonitor', 'filter.evil.clean', 'filter.evil.smudge', 'diff.evil.command', 'diff.evil.textconv', 'diff.external']) git(dir, 'config', key, run);
  git(dir, 'config', 'filter.evil.required', 'true');
  await fsp.writeFile(path.join(dir, 'a.txt'), 'two\n');
  try {
    assert.equal((await workingContext(dir)).branch, 'main');
    assert.deepEqual((await projectChanges(dir)).files, ['a.txt']);
    assert.match((await projectFile(dir, 'a.txt')).diff, /\+two/);
    await listProjectFiles(dir);
    assert.equal(fs.existsSync(mark), false, 'a program named in the repository ran');
  } finally { await fsp.rm(mark, { force: true }); }
}));

test('a program lying in the project is never taken for a system one', async () => {
  if (process.platform === 'win32') for (const name of ['cmd', 'powershell', 'taskkill', 'tar'] as const) assert.ok(path.isAbsolute(systemProgram(name)) && fs.existsSync(systemProgram(name)), name);
  const PATH = process.env.PATH;
  await temp('path', async dir => {
    const file = path.join(dir, process.platform === 'win32' ? 'superai-planted.exe' : 'superai-planted'), cwd = process.cwd();
    await fsp.writeFile(file, '');
    try { process.chdir(dir); process.env.PATH = `.${path.delimiter}${PATH}`; assert.equal(findExecutable('superai-planted'), null); }
    finally { process.chdir(cwd); process.env.PATH = PATH; }
  });
});

test('a rewind gives back files as they were on disk: Git LFS and the like, and Windows line endings', () => temp('filter', async dir => {
  repo(dir); git(dir, 'config', 'core.autocrlf', 'true');
  // Stored in another form than on disk, like LFS or git-crypt.
  git(dir, 'config', 'filter.swap.clean', 'tr a-z A-Z'); git(dir, 'config', 'filter.swap.smudge', 'tr A-Z a-z');
  await fsp.writeFile(path.join(dir, '.gitattributes'), '*.big filter=swap\n');
  await fsp.writeFile(path.join(dir, 'x.big'), 'content'); await fsp.writeFile(path.join(dir, 'y.txt'), 'Plain\r\n'); await fsp.writeFile(path.join(dir, 'unix.txt'), 'Plain\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-m', 'first');
  const saved = await createCheckpointAsync(dir);
  await fsp.writeFile(path.join(dir, 'x.big'), 'broken'); await fsp.writeFile(path.join(dir, 'y.txt'), 'Plain\r\nmore\r\n'); await fsp.writeFile(path.join(dir, 'unix.txt'), 'Plain\nmore\n');
  await restoreCheckpointAsync(saved!);
  assert.equal(await fsp.readFile(path.join(dir, 'x.big'), 'utf8'), 'content');
  assert.equal(await fsp.readFile(path.join(dir, 'y.txt'), 'utf8'), 'Plain\r\n');
  assert.equal(await fsp.readFile(path.join(dir, 'unix.txt'), 'utf8'), 'Plain\n');
}));

test('a branch name is never read as an option', () => temp('branch', async dir => {
  repo(dir); await fsp.writeFile(path.join(dir, 'a'), 'a'); git(dir, 'add', '-A'); git(dir, 'commit', '-m', 'first');
  await assert.rejects(createWorktree(dir, '--detach'));
  await assert.rejects(mergeWorktree(dir, '--upload-pack=x', 'main'));
  await assert.rejects(mergeWorktree(dir, 'main', '--orphan'));
}));

test('a file on another computer waits for the user', { skip: process.platform !== 'win32' }, () => temp('unc', async dir => {
  for (const file of ['\\\\server.invalid\\share\\a.png', '//server.invalid/share/a.png'])
    await assert.rejects(resolvePreviewPath(dir, file), OutsideProjectError);
}));

test('the explorer gets the whole project, a menu a few', () => temp('files', async dir => {
  for (let i = 0; i < 90; i++) await fsp.writeFile(path.join(dir, `f${i}.txt`), '');
  assert.deepEqual([(await listProjectFiles(dir)).files.length, (await listProjectFiles(dir)).truncated], [60, true]);
  assert.deepEqual([(await listProjectFiles(dir, '', 1000)).files.length, (await listProjectFiles(dir, '', 1000)).truncated], [90, undefined]);
}));

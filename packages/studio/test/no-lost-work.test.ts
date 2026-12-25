// Work and data that must survive: quitting mid-answer, damaged files, merges, moved folders, queues.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { StudioServer } from '../server/StudioServer.js';
import { WorkspaceRegistry } from '../server/WorkspaceRegistry.js';
import { AgentRunManager } from '../server/AgentRunManager.js';
import { CustomProviders } from '../server/CustomProviders.js';
import { AccountRegistry } from '../server/Accounts.js';
import { CliChatManager, trimHistory, type ChatItem } from '../server/CliChat.js';
import { onEnded } from '../server/ProcessEnd.js';
import { saveProjectFile } from '../server/ProjectChanges.js';
import { createWorktree, mergeWorktree, removeWorktree } from '../server/GitWorktrees.js';

const temp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `superai-${name}-`));
const clean = (dir: string) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
function repo() {
  const dir = temp('repo');
  git(dir, 'init', '-b', 'main'); git(dir, 'config', 'user.name', 'T'); git(dir, 'config', 'user.email', 't@example.test'); git(dir, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n'); git(dir, 'add', '.'); git(dir, 'commit', '-m', 'first');
  return dir;
}
const call = async (server: StudioServer, route: string, method = 'GET', body?: unknown) => {
  const res = await fetch(`http://127.0.0.1:${server.getPort()}${route}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() as any };
};

test('quitting while an AI answers keeps the room list', async () => {
  const dir = temp('quit'), sessions = path.join(dir, 'superai-sessions.json');
  const server = new StudioServer({ port: 0, customWorkspacePath: path.join(dir, 'workspaces.json') }), inner = server as any;
  try {
    await server.start();
    inner.terminalManager.addDormant({ id: 'room-1', options: { agentType: 'codex', name: 'Room', cwd: dir } });
    await server.stop();
    // The cancelled turn reports back after the rooms were closed, as an API answer does.
    inner.chats.onChange('room-1');
    assert.deepEqual(JSON.parse(fs.readFileSync(sessions, 'utf8')).sessions.map((s: any) => s.id), ['room-1']);
  } finally { clean(dir); }
});

test('damaged project, team and provider files are restored from the previous copy', () => {
  const dir = temp('damaged');
  try {
    const projects = path.join(dir, 'workspaces.json'), registry = new WorkspaceRegistry(projects);
    registry.createWorkspace('kept', dir); registry.createWorkspace('newest', dir);
    fs.writeFileSync(projects, '[{"id":"ws');
    const again = new WorkspaceRegistry(projects);
    assert.ok(again.getWorkspaces().some(w => w.name === 'kept')); assert.match(again.warning || '', /กู้/);

    const runs = path.join(dir, 'runs.json'), run = (id: string) => ({ id, wsId: 'w', mode: 'chat', status: 'completed', prompt: id, output: '', createdAt: 1 });
    fs.writeFileSync(`${runs}.bak`, JSON.stringify([run('old')])); fs.writeFileSync(runs, '');
    assert.deepEqual(new AgentRunManager(runs).list('w').map(r => r.id), ['old']);
    fs.writeFileSync(runs, JSON.stringify([run('a'), null, run('b')]));
    assert.deepEqual(new AgentRunManager(runs).list('w').map(r => r.id), ['a', 'b'], 'one bad run leaves the others');

    const providers = path.join(dir, 'providers.json'), list = new CustomProviders(providers);
    const one = list.add({ name: 'One', baseURL: 'https://one.test/v1', models: ['m'] }); list.add({ name: 'Two', baseURL: 'https://two.test/v1', models: ['m'] });
    fs.writeFileSync(providers, '');
    assert.deepEqual(new CustomProviders(providers).all().map(p => p.id), [one.id]);

    const root = path.join(dir, 'accounts'), accounts = new AccountRegistry(root);
    fs.mkdirSync(root); const profile = { id: '11111111-1111-1111-1111-111111111111', provider: 'codex', name: 'Me', createdAt: 1 };
    fs.writeFileSync(path.join(root, 'profiles.json.bak'), JSON.stringify({ profiles: [profile], defaults: {} })); fs.writeFileSync(path.join(root, 'profiles.json'), '{');
    assert.equal(accounts.list('codex')[0].name, 'Me'); assert.equal(accounts.list('codex')[0].name, 'Me');
    assert.equal(fs.readdirSync(root).filter(name => name.includes('.broken-')).length, 1, 'repaired once');
  } finally { clean(dir); }
});

test('a worktree with unsaved work is neither merged nor deleted, and staged files stay staged', async () => {
  const dir = repo();
  try {
    fs.writeFileSync(path.join(dir, 'staged.txt'), 'mine'); git(dir, 'add', 'staged.txt');
    const wt = await createWorktree(dir, 'feature');
    assert.equal(git(dir, 'diff', '--cached', '--name-only'), 'staged.txt', 'the app commits only .gitignore');
    git(dir, 'commit', '-m', 'mine');
    fs.writeFileSync(path.join(wt.path, 'ai-work.txt'), 'written by the AI');
    await assert.rejects(mergeWorktree(dir, 'feature', 'main', true), /ยังไม่ได้ commit/);
    await assert.rejects(removeWorktree(dir, wt.path, true), /หายถาวร/);
    assert.equal(fs.readFileSync(path.join(wt.path, 'ai-work.txt'), 'utf8'), 'written by the AI');
    git(wt.path, 'add', '.'); git(wt.path, 'commit', '-m', 'work');
    await assert.rejects(removeWorktree(dir, wt.path, true), /ยังไม่ได้รวม/, 'commits that exist nowhere else count too');
    const merged = await mergeWorktree(dir, 'feature', 'main', true);
    assert.deepEqual([merged.success, merged.deleted], [true, true]);
    assert.ok(fs.existsSync(path.join(dir, 'ai-work.txt'))); assert.ok(!fs.existsSync(wt.path));
    const other = await createWorktree(dir, 'throwaway'); fs.writeFileSync(path.join(other.path, 'x'), 'x');
    assert.equal(await removeWorktree(dir, other.path, true, true), true, 'after the user confirms');
    await assert.rejects(removeWorktree(dir, dir, true, true), /ไม่พบ Worktree/, 'never the main folder');
  } finally { clean(dir); }
});

test('a project whose folder is gone starts no AI elsewhere; its rooms follow when it is moved', async () => {
  const dir = temp('moved'), old = path.join(dir, 'old'), next = path.join(dir, 'new'); fs.mkdirSync(old);
  const server = new StudioServer({ port: 0, customWorkspacePath: path.join(dir, 'workspaces.json') }), inner = server as any;
  try {
    await server.start();
    const ws = (await call(server, '/api/workspaces', 'POST', { name: 'P', rootPath: old })).body;
    inner.terminalManager.addDormant({ id: 'room', options: { agentType: 'codex', name: 'Room', wsId: ws.id, cwd: old } }); inner.views.set('room', 'chat');
    fs.renameSync(old, next);
    const spawned = await call(server, '/api/terminals/spawn', 'POST', { agentType: 'codex', wsId: ws.id });
    assert.equal(spawned.status, 400); assert.match(spawned.body.error, /ไม่พบโฟลเดอร์/);
    const sent = await call(server, '/api/terminals/room/chat', 'POST', { text: 'hi' });
    assert.equal(sent.status, 400); assert.match(sent.body.error, /ไม่พบโฟลเดอร์/);
    assert.equal((await call(server, `/api/workspaces/${ws.id}`, 'PATCH', { rootPath: next })).status, 200);
    assert.equal(inner.terminalManager.getSession('room').cwd, next);
    // Deleting the project stops its chats and removes their saved history.
    let dropped = ''; const drop = inner.chats.drop.bind(inner.chats); inner.chats.drop = (id: string) => { dropped = id; drop(id); };
    await call(server, `/api/workspaces/${ws.id}`, 'DELETE');
    assert.equal(dropped, 'room');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'superai-sessions.json'), 'utf8')).sessions, []);
  } finally { await server.stop(); clean(dir); }
});

test('the editor never writes over a newer file, and keeps line endings, BOM and other encodings', async () => {
  const dir = temp('save'), file = path.join(dir, 'f.txt'), hash = (text: string) => createHash('sha256').update(text).digest('hex');
  try {
    fs.writeFileSync(file, '\ufeffone\r\ntwo\r\n');
    await saveProjectFile(dir, 'f.txt', 'one\nTWO\n', hash('one\r\ntwo\r\n'));
    assert.equal(fs.readFileSync(file, 'utf8'), '\ufeffone\r\nTWO\r\n');
    fs.writeFileSync(file, 'by the AI');
    await assert.rejects(saveProjectFile(dir, 'f.txt', 'mine', hash('one\r\nTWO\r\n')), /ถูกแก้/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'by the AI');
    const thai = Buffer.from([0xca, 0xc7, 0xd1, 0xca, 0xb4, 0xd5]); fs.writeFileSync(file, thai); // "สวัสดี" in TIS-620
    await assert.rejects(saveProjectFile(dir, 'f.txt', '������'), /UTF-8/);
    assert.deepEqual(fs.readFileSync(file), thai);
  } finally { clean(dir); }
});

test('a queued message that cannot be sent stays in the queue, also after a restart', async () => {
  const dir = temp('queue');
  try {
    const chats = new CliChatManager(undefined, dir) as any;
    const chat = chats.chat('room'); chat.queue.push({ id: 'q1', text: 'do this next', request: { agent: 'no-such-cli', cwd: dir, text: 'do this next' } });
    await chats.sendNextAsync('room');
    assert.deepEqual(chats.snapshot('room').queued.map((q: any) => q.text), ['do this next']);
    assert.match(chats.snapshot('room').items.at(-1).text, /ยังอยู่ในคิว/);
    chats.stopAll();
    assert.deepEqual((new CliChatManager(undefined, dir) as any).snapshot('room').queued.map((q: any) => q.text), ['do this next']);
  } finally { clean(dir); }
});

test('a long chat drops old steps before anything that was said', () => {
  const items: ChatItem[] = [];
  const add = (item: any) => { items.push({ at: 1, ...item }); trimHistory(items); };
  for (let turn = 0; turn < 20; turn++) { add({ id: `u${turn}`, kind: 'user', text: 'q' }); for (let step = 0; step < 60; step++) add({ id: `t${turn}-${step}`, kind: 'tool', tool: 'read', title: 'x', status: 'done' }); add({ id: `a${turn}`, kind: 'assistant', text: 'a' }); }
  assert.equal(items.filter(i => i.kind === 'user').length, 20); assert.equal(items.filter(i => i.kind === 'assistant').length, 20);
  assert.ok(items.length <= 402); assert.equal(items.filter(i => i.id === 'history-trimmed').length, 1); assert.equal(items[0].id, 'history-trimmed');
  assert.equal(items.at(-2)?.id, 't19-59', 'the latest steps stay');
});

test('a process that exits while a background program holds its output still ends the turn', async () => {
  const proc = new EventEmitter() as any, ends: (number | null)[] = [];
  onEnded(proc, code => ends.push(code), 20);
  proc.emit('exit', 0); assert.deepEqual(ends, []);
  await new Promise(r => setTimeout(r, 60)); assert.deepEqual(ends, [0]);
  proc.emit('close', 0); assert.deepEqual(ends, [0], 'once');
});

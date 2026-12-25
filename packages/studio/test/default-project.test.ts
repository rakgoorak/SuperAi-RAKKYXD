import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorkspaceRegistry, isProjectFolder } from '../server/WorkspaceRegistry.js';

const appDir = path.dirname(process.execPath);

test('the app never takes its own folder, a whole disk, the home or the Windows folder for a project', () => {
  assert.equal(isProjectFolder(appDir), false);
  assert.equal(isProjectFolder(path.join(appDir, 'resources')), false);
  assert.equal(isProjectFolder(path.parse(process.cwd()).root), false);
  assert.equal(isProjectFolder(os.homedir()), false);
  if (process.env.SystemRoot) assert.equal(isProjectFolder(path.join(process.env.SystemRoot, 'System32')), false);
  assert.equal(isProjectFolder(process.cwd()), true);
  assert.equal(isProjectFolder(`${appDir}-work`), true, 'a neighbour with a similar name is a normal folder');
});

test('started from such a folder, the list is empty instead of holding that folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'superai-default-')), before = process.cwd();
  try {
    process.chdir(os.homedir());
    assert.deepEqual(new WorkspaceRegistry(path.join(dir, 'workspaces.json')).getWorkspaces(), []);
  } finally { process.chdir(before); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an old entry for the app folder goes away only when no chat uses it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'superai-default-')), file = path.join(dir, 'workspaces.json');
  const project = { id: 'ws-1', name: 'work', rootPath: dir, threads: [] };
  const write = (extra: object = {}) => fs.writeFileSync(file, JSON.stringify([{ id: 'ws-default', name: 'SuperAi', rootPath: appDir, threads: [], ...extra }, project]));
  const idsAfter = (used: string[]) => { const registry = new WorkspaceRegistry(file); registry.dropMisplacedDefault(used); return registry.getWorkspaces().map(w => w.id); };
  try {
    write(); assert.deepEqual(idsAfter(['ws-default']), ['ws-default', 'ws-1'], 'a chat still uses it');
    write({ instructions: 'mine' }); assert.deepEqual(idsAfter([]), ['ws-default', 'ws-1'], 'the user set it up');
    write({ rootPath: dir }); assert.deepEqual(idsAfter([]), ['ws-default', 'ws-1'], 'a real project folder');
    write(); assert.deepEqual(idsAfter(['ws-1']), ['ws-1']);
    assert.deepEqual(new WorkspaceRegistry(file).getWorkspaces().map(w => w.id), ['ws-1'], 'saved');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { APP_FILES, checkClientOta, shipsOutsideClient } from './client-ota-check.mjs';

const script = fileURLToPath(new URL('./client-ota-check.mjs', import.meta.url));
const json = value => JSON.stringify(value, null, 2);
const RELEASED = {
  'package.json': json({ version: '1.2.3', scripts: { test: 'old' }, devDependencies: { electron: '^1.0.0' } }),
  'package-lock.json': json({ version: '1.2.3' }),
  'README.md': 'readme',
  'packages/core/src/index.ts': 'core',
  'packages/desktop/app.mjs': 'desktop',
  'packages/desktop/package.json': json({ scripts: { test: 'old' }, dependencies: { helper: '1.0.0' } }),
  'packages/studio/server/StudioServer.ts': 'server\n'.repeat(20),
  'packages/studio/client/src/App.tsx': 'client',
};

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'superai-ota-'));
after(() => fs.rmSync(work, { recursive: true, force: true }));
const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: root, stdio: 'pipe' });

/** Commits these files; null deletes one. */
function commit(root, files) {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    if (text === null) { fs.rmSync(file); continue; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  git(root, 'add', '--all');
  git(root, 'commit', '--quiet', '--message', 'change');
}

const released = path.join(work, 'released');
fs.mkdirSync(released);
git(released, 'init', '--quiet');
commit(released, RELEASED);
git(released, 'tag', '--annotate', 'v1.2.3', '--message', 'v1.2.3');

/** A copy of the repository released as v1.2.3, with one commit after the tag. Copied, as git starts slowly on Windows. */
function repository(changes) {
  const root = fs.mkdtempSync(path.join(work, 'copy-'));
  fs.cpSync(released, root, { recursive: true });
  commit(root, changes);
  return root;
}

const check = changes => checkClientOta({ root: repository(changes), target: 'v1.2.3' });

test('a change to the UI alone is published', () => {
  const result = check({ 'packages/studio/client/src/App.tsx': 'new', 'packages/studio/client/src/New.tsx': 'new' });
  assert.equal(result.publish, true);
  assert.deepEqual(result.changed, []);
});

test('documents, tests and npm scripts do not hold a UI back', () => {
  const { publish } = check({
    'README.md': 'new', '.github/workflows/ci.yml': 'new', 'packages/desktop/test/new-smoke.mjs': 'new', 'packages/desktop/app.test.mjs': 'new',
    'package.json': RELEASED['package.json'].replace('old', 'new'), 'packages/desktop/package.json': RELEASED['packages/desktop/package.json'].replace('old', 'new'),
  });
  assert.equal(publish, true);
});

test('a UI is held back by every other part of the app that changed', () => {
  const changes = {
    'package-lock.json': json({ version: '1.2.3', packages: {} }),
    'package.json': RELEASED['package.json'].replace('^1.0.0', '^2.0.0'),
    'packages/core/src/index.ts': 'new',
    'packages/desktop/app.mjs': null,
    'packages/desktop/package.json': RELEASED['packages/desktop/package.json'].replace('1.0.0', '2.0.0'),
    'packages/extra/index.ts': 'a new package',
    'packages/studio/server/New.ts': 'new',
    'packages/studio/server/StudioServer.ts': 'new',
  };
  const result = check({ 'packages/studio/client/src/App.tsx': 'new', ...changes });
  assert.equal(result.publish, false);
  assert.deepEqual(result.changed, Object.keys(changes));
  assert.match(result.reason, /package-lock\.json, .* and 3 more/);
});

test('a server file moved into the client counts as a server change', () => {
  const server = 'packages/studio/server/StudioServer.ts';
  const result = check({ [server]: null, 'packages/studio/client/src/StudioServer.ts': RELEASED[server] });
  assert.equal(result.publish, false);
  assert.deepEqual(result.changed, [server]);
});

test('the whole time since the release counts, not only the last commit', () => {
  const root = repository({ 'packages/core/src/index.ts': 'new' });
  commit(root, { 'packages/studio/client/src/App.tsx': 'new' });
  assert.equal(checkClientOta({ root, target: 'v1.2.3' }).publish, false);
  commit(root, { 'packages/core/src/index.ts': RELEASED['packages/core/src/index.ts'] });
  assert.equal(checkClientOta({ root, target: 'v1.2.3' }).publish, true);
});

test('another version or a missing tag is never published, not even on request', () => {
  const root = repository({ 'package.json': json({ version: '1.2.4' }) });
  for (const [target, reason] of [['v1.2.3', /is v1\.2\.3 and this UI is for v1\.2\.4/], ['v1.2.4', /tag v1\.2\.4 is not in this repository/]]) {
    for (const ignoreServerChanges of [false, true]) {
      const result = checkClientOta({ root, target, ignoreServerChanges });
      assert.equal(result.publish, false);
      assert.match(result.reason, reason);
    }
  }
});

test('the workflow gets a go-ahead only when the UI may be published', () => {
  const root = repository({ 'packages/core/src/index.ts': 'new' });
  const output = path.join(root, 'output.txt');
  const run = env => {
    fs.writeFileSync(output, '');
    const log = execFileSync(process.execPath, [script, 'v1.2.3'], { cwd: root, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: output, IGNORE_SERVER_CHANGES: '', ...env } });
    return { log, output: fs.readFileSync(output, 'utf8') };
  };
  for (const value of ['', 'false']) {
    const held = run({ IGNORE_SERVER_CHANGES: value });
    assert.equal(held.output, '');
    assert.match(held.log, /^::notice::Skipping the UI update: .*packages\/core\/src\/index\.ts/m);
  }
  const forced = run({ IGNORE_SERVER_CHANGES: 'true' });
  assert.equal(forced.output, 'publish=true\ntag=v1.2.3\n');
  assert.match(forced.log, /^::warning::Publishing the UI to v1\.2\.3: ignore_server_changes/m);
});

test('the files the check watches are still in this repository', () => {
  for (const file of APP_FILES) {
    assert.ok(fs.existsSync(new URL(`../${file}`, import.meta.url)), file);
    assert.ok(shipsOutsideClient(file), file);
  }
});

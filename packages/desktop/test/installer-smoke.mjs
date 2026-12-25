// The real Setup.exe, end to end: unattended install, start of the installed app, update through the
// installer window, and (on a throw-away computer) uninstall. Everything it writes goes to a temporary
// folder and a registry key of its own, so an installed SuperAi, its shortcuts and settings stay as they are.
// The uninstaller has no such switches: it removes the real shortcuts and program entry, so it runs in CI only.
import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { closeApp, stepper, watchdog, withTimeout } from './smoke-harness.mjs';

if (process.platform !== 'win32') { console.log(JSON.stringify({ skipped: 'the Windows installer' })); process.exit(0); }
const run = promisify(execFile), steps = stepper('installer');
const setup = path.resolve(process.env.SUPERAI_SETUP || 'release-assets/SuperAi-RAKKYXD-Setup.exe');
const uninstall = !!process.env.CI || process.env.SUPERAI_TEST_UNINSTALL === '1';
const { version } = JSON.parse(await fs.readFile('package.json', 'utf8'));
const output = path.resolve('output/installer'); await fs.mkdir(output, { recursive: true });
const work = await fs.mkdtemp(path.join(os.tmpdir(), 'superai-installer-test-'));
const regKey = `HKCU\\Software\\SuperAi-InstallerTest-${process.pid}`;
const dir = path.join(work, 'Programs', 'SuperAi ทดสอบ'), shortcuts = path.join(work, 'shortcuts');
const temp = path.join(work, 'temp'); await fs.mkdir(temp, { recursive: true });
const env = { ...process.env, TEMP: temp, TMP: temp, SUPERAI_INSTALL_REGKEY: regKey, SUPERAI_INSTALL_SHORTCUT_DIR: shortcuts,
  SUPERAI_INSTALL_USAGE_FILE: path.join(work, 'usage.json'), SUPERAI_INSTALL_LOCALE_FILE: path.join(work, 'locale.txt') };
const exe = path.join(dir, 'SuperAi-RAKKYXD.exe'), passed = [];
// An export, because `reg query` prints Thai as "????".
const registered = async (name) => {
  const file = path.join(work, 'key.reg');
  await run('reg.exe', ['export', regKey, file, '/y']);
  return new RegExp(`^"${name}"="(.*)"\\r?$`, 'm').exec(await fs.readFile(file, 'utf16le'))?.[1].replace(/\\(.)/g, '$1');
};
let app;
const guard = watchdog(240000, steps, () => closeApp(app, steps));
try {
  steps.step('Setup.exe /S');
  await run(setup, ['/S'], { env: { ...env, SUPERAI_INSTALL_DIR: dir }, timeout: 180000 });
  for (const name of ['SuperAi-RAKKYXD.exe', '.superai-install', 'Uninstall SuperAi-RAKKYXD.exe', 'resources/app/package.json']) assert.ok(existsSync(path.join(dir, name)), name);
  assert.equal(await registered('InstallLocation'), dir);
  assert.equal(await registered('DisplayVersion'), version);
  assert.deepEqual(await fs.readdir(shortcuts), ['SuperAi & RAKKYXD.lnk']);
  assert.deepEqual((await fs.readdir(temp)).filter(name => name.startsWith('SuperAi-RAKKYXD-setup')), [], 'the unpacked files are cleaned up');
  passed.push('unattended install');

  steps.step('start the installed app');
  app = await electron.launch({ executablePath: exe, env: { SUPERAI_LANG: 'th', ...env, SUPERAI_DATA_DIR: path.join(work, 'data'), SUPERAI_TEST_MODE: '1' }, timeout: 60000 });
  const window = await app.firstWindow();
  await window.waitForSelector('.app-shell', { timeout: 60000 });
  const health = await withTimeout(window.evaluate(() => fetch('/api/health').then(r => r.json())), 20000, 'health');
  assert.equal(health.pty, true);
  await closeApp(app, steps); app = undefined;
  passed.push('installed app starts');

  steps.step('update in the installer window');
  // Setup hands over an unpacked copy; the installed one is the same set of files.
  const payload = path.join(work, 'payload'), leftover = path.join(dir, 'resources', 'app', 'from-an-older-version.txt');
  await fs.cp(dir, payload, { recursive: true });
  await fs.writeFile(leftover, 'old');
  app = await electron.launch({ executablePath: path.join(payload, 'SuperAi-RAKKYXD.exe'), args: ['--superai-installer', `--payload=${payload}`], env, timeout: 60000 });
  const installer = await app.firstWindow();
  await installer.waitForFunction((folder) => document.getElementById('location')?.textContent === folder, dir); // found from the registry
  await installer.screenshot({ path: path.join(output, 'welcome.png') });
  await installer.evaluate(() => { document.getElementById('launch').checked = false; });
  await installer.locator('#install').click();
  await installer.waitForFunction(() => ['done', 'error'].includes(document.body.dataset.state), null, { timeout: 120000 });
  await installer.waitForTimeout(700); // the screen fades in
  await installer.screenshot({ path: path.join(output, 'done.png') });
  assert.equal(await installer.evaluate(() => document.body.dataset.state), 'done', await installer.locator('#error').textContent());
  assert.equal(existsSync(leftover), false, 'files of the older version are gone');
  assert.ok(existsSync(exe));
  await closeApp(app, steps); app = undefined;
  passed.push('update in the installer window');

  if (uninstall) {
    steps.step('uninstall');
    await run(path.join(dir, 'Uninstall SuperAi-RAKKYXD.exe'), ['/S'], { env, timeout: 60000 });
    // The uninstaller goes on from a copy of itself after this one ends.
    for (let i = 0; i < 300 && existsSync(dir); i++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(existsSync(dir), false, 'the program folder is removed');
    passed.push('uninstall');
  }
  console.log(JSON.stringify({ passed, version, screenshots: output }));
} finally {
  clearTimeout(guard);
  await closeApp(app, steps);
  await run('reg.exe', ['delete', regKey, '/f']).catch(() => {});
  await fs.rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch((error) => steps.log(`left behind: ${work} (${error.code})`));
}
process.exit(0);

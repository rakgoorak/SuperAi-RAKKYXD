import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../studio/client/dist');
const output = path.resolve('output/session-hide');
await fs.mkdir(output, { recursive: true });

const server = http.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const file = path.resolve(root, pathname === '/' ? 'index.html' : '.' + pathname);
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    const content = await fs.readFile(file);
    res.writeHead(200, {
      'Content-Type': ({
        '.html': 'text/html',
        '.js': 'text/javascript',
        '.css': 'text/css',
        '.woff2': 'font/woff2',
      })[path.extname(file)] || 'application/octet-stream',
    }).end(content);
  } catch {
    res.writeHead(404).end();
  }
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ channel: process.env.SUPERAI_TEST_BROWSER || 'chrome', headless: true });
const errors = [];
let checks = 0;
const check = (value, message) => {
  assert.ok(value, message);
  checks++;
  console.log('PASS ' + message);
};

try {
  const page = await browser.newPage({ locale: 'th-TH',  viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Bangkok', reducedMotion: 'reduce' });
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {localStorage.setItem('superai_locale', 'th'); 
    localStorage.setItem('superai-setup-dismissed', '1');
    localStorage.setItem('superai-mode', 'code');
    localStorage.setItem('superai-canvas-layout-v2', 'split');
    localStorage.removeItem('superai-hidden-sessions');
  });

  const workspaces = [{ id: 'ws-1', name: 'AgentBuild', rootPath: output, threads: [] }];
  const kills = [], renames = [];
  const sessions = [
    { id: 'sess-1', name: 'Antigravity CLI · gemini-3.1-flash-high', agentType: 'antigravity', wsId: 'ws-1', cwd: output, status: 'running', view: 'terminal', createdAt: 1000 },
    { id: 'sess-2', name: 'Codex · gpt-5.3-codex', agentType: 'codex', wsId: 'ws-1', cwd: output, status: 'running', view: 'terminal', createdAt: 2000 },
    { id: 'sess-3', name: 'Claude Code · claude-sonnet-4-6', agentType: 'claude-code', wsId: 'ws-1', cwd: output, status: 'running', view: 'terminal', createdAt: 3000 },
  ];

  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    if (pathname === '/api/workspaces') {
      return route.fulfill({ json: workspaces });
    }
    if (pathname === '/api/workspaces/quick-chat') {
      let general = workspaces.find(w => w.id === 'general');
      if (!general) {
        general = { id: 'general', name: 'แชตทั่วไป', rootPath: path.join(output, 'general-chat'), threads: [] };
        workspaces.push(general);
      }
      return route.fulfill({ json: general });
    }
    if (pathname === '/api/terminals') {
      return route.fulfill({ json: sessions });
    }
    if (pathname === '/api/terminals/spawn') {
      const body = JSON.parse(route.request().postData() || '{}');
      const created = {
        id: `sess-${sessions.length + 1}`,
        name: body.name || 'New Session',
        agentType: body.agentType || 'antigravity',
        wsId: body.wsId || 'ws-1',
        cwd: output,
        status: 'running',
        view: 'terminal',
        createdAt: Date.now(),
      };
      sessions.push(created);
      return route.fulfill({ json: created });
    }
    if (pathname.endsWith('/kill')) { kills.push(pathname); return route.fulfill({ json: { success: true } }); }
    if (pathname.endsWith('/name')) {
      const target = sessions.find(item => pathname.includes('/' + item.id + '/'));
      target.name = JSON.parse(route.request().postData()).name; renames.push(target.name);
      return route.fulfill({ json: target });
    }
    if (pathname.endsWith('/chat')) {
      return route.fulfill({ json: { messages: [], running: false } });
    }
    if (pathname === '/api/health') return route.fulfill({ json: { pty: true } });
    if (pathname === '/api/ollama/models') return route.fulfill({ json: { models: [] } });
    if (pathname.includes('/node')) return route.fulfill({ json: { ready: true, installed: true, major: 24, version: 'v24.0.0' } });
    if (pathname === '/api/clis') {
      return route.fulfill({
        json: [
          { id: 'antigravity', name: 'Antigravity CLI', command: 'agy', available: true, maxSessions: 6 },
          { id: 'codex', name: 'Codex', command: 'codex', available: true, maxSessions: 6 },
          { id: 'claude-code', name: 'Claude Code', command: 'claude', available: true, maxSessions: 6 },
        ],
      });
    }
    if (pathname === '/api/cli/versions') return route.fulfill({ json: { tools: [] } });
    if (pathname === '/api/usage') return route.fulfill({ json: { providers: [], updatedAt: Date.now() } });
    if (pathname.startsWith('/api/conversations/')) return route.fulfill({ json: [] });
    if (pathname.includes('/worktrees')) {
      return route.fulfill({
        json: {
          worktrees: [{ path: output, branch: 'main', commit: '12345678', isMain: true, isCurrent: true, relativeDir: '.' }],
          current: { path: output, branch: 'main', commit: '12345678', isMain: true, isCurrent: true, relativeDir: '.' },
          isWorktree: false,
        },
      });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto(`http://127.0.0.1:${server.address().port}`);

  const panes = page.locator('.terminal-cell:not(.not-visible)');
  const title = page.locator('.room-bar-title');
  const row = name => page.locator('.sidebar-session-row', { hasText: name });
  const shows = async text => { await page.waitForFunction(value => document.querySelector('.room-bar-title')?.textContent === value, text); return (await title.textContent()) === text; };
  const choose = async (target, item) => { await target.click({ button: 'right' }); await page.getByRole('menuitem', { name: item }).click(); };
  const order = () => page.locator('.terminal-cell:not(.not-visible)').evaluateAll(cells => cells.map(cell => [cell.getBoundingClientRect().left, cell.dataset.sessionId]).sort((a, b) => a[0] - b[0]).map(item => item[1]).join());

  // 1. Several rooms on one screen
  await title.waitFor();
  check(await shows('เปิดอยู่ 3 ห้อง') && await panes.count() === 3, 'every open room of the project is on screen');

  // 2. X only takes a room off the screen
  await page.locator('#session-sess-3').getByRole('button', { name: /จากหน้าจอ$/ }).click();
  check(await shows('เปิดอยู่ 2 ห้อง') && await panes.count() === 2, 'X takes one room off the screen');
  check(await page.locator('.terminal-cell').count() === 3 && kills.length === 0, 'its terminal keeps running and nothing is deleted');
  check(await page.locator('.sidebar-session-row').count() === 3 && await page.locator('.sidebar-session-row.on-screen').count() === 2, 'the side bar still lists it and shows which rooms are on screen');
  await row('Claude Code').locator('.sidebar-session').click();
  check(await shows('เปิดอยู่ 3 ห้อง') && await page.locator('#session-sess-3.focused').count() === 1, 'one click in the side bar brings it back and selects it');
  await page.screenshot({ path: path.join(output, '01-several.png') });

  // 3. Deleting is only in the menu, asks first, and offers closing instead
  await page.locator('#session-sess-2').getByRole('button', { name: /^ตัวเลือกของ / }).click();
  await page.getByRole('menuitem', { name: 'ลบห้องนี้…', exact: true }).click();
  const deletion = page.getByRole('dialog', { name: 'ลบห้องนี้?' });
  await deletion.getByRole('button', { name: 'ปิดจากหน้าจอแทน', exact: true }).click();
  check(await shows('เปิดอยู่ 2 ห้อง') && kills.length === 0, 'the delete question can close the room instead of deleting it');

  // 4. The last room left fills the screen by itself
  await page.locator('#session-sess-1').getByRole('button', { name: /จากหน้าจอ$/ }).click();
  await page.locator('.session-tab').first().waitFor();
  check(await panes.count() === 1 && await page.locator('.session-tab').count() === 1, 'one room left goes back to the full-size view');

  // 5. Open side by side from the side bar's menu, on the chosen side by dragging
  await choose(row('Codex'), 'เปิดข้างห้องที่ดูอยู่');
  check(await shows('เปิดอยู่ 2 ห้อง') && await order() === 'sess-3,sess-2', 'right-click opens a room to the right of the one on screen');
  await page.getByRole('button', { name: 'ทีละห้อง', exact: true }).click();
  await row('Claude Code').locator('.sidebar-session').click();
  const drag = async (from, x) => {
    const box = await from.boundingBox(), area = await page.locator('.tile-surface').boundingBox();
    await page.mouse.move(box.x + 60, box.y + 12); await page.mouse.down();
    await page.mouse.move(area.x + area.width * x - 20, area.y + 120, { steps: 6 });
    await page.locator('.room-drop').waitFor();
    await page.mouse.move(area.x + area.width * x, area.y + 160, { steps: 4 });
    await page.locator('.room-drop-zone.over').waitFor();
    await page.screenshot({ path: path.join(output, '02-dragging.png') });
    await page.mouse.up();
  };
  await drag(row('Antigravity'), .2);
  check(await shows('เปิดอยู่ 2 ห้อง') && await order() === 'sess-1,sess-3', 'a room dropped on the left half opens on the left');
  await page.getByRole('button', { name: 'ทีละห้อง', exact: true }).click();
  check(await page.locator('.session-tab').count() === 3, 'one at a time brings back the tabs that were set aside');
  await page.getByRole('button', { name: 'หลายห้อง', exact: true }).click();
  await shows('เปิดอยู่ 3 ห้อง');

  // 6. Ctrl+number, expand and the arrangement list
  await page.keyboard.press('Control+1');
  check(await page.locator('.terminal-cell.focused').getAttribute('data-session-id') === (await order()).split(',')[0], 'Ctrl+1 selects the first room');
  const name = await page.locator('.terminal-cell.focused .pane-title strong').textContent();
  check((await page.getByLabel('คำสั่ง', { exact: true }).getAttribute('placeholder')).includes(name), 'the message box names the room it writes to');
  await page.locator('.terminal-cell.focused').getByRole('button', { name: /^ขยาย / }).click();
  check(await panes.count() === 1 && await page.getByRole('button', { name: 'ทีละห้อง', exact: true }).getAttribute('aria-pressed') === 'true', 'expanding a pane shows it alone');
  await page.getByRole('button', { name: 'หลายห้อง', exact: true }).click();
  check(await panes.count() === 3, 'and "several rooms" returns to the same screen');
  await page.getByLabel('จัดเรียงห้อง', { exact: true }).selectOption('3');
  check(await page.locator('.terminal-layout').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length) === 3, 'the arrangement list changes the columns');

  // 7. Marks say what each room is doing
  sessions[0].activity = 'working'; sessions[1].activity = 'waiting';
  await row('Antigravity').getByRole('img', { name: 'AI กำลังทำงาน' }).waitFor();
  await page.keyboard.press('Control+1');
  check(await row('Codex').getByRole('img', { name: 'รอคุณตอบ' }).count() === 1, 'the side bar shows which room works and which one waits');
  await page.locator('button.room-bar-state').click();
  check(await page.locator('#session-sess-2.focused').count() === 1, 'the notice jumps to the room that waits for an answer');
  await page.getByRole('button', { name: 'ทีละห้อง', exact: true }).click();
  delete sessions[0].activity; delete sessions[1].activity;
  await row('Antigravity').getByRole('img', { name: 'ทำเสร็จแล้ว ยังไม่ได้เปิดดู' }).waitFor();
  await row('Antigravity').locator('.sidebar-session').click();
  await row('Antigravity').locator('.room-dot').waitFor({ state: 'detached' });
  check(true, 'a room that finished out of sight keeps a mark until it is opened');

  // 8. Rename in the side bar, by keyboard only
  await row('Codex').locator('.sidebar-session-more').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menu').waitFor();
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  await page.getByLabel('ชื่อห้องใหม่', { exact: true }).fill('แก้ราคา');
  await page.keyboard.press('Enter');
  await row('แก้ราคา').waitFor();
  check(renames.at(-1) === 'แก้ราคา', 'the keyboard opens the menu and renames a room in place');

  // 9. Opening rooms: pick numbers, see them together
  await page.getByRole('button', { name: 'เปิดหลายห้อง', exact: true }).click();
  check(await page.getByRole('button', { name: 'ยังไม่ได้เลือก AI', exact: true }).isDisabled(), 'nothing opens before an AI is chosen');
  await page.getByRole('button', { name: 'เพิ่มห้อง Claude', exact: true }).click();
  await page.getByRole('button', { name: 'เพิ่มห้อง ChatGPT (Codex)', exact: true }).click();
  await page.getByRole('button', { name: 'บันทึกชุดนี้ไว้ใช้อีก', exact: true }).click();
  await page.getByLabel('ชื่อชุด', { exact: true }).fill('คู่หู');
  await page.keyboard.press('Enter');
  await page.screenshot({ path: path.join(output, '03-open-rooms.png') });
  await page.getByRole('button', { name: 'เปิด 2 ห้อง', exact: true }).click();
  check(await shows('เปิดอยู่ 2 ห้อง') && await order() === 'sess-4,sess-5', 'the new rooms open together on one screen');
  await page.getByRole('button', { name: 'เปิดหลายห้อง', exact: true }).click();
  await page.getByRole('button', { name: 'คู่หู', exact: true }).click();
  await page.getByRole('button', { name: 'เปิด 2 ห้อง', exact: true }).waitFor();
  check(true, 'a saved set fills in the numbers');
  await page.getByRole('button', { name: 'ลดห้อง ChatGPT (Codex)', exact: true }).click();
  await page.getByRole('button', { name: 'คุยทั่วไปโดยไม่เลือกโฟลเดอร์', exact: true }).click();
  await page.getByRole('button', { name: 'เปิด 1 ห้อง', exact: true }).click();
  await page.locator('#session-sess-6.focused').waitFor();
  check(sessions.at(-1)?.wsId === 'general', 'a room without a folder opens in the general chats');

  // 10. A room of another project switches there instead of mixing two projects on one screen
  await row('แก้ราคา').click({ button: 'right' });
  check(await page.getByRole('menuitem', { name: /เปิดข้างห้องที่ดูอยู่/ }).isDisabled(), 'side by side is for rooms of one project, and says so');
  await page.keyboard.press('Escape');

  check(errors.length === 0, 'Zero page/renderer errors during session hide/restore flow');
  console.log(`\nALL ${checks} CHECKS PASSED!`);
} finally {
  await browser.close();
  server.close();
}

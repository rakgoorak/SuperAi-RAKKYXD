import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../studio/client/dist');
const output = path.resolve('output/beginner-experience');
await fs.mkdir(output, { recursive: true });
const server = http.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const file = path.resolve(root, pathname === '/' ? 'index.html' : '.' + pathname);
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    const content = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' })[path.extname(file)] || 'application/octet-stream' }).end(content);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
let checks = 0;
const errors = [];
const check = (value, message) => { assert.ok(value, message); checks++; console.log('PASS ' + message); };
try {
  const page = await browser.newPage({ locale: 'th-TH',  viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => { localStorage.setItem('superai_locale', 'th'); localStorage.setItem('superai-setup-dismissed', '1'); localStorage.setItem('superai-tour-dismissed', '1'); localStorage.setItem('superai-mode', 'code'); localStorage.setItem('superai-preview', 'false'); });
  const workspaces = [{ id: 'first', name: 'งานของฉัน', rootPath: output, threads: [] }, { id: 'second', name: 'งานอื่น', rootPath: output, threads: [] }];
  const sessions = [], spawns = [], sends = [], installs = [], searches = [], toolInstalls = [];
  const clis = ['codex', 'claude-code', 'antigravity'].map(id => ({ id, name: id === 'codex' ? 'ChatGPT (Codex)' : id === 'claude-code' ? 'Claude' : 'Antigravity', available: true, nodeReady: true, maxSessions: 10, teamSupported: true, command: id }));
  const catalog = ['frontend-design', 'webapp-testing', 'find-skills'].map(name => ({ name, source: 'anthropic', sourceLabel: 'Anthropic', description: 'ความสามารถเสริมสำหรับงานตัวอย่าง', files: ['SKILL.md'], url: 'https://github.com/anthropics/skills' }));
  const logins = [], killed = [], signedIn = new Set(), removed = new Set();
  let failInstall = false;
  const job = id => { toolInstalls.push(id); const started = { id: `${id}-${toolInstalls.length}`, cliId: id, status: 'running', log: '' }; jobs = [...jobs, started]; const failing = failInstall; setTimeout(() => { started.status = failing ? 'failed' : 'completed'; if (failing) return; if (id === 'node') nodeReady = true; else if (id === 'git') gitReady = true; else removed.delete(id); }, 300); return started; };
  let failSearch = false, nodeReady = true, gitReady = true, nodeFailure = false;
  let jobs = [];
  await page.routeWebSocket('**/ws/chat/**', socket => socket.send(JSON.stringify({ type: 'snapshot', chat: { items: [], running: false } })));
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url()), pathname = url.pathname, method = route.request().method();
    let json = [];
    if (pathname === '/api/workspaces') {
      if (method === 'POST') { json = { id: 'added', ...route.request().postDataJSON(), threads: [] }; workspaces.push(json); }
      else json = workspaces;
    } else if (pathname === '/api/health') json = { pty: true };
    else if (pathname === '/api/clis') json = clis.map(c => ({ ...c, available: !removed.has(c.id), nodeReady }));
    else if (pathname === '/api/terminals') json = sessions;
    else if (pathname === '/api/terminals/spawn') {
      const body = route.request().postDataJSON(); spawns.push(body);
      json = { id: 'created', ...body, agentType: body.agentType, status: 'running', view: 'chat', cwd: output, createdAt: Date.now() }; sessions.push(json);
    } else if (pathname === '/api/node/status') {
      if (nodeFailure) return route.fulfill({ status: 503, json: { error: 'Node check unavailable' } });
      json = { installed: nodeReady, ready: nodeReady, version: nodeReady ? 'v24.22.1' : null, major: nodeReady ? 24 : null };
    } else if (pathname === '/api/git/status') json = { required: true, installed: gitReady, version: gitReady ? '2.54.0' : null };
    else if (/\/api\/(node|git|clis\/[^/]+)\/install$/.test(pathname)) json = job(pathname.includes('/clis/') ? pathname.split('/')[3] : pathname.split('/')[2]);
    else if (/\/clis\/[^/]+\/login$/.test(pathname)) { const id = pathname.split('/')[3]; logins.push(id); json = { id: `login-${id}`, name: `${id} · เข้าสู่ระบบ`, agentType: id, wsId: 'first', cwd: output, status: 'running', view: 'terminal', authOnly: true, createdAt: Date.now() }; sessions.push(json); }
    else if (pathname.endsWith('/kill')) { const id = pathname.split('/')[3]; killed.push(id); const at = sessions.findIndex(x => x.id === id); if (at >= 0) sessions.splice(at, 1); json = { success: true }; }
    else if (pathname === '/api/cli-installs') json = jobs;
    else if (pathname.includes('/auth')) {
      const id = pathname.split('/')[3];
      json = { id, status: id === 'antigravity' ? 'unknown' : removed.has(id) ? 'not-installed' : id === 'claude-code' && !signedIn.has(id) ? 'login-required' : 'authenticated', note: id === 'codex' ? 'เข้าสู่ระบบแล้ว' : 'เชื่อมต่อบัญชีเพื่อเริ่มใช้งาน', checkedAt: Date.now() };
    } else if (pathname === '/api/skills/catalog') json = catalog;
    else if (pathname === '/api/skills/search') {
      searches.push(url.searchParams.get('q'));
      if (failSearch) return route.fulfill({ status: 503, json: { error: 'ค้นหาบน skills.sh ไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง' } });
      json = url.searchParams.get('q') === 'no-match' ? [] : [{ ...catalog[0], name: 'search-result', source: 'skills.sh', sourceLabel: 'skills.sh (fixture/repo)', repo: 'fixture/repo' }];
    } else if (/\/workspaces\/[^/]+\/skills$/.test(pathname)) {
      if (method === 'POST') { installs.push(route.request().postDataJSON()); json = { success: true }; }
      else json = installs.map(item => ({ name: item.name, source: item.source, managed: true, targets: ['.claude/skills', '.agents/skills'] }));
    } else if (pathname.endsWith('/chat/settings')) json = { agent: 'codex', model: '', effort: '', skills: [] };
    else if (pathname.endsWith('/chat') && method === 'POST') { sends.push(route.request().postDataJSON()); json = { success: true }; }
    else if (pathname.match(/\/providers\/[^/]+\/models/)) json = { models: ['model-a'], efforts: ['low', 'high'] };
    else if (pathname === '/api/ollama/models') json = { models: [] };
    return route.fulfill({ json });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  await page.goto(base, { waitUntil: 'networkidle' });
  const setup = page.getByRole('dialog', { name: 'เชื่อมต่อ AI', exact: true });
  const openSetup = async () => { await page.getByRole('button', { name: 'เชื่อมต่อ AI', exact: true }).click(); await setup.waitFor(); };
  const row = id => setup.locator(`[data-provider="${id}"]`);
  const start = setup.getByRole('button', { name: /^เริ่มแชต/ });
  await openSetup();
  await row('codex').locator('.connect-ready').waitFor();
  check(await setup.locator('.connect-row').count() === 3 && await setup.locator('.connect-main > button').count() === 3, 'every AI has one row and one button');
  check(await start.isEnabled() && (await start.innerText()).includes('ChatGPT'), 'an AI that is signed in already can start at once');
  check(toolInstalls.length === 0 && spawns.length === 0 && sends.length === 0 && logins.length === 0, 'opening the screen does not install, sign in, open a room or send anything');
  await page.screenshot({ path: path.join(output, 'connect-assistant.png') });
  await row('claude-code').getByRole('button', { name: 'เชื่อมต่อ Claude', exact: true }).click();
  await row('claude-code').getByText('เข้าสู่ระบบในเบราว์เซอร์ที่เปิดขึ้น เสร็จแล้วหน้านี้จะไปต่อเอง', { exact: true }).waitFor();
  check(logins.join() === 'claude-code' && await row('antigravity').getByRole('button').isDisabled(), 'one press opens the sign-in, and no second one can start beside it');
  check(!(await page.locator('.project-sidebar').innerText()).includes('เข้าสู่ระบบ'), 'the sign-in is not listed as a room');
  await page.screenshot({ path: path.join(output, 'connect-signing-in.png') });
  signedIn.add('claude-code');
  await row('claude-code').locator('.connect-ready').waitFor();
  check((await start.innerText()).includes('Claude') && killed.includes('login-claude-code'), 'the finished sign-in is noticed by itself, chosen, and its window is closed');
  await row('antigravity').getByRole('button', { name: 'เชื่อมต่อ Antigravity', exact: true }).click();
  await row('antigravity').getByRole('button', { name: 'เข้าสู่ระบบแล้ว', exact: true }).click();
  await row('antigravity').locator('.connect-ready').waitFor();
  check(await page.evaluate(() => localStorage.getItem('superai-setup-login:antigravity')) === '1', 'an AI that cannot be checked is ready only after the person says so');
  await row('codex').getByRole('button', { name: 'เลือก', exact: true }).click();
  await setup.getByRole('button', { name: 'เพิ่มโฟลเดอร์', exact: true }).click();
  const project = page.getByRole('dialog', { name: 'เพิ่มโปรเจกต์', exact: true });
  await project.getByRole('button', { name: 'ยกเลิก', exact: true }).click();
  await setup.waitFor();
  check(true, 'canceling folder selection returns to the connect screen');
  await setup.getByRole('button', { name: 'เพิ่มโฟลเดอร์', exact: true }).click();
  await project.getByRole('textbox').first().fill('โฟลเดอร์ใหม่');
  await project.getByLabel('โฟลเดอร์โปรเจกต์', { exact: true }).fill(path.join(output, 'new-work'));
  await project.getByRole('button', { name: 'บันทึกโปรเจกต์', exact: true }).click();
  await setup.waitFor();
  check(await setup.getByLabel('โฟลเดอร์ทำงาน', { exact: true }).inputValue() === 'added', 'a new folder is selected on return');
  await setup.getByLabel('โฟลเดอร์ทำงาน', { exact: true }).selectOption('second');
  await row('codex').getByRole('button', { name: 'เลือก', exact: true }).click();
  await page.setViewportSize({ width: 700, height: 640 });
  check(await setup.evaluate(el => el.scrollWidth <= el.clientWidth), 'the screen fits a narrower window');
  check(await start.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), 'the start button stays visible in a shorter window');
  await page.screenshot({ path: path.join(output, 'connect-narrow.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await start.click();
  await setup.waitFor({ state: 'hidden' });
  check(spawns.length === 1 && spawns[0].wsId === 'second' && spawns[0].agentType === 'codex' && sends.length === 0, 'start opens one room with the chosen AI and folder, and sends nothing');
  await page.getByLabel('คำสั่ง', { exact: true }).fill('ร่างเดิมยังไม่ส่ง');
  await openSetup();
  await row('codex').getByRole('button', { name: 'เลือก', exact: true }).click();
  await start.click();
  await setup.waitFor({ state: 'hidden' });
  check(spawns.length === 1 && await page.getByLabel('คำสั่ง', { exact: true }).inputValue() === 'ร่างเดิมยังไม่ส่ง', 'starting again reuses the open room and keeps its unsent draft');
  await page.getByRole('button', { name: 'Skills', exact: true }).first().click();
  const skills = page.getByRole('dialog', { name: 'Skills ของโปรเจกต์', exact: true });
  await skills.getByRole('button', { name: 'ค้นหาบน skills.sh', exact: true }).click();
  await skills.locator('.skill-card').first().waitFor();
  check(searches.length === 0 && await skills.locator('.skill-card').count() === catalog.length, 'skills.sh tab displays starter catalog items immediately without requiring a query');
  check(installs.length === 0, 'showing starter skills never installs them automatically');
  check(await skills.locator('.skills-recommend').getAttribute('open') === null, 'AI-assisted recommendations stay optional and collapsed');
  await page.screenshot({ path: path.join(output, 'skills-starters.png') });
  await skills.locator('.skill-card').first().getByRole('button', { name: 'ติดตั้ง', exact: true }).click();
  await skills.getByText('ติดตั้งแล้ว', { exact: true }).waitFor();
  check(installs.length === 1 && installs[0].name === 'frontend-design', 'a specific skill installs only after its Install button is clicked');
  failSearch = true;
  await skills.getByRole('button', { name: 'ออกแบบเว็บ', exact: true }).click();
  await skills.getByRole('alert').waitFor();
  check(searches.at(-1) === 'frontend' && !(await skills.innerText()).includes('ไม่พบ skill ที่ตรงกับคำค้นหา'), 'category search reports connectivity failure instead of claiming no matches');
  failSearch = false;
  await skills.getByRole('button', { name: 'ลองค้นหาอีกครั้ง', exact: true }).click();
  await skills.locator('.skill-card strong').filter({ hasText: 'search-result' }).waitFor();
  check(searches.length === 2, 'search can retry without losing its submitted query');
  await skills.getByLabel('ค้นหาบน skills.sh', { exact: true }).fill('no-match');
  await skills.getByRole('button', { name: 'ค้นหา', exact: true }).click();
  await skills.getByText(/ไม่พบ skill ที่ตรงกับคำค้นหา "no-match"/).waitFor();
  await skills.getByLabel('ค้นหาบน skills.sh', { exact: true }).fill('new-unsent-query');
  check((await skills.innerText()).includes('"no-match"'), 'empty result description stays tied to the actual submitted query');
  await skills.getByRole('button', { name: 'กลับรายการเริ่มต้น', exact: true }).click();
  check(await skills.locator('.skill-card').count() === catalog.length, 'clearing search restores installable starter items');
  await skills.getByRole('button', { name: 'ปิดหน้าต่าง', exact: true }).click();
  await skills.waitFor({ state: 'hidden' });
  nodeReady = false; gitReady = false; removed.add('claude-code');
  await page.reload({ waitUntil: 'networkidle' });
  await openSetup();
  await row('claude-code').getByRole('button', { name: 'เชื่อมต่อ Claude', exact: true }).waitFor();
  check(toolInstalls.length === 0, 'missing tools are not installed before a press');
  failInstall = true;
  await row('claude-code').getByRole('button', { name: 'เชื่อมต่อ Claude', exact: true }).click();
  await row('claude-code').getByRole('alert').waitFor();
  check((await row('claude-code').getByRole('alert').innerText()).includes('ลองอีกครั้ง') && toolInstalls.join() === 'node', 'a failed install stops there and says what to do');
  failInstall = false;
  await row('claude-code').getByRole('button', { name: 'ลองเชื่อมต่อ Claude อีกครั้ง', exact: true }).click();
  await row('claude-code').locator('.connect-ready').waitFor();
  check(toolInstalls.join() === 'node,node,git,claude-code', 'one press installs only what is missing, in order');
  await setup.getByRole('button', { name: 'ปิดหน้าต่าง', exact: true }).click();
  await setup.waitFor({ state: 'hidden' });
  nodeFailure = true; removed.add('claude-code');
  await page.reload({ waitUntil: 'networkidle' });
  await openSetup();
  await row('claude-code').getByRole('button', { name: 'เชื่อมต่อ Claude', exact: true }).click();
  await row('claude-code').getByRole('alert').waitFor();
  check(await row('claude-code').locator('.connect-ready').count() === 0, 'a failed check never marks the AI ready');
  check(errors.length === 0, 'no renderer errors: ' + errors.join('; '));
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ checks, errors }, null, 2));
  console.log(JSON.stringify({ checks, output }));
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }

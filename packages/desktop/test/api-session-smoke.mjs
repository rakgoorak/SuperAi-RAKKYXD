import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { StudioServer } from '../../studio/dist/StudioServer.js';
import { cloudKeys } from '../../studio/dist/CloudKeys.js';

const output = path.resolve('output/api-session');
await fs.mkdir(output, { recursive: true });
const directory = await fs.mkdtemp(path.join(output, 'profile-'));
// The window reports its language to this server, which saves it: here, not in the user's own settings.
process.env.SUPERAI_DATA_DIR = directory;
const originalStore = cloudKeys.store, credentials = new Map();
cloudKeys.store = () => ({ get: (_kind, id) => credentials.get(id), saveApi: (id, key) => credentials.set(id, key), forgetApi: id => credentials.delete(id) });
const requests = [];
const endpoint = http.createServer(async (req, res) => {
  let body = ''; for await (const chunk of req) body += chunk;
  if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'demo-model' }] })); return; }
  const asked = JSON.parse(body); requests.push(asked);
  const refuse = (status, message) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message } })); };
  if (asked.model === 'missing-model') return refuse(404, 'model missing-model does not exist');
  if (asked.model === 'second-model' && asked.tools) return refuse(400, 'this model does not support tools');
  if (asked.model === 'second-model' && asked.messages.some(message => Array.isArray(message.content))) return refuse(404, 'No endpoints found that support image input');
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'เชื่อมต่อ API ในห้องคุยสำเร็จ' } }] }) + '\n\ndata: [DONE]\n\n');
});
await new Promise(resolve => endpoint.listen(0, '127.0.0.1', resolve));
const server = new StudioServer({ port: 0, customWorkspacePath: path.join(directory, 'workspaces.json') });
let browser;
try {
  await server.start();
  const base = `http://127.0.0.1:${server.getPort()}`;
  const ws = await (await fetch(base + '/api/workspaces', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'API Demo', rootPath: directory }) })).json();
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ locale: 'th-TH',  viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // Next to a CLI, as most people have it: the API has to be there to choose, not only as a last resort.
  await page.route('**/api/clis', route => route.fulfill({ json: [{ id: 'codex', name: 'Codex CLI', available: true, command: 'codex', maxSessions: 6, nodeReady: true, teamSupported: true }] }));
  await page.addInitScript(id => {
    localStorage.setItem('superai_locale', 'th');
    localStorage.setItem('superai-setup-dismissed', '1'); localStorage.setItem('superai-tour-dismissed', '1'); localStorage.setItem('superai-tutorial-dismissed', '1');
    localStorage.setItem('superai-mode', 'code'); localStorage.setItem('superai-workspace', id);
  }, ws.id);
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'การตั้งค่า', exact: true }).click();
  await page.getByRole('navigation', { name: 'หมวดการตั้งค่า' }).getByRole('button', { name: 'API Key', exact: true }).click();
  await page.getByRole('button', { name: 'เพิ่ม Custom Provider', exact: true }).click();
  await page.getByLabel('ชื่อ Custom Provider', { exact: true }).fill('Demo API');
  await page.getByLabel('Base URL ของ Custom Provider', { exact: true }).fill(`http://127.0.0.1:${endpoint.address().port}/v1`);
  await page.getByLabel('API Key ของ Custom Provider', { exact: true }).fill('test-key-browser');
  await page.getByLabel('โมเดลของ Custom Provider', { exact: true }).fill('demo-model\nsecond-model');
  await page.screenshot({ path: path.join(output, 'custom-provider-form.png') });
  await page.getByRole('button', { name: 'บันทึก Custom Provider', exact: true }).click();
  await page.locator('.api-key-row').filter({ hasText: 'Demo API' }).getByText('เชื่อมต่อแล้ว', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'ปิดหน้าต่าง', exact: true }).click();
  // Straight from the composer: pick it, pick its model, type.
  const picker = page.getByLabel('AI สำหรับบทสนทนาใหม่', { exact: true });
  await page.locator('.welcome-providers').getByRole('button', { name: /Demo API/ }).waitFor();
  assert.equal(await picker.inputValue(), 'codex');
  await picker.selectOption({ label: 'Demo API' });
  const quickModel = page.getByRole('combobox', { name: 'Model ของ Demo API', exact: true });
  await page.locator('.quick-chat-controls input[placeholder="demo-model"]').waitFor(); // the model used when none is chosen
  await quickModel.click();
  await page.keyboard.press('ArrowDown');
  await page.getByRole('option', { name: 'second-model' }).waitFor();
  await page.screenshot({ path: path.join(output, 'quick-chat-picker.png') });
  await page.getByRole('option', { name: 'second-model' }).click();
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await picker.evaluate(select => select.selectedOptions[0].textContent), 'Demo API');
  assert.equal(await quickModel.inputValue(), 'second-model');
  const box = page.getByLabel('คำสั่ง', { exact: true });
  await box.fill('คุยจากช่องพิมพ์'); await box.press('Enter');
  await page.getByText('เชื่อมต่อ API ในห้องคุยสำเร็จ', { exact: true }).waitFor();
  await page.getByText('รุ่นนี้ใช้เครื่องมือไม่ได้', { exact: false }).waitFor();
  assert.deepEqual(requests.map(item => [item.model, !!item.tools]), [['second-model', true], ['second-model', false]]);
  // A follow-up with a model that is not there says so.
  const roomModel = page.getByRole('combobox', { name: /^Model ในแชท/ });
  await roomModel.fill('missing-model'); await roomModel.press('Tab');
  await box.fill('ถามต่อ'); await box.press('Enter');
  await page.getByText('model missing-model does not exist', { exact: false }).waitFor();
  await page.screenshot({ path: path.join(output, 'quick-chat-room.png') });
  await page.getByRole('button', { name: 'ค้นหาประวัติ', exact: true }).click();
  await page.locator('.history-panel').getByText('คุยจากช่องพิมพ์', { exact: false }).first().waitFor();
  await page.getByRole('button', { name: 'ปิดหน้าต่าง', exact: true }).click();
  requests.length = 0;
  // The rest is about a room opened from the dialog: start it with no other room around.
  for (const room of await (await fetch(base + '/api/terminals')).json()) await fetch(`${base}/api/terminals/${room.id}/kill`, { method: 'POST' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'เปิดหลายห้อง', exact: true }).click();
  await page.getByRole('button').filter({ hasText: 'Demo API · API' }).click();
  await page.locator('.session-model > summary').click();
  await page.getByRole('combobox', { name: 'model ของDemo API · API', exact: true }).fill('demo-model');
  await page.screenshot({ path: path.join(output, 'new-api-session.png') });
  await page.getByRole('button', { name: 'เปิด 1 ห้อง', exact: true }).click();
  await page.locator('.chat-view').waitFor();
  assert.equal(await page.getByRole('button', { name: 'มุมมอง Terminal', exact: true }).count(), 0);
  const composer = page.getByLabel('คำสั่ง', { exact: true });
  await composer.fill('ทดสอบ API'); await composer.press('Enter');
  await page.getByText('เชื่อมต่อ API ในห้องคุยสำเร็จ', { exact: true }).waitFor();
  assert.equal(requests[0].model, 'demo-model');
  await page.screenshot({ path: path.join(output, 'api-chat.png') });
  // A picture and a PDF go along with the message: the picture as it is, the PDF as its words (Thai too).
  const paper = await browser.newPage();
  await paper.setContent('<meta charset="utf-8"><h1>รายการของร้านกาแฟ</h1><p>Total 1250 baht</p>');
  const pdf = await paper.pdf(), picture = await paper.screenshot(); await paper.close();
  await page.getByLabel('เลือกไฟล์แนบ', { exact: true }).setInputFiles([{ name: 'menu.png', mimeType: 'image/png', buffer: picture }, { name: 'bill.pdf', mimeType: 'application/pdf', buffer: pdf }]);
  await page.locator('.attachment-card').nth(1).waitFor();
  const answered = () => page.getByText('เชื่อมต่อ API ในห้องคุยสำเร็จ', { exact: true });
  await composer.fill('ดูไฟล์นี้'); await composer.press('Enter');
  await answered().nth(1).waitFor();
  const [words, image] = requests.at(-1).messages.at(-1).content;
  assert.match(words.text, /รายการของร้านกาแฟ[^]*Total 1250 baht/);
  assert.equal(image.image_url.url, `data:image/png;base64,${picture.toString('base64')}`);
  await page.locator('.message-image-thumb').waitFor();
  assert.equal(await page.locator('.attachment-card').count(), 0, 'the composer is empty again');
  await page.screenshot({ path: path.join(output, 'api-chat-files.png') });
  // The same chat with a model that sees no pictures goes on without the earlier one, and says so.
  const model = page.getByRole('combobox', { name: /^Model ในแชท/ });
  await model.fill('second-model'); await model.press('Tab');
  await composer.fill('ถามต่อ'); await composer.press('Enter');
  await answered().nth(2).waitFor();
  await page.getByText('รุ่นนี้อ่านรูปไม่ได้', { exact: false }).waitFor();
  await page.screenshot({ path: path.join(output, 'api-chat-no-pictures.png') });
  await page.reload({ waitUntil: 'networkidle' });
  await answered().nth(2).waitFor();
  await page.locator('.message-image-thumb').waitFor();
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log(JSON.stringify({ passed: true, checks: ['custom form', 'chosen in the composer', 'model without tools', 'provider error shown', 'history', 'API session creation', 'model forwarding', 'streamed answer', 'picture and PDF', 'older picture with a model that sees none', 'no raw CLI toggle', 'history after reload', 'no renderer errors'], screenshots: output }));
} finally {
  await browser?.close(); await server.stop();
  await new Promise(resolve => endpoint.close(resolve)); cloudKeys.store = originalStore;
}

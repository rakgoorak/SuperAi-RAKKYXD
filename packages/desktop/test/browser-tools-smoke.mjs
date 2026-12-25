// The AI's browser tools, end to end: the real app, the MCP server a chat CLI would start, and a
// small local page with a form. Checks open, snapshot, type, click, select, press, scroll,
// screenshot and that the side browser panel is shown while the AI works; then a page with a
// same-origin iframe, a web component (shadow DOM) and confirm(), in the panel and in Chrome / Edge.
import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { existsSync } from 'node:fs';
import { closeApp, stepper, watchdog, watchPage } from './smoke-harness.mjs';

const require = createRequire(import.meta.url), steps = stepper('browser-tools');
const output = path.resolve('output/browser-tools');
await fs.mkdir(output, { recursive: true });
const data = await fs.mkdtemp(path.join(output, 'profile-'));

const site = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (req.url === '/auth-parent') return res.end(`<title>Auth opener</title><p id="result">Waiting</p>
    <button onclick="const popup = window.open('about:blank'); if (popup) popup.location.href = '/auth-callback';">Sign in</button>
    <script>addEventListener('message', event => {
      if (event.origin === location.origin && event.data === 'auth-complete') document.getElementById('result').textContent = 'Signed in';
    });</script>`);
  if (req.url === '/auth-callback') return res.end(`<title>Auth callback</title><button onclick="window.opener.postMessage('auth-complete', location.origin); window.close();">Complete sign-in</button>`);
  if (req.url.startsWith('/extras')) return res.end(`<title>Extras</title><h1>Extras</h1><p id="out">nothing yet</p>
    <button onclick="document.getElementById('out').textContent = confirm('Delete everything?') ? 'deleted' : 'kept'">Delete all</button>
    <button id="dbl-btn" ondblclick="document.getElementById('out').textContent='double clicked'">Dbl target</button>
    <div id="coord-box" role="button" onclick="document.getElementById('out').textContent='coord clicked'" style="display:inline-block;padding:4px 8px;">Coord box</div>
    <div id="hover-box" role="button" onmouseenter="document.getElementById('out').textContent='hovered'" onmouseover="document.getElementById('out').textContent='hovered'">Hover box</div>
    <iframe srcdoc="<button onclick=&quot;parent.document.getElementById('out').textContent='frame clicked'&quot;>Frame button</button><input placeholder='Frame field'>" style="width:300px;height:80px"></iframe>
    <input type="file" name="Hidden attachment" style="display:none"
      onchange="document.getElementById('out').textContent='Attached '+this.files[0].name">
    <shadow-box></shadow-box>
    <script>customElements.define('shadow-box', class extends HTMLElement { connectedCallback() { const root = this.attachShadow({ mode: 'open' });
      root.innerHTML = '<button>Shadow button</button>'; root.querySelector('button').onclick = () => { document.getElementById('out').textContent = 'shadow clicked'; }; } });</script>`);
  if (req.url.startsWith('/done')) return res.end(`<title>Done</title><h1>Thanks ${new URL(req.url, 'http://x').searchParams.get('name')}</h1><p>size=${new URL(req.url, 'http://x').searchParams.get('size')}</p>`);
  res.end(`<title>Order form</title><h1>Order</h1>
    <form action="/done"><label>Name <input name="name" placeholder="Your name"></label>
    <select name="size" aria-label="Size"><option value="s">Small</option><option value="l">Large</option></select>
    <button type="submit">Send order</button></form><div style="height:3000px"></div><p id="end">Bottom of page</p>`);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
const pageUrl = `http://127.0.0.1:${site.address().port}/`;

let desktop, mcp;
const guard = watchdog(120000, steps, () => closeApp(desktop, steps));
try {
  steps.step('launch app');
  desktop = await electron.launch({ executablePath: require('electron'), args: [path.resolve('packages/desktop/test/browser-tools-main.mjs')], env: { SUPERAI_LANG: 'th', ...process.env, SUPERAI_DATA_DIR: data }, timeout: 60000 });
  const page = await desktop.firstWindow();
  watchPage(page, steps);
  await page.waitForSelector('.app-shell');
  // A first run opens the setup guide and the tour; the user would close them before watching the browser.
  await page.evaluate(() => { for (const key of ['superai-setup-dismissed', 'superai-tour-dismissed', 'superai-tutorial-dismissed']) localStorage.setItem(key, '1'); });
  await page.reload(); await page.waitForSelector('.app-shell'); await page.waitForTimeout(500);
  assert.equal(await page.locator('[role=dialog]').count(), 0, 'no dialog covers the browser panel');

  steps.step('how a chat CLI would start the MCP server');
  let launch = null;
  for (let i = 0; i < 50 && !launch; i++) { launch = await desktop.evaluate(() => globalThis.superaiBrowserTools.browserMcpLaunch()); if (!launch) await new Promise((r) => setTimeout(r, 100)); }
  assert.ok(launch, 'the desktop app offers the browser tools');

  steps.step('start the MCP server');
  mcp = spawn(launch.command, launch.args, { env: { SUPERAI_LANG: 'th', ...process.env, ...launch.env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '';
  const waiting = new Map();
  mcp.stdout.on('data', (chunk) => {
    buffer += chunk;
    for (let i; (i = buffer.indexOf('\n')) >= 0;) { const line = buffer.slice(0, i); buffer = buffer.slice(i + 1); const m = JSON.parse(line); waiting.get(m.id)?.(m); }
  });
  mcp.stderr.on('data', (chunk) => steps.log(String(chunk).trim()));
  let next = 0;
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++next; const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 30000);
    waiting.set(id, (m) => { clearTimeout(timer); resolve(m); });
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const call = async (name, args = {}) => {
    const { result } = await rpc('tools/call', { name, arguments: args });
    assert.ok(!result.isError, `${name} failed: ${result.content?.[0]?.text}`);
    return result;
  };
  const refOf = (text, pattern) => { const m = new RegExp(`\\[(e\\d+)\\][^\\n]*${pattern}`).exec(text); assert.ok(m, `no element matching ${pattern} in:\n${text.slice(0, 800)}`); return m[1]; };

  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
  assert.equal(init.result.serverInfo.name, 'superai-browser');
  const tools = (await rpc('tools/list', {})).result.tools.map((t) => t.name);
  assert.ok(tools.includes('browser_open') && tools.includes('browser_click') && tools.includes('browser_screenshot'));
  assert.ok(tools.includes('browser_hover') && tools.includes('browser_console') && tools.includes('browser_eval') && tools.includes('browser_upload') && tools.includes('browser_close_tab'));
  assert.ok(tools.includes('computer_list_windows') && tools.includes('computer_focus_window') && tools.includes('computer_ui_find'));

  steps.step('open a page; the side browser is shown');
  // The sign stays for four seconds, so look for it while the page opens.
  const sign = page.waitForFunction(() => document.querySelector('.preview-footer')?.textContent.includes('AI'), null, { timeout: 20000 });
  let snap = (await call('browser_open', { url: pageUrl })).content[0].text;
  assert.match(snap, /Title: Order form/);
  await sign;
  await page.locator('.right-dock:visible').waitFor({ timeout: 5000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(output, 'opened.png') });
  const shown = await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children.map((v) => ({ visible: v.getVisible?.(), bounds: v.getBounds?.() })));
  steps.log(JSON.stringify(shown));
  assert.ok(shown.some((v) => v.visible !== false && v.bounds.width > 100 && v.bounds.height > 100), 'the browser view is laid out in the panel');

  steps.step('type, select, click and land on the next page');
  snap = (await call('browser_type', { label: 'Your name', text: 'Somchai' })).content[0].text;
  assert.match(snap, /value="Somchai"/);
  snap = (await call('browser_select', { ref: refOf(snap, 'Size'), value: 'Large' })).content[0].text;
  snap = (await call('browser_click', { ref: refOf(snap, 'Send order') })).content[0].text;
  assert.match(snap, /Thanks Somchai/);
  assert.match(snap, /size=l/);

  steps.step('back, press, scroll, wait, screenshot');
  snap = (await call('browser_back')).content[0].text;
  assert.match(snap, /Title: Order form/);
  snap = (await call('browser_type', { ref: refOf(snap, 'Your name'), text: 'Ann', submit: true })).content[0].text;
  assert.match(snap, /Thanks Ann/, 'Enter submits the form');
  await call('browser_back');
  snap = (await call('browser_scroll', { direction: 'bottom' })).content[0].text;
  assert.doesNotMatch(snap, /Scroll: 0\//);
  await call('browser_wait', { text: 'Bottom of page', seconds: 3 });
  const shot = await call('browser_screenshot');
  steps.log(JSON.stringify(shot.content.map((c) => ({ type: c.type, text: c.text?.slice(0, 80), size: c.data?.length }))));
  assert.equal(shot.content[1].type, 'image');
  await fs.writeFile(path.join(output, 'ai-screenshot.jpg'), Buffer.from(shot.content[1].data, 'base64'));
  await page.screenshot({ path: path.join(output, 'app.png') });

  steps.step('iframe, shadow DOM and confirm() in the panel');
  const attachment = path.join(data, 'attachment.txt');
  await fs.writeFile(attachment, 'browser upload smoke test');
  const extras = async (browser) => {
    const on = browser ? { browser } : {};
    let s = (await call('browser_open', { url: pageUrl + 'extras', ...on })).content[0].text;
    assert.match(s, /Frame button[^\n]*\(in frame\)/, 'elements inside a same-origin iframe get refs');
    assert.match(s, /Shadow button/, 'elements inside shadow DOM get refs');
    s = (await call('browser_upload', { ref: refOf(s, 'Hidden attachment'), files: [attachment], ...on })).content[0].text;
    assert.match(s, /Attached attachment\.txt/, 'hidden inputs accept files without a native dialog');
    s = (await call('browser_click', { ref: refOf(s, 'Frame button') })).content[0].text;
    assert.match(s, /frame clicked/);
    s = (await call('browser_type', { ref: refOf(s, 'Frame field'), text: 'in a frame' })).content[0].text;
    assert.match(s, /value="in a frame"/, 'typing reaches an input inside the iframe');
    s = (await call('browser_click', { ref: refOf(s, 'Shadow button') })).content[0].text;
    assert.match(s, /shadow clicked/);
    s = (await call('browser_click', { ref: refOf(s, 'Delete all') })).content[0].text;
    assert.match(s, /kept/, 'confirm() is cancelled by default instead of freezing the page');
    assert.match(s, /confirm "Delete everything\?" -> Cancel/, 'the snapshot reports the dialog');
    s = (await call('browser_hover', { ref: refOf(s, 'Hover box'), ...on })).content[0].text;
    assert.match(s, /hovered/, 'browser_hover triggers mouseover/mouseenter');
    s = (await call('browser_click', { ref: refOf(s, 'Dbl target'), double: true, ...on })).content[0].text;
    assert.match(s, /double clicked/, 'browser_click with double:true double-clicks');
    const pt = JSON.parse((await call('browser_eval', { expression: '(() => { const r = document.getElementById("coord-box").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()', ...on })).content[0].text);
    s = (await call('browser_click', { x: pt.x, y: pt.y, ...on })).content[0].text;
    assert.match(s, /coord clicked/, 'browser_click with x,y coordinates clicks visual coordinates');
    const evalRes = (await call('browser_eval', { expression: '1 + 2', ...on })).content[0].text;
    assert.equal(evalRes.trim(), '3', 'browser_eval executes and returns result');
    const consoleRes = (await call('browser_console', { ...on })).content[0].text;
    assert.ok(consoleRes.length > 0, 'browser_console returns status');
    await call('browser_dialog', { accept: true, ...on });
    s = (await call('browser_click', { ref: refOf(s, 'Delete all') })).content[0].text;
    assert.match(s, /deleted/, 'browser_dialog answers the next confirm()');
    const tabs = (await call('browser_tabs', on)).content[0].text;
    assert.match(tabs, /^\* 0 /m, 'tabs are listed with their number');
    assert.match((await call('browser_tabs', { select: '0', ...on })).content[0].text, /^\* 0 /m, 'a tab can be chosen by number');
    await call('browser_open', { url: pageUrl, newTab: true, ...on });
    const afterClose = (await call('browser_close_tab', on)).content[0].text;
    assert.match(afterClose, /Extras/, 'browser_close_tab closes the extra tab cleanly');
  };
  await extras();
  steps.step('the user gets real dialogs again after the AI is done');
  assert.equal(await desktop.evaluate(async ({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('/extras'));
    return wc.executeJavaScript('String(window.confirm).includes("native code")');
  }), true);

  steps.step('bad input is reported, not crashed');
  const bad = (await rpc('tools/call', { name: 'browser_click', arguments: { ref: 'e999' } })).result;
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /snapshot/);
  const refused = await fetch(launch.env.SUPERAI_BROWSER_URL + '/api/browser-tool', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"tool":"browser_snapshot"}' });
  assert.equal(refused.status, 403, 'calls without the token are refused');

  steps.step('auth popup keeps its opener and can close itself');
  snap = (await call('browser_open', { url: pageUrl + 'auth-parent', newTab: true })).content[0].text;
  await call('browser_click', { ref: refOf(snap, 'Sign in') });
  snap = (await call('browser_wait', { text: 'Complete sign-in', seconds: 5 })).content[0].text;
  await call('browser_click', { ref: refOf(snap, 'Complete sign-in') });
  assert.doesNotMatch((await call('browser_tabs')).content[0].text, /Auth callback/);
  snap = (await call('browser_wait', { text: 'Signed in', seconds: 5 })).content[0].text;
  assert.match(snap, /Title: Auth opener/);
  await call('browser_close_tab');

  steps.step('Chrome or Edge on the computer, in its own window');
  // Whichever is installed (Edge on Windows; on macOS Chrome, else Edge). SUPERAI_TEST_BROWSER picks one.
  const installed = (app) => existsSync(`/Applications/${app}.app`) || existsSync(path.join(os.homedir(), 'Applications', `${app}.app`));
  const external = process.env.SUPERAI_TEST_BROWSER || (process.platform === 'win32' ? 'edge' : installed('Google Chrome') || !installed('Microsoft Edge') ? 'chrome' : 'edge');
  snap = (await call('browser_open', { url: pageUrl, browser: external })).content[0].text;
  assert.match(snap, /Order form/);
  snap = (await call('browser_type', { ref: refOf(snap, 'Your name'), text: 'Lin' })).content[0].text;
  snap = (await call('browser_select', { ref: refOf(snap, 'Size'), value: 'Large' })).content[0].text;
  snap = (await call('browser_click', { ref: refOf(snap, 'Send order') })).content[0].text;
  assert.match(snap, /Thanks Lin/, 'later calls stay on the browser of the last browser_open');
  assert.match(snap, /size=l/);
  const outside = await call('browser_screenshot');
  assert.equal(outside.content[1].type, 'image');
  await fs.writeFile(path.join(output, `${external}-screenshot.jpg`), Buffer.from(outside.content[1].data, 'base64'));
  steps.step('iframe, shadow DOM and confirm() in ' + external);
  await extras(external);
  snap = (await call('browser_snapshot', { browser: 'app' })).content[0].text;
  assert.match(snap, /Extras/, 'the app panel is still reachable by name');

  console.log(JSON.stringify({ passed: true, tools: tools.length, external, screenshots: output }));
} finally {
  clearTimeout(guard);
  mcp?.kill();
  site.close();
  if (desktop) await closeApp(desktop, steps);
}

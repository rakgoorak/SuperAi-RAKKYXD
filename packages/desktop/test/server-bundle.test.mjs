// The packaged app runs the server from the few files scripts/bundle-server.mjs makes, not from
// packages/studio/dist, so what only holds for separate files is checked here on the bundle itself.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bundleServer } from "../../../scripts/bundle-server.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
let work, dist, server;
const load = (name) => import(pathToFileURL(path.join(dist, `${name}.js`)).href);

before(async () => {
  // Inside the project, so the packages left out of the bundle are found the way the app finds them.
  await fs.mkdir(path.join(root, "output"), { recursive: true });
  work = await fs.mkdtemp(path.join(root, "output", "server-bundle-test-"));
  process.env.SUPERAI_DATA_DIR = path.join(work, "data");
  await fs.mkdir(process.env.SUPERAI_DATA_DIR);
  dist = path.join(work, "dist");
  await bundleServer(dist, root);
  const { StudioServer } = await load("StudioServer");
  server = new StudioServer({ port: 0, customWorkspacePath: path.join(work, "data", "workspaces.json") });
  await server.start();
});
after(async () => {
  await server?.stop();
  await fs.rm(work, { recursive: true, force: true }).catch(() => {});
});
const api = (route, body) => fetch(`http://127.0.0.1:${server.getPort()}${route}`, body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

test("the bundled server is a few files and starts with its native terminal", async () => {
  assert.ok((await fs.readdir(dist)).length < 20);
  assert.equal((await api("/api/health")).pty, true);
});

test("every server file the desktop app opens by name is in the bundle", async () => {
  const desktop = path.join(root, "packages", "desktop");
  const names = new Set();
  for (const file of await fs.readdir(desktop)) {
    if (!file.endsWith(".mjs") || file.endsWith(".test.mjs")) continue;
    for (const [, name] of (await fs.readFile(path.join(desktop, file), "utf8")).matchAll(/studio\/dist\/(\w+)\.js/g)) names.add(name);
  }
  assert.ok(names.has("StudioServer") && names.has("BrowserTools"));
  for (const name of names) await load(name);
  assert.equal(typeof (await load("BrowserTools")).isAppAddress, "function");
});

test("the desktop app follows the language the window tells the server", async () => {
  const { serverLocale, tr } = await load("i18n");
  const text = "ไม่พบไฟล์นี้แล้ว";
  await api("/api/locale", { locale: "ja" });
  assert.equal(serverLocale(), "ja");
  const japanese = tr(text);
  await api("/api/locale", { locale: "th" });
  assert.equal(tr(text), text);
  assert.notEqual(japanese, text);
});

test("Playwright is not loaded until a browser is used, and is found then", async () => {
  const require = createRequire(path.join(dist, "StudioServer.js"));
  assert.deepEqual(Object.keys(require.cache).filter((file) => file.includes("playwright-core")), []);
  assert.ok(require.resolve("playwright-core"));
});

test("AI command-line tools can start the bundled browser tools", async () => {
  const child = spawn(process.execPath, [path.join(dist, "BrowserMcp.js")], { stdio: ["pipe", "pipe", "pipe"] });
  try {
    const line = await new Promise((resolve, reject) => {
      let out = "", err = "";
      child.stdout.on("data", (d) => { out += d; if (out.includes("\n")) resolve(out.split("\n")[0]); });
      child.stderr.on("data", (d) => { err += d; });
      child.on("exit", (code) => reject(new Error(`exited ${code}: ${err}`)));
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } } }) + "\n");
    });
    assert.equal(JSON.parse(line).id, 1);
    assert.ok(JSON.parse(line).result);
  } finally { child.kill(); }
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { ClientBundleUpdater } from "../client-updater.mjs";
import { windowsTar } from "../updater.mjs";

const VERSION = "1.3.5";
/** A folder with the app's built-in UI, a GitHub that serves the given releases, and a count of ZIP downloads. */
async function setup({ tag = `v${VERSION}`, asset = "superai-ui.zip", ui = "<h1>OTA UI</h1>", badSum = false } = {}) {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "superai-client-test-"));
  const builtIn = path.join(tmp, "builtin-dist"), src = path.join(tmp, "src"), zip = path.join(tmp, "ui.zip");
  await fsp.mkdir(builtIn, { recursive: true });
  await fsp.mkdir(src, { recursive: true });
  await fsp.writeFile(path.join(builtIn, "index.html"), "<h1>Builtin</h1>");
  await fsp.utimes(path.join(builtIn, "index.html"), new Date("2026-01-01"), new Date("2026-01-01"));
  await fsp.writeFile(path.join(src, "index.html"), ui);
  if (process.platform === "darwin") execFileSync("ditto", ["-c", "-k", src, zip]);
  else execFileSync(windowsTar(), ["-a", "-c", "-f", zip, "-C", src, "index.html"]);
  const body = await fsp.readFile(zip);
  const sum = badSum ? "0".repeat(64) : createHash("sha256").update(body).digest("hex");
  const link = (name) => `https://github.com/mock/releases/download/${tag}/${name}`;
  const release = { tag_name: tag, published_at: "2026-12-24T00:00:00Z", assets: [
    { id: 1, name: asset, size: body.length, updated_at: "2026-12-24T00:00:00Z", browser_download_url: link(asset) },
    { id: 2, name: `${asset}.sha256`, size: 80, browser_download_url: link(`${asset}.sha256`) },
  ] };
  const seen = { zips: 0 };
  const http = async (url) => {
    if (url.includes("api.github.com")) return Response.json(url.includes("/releases/tags/") ? release : [release]);
    if (url.endsWith(".sha256")) return new Response(`${sum}  ${asset}\n`);
    seen.zips++;
    return new Response(body);
  };
  // Each launch of the app is a new updater on the same data folder.
  const launch = (appVersion = VERSION) => new ClientBundleUpdater({ appVersion, userDataDir: tmp, builtInDist: builtIn, http, tempDir: tmp });
  const shown = (u) => fs.readFileSync(path.join(u.getActiveDist(), "index.html"), "utf8");
  return { tmp, seen, launch, shown, clean: () => fsp.rm(tmp, { recursive: true, force: true }).catch(() => {}) };
}

test("ClientBundleUpdater: a UI update is installed once, not downloaded again on every check", async () => {
  const t = await setup();
  try {
    const first = t.launch();
    assert.equal((await first.check()).status, "available");
    const done = await first.sync();
    assert.equal(done.status, "ready", done.error);
    assert.equal(t.shown(first), "<h1>OTA UI</h1>");
    assert.equal((await first.check()).status, "latest");
    const next = t.launch();
    assert.equal(t.shown(next), "<h1>OTA UI</h1>");
    assert.equal((await next.check()).status, "latest");
    assert.equal(t.seen.zips, 1);
  } finally { await t.clean(); }
});

test("ClientBundleUpdater: never offers the UI of another app version", async () => {
  for (const tag of ["v1.3.0", "v1.4.0"]) {
    const t = await setup({ tag });
    try {
      const state = await t.launch().check();
      assert.equal(state.status, "latest", tag);
      assert.equal(state.candidate ?? null, null, tag);
    } finally { await t.clean(); }
  }
});

test("ClientBundleUpdater: leaves the file old apps download over and over to them", async () => {
  const t = await setup({ asset: "superai-client-dist.zip" });
  try { assert.equal((await t.launch().check()).status, "latest"); } finally { await t.clean(); }
});

test("ClientBundleUpdater: after an app update the new app shows its own UI, not the old download", async () => {
  const t = await setup();
  try {
    const old = t.launch();
    await old.check(); await old.sync();
    assert.equal(t.shown(t.launch("1.3.6")), "<h1>Builtin</h1>");
    // Files left by an install that never finished (every app up to 1.3.4 left them) are not used either.
    await fsp.rm(path.join(t.tmp, "client-bundle", "bundle-info.json"));
    assert.equal(t.shown(t.launch()), "<h1>Builtin</h1>");
  } finally { await t.clean(); }
});

test("ClientBundleUpdater: a download that does not match its checksum is not installed", async () => {
  const t = await setup({ badSum: true });
  try {
    const u = t.launch();
    await u.check();
    const res = await u.sync();
    assert.equal(res.status, "error");
    assert.equal(t.shown(u), "<h1>Builtin</h1>");
    assert.equal(t.shown(t.launch()), "<h1>Builtin</h1>");
  } finally { await t.clean(); }
});

test("ClientBundleUpdater: initial source is builtin when bundleDir has no index.html", async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "superai-client-test-"));
  try {
    const builtIn = path.join(tmp, "builtin-dist");
    await fsp.mkdir(builtIn, { recursive: true });
    await fsp.writeFile(path.join(builtIn, "index.html"), "<h1>Builtin</h1>");

    const updater = new ClientBundleUpdater({
      userDataDir: tmp,
      builtInDist: builtIn,
    });

    assert.equal(updater.state.activeSource, "builtin");
    assert.equal(updater.getActiveDist(), builtIn);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
});

test("ClientBundleUpdater: applyLocalBundle switches activeDist to dynamic and can be reset", async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "superai-client-test-"));
  try {
    const builtIn = path.join(tmp, "builtin-dist");
    await fsp.mkdir(builtIn, { recursive: true });
    await fsp.writeFile(path.join(builtIn, "index.html"), "<h1>Builtin</h1>");

    const updater = new ClientBundleUpdater({
      userDataDir: tmp,
      builtInDist: builtIn,
    });

    const newDist = path.join(tmp, "staged-new-dist");
    await fsp.mkdir(newDist, { recursive: true });
    await fsp.writeFile(path.join(newDist, "index.html"), "<h1>New OTA UI</h1>");
    await fsp.writeFile(path.join(newDist, "app.js"), "console.log('updated');");

    const res = await updater.applyLocalBundle(newDist);
    assert.equal(res.status, "ready");
    assert.equal(updater.state.activeSource, "dynamic");
    assert.equal(updater.getActiveDist(), updater.bundleDir);

    const content = await fsp.readFile(path.join(updater.bundleDir, "index.html"), "utf8");
    assert.equal(content, "<h1>New OTA UI</h1>");

    // Reset to built-in
    const resetRes = await updater.resetToBuiltIn();
    assert.equal(resetRes.activeSource, "builtin");
    assert.equal(updater.getActiveDist(), builtIn);
    assert.equal(fs.existsSync(updater.bundleDir), false);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
});

test("ClientBundleUpdater: check detects superai-ui.zip asset from mocked GitHub release", async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "superai-client-test-"));
  try {
    const builtIn = path.join(tmp, "builtin-dist");
    await fsp.mkdir(builtIn, { recursive: true });
    await fsp.writeFile(path.join(builtIn, "index.html"), "<h1>Builtin</h1>");

    const mockReleases = [
      {
        tag_name: "v1.2.5",
        published_at: "2026-11-18T14:00:00Z",
        assets: [
          {
            id: 101,
            name: "superai-ui.zip",
            size: 2500000,
            browser_download_url: "https://github.com/mock/superai-client-dist.zip",
            updated_at: "2026-11-18T14:05:00Z",
          },
          {
            id: 102,
            name: "superai-ui.zip.sha256",
            size: 100,
            browser_download_url: "https://github.com/mock/superai-client-dist.zip.sha256",
          },
        ],
      },
    ];

    const mockHttp = async () => ({
      ok: true,
      status: 200,
      json: async () => mockReleases,
    });

    const updater = new ClientBundleUpdater({
      appVersion: "1.2.5",
      userDataDir: tmp,
      builtInDist: builtIn,
      http: mockHttp,
    });

    const state = await updater.check();
    assert.equal(state.status, "available");
    assert.ok(state.candidate);
    assert.equal(state.candidate.zip.name, "superai-ui.zip");
    assert.equal(state.candidate.releaseTag, "v1.2.5");
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
});

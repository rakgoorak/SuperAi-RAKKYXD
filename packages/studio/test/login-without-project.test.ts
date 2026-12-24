import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StudioServer } from "../server/StudioServer.js";

test("signing in to an AI needs no project: it runs in the general chat's own folder", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "superai-login-"));
  // A stand-in program, found first: the real one would replace the sign-in of whoever runs this test.
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  for (const name of ["codex", "codex.cmd"]) fs.writeFileSync(path.join(bin, name), "", { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = bin + path.delimiter + before;
  const server = new StudioServer({ port: 0, customWorkspacePath: path.join(dir, "workspaces.json") });
  const started: any[] = [];
  (server as any).terminalManager.spawnSession = (options: any) => { started.push(options); return { id: "sign-in" }; };
  try {
    await server.start();
    const login = () => fetch(`http://127.0.0.1:${server.getPort()}/api/clis/codex/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const res = await login();
    assert.deepEqual([res.status, await res.json()], [200, { id: "sign-in" }]);
    await login();
    assert.equal(started[0].cwd, path.join(dir, "general-chat"));
    assert.equal(started[0].authOnly, true);
    const workspaces: any = await (await fetch(`http://127.0.0.1:${server.getPort()}/api/workspaces`)).json();
    assert.equal(workspaces.filter((w: any) => w.rootPath === path.join(dir, "general-chat")).length, 1);
  } finally {
    process.env.PATH = before;
    await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

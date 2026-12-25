import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  getClaudeMcpServers,
  getCodexMcpServers,
  getOpenCodeMcpServers,
  listMcpServers,
  saveMcpServer,
  removeMcpServer,
  repairMcpConfigs,
  toggleMcpServer,
  type McpPaths,
} from "../server/McpManager.js";

function tempPaths(): { paths: McpPaths; cleanup: () => void } {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-test-"));
  const home = path.join(tmp, "user");
  const codexHome = path.join(tmp, "codex");
  const opencodeConfigDir = path.join(tmp, "opencode");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(codexHome, { recursive: true });
  fs.mkdirSync(opencodeConfigDir, { recursive: true });
  return {
    paths: { home, codexHome, opencodeConfigDir, parkedFile: path.join(tmp, "app", "superai-mcp-off.json") },
    cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }),
  };
}

test("reads Claude MCP servers from .claude.json", () => {
  const { paths, cleanup } = tempPaths();
  try {
    const claudeJson = {
      mcpServers: {
        "roblox-studio": {
          type: "stdio",
          command: "cmd.exe",
          args: ["/c", "mcp.bat"],
          env: { FOO: "bar" },
        },
        "remote-docs": {
          type: "http",
          url: "https://example.com/mcp",
          disabled: true,
        },
      },
    };
    fs.writeFileSync(path.join(paths.home, ".claude.json"), JSON.stringify(claudeJson));

    // Claude Code starts a server marked "disabled" (up to v1.3.6 the app wrote that): it is taken out of the file.
    assert.equal(getClaudeMcpServers(paths).find((s) => s.name === "remote-docs")!.enabled, true);
    assert.equal(repairMcpConfigs(paths), true);
    assert.equal(repairMcpConfigs(paths), false);
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(paths.home, ".claude.json"), "utf8")).mcpServers), ["roblox-studio"]);
    const servers = getClaudeMcpServers(paths);
    assert.equal(servers.length, 2);

    const roblox = servers.find((s) => s.name === "roblox-studio")!;
    assert.ok(roblox);
    assert.equal(roblox.provider, "claude");
    assert.equal(roblox.command, "cmd.exe");
    assert.deepEqual(roblox.args, ["/c", "mcp.bat"]);
    assert.equal(roblox.enabled, true);

    const docs = servers.find((s) => s.name === "remote-docs")!;
    assert.ok(docs);
    assert.equal(docs.url, "https://example.com/mcp");
    assert.equal(docs.enabled, false);
  } finally {
    cleanup();
  }
});

test("reads Codex MCP servers from config.toml", () => {
  const { paths, cleanup } = tempPaths();
  try {
    const toml = `
model = "gpt-5"

[mcp_servers.blender]
command = "uvx"
args = ["blender-mcp"]

[mcp_servers.node_repl]
command = "node_repl.exe"
args = ["--interactive"]
disabled = true

[mcp_servers.node_repl.env]
PORT = "3000"
KEY = "abc"

[projects."d:\\test"]
trust_level = "trusted"
`;
    fs.writeFileSync(path.join(paths.codexHome, "config.toml"), toml);

    const servers = getCodexMcpServers(paths);
    assert.equal(servers.length, 2);

    const blender = servers.find((s) => s.name === "blender")!;
    assert.ok(blender);
    assert.equal(blender.provider, "codex");
    assert.equal(blender.command, "uvx");
    assert.deepEqual(blender.args, ["blender-mcp"]);
    assert.equal(blender.enabled, true);

    const nodeRepl = servers.find((s) => s.name === "node_repl")!;
    assert.ok(nodeRepl);
    assert.equal(nodeRepl.enabled, false);
    assert.equal(nodeRepl.env?.PORT, "3000");
    assert.equal(nodeRepl.env?.KEY, "abc");
  } finally {
    cleanup();
  }
});


test("reads OpenCode MCP servers from opencode.json", () => {
  const { paths, cleanup } = tempPaths();
  try {
    const opencodeJson = {
      $schema: "https://opencode.ai/config.json",
      mcp: {
        "sqlite-db": {
          type: "local",
          command: "npx",
          args: ["-y", "sqlite-mcp"],
          env: { DB_PATH: "./data.db" },
        },
        "remote-api": {
          type: "remote",
          url: "https://api.example.com/mcp",
          disabled: true,
        },
      },
    };
    fs.writeFileSync(path.join(paths.opencodeConfigDir!, "opencode.json"), JSON.stringify(opencodeJson));

    const servers = getOpenCodeMcpServers(paths);
    assert.equal(servers.length, 2);

    const sqlite = servers.find((s) => s.name === "sqlite-db")!;
    assert.ok(sqlite);
    assert.equal(sqlite.provider, "opencode");
    assert.equal(sqlite.command, "npx");
    assert.deepEqual(sqlite.args, ["-y", "sqlite-mcp"]);
    assert.equal(sqlite.enabled, true);

    const remote = servers.find((s) => s.name === "remote-api")!;
    assert.ok(remote);
    assert.equal(remote.url, "https://api.example.com/mcp");
    assert.equal(remote.enabled, false);
  } finally {
    cleanup();
  }
});

test("saves, toggles, and removes MCP servers for Claude, Codex, and OpenCode", () => {
  const { paths, cleanup } = tempPaths();
  try {
    // 1. Add Claude server
    saveMcpServer(
      {
        provider: "claude",
        name: "test-claude",
        type: "stdio",
        command: "npx",
        args: ["-y", "test-mcp"],
      },
      undefined,
      paths,
    );

    // 2. Add Codex server
    saveMcpServer(
      {
        provider: "codex",
        name: "test-codex",
        type: "stdio",
        command: "python",
        args: ["-m", "mcp_server"],
        env: { DEBUG: "1" },
      },
      undefined,
      paths,
    );

    // 3. Add OpenCode server
    saveMcpServer(
      {
        provider: "opencode",
        name: "test-opencode",
        type: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-fetch"],
        env: { TOKEN: "xyz" },
      },
      undefined,
      paths,
    );

    let list = listMcpServers(undefined, paths);
    assert.equal(list.length, 3);
    assert.ok(list.some((s) => s.name === "test-claude" && s.provider === "claude"));
    assert.ok(list.some((s) => s.name === "test-codex" && s.provider === "codex"));
    assert.ok(list.some((s) => s.name === "test-opencode" && s.provider === "opencode"));

    // 3. Toggle disable
    toggleMcpServer("claude", "test-claude", false, undefined, paths);
    toggleMcpServer("codex", "test-codex", false, undefined, paths);
    toggleMcpServer("opencode", "test-opencode", false, undefined, paths);

    list = listMcpServers(undefined, paths);
    assert.equal(list.find((s) => s.name === "test-claude")?.enabled, false);
    assert.equal(list.find((s) => s.name === "test-codex")?.enabled, false);
    assert.equal(list.find((s) => s.name === "test-opencode")?.enabled, false);

    // 4. Toggle back enable
    toggleMcpServer("claude", "test-claude", true, undefined, paths);
    toggleMcpServer("codex", "test-codex", true, undefined, paths);
    toggleMcpServer("opencode", "test-opencode", true, undefined, paths);

    list = listMcpServers(undefined, paths);
    assert.equal(list.find((s) => s.name === "test-claude")?.enabled, true);
    assert.equal(list.find((s) => s.name === "test-codex")?.enabled, true);
    assert.equal(list.find((s) => s.name === "test-opencode")?.enabled, true);

    // 5. Remove servers
    assert.equal(removeMcpServer("claude", "test-claude", undefined, paths), true);
    assert.equal(removeMcpServer("codex", "test-codex", undefined, paths), true);
    assert.equal(removeMcpServer("opencode", "test-opencode", undefined, paths), true);

    list = listMcpServers(undefined, paths);
    assert.equal(list.length, 0);
  } finally {
    cleanup();
  }
});

test("writes each CLI's own format, and leaves an unreadable config alone", () => {
  const { paths, cleanup } = tempPaths();
  const openCode = path.join(paths.opencodeConfigDir!, "opencode.json"), codex = path.join(paths.codexHome, "config.toml"), claude = path.join(paths.home, ".claude.json");
  const json = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
  try {
    // As the app wrote them up to v1.3.6: OpenCode refused to start, Codex kept the server on.
    fs.writeFileSync(openCode, JSON.stringify({ theme: "x", mcp: { old: { type: "local", command: "npx", args: ["-y", "a"], env: { K: "v" }, disabled: true }, good: { type: "remote", url: "https://e.test", enabled: false, headers: { A: "b" } } } }));
    fs.writeFileSync(codex, 'model = "m"\r\n[mcp_servers.old]\r\ncommand = "npx"\r\ndisabled = true\r\n[other]\r\ndisabled = true\r\n');
    assert.equal(repairMcpConfigs(paths), true);
    assert.deepEqual(json(openCode), { theme: "x", mcp: { old: { type: "local", command: ["npx", "-y", "a"], environment: { K: "v" }, enabled: false }, good: { type: "remote", url: "https://e.test", enabled: false, headers: { A: "b" } } } });
    assert.equal(fs.readFileSync(codex, "utf8"), 'model = "m"\r\n[mcp_servers.old]\r\ncommand = "npx"\r\nenabled = false\r\n[other]\r\ndisabled = true\r\n');
    assert.equal(repairMcpConfigs(paths), false, "nothing left to repair");

    saveMcpServer({ provider: "opencode", name: "new", type: "stdio", command: "uvx", args: ["b"], env: { T: "1" } }, undefined, paths);
    assert.deepEqual(json(openCode).mcp.new, { type: "local", command: ["uvx", "b"], environment: { T: "1" }, enabled: true });
    toggleMcpServer("codex", "old", true, undefined, paths); toggleMcpServer("codex", "old", false, undefined, paths);
    assert.match(fs.readFileSync(codex, "utf8"), /\[mcp_servers\.old\][^[]*enabled = false/);

    // Switched off for Claude Code: out of its file, still listed here, and unchanged when it comes back.
    const entry = { type: "stdio", command: "npx", args: ["c"], env: { A: "1" } };
    fs.writeFileSync(claude, JSON.stringify({ oauthAccount: { id: 1 }, mcpServers: { s: entry } }));
    toggleMcpServer("claude", "s", false, undefined, paths);
    assert.deepEqual(json(claude), { oauthAccount: { id: 1 }, mcpServers: {} });
    assert.equal(getClaudeMcpServers(paths)[0].enabled, false);
    toggleMcpServer("claude", "s", true, undefined, paths);
    assert.deepEqual(json(claude).mcpServers.s, entry);

    for (const [file, provider] of [[claude, "claude"], [openCode, "opencode"]] as const) {
      fs.writeFileSync(file, '{ "oauthAccount": 1, ');
      assert.throws(() => saveMcpServer({ provider, name: "x", type: "stdio", command: "npx" }, undefined, paths), /JSON/);
      assert.equal(fs.readFileSync(file, "utf8"), '{ "oauthAccount": 1, ');
    }
  } finally {
    cleanup();
  }
});

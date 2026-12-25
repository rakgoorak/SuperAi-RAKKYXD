import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tr } from './i18n.js';

export interface McpServerRecord {
  id: string; // e.g. "claude:roblox-studio" or "codex:blender"
  name: string;
  provider: "claude" | "codex" | "opencode";
  scope: "global" | "project";
  type: "stdio" | "http" | "sse" | "websocket";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  enabled: boolean;
  sourceFile: string;
}

export interface AddMcpServerInput {
  provider: "claude" | "codex" | "opencode";
  scope?: "global" | "project";
  name: string;
  type?: "stdio" | "http" | "sse" | "websocket";
  command?: string;
  args?: string[] | string;
  env?: Record<string, string>;
  url?: string;
}

export interface McpPaths {
  home: string;
  codexHome: string;
  opencodeConfigDir?: string;
  /** Claude Code has no "off" for a server, so one that is switched off waits in this file of the app. */
  parkedFile?: string;
}

export const defaultMcpPaths = (): McpPaths => ({
  home: os.homedir(),
  codexHome: process.env.CODEX_HOME || path.join(os.homedir(), ".codex"),
  opencodeConfigDir: path.join(os.homedir(), ".config", "opencode"),
  parkedFile: path.join(process.env.SUPERAI_DATA_DIR || path.join(os.homedir(), ".opencode-multi"), "superai-mcp-off.json"),
});

/** A CLI's JSON config, {} when there is none yet. A file that cannot be read is never replaced: it
 *  also holds the CLI's own settings and sign-in state. */
function readConfig(file: string): any {
  if (!fs.existsSync(file)) return {};
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\ufeff/, ""));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {}
  throw new Error(tr`อ่านไฟล์ตั้งค่า ${file} ไม่ได้ (รูปแบบ JSON ไม่ถูกต้อง) แอปจึงไม่ได้แก้ไขไฟล์นี้ กรุณาแก้ไฟล์ให้ถูกต้องก่อนแล้วลองใหม่`);
}

/** Servers switched off for Claude Code: config file → name → entry. */
type Parked = Record<string, Record<string, any>>;
const readParked = (paths: McpPaths): Parked => { try { return paths.parkedFile ? readConfig(paths.parkedFile) : {}; } catch { return {}; } };
function writeParked(paths: McpPaths, parked: Parked) {
  if (paths.parkedFile) writeAtomic(paths.parkedFile, JSON.stringify(parked, null, 2), 0o600);
}

/** An OpenCode entry as its schema wants it. OpenCode refuses to start over a wrong one. */
function openCodeEntry(server: { command?: string; args?: string[]; env?: Record<string, string>; url?: string }, enabled: boolean, rest: Record<string, unknown> = {}): any {
  const env = server.env && Object.keys(server.env).length ? { environment: server.env } : {};
  return server.url && !server.command
    ? { ...rest, type: "remote", url: server.url, enabled }
    : { ...rest, type: "local", command: [server.command, ...(server.args || [])].filter((part) => part !== undefined), ...env, enabled };
}
/** What an entry says, in OpenCode's own shape or in the one the app wrote up to v1.3.6. */
function readOpenCodeEntry(entry: any) {
  const list: unknown[] = Array.isArray(entry.command) ? entry.command : typeof entry.command === "string" ? [entry.command, ...(Array.isArray(entry.args) ? entry.args : [])] : [];
  const env = [entry.environment, entry.env].find((value) => value && typeof value === "object");
  return {
    command: list.length ? String(list[0]) : undefined, args: list.length ? list.slice(1).map(String) : undefined, env: env as Record<string, string> | undefined,
    url: typeof entry.url === "string" ? entry.url : undefined, enabled: entry.disabled !== true && entry.enabled !== false,
  };
}

/** Correct the MCP entries the app wrote up to v1.3.6: OpenCode refused to start over them, and
 *  Codex ignored a server switched off here. Everything else in the files is left as it is. */
export function repairMcpConfigs(paths: McpPaths = defaultMcpPaths()): boolean {
  let repaired = false;
  try {
    const file = path.join(paths.opencodeConfigDir || path.join(paths.home, ".config", "opencode"), "opencode.json");
    const data = readConfig(file);
    for (const [name, entry] of Object.entries<any>(data.mcp || {})) {
      if (!entry || typeof entry !== "object" || !(typeof entry.command === "string" || "args" in entry || "env" in entry || "disabled" in entry || (entry.url && !("enabled" in entry)))) continue;
      const { command: _c, args: _a, env: _e, environment: _n, disabled: _d, enabled: _on, url: _u, type: _t, ...rest } = entry;
      const { enabled, ...server } = readOpenCodeEntry(entry);
      data.mcp[name] = openCodeEntry(server, enabled, rest);
      repaired = true;
    }
    if (repaired) writeAtomic(file, JSON.stringify(data, null, 2));
  } catch { /* not readable: nothing the app may touch */ }
  try {
    const file = path.join(paths.codexHome, "config.toml");
    if (fs.existsSync(file)) {
      const content = fs.readFileSync(file, "utf8");
      let section = false;
      const next = content.split("\n").map((line) => {
        if (ANY_HEADER.test(line)) { const header = parseCodexMcpHeader(line.replace(/\r$/, "")); section = !!header && !header.sub; }
        return section ? line.replace(/^\s*disabled\s*=\s*true\b/, "enabled = false") : line;
      }).join("\n");
      if (next !== content) { writeAtomic(file, next); repaired = true; }
    }
  } catch { /* the same */ }
  // Claude Code ignored "disabled" as well: such a server kept running, so it is really taken out now.
  if (paths.parkedFile) try {
    const file = path.join(paths.home, ".claude.json"), data = readConfig(file), parked = readParked(paths);
    const off = Object.entries<any>(data.mcpServers || {}).filter(([, entry]) => entry?.disabled === true);
    for (const [name, { disabled: _d, ...entry }] of off) { (parked[file] ||= {})[name] = entry; delete data.mcpServers[name]; }
    if (off.length) { writeParked(paths, parked); writeAtomic(file, JSON.stringify(data, null, 2)); repaired = true; }
  } catch { /* the same */ }
  return repaired;
}

function writeAtomic(target: string, text: string, newMode?: number) {
  // Dotfiles can be links, and these files can be private: write the real file and keep its mode.
  let file = target, mode = newMode;
  try { file = fs.realpathSync(target); mode = fs.statSync(file).mode & 0o777; } catch {}
  const temp = `${file}.superai-${process.pid}-${Date.now()}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(temp, text, { encoding: "utf8", mode });
  try {
    fs.renameSync(temp, file);
  } catch {
    fs.writeFileSync(file, text, "utf8");
    fs.rmSync(temp, { force: true });
  }
}

const TOML_KEY = String.raw`(?:'([^']*)'|"((?:[^"\\]|\\.)*)"|([A-Za-z0-9_-]+))`;
const MCP_HEADER = new RegExp(String.raw`^\s*\[\s*mcp_servers\s*\.\s*${TOML_KEY}\s*\]\s*(?:#.*)?$`);
const MCP_SUB_HEADER = new RegExp(String.raw`^\s*\[\s*mcp_servers\s*\.\s*${TOML_KEY}\s*\.\s*([A-Za-z0-9_-]+)\s*\]\s*(?:#.*)?$`);
const ANY_HEADER = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/;

const unescapeBasic = (s: string) =>
  s.replace(/\\(["\\])/g, "$1").replace(/\\u([0-9a-fA-F]{4})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));

export function parseCodexMcpHeader(line: string): { name: string; sub?: string } | null {
  const sub = MCP_SUB_HEADER.exec(line);
  if (sub) {
    const name = sub[1] ?? (sub[2] !== undefined ? unescapeBasic(sub[2]) : sub[3]);
    return { name, sub: sub[4] };
  }
  const m = MCP_HEADER.exec(line);
  if (!m) return null;
  const name = m[1] ?? (m[2] !== undefined ? unescapeBasic(m[2]) : m[3]);
  return { name };
}

/** Parse an array literal from TOML, e.g. ["/c", 'hello', "world"] */
function parseTomlArray(val: string): string[] {
  const inner = val.trim().replace(/^\[\s*|\s*\]$/g, "");
  if (!inner) return [];
  const result: string[] = [];
  const re = /(?:'([^']*)'|"((?:[^"\\]|\\.)*)"|([^,\s]+))/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(inner)) !== null) {
    const item = match[1] ?? (match[2] !== undefined ? unescapeBasic(match[2]) : match[3]);
    if (item !== undefined && item !== ",") result.push(item);
  }
  return result;
}

/** Parse a string literal from TOML, e.g. 'hello' or "world" */
function parseTomlString(val: string): string {
  const trimmed = val.trim();
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) return trimmed.slice(1, -1);
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) return unescapeBasic(trimmed.slice(1, -1));
  return trimmed;
}

/** Reads all MCP servers configured for Claude Code */
export function getClaudeMcpServers(paths: McpPaths = defaultMcpPaths(), cwd?: string): McpServerRecord[] {
  const records: McpServerRecord[] = [];
  const targets: { file: string; scope: "global" | "project" }[] = [
    { file: path.join(paths.home, ".claude.json"), scope: "global" },
  ];
  if (cwd) {
    targets.push({ file: path.join(cwd, ".mcp.json"), scope: "project" });
  }

  for (const { file, scope } of targets) {
    if (!fs.existsSync(file)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      const mcp = data.mcpServers || {};
      for (const [name, entry] of Object.entries<any>(mcp)) {
        if (!entry || typeof entry !== "object") continue;
        const type = entry.type || (entry.url ? "http" : "stdio");
        records.push({
          id: `claude:${name}`,
          name,
          provider: "claude",
          scope,
          type,
          command: typeof entry.command === "string" ? entry.command : undefined,
          args: Array.isArray(entry.args) ? entry.args.map(String) : undefined,
          env: entry.env && typeof entry.env === "object" ? entry.env : undefined,
          url: typeof entry.url === "string" ? entry.url : undefined,
          enabled: true,
          sourceFile: file,
        });
      }
    } catch {}
  }
  const parked = readParked(paths);
  for (const { file, scope } of targets) for (const [name, entry] of Object.entries<any>(parked[file] || {})) {
    if (records.some((r) => r.name === name && r.sourceFile === file)) continue;
    records.push({ id: `claude:${name}`, name, provider: "claude", scope, type: entry.type || (entry.url ? "http" : "stdio"), command: entry.command, args: entry.args, env: entry.env, url: entry.url, enabled: false, sourceFile: file });
  }

  return records;
}

/** Reads all MCP servers configured for Codex CLI in config.toml */
export function getCodexMcpServers(paths: McpPaths = defaultMcpPaths(), cwd?: string): McpServerRecord[] {
  const records: McpServerRecord[] = [];
  const targets: { file: string; scope: "global" | "project" }[] = [
    { file: path.join(paths.codexHome, "config.toml"), scope: "global" },
  ];
  if (cwd) {
    targets.push({ file: path.join(cwd, ".codex", "config.toml"), scope: "project" });
  }

  for (const { file, scope } of targets) {
    if (!fs.existsSync(file)) continue;
    try {
      const content = fs.readFileSync(file, "utf8");
      const lines = content.split(/\r?\n/);
      let currentServer: Partial<McpServerRecord> | null = null;
      let currentSub: string | undefined;

      const flush = () => {
        if (currentServer && currentServer.name) {
          records.push({
            id: `codex:${currentServer.name}`,
            name: currentServer.name,
            provider: "codex",
            scope,
            type: currentServer.type || (currentServer.url ? "http" : "stdio"),
            command: currentServer.command,
            args: currentServer.args,
            env: currentServer.env,
            url: currentServer.url,
            enabled: currentServer.enabled !== false,
            sourceFile: file,
          });
        }
        currentServer = null;
        currentSub = undefined;
      };

      for (const line of lines) {
        const anyHdr = ANY_HEADER.exec(line);
        if (anyHdr) {
          const mcpHdr = parseCodexMcpHeader(line);
          if (mcpHdr) {
            if (mcpHdr.sub) {
              // sub-table like [mcp_servers.<name>.env]
              currentSub = mcpHdr.sub;
            } else {
              flush();
              currentServer = { name: mcpHdr.name, env: {} };
            }
            continue;
          } else {
            // some other table header e.g. [projects]
            flush();
            continue;
          }
        }

        if (!currentServer) continue;

        const kvMatch = /^\s*([A-Za-z0-9_-]+)\s*=\s*(.+?)\s*(?:#.*)?$/.exec(line);
        if (!kvMatch) continue;
        const [, key, rawVal] = kvMatch;

        if (currentSub === "env") {
          currentServer.env = currentServer.env || {};
          currentServer.env[key] = parseTomlString(rawVal);
          continue;
        }

        if (key === "command") currentServer.command = parseTomlString(rawVal);
        else if (key === "url") currentServer.url = parseTomlString(rawVal);
        else if (key === "type") currentServer.type = parseTomlString(rawVal) as any;
        else if (key === "args") currentServer.args = parseTomlArray(rawVal);
        else if (key === "enabled") currentServer.enabled = rawVal.trim().toLowerCase() !== "false";
        else if (key === "disabled" && rawVal.trim().toLowerCase() === "true") currentServer.enabled = false;
      }
      flush();
    } catch {}
  }

  return records;
}

/** Reads all MCP servers configured for OpenCode in opencode.json */
export function getOpenCodeMcpServers(paths: McpPaths = defaultMcpPaths(), cwd?: string): McpServerRecord[] {
  const records: McpServerRecord[] = [];
  const configDir = paths.opencodeConfigDir || path.join(paths.home, ".config", "opencode");
  const targets: { file: string; scope: "global" | "project" }[] = [
    { file: path.join(configDir, "opencode.json"), scope: "global" },
  ];
  if (cwd) {
    targets.push({ file: path.join(cwd, "opencode.json"), scope: "project" });
    targets.push({ file: path.join(cwd, ".config", "opencode", "opencode.json"), scope: "project" });
  }

  const seen = new Set<string>();
  for (const { file, scope } of targets) {
    if (!fs.existsSync(file)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      const mcp = data.mcp || data.mcpServers || {};
      for (const [name, entry] of Object.entries<any>(mcp)) {
        if (!entry || typeof entry !== "object" || seen.has(name)) continue;
        seen.add(name);
        const type = entry.type === "remote" ? "http" : entry.type === "local" ? "stdio" : (entry.type || (entry.url ? "http" : "stdio"));
        records.push({
          id: `opencode:${name}`,
          name,
          provider: "opencode",
          scope,
          type,
          ...readOpenCodeEntry(entry),
          sourceFile: file,
        });
      }
    } catch {}
  }

  return records;
}

/** Lists all configured MCP servers across Claude, Codex, and OpenCode */
export function listMcpServers(cwd?: string, paths: McpPaths = defaultMcpPaths()): McpServerRecord[] {
  const claude = getClaudeMcpServers(paths, cwd);
  const codex = getCodexMcpServers(paths, cwd);
  const opencode = getOpenCodeMcpServers(paths, cwd);
  return [...claude, ...codex, ...opencode];
}

/** Adds or updates an MCP server configuration */
export function saveMcpServer(input: AddMcpServerInput, cwd?: string, paths: McpPaths = defaultMcpPaths()): McpServerRecord {
  const name = input.name.trim();
  if (!name || !/^[A-Za-z0-9_-]+$/.test(name)) {
    throw new Error(tr("ชื่อ MCP Server ต้องประกอบด้วยตัวอักษรภาษาอังกฤษ ตัวเลข ขีดลบ หรือขีดล่างเท่านั้น"));
  }

  const args = Array.isArray(input.args)
    ? input.args
    : typeof input.args === "string"
      ? input.args.split(/\s+/).filter(Boolean)
      : [];

  const type = input.type || (input.url ? "http" : "stdio");

  if (type === "stdio" && !input.command) {
    throw new Error(tr("กรุณาระบุ Command สำหรับ stdio server"));
  }
  if ((type === "http" || type === "sse") && !input.url) {
    throw new Error(tr("กรุณาระบุ URL สำหรับ HTTP/SSE server"));
  }

  if (input.provider === "claude") {
    const targetFile = input.scope === "project" && cwd
      ? path.join(cwd, ".mcp.json")
      : path.join(paths.home, ".claude.json");

    const data = readConfig(targetFile);
    data.mcpServers = data.mcpServers || {};
    const entry: any = { type };
    if (input.command) entry.command = input.command;
    if (args.length) entry.args = args;
    if (input.url) entry.url = input.url;
    if (input.env && Object.keys(input.env).length) entry.env = input.env;

    data.mcpServers[name] = entry;
    writeAtomic(targetFile, JSON.stringify(data, null, 2));
    const parked = readParked(paths);
    if (parked[targetFile]?.[name]) { delete parked[targetFile][name]; writeParked(paths, parked); }

    return {
      id: `claude:${name}`,
      name,
      provider: "claude",
      scope: input.scope || "global",
      type,
      command: input.command,
      args,
      env: input.env,
      url: input.url,
      enabled: true,
      sourceFile: targetFile,
    };
  }

  if (input.provider === "codex") {
    const targetFile = input.scope === "project" && cwd
      ? path.join(cwd, ".codex", "config.toml")
      : path.join(paths.codexHome, "config.toml");

    // Not readable (in use, no permission): the error reaches the user and nothing is written.
    let content = fs.existsSync(targetFile) ? fs.readFileSync(targetFile, "utf8") : "";

    // First remove existing section for this name if any
    content = removeCodexServerFromToml(content, name);

    // Build TOML block
    const lines = [`[mcp_servers.${name}]`];
    if (input.command) lines.push(`command = ${JSON.stringify(input.command)}`);
    if (args.length) lines.push(`args = [${args.map((a) => JSON.stringify(a)).join(", ")}]`);
    if (input.url) lines.push(`url = ${JSON.stringify(input.url)}`);

    if (input.env && Object.keys(input.env).length) {
      lines.push("");
      lines.push(`[mcp_servers.${name}.env]`);
      for (const [k, v] of Object.entries(input.env)) {
        lines.push(`${/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k)} = ${JSON.stringify(v)}`);
      }
    }

    const updated = (content.trimEnd() + "\n\n" + lines.join("\n") + "\n").trimStart();
    writeAtomic(targetFile, updated);

    return {
      id: `codex:${name}`,
      name,
      provider: "codex",
      scope: input.scope || "global",
      type,
      command: input.command,
      args,
      env: input.env,
      url: input.url,
      enabled: true,
      sourceFile: targetFile,
    };
  }

  if (input.provider === "opencode") {
    const configDir = paths.opencodeConfigDir || path.join(paths.home, ".config", "opencode");
    const targetFile = input.scope === "project" && cwd
      ? path.join(cwd, "opencode.json")
      : path.join(configDir, "opencode.json");

    const data = readConfig(targetFile);
    data.mcp = data.mcp || {};
    data.mcp[name] = openCodeEntry(type === "http" || type === "sse" ? { url: input.url } : { command: input.command, args, env: input.env }, true);
    writeAtomic(targetFile, JSON.stringify(data, null, 2));

    return {
      id: `opencode:${name}`,
      name,
      provider: "opencode",
      scope: input.scope || "global",
      type,
      command: input.command,
      args,
      env: input.env,
      url: input.url,
      enabled: true,
      sourceFile: targetFile,
    };
  }

  throw new Error(tr`ไม่รองรับ provider: ${input.provider}`);
}

/** Removes an MCP server from configuration */
export function removeMcpServer(provider: "claude" | "codex" | "opencode", name: string, cwd?: string, paths: McpPaths = defaultMcpPaths()): boolean {
  if (provider === "claude") {
    const targets = [
      path.join(paths.home, ".claude.json"),
      ...(cwd ? [path.join(cwd, ".mcp.json")] : []),
    ];
    let removed = false;
    for (const file of targets) {
      if (!fs.existsSync(file)) continue;
      try {
        const data = JSON.parse(fs.readFileSync(file, "utf8"));
        if (data.mcpServers && data.mcpServers[name]) {
          delete data.mcpServers[name];
          writeAtomic(file, JSON.stringify(data, null, 2));
          removed = true;
        }
      } catch {}
    }
    const parked = readParked(paths);
    for (const file of targets) if (parked[file]?.[name]) { delete parked[file][name]; removed = true; writeParked(paths, parked); }
    return removed;
  }

  if (provider === "codex") {
    const targets = [
      path.join(paths.codexHome, "config.toml"),
      ...(cwd ? [path.join(cwd, ".codex", "config.toml")] : []),
    ];
    let removed = false;
    for (const file of targets) {
      if (!fs.existsSync(file)) continue;
      try {
        const content = fs.readFileSync(file, "utf8");
        const next = removeCodexServerFromToml(content, name);
        if (next !== content) {
          writeAtomic(file, next);
          removed = true;
        }
      } catch {}
    }
    return removed;
  }

  if (provider === "opencode") {
    const configDir = paths.opencodeConfigDir || path.join(paths.home, ".config", "opencode");
    const targets = [
      path.join(configDir, "opencode.json"),
      ...(cwd ? [path.join(cwd, "opencode.json"), path.join(cwd, ".config", "opencode", "opencode.json")] : []),
    ];
    let removed = false;
    for (const targetFile of targets) {
      if (!fs.existsSync(targetFile)) continue;
      try {
        const data = JSON.parse(fs.readFileSync(targetFile, "utf8"));
        let changed = false;
        if (data.mcp && data.mcp[name]) {
          delete data.mcp[name];
          changed = true;
        }
        if (data.mcpServers && data.mcpServers[name]) {
          delete data.mcpServers[name];
          changed = true;
        }
        if (changed) {
          writeAtomic(targetFile, JSON.stringify(data, null, 2));
          removed = true;
        }
      } catch {}
    }
    return removed;
  }

  return false;
}

/** Enables or disables an MCP server */
export function toggleMcpServer(provider: "claude" | "codex" | "opencode", name: string, enabled: boolean, cwd?: string, paths: McpPaths = defaultMcpPaths()): boolean {
  if (provider === "claude") {
    const targets = [
      path.join(paths.home, ".claude.json"),
      ...(cwd ? [path.join(cwd, ".mcp.json")] : []),
    ];
    let updated = false;
    const parked = readParked(paths);
    for (const file of targets) {
      const waiting = parked[file]?.[name];
      if (enabled ? !waiting : !fs.existsSync(file)) continue;
      const data = readConfig(file);
      const entry = enabled ? waiting : data.mcpServers?.[name];
      if (!entry) continue;
      // The copy is written before the original goes, so a crash in between never loses the entry.
      if (enabled) {
        data.mcpServers = { ...data.mcpServers, [name]: entry };
        writeAtomic(file, JSON.stringify(data, null, 2));
        delete parked[file][name];
        writeParked(paths, parked);
      } else {
        const { disabled: _ignored, ...rest } = entry;
        parked[file] = { ...parked[file], [name]: rest };
        writeParked(paths, parked);
        delete data.mcpServers[name];
        writeAtomic(file, JSON.stringify(data, null, 2));
      }
      updated = true;
    }
    return updated;
  }

  if (provider === "codex") {
    const targets = [
      path.join(paths.codexHome, "config.toml"),
      ...(cwd ? [path.join(cwd, ".codex", "config.toml")] : []),
    ];
    let updated = false;
    for (const file of targets) {
      if (!fs.existsSync(file)) continue;
      try {
        const content = fs.readFileSync(file, "utf8");
        const next = setCodexServerDisabled(content, name, !enabled);
        if (next !== content) {
          writeAtomic(file, next);
          updated = true;
        }
      } catch {}
    }
    return updated;
  }

  if (provider === "opencode") {
    const configDir = paths.opencodeConfigDir || path.join(paths.home, ".config", "opencode");
    const targets = [
      path.join(configDir, "opencode.json"),
      ...(cwd ? [path.join(cwd, "opencode.json"), path.join(cwd, ".config", "opencode", "opencode.json")] : []),
    ];
    let updated = false;
    for (const targetFile of targets) {
      if (!fs.existsSync(targetFile)) continue;
      try {
        const data = JSON.parse(fs.readFileSync(targetFile, "utf8"));
        let changed = false;
        for (const group of [data.mcp, data.mcpServers]) if (group?.[name]) {
          group[name].enabled = enabled;
          delete group[name].disabled;
          changed = true;
        }
        if (changed) {
          writeAtomic(targetFile, JSON.stringify(data, null, 2));
          updated = true;
        }
      } catch {}
    }
    return updated;
  }

  return false;
}

function removeCodexServerFromToml(text: string, name: string): string {
  const lines = text.split(/\r?\n/);
  const result: string[] = [];
  let skipping = false;

  for (const line of lines) {
    const anyHdr = ANY_HEADER.exec(line);
    if (anyHdr) {
      const mcpHdr = parseCodexMcpHeader(line);
      if (mcpHdr && mcpHdr.name.toLowerCase() === name.toLowerCase()) {
        skipping = true;
        continue;
      } else {
        skipping = false;
      }
    }
    if (!skipping) result.push(line);
  }

  return result.join("\n").replace(/\n{3,}/g, "\n\n");
}

/** Codex reads `enabled = false` in the server's own table. */
function setCodexServerDisabled(text: string, name: string, disabled: boolean): string {
  const result: string[] = [];
  let inTarget = false;
  for (const line of text.split(/\r?\n/)) {
    if (ANY_HEADER.test(line)) {
      const header = parseCodexMcpHeader(line);
      inTarget = !!header && !header.sub && header.name.toLowerCase() === name.toLowerCase();
      result.push(line);
      if (inTarget && disabled) result.push("enabled = false");
      continue;
    }
    if (inTarget && /^\s*(?:disabled|enabled)\s*=/.test(line)) continue;
    result.push(line);
  }
  return result.join("\n");
}

import { accounts } from "./Accounts.js";
import { registerAccountRoutes } from "./AccountRoutes.js";
import { SelfHealingManager } from './SelfHealingManager.js';
import { CrossReviewManager } from './CrossReviewManager.js';
import { projectChanges, projectFile, stageFile, unstageFile, discardFile, saveProjectFile, FileChangedError, revertHunk } from "./ProjectChanges.js";
import { listWorktrees, createWorktree, mergeWorktree, removeWorktree, WorktreeLossError } from "./GitWorktrees.js";
import { readPreviewFile, resolvePreviewPath, isNetworkPath, OutsideProjectError } from './PreviewFiles.js';
import { workingContext } from './WorkingContext.js';
import { writeFileSafely, readJsonSafely } from './SafeFile.js';
import { branchChoices, selectBranch } from './BranchSelection.js';
import { listProjectFiles, MAX_FILES } from './ProjectFiles.js';
import http from "node:http";
import { randomUUID } from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import express, { Express, Request, Response } from "express";
import type { ErrorRequestHandler } from "express";
import { listClis, listOpenCodeModels, getNodeStatus, findExecutable, cliLaunch, getCliDefinition } from "./CliCatalog.js";
import { cliAuth, LOGIN_ARGS } from "./CliAuth.js";
import { chatSkillsAsync } from "./ChatSkills.js";
import { getGitStatus } from "./GitInstaller.js";
import { AgentRunManager, ollamaBase } from "./AgentRunManager.js";
import { CliInstallManager } from "./CliInstallManager.js";
import { WebSocketServer, WebSocket } from "ws";
import { TerminalSessionManager } from "./TerminalSessionManager.js";
import { WorkspaceRegistry } from "./WorkspaceRegistry.js";
import { listModels, modelEffortArgs, PROVIDER_PROFILES } from "./Providers.js";
import { SkillManager } from "./SkillManager.js";
import { UsageManager, USAGE_PROVIDERS } from "./UsageManager.js";
import { cloudKeys, isCloud } from "./CloudKeys.js";
import { customProviders } from './CustomProviders.js';
import { trustFolder, repairCodexConfigFile } from "./FolderTrust.js";
import { CliVersionManager, VERSIONED_CLIS } from "./CliVersions.js";
import { AttachmentError, MAX_ATTACHMENT_BYTES, resolveAttachments, saveAttachment } from "./AttachmentStore.js";
import { CliChatManager, CHAT_CLIS, CHAT_PERMISSIONS, supportsChatPermission, type ChatPermission } from "./CliChat.js";
import { getProjectRules, nativeRuleFiles } from "./ProjectRules.js";
import { buildProjectContext, readProjectText } from './ProjectContext.js';
import { responseStyle } from './ResponseStyle.js';
import { handoffBlock } from './Handoff.js';
import { cleanPrediction, nextPromptRequest, predictionSeat } from './NextPrompt.js';
import { CliProvider } from './CliProvider.js';
import { listMcpServers, repairMcpConfigs, saveMcpServer, removeMcpServer, toggleMcpServer } from './McpManager.js';
import { serverLocale, setServerLocale, tr } from './i18n.js';
import { browserHandler, browserToken, registerBrowserHandler, setBrowserBase, type BrowserHandler } from './BrowserTools.js';
import { closeExternal, runExternal, type ExternalKind } from './ExternalBrowser.js';
import { createHash, timingSafeEqual } from 'node:crypto';

export function isValidLocalHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return true;
  const trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']');
    if (end === -1) return false;
    const ip = trimmed.slice(1, end);
    if (ip !== '::1') return false;
    const rest = trimmed.slice(end + 1);
    return rest === '' || /^:\d+$/.test(rest);
  }
  const colonIndex = trimmed.indexOf(':');
  const hostname = colonIndex === -1 ? trimmed : trimmed.slice(0, colonIndex);
  const port = colonIndex === -1 ? '' : trimmed.slice(colonIndex + 1);
  if (port && !/^\d+$/.test(port)) return false;
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

const isFolder = (dir: string) => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } };
const folderGone = (dir: string) => tr`ไม่พบโฟลเดอร์ ${dir} อาจถูกย้าย เปลี่ยนชื่อ ลบ หรือไดรฟ์ไม่ได้เชื่อมต่อ แก้ที่อยู่ได้ที่เมนู ... ของโปรเจกต์`;
/** Name of the cookie that carries `accessKey`. */
export const ACCESS_COOKIE = "superai-key";

/** Aborts when the window gives up on a request (closed, or its Stop button) before it was answered. */
function abortOnClose(res: Response): AbortSignal {
  const controller = new AbortController();
  res.on("close", () => { if (!res.writableEnded) controller.abort(); });
  return controller.signal;
}
/** The model, effort and permission the user picked for a room, for a message another panel sends into it. */
function roomChoices(body: any): { model?: string; effort?: string; permission?: ChatPermission } {
  return {
    ...(typeof body?.model === "string" && body.model.length <= 200 ? { model: body.model } : {}),
    ...(typeof body?.effort === "string" && body.effort.length <= 40 ? { effort: body.effort } : {}),
    ...(CHAT_PERMISSIONS.includes(body?.permission) ? { permission: body.permission } : {}),
  };
}

export class StudioServer {
  private agentRuns: AgentRunManager;
  private cliInstalls = new CliInstallManager();
  private skills = new SkillManager();
  private usage = new UsageManager();
  private versions = new CliVersionManager();
  private chats: CliChatManager;
  private selfHealing = new SelfHealingManager();
  private crossReview = new CrossReviewManager();
  /** Sessions kept across app restarts (with their chat view state); written only once started. */
  private sessionsFile: string;
  private sessionsLoaded = false;
  private saveTimer?: NodeJS.Timeout;
  private views = new Map<string, "chat" | "terminal">();
  private app: Express;
  private server: http.Server;
  private wss: WebSocketServer;
  private terminalManager: TerminalSessionManager;
  private workspaceRegistry: WorkspaceRegistry;
  private port: number = 3888;
  private branchChanging = false;
  /** The browser the AI's tools act on after the last browser_open: the app panel, Chrome or Edge. */
  private browserTarget = "app";
  /** Open tabs saved right before an in-app update, reopened on the next start. */
  private restoreFile: string;
  private clientDistPath: string = "";
  private fallbackClientDist: string = "";

  /** Secret of this run that only the app's own window has (as a cookie). Without one (dev, `npm start`) any local page of this address may call. */
  private accessKey = "";

  constructor(options?: { port?: number; customWorkspacePath?: string; browser?: BrowserHandler; clientDist?: string; accessKey?: string }) {
    this.accessKey = options?.accessKey || "";
    if (options?.browser) registerBrowserHandler(options.browser);
    if (options?.clientDist) this.clientDistPath = options.clientDist;
    this.agentRuns = new AgentRunManager(
      options?.customWorkspacePath
        ? path.join(
            path.dirname(options.customWorkspacePath),
            "conversations.json",
          )
        : undefined,
    );
    if (options?.port !== undefined) this.port = options.port;
    this.restoreFile = options?.customWorkspacePath
      ? path.join(path.dirname(options.customWorkspacePath), "restore.json")
      : path.join(os.homedir(), ".opencode-multi", "superai-restore.json");
    const dataDir = options?.customWorkspacePath ? path.dirname(options.customWorkspacePath) : path.join(os.homedir(), ".opencode-multi");
    customProviders.configure(path.join(dataDir, 'custom-providers.json'));
    this.sessionsFile = path.join(dataDir, "superai-sessions.json");
    this.chats = new CliChatManager(undefined, path.join(dataDir, "superai-chats"));
    this.chats.onChange = () => this.saveSessions();
    this.terminalManager = new TerminalSessionManager();
    this.workspaceRegistry = new WorkspaceRegistry(
      options?.customWorkspacePath,
    );

    this.app = express();
    this.app.use((req, res, next) => {
      if (this.branchChanging && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return res.status(409).json({ error: tr("กำลังสลับ branch กรุณารอให้เสร็จก่อน") });
      if (!isValidLocalHost(req.headers.host))
        return res
          .status(403)
          .json({ error: tr("อนุญาตเฉพาะการเชื่อมต่อในเครื่อง") });
      // The AI's browser tools carry a token of their own, checked by their route.
      if (/^\/+api(\/|$)/i.test(req.path) && req.path !== '/api/browser-tool' && !this.hasAccess(req.headers.cookie))
        return res.status(403).json({ error: tr("ใช้ได้จากหน้าต่างของแอปเท่านั้น") });
      const secFetchSite = req.headers['sec-fetch-site'];
      if (secFetchSite === 'cross-site')
        return res.status(403).json({ error: tr("ไม่อนุญาตการเรียกแบบ cross-site") });
      const origin = req.headers.origin;
      if (origin && !this.allowedOrigin(origin))
        return res.status(403).json({ error: tr("ไม่อนุญาตต้นทางนี้") });
      const referer = req.headers.referer;
      if (referer) {
        try {
          const refOrigin = new URL(referer).origin;
          if (!this.allowedOrigin(refOrigin))
            return res.status(403).json({ error: tr("ไม่อนุญาตการเรียกจากแหล่งที่มานี้") });
        } catch {}
      }
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("X-Frame-Options", "DENY");
      res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
      // No script-src here: frames made from text (Canvas) inherit this policy and need inline scripts.
      res.setHeader("Content-Security-Policy", "base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
      next();
    });
    this.app.use(express.json({limit:'1mb'}));
    // Express 5 leaves req.body undefined when a request has no body; routes expect {} as in Express 4.
    this.app.use((req, _res, next) => { if (req.body === undefined) req.body = {}; next(); });
    this.app.use((req, res, next) => {
      if (
        req.body?.openCodeModel !== undefined &&
        (typeof req.body.openCodeModel !== "string" ||
          req.body.openCodeModel.length > 160 ||
          !/^[-\w./:]*$/.test(req.body.openCodeModel))
      )
        return res.status(400).json({ error: tr("ชื่อรุ่น OpenCode ไม่ถูกต้อง") });
      next();
    });

    this.server = http.createServer(this.app);
    this.wss = new WebSocketServer({
      server: this.server,
      verifyClient: (info: { origin: string; req: http.IncomingMessage }) => {
        if (info.origin && !this.allowedOrigin(info.origin)) return false;
        if (!this.hasAccess(info.req.headers.cookie)) return false;
        return isValidLocalHost(info.req.headers.host);
      },
    });

    // Undo the duplicate [projects] table SuperAi 1.0.2 could add to Codex's config on macOS.
    repairCodexConfigFile();
    repairMcpConfigs();
    this.setupRoutes();
    this.setupWebSockets();
  }

  private storageWarnings(): string[] {
    return [this.workspaceRegistry.warning, this.agentRuns.warning, customProviders.warning].filter((w): w is string => !!w);
  }

  private viewOf(id: string): "chat" | "terminal" {
    return this.views.get(id) || "terminal";
  }

  /** An AI CLI that is working somewhere: replacing its program now would break that work. */
  private cliInUse(cli: string): boolean {
    const rooms = this.terminalManager.listSessions().filter((s) => s.agentType === cli);
    if (rooms.some((s) => ["running", "stopping"].includes(s.status) || this.chats.isRunning(s.id)) || this.agentRuns.usesCli(cli)) return true;
    // A chat between two messages keeps its process ready. It starts again with the next message.
    for (const room of rooms) this.chats.release(room.id);
    return false;
  }

  /** What a room is doing right now, so the room list can show it. */
  private activityOf(id: string): "working" | "waiting" | undefined {
    if (this.viewOf(id) === "chat") return this.chats.activityOf(id);
    return this.terminalManager.isAnswering(id) ? "working" : undefined;
  }

  /** Closing deletes the session: its AI stops, and its saved entry and chat history go too. */
  private closeSession(id: string): boolean {
    const killed = this.terminalManager.killSession(id);
    this.chats.drop(id);
    this.views.delete(id);
    return killed;
  }

  /** Write the session list (chat sessions resume their chat's conversation). */
  private saveSessions() {
    if (!this.sessionsLoaded) return;
    const sessions = this.terminalManager.records().map((r) => {
      const view = this.viewOf(r.id);
      return { ...r, view, resume: (view === "chat" && this.chats.conversationId(r.id)) || r.resume };
    });
    try {
      // Crash-safe (a power cut used to leave this file empty, and every open session was lost).
      writeFileSafely(this.sessionsFile, JSON.stringify({ savedAt: Date.now(), sessions }), { backup: true });
    } catch {
      // the list is saved again on the next change
    }
  }

  /** Bring back the saved sessions without starting their CLIs. */
  private loadSessions() {
    this.sessionsLoaded = true;
    try {
      // Falls back to the previous copy if the computer turned off while the list was being saved.
      const { value: saved, recovered } = readJsonSafely(this.sessionsFile) as { value?: { sessions?: any[] }; recovered: boolean };
      if (recovered) console.warn("[StudioServer] the session list was damaged; restored the previous copy");
      for (const entry of Array.isArray(saved?.sessions) ? saved.sessions : []) {
        if (typeof entry?.id !== "string" || !entry.options || typeof entry.options !== "object") continue;
        this.terminalManager.addDormant({
          id: entry.id,
          options: entry.options,
          createdAt: Number(entry.createdAt) || undefined,
          resume: typeof entry.resume === "string" && entry.resume ? entry.resume : undefined,
        });
        this.views.set(entry.id, entry.view === "chat" ? "chat" : "terminal");
      }
    } catch {
      // first start, or an unreadable file: start with no sessions
    }
  }

  /** Validated model/effort for a Code-mode CLI session ("" keeps the CLI default). */
  private sessionModel(agentType: unknown, model: unknown, effort: unknown) {
    const id = typeof agentType === "string" ? agentType : "";
    const m = typeof model === "string" ? model.trim() : "";
    const e = typeof effort === "string" ? effort.trim() : "";
    if (m && (m.length > 200 || !/^[\w.:/@+-]+$/.test(m) || m.startsWith("-"))) throw new Error(tr("ชื่อรุ่นไม่ถูกต้อง"));
    if (isCloud(id)) { if (e) throw new Error(tr("API นี้ไม่รองรับ effort")); return { model: m, effort: '' }; }
    if (e && !PROVIDER_PROFILES[id]?.efforts.includes(e)) throw new Error(tr("ระดับ effort ไม่ถูกต้องสำหรับ CLI นี้"));
    if ((m || e) && !modelEffortArgs(id, m, e, true).length) return {};
    return { model: m, effort: e };
  }

  private hasAccess(cookies: string | undefined): boolean {
    if (!this.accessKey) return true;
    const given = (cookies || "").split(";").map((part) => part.trim()).filter((part) => part.startsWith(`${ACCESS_COOKIE}=`)).map((part) => part.slice(ACCESS_COOKIE.length + 1));
    const digest = (text: string) => createHash("sha256").update(text).digest();
    return given.some((value) => timingSafeEqual(digest(value), digest(this.accessKey)));
  }

  private allowedOrigin(origin: string): boolean {
    return [
      `http://localhost:${this.port}`,
      `http://127.0.0.1:${this.port}`,
      `http://[::1]:${this.port}`,
      // The development server of the window; never next to the installed app.
      ...(this.accessKey ? [] : ["http://localhost:5173", "http://127.0.0.1:5173", "http://[::1]:5173"]),
    ].includes(origin);
  }

  private setupRoutes(): void {
    registerAccountRoutes(this.app, id => this.terminalManager.listSessions().some(s => s.accountId === id) || this.agentRuns.usesAccount(id));
    this.app.get("/api/clis", (_req, res) => res.json(listClis()));
    this.app.get("/api/clis/:id/auth", async (req, res) => {
      if (isCloud(String(req.params.id))) {
        try { const status = cloudKeys.status(String(req.params.id)); return res.json({ id: status.id, status: status.hasKey ? 'authenticated' : 'login-required', note: status.hasKey ? tr("ใช้ API Key ที่บันทึกไว้ในแอป") : tr("เชื่อมต่อที่ การตั้งค่า > API Key") }); }
        catch (error) { return res.status(400).json({ error: (error as Error).message }); }
      }
      try { res.json(await cliAuth.get(String(req.params.id), req.query.refresh === "1", accounts.resolve(String(req.params.id), req.query.accountId))); }
      catch (error: any) { res.status(400).json({ error: error.message }); }
    });
    // API keys for OpenRouter, DeepSeek and Groq: checked with the provider, then kept encrypted on this machine.
    this.app.get("/api/cloud-keys", (_req, res) => res.json(cloudKeys.all()));
    this.app.post('/api/custom-providers', async (req, res) => {
      try { res.json(await cloudKeys.addCustom(req.body)); }
      catch (error) { res.status(400).json({ error: (error as Error).message }); }
    });
    this.app.delete('/api/custom-providers/:id', (req, res) => {
      try { cloudKeys.removeCustom(String(req.params.id)); res.json({ ok: true }); }
      catch (error) { res.status(400).json({ error: (error as Error).message }); }
    });
    this.app.put("/api/cloud-keys/:id", async (req, res) => {
      try {
        const id = String(req.params.id);
        const status = await cloudKeys.save(id, String(req.body?.key || ""));
        cliAuth.forget(id);
        res.json(status);
      } catch (error: any) { res.status(400).json({ error: error.message }); }
    });
    this.app.delete("/api/cloud-keys/:id", (req, res) => {
      try {
        const id = String(req.params.id);
        const status = cloudKeys.remove(id);
        cliAuth.forget(id);
        res.json(status);
      } catch (error: any) { res.status(400).json({ error: error.message }); }
    });
    this.app.post("/api/cloud-keys/:id/test", async (req, res) => {
      try { await cloudKeys.test(String(req.params.id)); res.json({ ok: true }); }
      catch (error: any) { res.status(400).json({ error: error.message }); }
    });
    this.app.post("/api/clis/:id/login", (req, res) => {
      try {
        const id = String(req.params.id);
        if (!(id in LOGIN_ARGS)) throw new Error(tr("ไม่รู้จักผู้ให้บริการนี้"));
        const context = req.body?.sessionId ? this.terminalManager.getSession(String(req.body.sessionId)) : undefined;
        if (req.body?.sessionId && (!context || context.agentType !== id)) throw new Error(tr("ไม่พบ session ของผู้ให้บริการนี้"));
        const accountId = accounts.resolve(id, context ? context.accountId || "system" : req.body?.accountId);
        // Signing in is not about any project: without one it runs in the general chat's own folder.
        const workspace = this.workspaceRegistry.getWorkspace(String(context?.wsId || req.body?.wsId || "")) || (context ? undefined : this.quickChatWorkspace());
        const existing = this.terminalManager.listSessions().find((s) => s.agentType === id && s.accountId === accountId && s.status === "running" && (this.terminalManager.getSession(s.id)?.restart?.authOnly || id === "freebuff"));
        if (existing) return res.json({ id: existing.id });
        const launch = cliLaunch(id, LOGIN_ARGS[id]);
        const session = this.terminalManager.spawnSession({ agentType: id, accountId, ...launch, authOnly: true,
          name: tr`${getCliDefinition(id).name} · ${accounts.list(id).find(p => p.id === accountId)?.name || accountId} · เข้าสู่ระบบ`, cwd: context?.cwd || workspace!.rootPath, wsId: context?.wsId || workspace?.id });
        this.views.set(session.id, "terminal");
        res.json({ id: session.id });
      } catch (error: any) { res.status(400).json({ error: error.message }); }
    });
    this.app.get('/api/cli-installs', (_req,res)=>res.json(this.cliInstalls.list()));
    this.app.get('/api/node/status', (_req, res) => res.json(getNodeStatus()));
    this.app.post('/api/node/install', (_req, res) => {
      try {
        res.json(this.cliInstalls.start('node'));
      } catch (error: any) {
        res.status(400).json({ error: error.message });
      }
    });
    this.app.get('/api/git/status', (_req, res) => res.json(getGitStatus(findExecutable)));
    this.app.post('/api/git/install', (_req, res) => {
      try {
        if (process.platform !== 'win32') return res.status(400).json({ error: tr("บน macOS ให้ติดตั้ง Git ด้วย xcode-select --install") });
        if (getGitStatus(findExecutable).installed) return res.status(409).json({ error: tr("มี Git พร้อมใช้งานแล้ว") });
        res.json(this.cliInstalls.start('git'));
      } catch (error: any) {
        res.status(400).json({ error: error.message });
      }
    });
    this.app.post('/api/clis/:id/install', (req,res)=> {
      try {
        const id=String(req.params.id);
        if(id !== 'node' && this.cliInUse(id)) return res.status(409).json({error:tr("CLI นี้กำลังใช้งานอยู่ กรุณาปิด session/หยุดทีมก่อนติดตั้ง")});
        res.json(this.cliInstalls.start(id));
      } catch(error:any) {res.status(400).json({error:error.message});}
    });
    this.app.post('/api/cli-installs/:id/cancel',(req,res)=>res.json({success:this.cliInstalls.cancel(String(req.params.id))}));
    this.app.get("/api/opencode/models", async (_req, res) => {
      try {
        res.json({ models: await listOpenCodeModels() });
      } catch {
        res
          .status(503)
          .json({
            error:
              tr("ตรวจรุ่น OpenCode ไม่สำเร็จ ตรวจการติดตั้งหรืออินเทอร์เน็ต แล้วลองใหม่"),
          });
      }
    });
    this.app.get("/api/ollama/models", async (_req, res) => {
      try {
        const response = await fetch(`${ollamaBase()}/api/tags`, {
          signal: AbortSignal.timeout(4000),
        });
        if (!response.ok) throw new Error(`Ollama ${response.status}`);
        const data = await response.json();
        res.json({ models: data.models?.map((m: any) => m.name) || [] });
      } catch {
        res
          .status(503)
          .json({
            error:
              tr("ยังเชื่อมต่อ Ollama ไม่ได้ กรุณาเปิด Ollama และดาวน์โหลด model ด้วย ollama pull qwen2.5-coder:7b"),
          });
      }
    });
    this.app.get('/api/workspaces/:wsId/changes', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      try { res.json(await projectChanges(ws.rootPath)); }
      catch { res.status(400).json({ error: tr("อ่าน Git ไม่สำเร็จ ตรวจว่าติดตั้ง Git และโปรเจกต์เป็น Git repository") }); }
    });
    this.app.get('/api/workspaces/:wsId/changed-file', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      try { res.json(await projectFile(ws.rootPath, String(req.query.path || ''))); }
      catch (error) { res.status(400).json({ error: (error as Error).message }); }
    });
    this.app.post('/api/workspaces/:wsId/files/stage', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      const filePath = typeof req.body?.filePath === 'string' ? req.body.filePath.trim() : (typeof req.body?.path === 'string' ? req.body.path.trim() : '');
      if (!filePath) return res.status(400).json({ error: tr("กรุณาระบุพาธไฟล์") });
      try {
        const success = await stageFile(ws.rootPath, filePath);
        res.json({ success });
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    });
    this.app.post('/api/workspaces/:wsId/files/unstage', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      const filePath = typeof req.body?.filePath === 'string' ? req.body.filePath.trim() : (typeof req.body?.path === 'string' ? req.body.path.trim() : '');
      if (!filePath) return res.status(400).json({ error: tr("กรุณาระบุพาธไฟล์") });
      try {
        const success = await unstageFile(ws.rootPath, filePath);
        res.json({ success });
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    });
    // Undo one section of a file's changes (Review by section in the diff viewer).
    this.app.post('/api/workspaces/:wsId/files/revert-hunk', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      const filePath = typeof req.body?.filePath === 'string' ? req.body.filePath.trim() : '';
      if (!filePath || typeof req.body?.hunk !== 'string') return res.status(400).json({ error: tr("กรุณาระบุพาธไฟล์") });
      try { res.json({ success: await revertHunk(ws.rootPath, filePath, Number(req.body.index), req.body.hunk) }); }
      catch (error) { res.status(400).json({ error: (error as Error).message }); }
    });
    this.app.post('/api/workspaces/:wsId/files/discard', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      const filePath = typeof req.body?.filePath === 'string' ? req.body.filePath.trim() : (typeof req.body?.path === 'string' ? req.body.path.trim() : '');
      if (!filePath) return res.status(400).json({ error: tr("กรุณาระบุพาธไฟล์") });
      try {
        const success = await discardFile(ws.rootPath, filePath);
        res.json({ success });
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    });
    this.app.post('/api/workspaces/:wsId/files/save', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      const filePath = typeof req.body?.filePath === 'string' ? req.body.filePath.trim() : (typeof req.body?.path === 'string' ? req.body.path.trim() : '');
      if (!filePath) return res.status(400).json({ error: tr("กรุณาระบุพาธไฟล์") });
      if (typeof req.body?.content !== 'string') return res.status(400).json({ error: tr("กรุณาระบุเนื้อหาไฟล์") });
      try {
        const success = await saveProjectFile(ws.rootPath, filePath, req.body.content, typeof req.body.openedHash === 'string' ? req.body.openedHash : undefined);
        res.json({ success });
      } catch (error) {
        res.status(error instanceof FileChangedError ? 409 : 400).json({ error: (error as Error).message });
      }
    });
    this.app.get('/api/workspaces/:wsId/worktrees', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      try {
        const worktrees = await listWorktrees(ws.rootPath);
        const current = worktrees.find(w => w.isCurrent) || null;
        res.json({
          worktrees,
          current,
          isWorktree: current ? !current.isMain : false,
        });
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    });
    this.app.post('/api/workspaces/:wsId/worktrees', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      const branch = typeof req.body?.branch === 'string' ? req.body.branch.trim() : '';
      if (!branch) return res.status(400).json({ error: tr("กรุณาระบุชื่อ Branch") });
      try {
        const worktree = await createWorktree(ws.rootPath, branch);
        res.json({ success: true, worktree });
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    });
    this.app.post('/api/workspaces/:wsId/worktrees/merge', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      const sourceBranch = typeof req.body?.sourceBranch === 'string' ? req.body.sourceBranch.trim() : '';
      if (!sourceBranch) return res.status(400).json({ error: tr("กรุณาระบุ Source Branch ที่ต้องการรวมโค้ด") });
      const targetBranch = typeof req.body?.targetBranch === 'string' && req.body.targetBranch.trim() ? req.body.targetBranch.trim() : 'main';
      const deleteAfter = Boolean(req.body?.deleteAfter);
      try {
        const result = await mergeWorktree(ws.rootPath, sourceBranch, targetBranch, deleteAfter);
        res.json(result);
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    });
    this.app.delete('/api/workspaces/:wsId/worktrees', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      const targetPath = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
      if (!targetPath) return res.status(400).json({ error: tr("กรุณาระบุพาธของ Worktree ที่ต้องการลบ") });
      const deleteBranch = Boolean(req.body?.deleteBranch);
      try {
        const success = await removeWorktree(ws.rootPath, targetPath, deleteBranch, req.body?.discardWork === true);
        res.json({ success });
      } catch (error) {
        // 409: deleting would lose work. The user can confirm and send discardWork.
        res.status(error instanceof WorktreeLossError ? 409 : 400).json({ error: (error as Error).message });
      }
    });

    // Self-Healing: Verify tests / build
    this.app.post('/api/workspaces/:wsId/verify', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      try {
        const command = typeof req.body?.command === 'string' ? req.body.command : undefined;
        const result = await this.selfHealing.runVerification(ws.rootPath, command, { signal: abortOnClose(res) });
        res.json(result);
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    // Self-Healing: Run healing loop with agent session
    this.app.post('/api/workspaces/:wsId/self-heal', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : undefined;
      const command = typeof req.body?.command === 'string' ? req.body.command : undefined;
      const maxAttempts = Number(req.body?.maxAttempts) || 3;
      // Closing the window or pressing Stop drops the request: the test run and the AI's turn end with it.
      const signal = abortOnClose(res);

      const agentSend = async (prompt: string) => {
        if (sessionId) {
          const session = this.terminalManager.getSession(sessionId);
          if (!session) throw new Error(tr`ไม่พบเซสชัน ${sessionId}`);
          await this.chats.sendAsync(sessionId, {
            agent: session.agentType || 'claude-code',
            cwd: session.cwd || ws.rootPath,
            text: prompt,
            ...roomChoices(req.body),
          });
          // Wait for chat to finish running
          while (this.chats.isRunning(sessionId)) {
            if (signal.aborted) { this.chats.cancel(sessionId); break; }
            await new Promise(r => setTimeout(r, 500));
          }
        } else {
          throw new Error(tr("กรุณาระบุ sessionId ของ Agent สำหรับการแก้ไขโค้ด"));
        }
      };

      try {
        const result = await this.selfHealing.runHealingLoop({
          cwd: ws.rootPath,
          command,
          maxAttempts,
          signal,
          agentSend,
        });
        res.json(result);
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    // AI Cross-Examination: Run independent adversarial code review
    this.app.post('/api/workspaces/:wsId/cross-review', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      const authorProvider = String(req.body?.authorProvider || 'claude-code');
      const reviewer = req.body?.reviewer;
      const targetFile = typeof req.body?.targetFile === 'string' ? req.body.targetFile : undefined;
      const customDiff = typeof req.body?.customDiff === 'string' ? req.body.customDiff : undefined;

      try {
        const review = await this.crossReview.executeReview({
          cwd: ws.rootPath,
          authorProvider,
          reviewer,
          targetFile,
          customDiff,
        });
        res.json(review);
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    // AI Cross-Examination: Apply review fixes to a session
    this.app.post('/api/workspaces/:wsId/cross-review/apply', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      const sessionId = String(req.body?.sessionId || '');
      const review = req.body?.review;
      if (!sessionId || !review) return res.status(400).json({ error: tr("กรุณาระบุ sessionId และข้อมูลผลการตรวจทาน") });

      const session = this.terminalManager.getSession(sessionId);
      if (!session) return res.status(404).json({ error: tr("ไม่พบเซสชัน") });

      try {
        const prompt = this.crossReview.formatApplyPrompt(review);
        await this.chats.sendAsync(sessionId, {
          agent: session.agentType || 'claude-code',
          cwd: session.cwd || ws.rootPath,
          text: prompt,
          ...roomChoices(req.body),
        });
        res.json({ success: true, promptSent: true });
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });
    // Files outside the project that the user chose to open from the preview panel ("Open this file").
    // Allowed only through a JSON POST, which a web page on another site cannot send here.
    const allowedOutside = new Set<string>();
    const previewFile = (folder: (req: Request) => string | undefined) => async (req: Request, res: Response) => {
      const root = folder(req);
      if (!root) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์หรือ session สำหรับเปิดไฟล์นี้") });
      try {
        const file = await readPreviewFile(root, String(req.query.path || ''), allowedOutside);
        res.setHeader('Content-Type', file.contentType);
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox; style-src 'unsafe-inline'");
        res.setHeader('Cache-Control', 'no-store');
        // A picture may hold scripts; opened as a page of its own it must not run them here.
        if (file.contentType === 'image/svg+xml') res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:");
        if (file.file) return res.sendFile(file.file, { headers: { 'Content-Type': file.contentType }, dotfiles: 'allow' });
        res.send(file.content);
      } catch (error) {
        const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
        const outside = error instanceof OutsideProjectError;
        res.status(missing ? 404 : outside ? 403 : 400).json({ error: missing ? tr("ไม่พบไฟล์นี้แล้ว ตรวจที่อยู่ไฟล์หรือให้ AI สร้างไฟล์ใหม่") : (error as Error).message, ...(outside ? { outside: true, file: error.file } : {}) });
      }
    };
    this.app.post('/api/preview-file/allow', async (req: Request, res: Response) => {
      if (!req.is('application/json')) return res.status(415).json({ error: tr("คำสั่งไม่ถูกต้อง") });
      const requested = String(req.body?.path || '');
      if (!requested || !path.isAbsolute(requested) || /[\u0000-\u001f]/.test(requested)) return res.status(400).json({ error: tr("ที่อยู่ไฟล์ไม่ถูกต้อง") });
      try {
        if (isNetworkPath(requested) && req.body.confirmed !== true) return res.status(403).json({ error: tr("ไฟล์นี้อยู่บนเครื่องอื่นในเครือข่าย เปิดจาก Preview เพื่อยืนยันก่อน") });
        const real = await fs.promises.realpath(requested);
        if (isNetworkPath(requested)) allowedOutside.add(path.resolve(requested));
        if (!(await fs.promises.stat(real)).isFile()) return res.status(400).json({ error: tr("กรุณาเลือกไฟล์ ไม่ใช่โฟลเดอร์") });
        allowedOutside.add(real);
        res.json({ ok: true });
      } catch { res.status(404).json({ error: tr("ไม่พบไฟล์นี้แล้ว ตรวจที่อยู่ไฟล์หรือให้ AI สร้างไฟล์ใหม่") }); }
    });
    // Where a linked file is on disk, for "Show in folder" (the desktop app selects it in Explorer / Finder).
    // Outside the project too: it only reports the path; reading the file still needs consent.
    const locateFile = (folder: (req: Request) => string | undefined) => async (req: Request, res: Response) => {
      const root = folder(req);
      if (!root) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์หรือ session สำหรับเปิดไฟล์นี้") });
      try { res.json({ path: (await resolvePreviewPath(root, String(req.query.path || ''), allowedOutside)).target }); }
      catch (error) {
        if (error instanceof OutsideProjectError) return res.json({ path: error.file });
        const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
        res.status(missing ? 404 : 400).json({ error: missing ? tr("ไม่พบไฟล์นี้แล้ว ตรวจที่อยู่ไฟล์หรือให้ AI สร้างไฟล์ใหม่") : (error as Error).message });
      }
    };
    this.app.get('/api/workspaces/:wsId/preview-file/locate', locateFile(req => this.workspaceRegistry.getWorkspace(String(req.params.wsId))?.rootPath));
    this.app.get('/api/terminals/:id/preview-file/locate', locateFile(req => this.terminalManager.getSession(String(req.params.id))?.cwd));
    this.app.get('/api/workspaces/:wsId/preview-file', previewFile(req => this.workspaceRegistry.getWorkspace(String(req.params.wsId))?.rootPath));
    this.app.get('/api/terminals/:id/preview-file', previewFile(req => this.terminalManager.getSession(String(req.params.id))?.cwd));
    
    this.app.get('/api/workspaces/:wsId/pinned-content', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      const pinned = Array.isArray(ws.pinnedFiles) ? ws.pinnedFiles.filter(file => typeof file === 'string').slice(0, 100) : [];
      const files: Array<{ path: string; name: string; content: string; size: number }> = [];
      for (const rel of pinned) {
        const file = readProjectText(ws.rootPath, rel);
        if (file.entry.status === 'included' && file.content !== undefined) files.push({ path: rel, name: path.basename(rel), content: file.content, size: file.size! });
      }
      res.json({ files });
    });

    this.app.post('/api/workspaces/:wsId/pinned-files/toggle', (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      const target = typeof req.body.filePath === 'string' ? req.body.filePath.trim() : '';
      if (!target) return res.status(400).json({ error: tr("กรุณาระบุพาธไฟล์") });
      const pinned = new Set(Array.isArray(ws.pinnedFiles) ? ws.pinnedFiles : []);
      if (pinned.has(target)) {
        pinned.delete(target);
      } else {
        pinned.add(target);
      }
      const updated = this.workspaceRegistry.updateWorkspace(ws.id, {
        pinnedFiles: Array.from(pinned),
      });
      res.json(updated);
    });
    this.app.get('/api/workspaces/:wsId/files', async (req, res) => {
      const ws = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!ws) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      try {
        const query = typeof req.query.query === 'string' ? req.query.query : '';
        const limit = Math.min(MAX_FILES, Number(req.query.limit) || 60);
        res.json(await listProjectFiles(ws.rootPath, query, limit));
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    });
    this.app.get("/api/conversations/:wsId", (req, res) =>
      res.json(this.agentRuns.list(String(req.params.wsId))),
    );
    this.app.post("/api/conversations/:wsId", (req, res) => {
      try {
        const workspace = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
        if (!workspace) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
        const attachments = resolveAttachments(workspace.rootPath, req.body.attachments);
        const body = { ...req.body, prompt: String(req.body.prompt || ""), attachments,
          projectContext: buildProjectContext(workspace, workspace.rootPath), responseStyle: responseStyle(req.body.responseStyle) };
        res.json(
          req.body.mode === "agent"
            ? this.agentRuns.startAgent(workspace.id, workspace.rootPath, body)
            : this.agentRuns.startChat(workspace.id, workspace.rootPath, body),
        );
      } catch (err: any) {
        res.status(400).json({ error: err.message });
      }
    });
    this.app.get("/api/providers/:id/models", async (req, res) => {
      try {
        res.json(await listModels(String(req.params.id), accounts.resolve(String(req.params.id), req.query.accountId)));
      } catch (err: any) {
        res.status(400).json({ error: err.message });
      }
    });
    this.app.get("/api/workspaces/:wsId/chat-skills/:provider", async (req, res) => {
      const workspace = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!workspace) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      try {
        const provider = String(req.params.provider);
        const accountId = accounts.resolve(provider, req.query.accountId);
        res.json(await chatSkillsAsync(workspace.rootPath, provider, undefined, accounts.environment(provider, accountId)));
      } catch (error) { res.status(400).json({ error: (error as Error).message }); }
    });
    this.app.get("/api/workspaces/:wsId/rules", (req, res) => {
      const workspace = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!workspace) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      res.json(getProjectRules(workspace.rootPath));
    });
    this.app.get("/api/terminals/:id/rules", (req, res) => {
      const session = this.terminalManager.getSession(String(req.params.id));
      if (!session) return res.status(404).json({ error: tr("ไม่พบ session") });
      res.json(getProjectRules(session.cwd));
    });
    this.app.get("/api/mcp/servers", (req, res) => {
      try {
        const cwd = req.query.cwd ? String(req.query.cwd) : undefined;
        res.json({ servers: listMcpServers(cwd) });
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });
    this.app.post("/api/mcp/servers", (req, res) => {
      try {
        const cwd = req.body.cwd ? String(req.body.cwd) : undefined;
        const server = saveMcpServer(req.body, cwd);
        res.json({ success: true, server });
      } catch (err: any) {
        res.status(400).json({ error: err.message });
      }
    });
    this.app.delete("/api/mcp/servers/:provider/:name", (req, res) => {
      try {
        const cwd = req.query.cwd ? String(req.query.cwd) : undefined;
        const provider = req.params.provider as "claude" | "codex" | "opencode";
        const removed = removeMcpServer(provider, String(req.params.name), cwd);
        res.json({ success: removed });
      } catch (err: any) {
        res.status(400).json({ error: err.message });
      }
    });
    this.app.post("/api/mcp/servers/:provider/:name/toggle", (req, res) => {
      try {
        const cwd = req.body.cwd ? String(req.body.cwd) : undefined;
        const provider = req.params.provider as "claude" | "codex" | "opencode";
        const updated = toggleMcpServer(provider, String(req.params.name), req.body.enabled === true, cwd);
        res.json({ success: updated });
      } catch (err: any) {
        res.status(400).json({ error: err.message });
      }
    });
    this.app.get("/api/cli-versions", async (req, res) => {
      res.json(await this.versions.all(req.query.refresh === "1"));
    });
    this.app.get("/api/cli-updates", (_req, res) => res.json(this.versions.list()));
    this.app.post("/api/cli-versions/:id/update", (req, res) => {
      const id = String(req.params.id);
      if (!VERSIONED_CLIS.includes(id)) return res.status(404).json({ error: tr("ไม่รู้จัก CLI นี้") });
      try {
        res.json(this.versions.startUpdate(id, (cli) => this.cliInUse(cli)));
      } catch (err: any) {
        res.status(409).json({ error: err.message });
      }
    });
    this.app.get("/api/usage", async (req, res) => {
      res.json(await this.usage.all(req.query.refresh === "1"));
    });
    this.app.get("/api/usage/:id", async (req, res) => {
      const id = String(req.params.id);
      if (!USAGE_PROVIDERS.includes(id)) return res.status(404).json({ error: tr("ไม่รู้จักผู้ให้บริการนี้") });
      try { res.json(await this.usage.get(id, req.query.refresh === "1", accounts.resolve(id, req.query.accountId))); }
      catch (error) { res.status(400).json({ error: (error as Error).message }); }
    });
    this.app.get("/api/skills/search", async (req, res) => {
      try {
        const q = String(req.query.q || "").trim();
        res.json(await this.skills.search(q));
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });
    this.app.get("/api/skills/catalog", async (req, res) => {
      try {
        res.json(await this.skills.catalog(req.query.refresh === "1"));
      } catch (err: any) {
        res.status(503).json({ error: err.message });
      }
    });
    const skillWorkspace = (req: Request, res: Response) => {
      const workspace = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!workspace) res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      return workspace;
    };
    this.app.get("/api/workspaces/:wsId/skills", (req, res) => {
      const workspace = skillWorkspace(req, res);
      if (workspace) res.json(this.skills.installed(workspace.rootPath));
    });
    this.app.post("/api/workspaces/:wsId/skills", async (req, res) => {
      const workspace = skillWorkspace(req, res);
      if (!workspace) return;
      try {
        res.json(await this.skills.install(workspace.rootPath, String(req.body.source || ""), String(req.body.name || ""), {
          repo: req.body.repo,
          branch: req.body.branch,
          prefix: req.body.prefix,
          files: req.body.files,
        }));
      } catch (err: any) {
        res.status(400).json({ error: err.message });
      }
    });
    this.app.delete("/api/workspaces/:wsId/skills/:name", (req, res) => {
      const workspace = skillWorkspace(req, res);
      if (!workspace) return;
      try {
        res.json(this.skills.uninstall(workspace.rootPath, String(req.params.name)));
      } catch (err: any) {
        res.status(400).json({ error: err.message });
      }
    });
    this.app.post("/api/workspaces/:wsId/skills/recommend", async (req, res) => {
      const workspace = skillWorkspace(req, res);
      if (!workspace) return;
      const controller = new AbortController();
      res.on("close", () => { if (!res.writableEnded) controller.abort(); });
      try {
        res.json(await this.skills.recommend(workspace.rootPath, req.body.seat, String(req.body.goal || ""), controller.signal));
      } catch (err: any) {
        if (!res.headersSent) res.status(400).json({ error: err.message });
      }
    });
    this.app.delete("/api/conversations/:wsId", (req, res) => {
      try {
        this.agentRuns.clear(String(req.params.wsId));
        res.json({ success: true });
      } catch (err: any) {
        res.status(409).json({ error: err.message });
      }
    });
    this.app.post("/api/runs/:id/answer", (req, res) => {
      try {
        res.json(this.agentRuns.answer(String(req.params.id), req.body || {}));
      } catch (err: any) {
        res.status(400).json({ error: err.message });
      }
    });
    this.app.post("/api/runs/:id/cancel", (req, res) =>
      res.json({ success: this.agentRuns.cancel(String(req.params.id)) }),
    );
    this.app.patch("/api/workspaces/:wsId", (req, res) => {
      try {
        const oldRoot = this.workspaceRegistry.getWorkspace(String(req.params.wsId))?.rootPath;
        const result = this.workspaceRegistry.updateWorkspace(
          String(req.params.wsId),
          { name: req.body.name, rootPath: req.body.rootPath, instructions: req.body.instructions, pinnedFiles: req.body.pinnedFiles, favorite: req.body.favorite },
        );
        if (!result) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
        // The old folder was moved or renamed: the project's rooms work in the new one from now on.
        if (oldRoot && oldRoot !== result.rootPath && !isFolder(oldRoot)) {
          this.terminalManager.moveSessions(result.id, oldRoot, result.rootPath);
          this.saveSessions();
        }
        res.json(result);
      } catch (err: any) {
        res.status(400).json({ error: err.message });
      }
    });
    this.app.delete("/api/workspaces/:wsId", (req, res) => {
      const id = String(req.params.wsId);
      for (const s of this.terminalManager.listSessions())
        if (s.wsId === id) this.closeSession(s.id);
      this.saveSessions();
      for (const r of this.agentRuns.list(id))
        if (r.status === "running") this.agentRuns.cancel(r.id);
      res.json({ success: this.workspaceRegistry.deleteWorkspace(id) });
    });
    // Health / info
    // The AI's browser tools (BrowserMcp.js, started by a chat CLI) act on the desktop browser panel.
    this.app.post("/api/browser-tool", async (req: Request, res: Response) => {
      const given = Buffer.from(String(req.headers["x-superai-browser-token"] || ""));
      const expected = Buffer.from(browserToken());
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return res.status(403).json({ error: "forbidden" });
      const tool = String(req.body?.tool || "");
      const args = req.body?.args && typeof req.body.args === "object" ? req.body.args : {};
      // The browser named in the call, else the one the last browser_open used.
      const asked = ["app", "chrome", "edge"].includes(args.browser) ? args.browser : undefined;
      // computer_ tools always go to the desktop app.
      const target = tool.startsWith("computer_") ? "app" : asked || (tool === "browser_open" ? "app" : this.browserTarget);
      if (tool === "browser_open") this.browserTarget = target;
      try {
        if (target !== "app") return res.json(await runExternal(target as ExternalKind, tool, args));
        const handler = browserHandler();
        if (!handler) return res.status(503).json({ error: tr("Browser ในแอปใช้ได้เฉพาะแอป Desktop") + " (browser: chrome / edge)" });
        // The chat that asked, so computer use can ask the user "chat X wants control" and remember the answer per chat.
        const chatId = String(req.headers["x-superai-chat"] || "").slice(0, 200);
        const session = chatId ? this.terminalManager.getSession(chatId) : undefined;
        res.json(await handler(tool, args, { chatId, chatName: session?.name || "" }));
      } catch (error) { res.status(400).json({ error: (error as Error).message }); }
    });

    // The window reports its language so errors and notices from here come back in it.
    this.app.post("/api/locale", (req: Request, res: Response) => {
      if (!setServerLocale(req.body?.locale)) return res.status(400).json({ error: "unknown locale" });
      res.json({ locale: serverLocale() });
    });

    this.app.get("/api/health", (_req: Request, res: Response) => {
      res.json({
        product: "SuperAi & RAKKYXD",
        status: "ok",
        time: Date.now(),
        pty: this.terminalManager.ptyAvailable,
        // Saved data that was damaged and had to be restored or started again.
        warnings: this.storageWarnings(),
      });
    });

    // Workspaces
    this.app.get("/api/workspaces", (_req: Request, res: Response) => {
      res.json(this.workspaceRegistry.getWorkspaces());
    });

    this.app.post("/api/workspaces/quick-chat", (_req, res) => {
      try { res.json(this.quickChatWorkspace()); }
      catch {
        res.status(500).json({ error: tr("เตรียมพื้นที่แชตไม่ได้ กรุณาตรวจสิทธิ์เขียนและพื้นที่ว่าง แล้วลองส่งอีกครั้ง") });
      }
    });

    this.app.post("/api/workspaces", (req: Request, res: Response) => {
      const { name, rootPath } = req.body;
      if (typeof name !== "string" || !name.trim())
        return res.status(400).json({ error: tr("กรุณาระบุชื่อโปรเจกต์") });
      if (
        typeof rootPath !== "string" ||
        !fs.existsSync(rootPath) ||
        !fs.statSync(rootPath).isDirectory()
      )
        return res.status(400).json({ error: tr("ไม่พบโฟลเดอร์โปรเจกต์") });
      const ws = this.workspaceRegistry.createWorkspace(
        name,
        rootPath || process.cwd(),
        req.body.instructions,
      );
      res.json(ws);
    });

    this.app.post(
      "/api/workspaces/:wsId/threads",
      (req: Request, res: Response) => {
        const wsId = String(req.params.wsId);
        try {
          const thread = this.workspaceRegistry.addThread(wsId, req.body);
          res.json(thread);
        } catch (err: any) {
          res.status(400).json({ error: err.message });
        }
      },
    );

    this.app.patch(
      "/api/workspaces/:wsId/threads/:thId",
      (req: Request, res: Response) => {
        const wsId = String(req.params.wsId);
        const thId = String(req.params.thId);
        const updated = this.workspaceRegistry.updateThread(
          wsId,
          thId,
          req.body,
        );
        if (!updated)
          return res.status(404).json({ error: "Thread not found" });
        res.json(updated);
      },
    );

    this.app.post(
      "/api/workspaces/:wsId/select",
      (req: Request, res: Response) => {
        const wsId = String(req.params.wsId);
        const { threadId } = req.body;
        this.workspaceRegistry.setActiveThread(wsId, String(threadId));
        res.json({ success: true, activeThreadId: threadId });
      },
    );

    this.app.delete(
      "/api/workspaces/:wsId/threads/:thId",
      (req: Request, res: Response) => {
        const wsId = String(req.params.wsId);
        const thId = String(req.params.thId);
        const ok = this.workspaceRegistry.deleteThread(wsId, thId);
        res.json({ success: ok });
      },
    );

    // Terminals
    const listTerminalsHandler = (_req: Request, res: Response) => {
      for (const session of this.terminalManager.listSessions()) {
        if (session.wsId && session.threadId)
          this.workspaceRegistry.updateThread(session.wsId, session.threadId, {
            status:
              session.status === "running"
                ? "running"
                : session.status === "error"
                  ? "failed"
                  : "completed",
          });
      }
      res.json(this.terminalManager.listSessions().map((s) => ({ ...s, view: this.viewOf(s.id), activity: this.activityOf(s.id) })));
    };
    this.app.get("/api/terminals", listTerminalsHandler);
    this.app.get("/api/sessions", listTerminalsHandler);

    this.app.post("/api/terminals/spawn", (req: Request, res: Response) => {
      try {
        const {
          command,
          args,
          cwd,
          name,
          threadId,
          wsId,
          cols,
          rows,
          agentType,
        } = req.body;
        const workspace = wsId
          ? this.workspaceRegistry.getWorkspace(String(wsId))
          : undefined;
        if (wsId && !workspace)
          return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
        // A project whose folder is gone must never fall back to another folder: the AI would work there.
        const workingDir = cwd || workspace?.rootPath;
        if (workingDir && !isFolder(workingDir)) return res.status(400).json({ error: folderGone(workingDir) });
        const accountId = accounts.resolve(typeof agentType === "string" ? agentType : "terminal", req.body.accountId);
        const accountEnv = accounts.environment(agentType || "terminal", accountId);
        // Skip the CLI's "trust this folder?" prompt for the user's own project folder.
        if (req.body.trustFolder === true && workspace?.rootPath && workingDir === workspace.rootPath && typeof agentType === "string" && !isCloud(agentType))
          trustFolder(agentType, workspace.rootPath, { home: os.homedir(), codexHome: accountEnv.CODEX_HOME || path.join(os.homedir(), ".codex"), claudeConfigDir: accountEnv.CLAUDE_CONFIG_DIR });
        const spawnOptions = {
          accountId,
          agentType,
          wsId,
          threadId,
          name,
          openCodeModel: req.body.openCodeModel,
          ...this.sessionModel(agentType, req.body.model, req.body.effort),
          forcePipe: req.body.forcePipe === true,
          command,
          args,
          cwd: workingDir,
          cols: Number(cols) || undefined,
          rows: Number(rows) || undefined,
        };
        // CLIs with a chat view open as a chat: no terminal process until the user switches to it.
        if (isCloud(agentType || '')) {
          if (command || req.body.view === 'terminal') throw new Error(tr("API Provider ใช้ผ่านหน้าคุยเท่านั้น"));
          if (!cloudKeys.key(agentType)) throw new Error(tr("เชื่อมต่อ API Key ที่ การตั้งค่า > API Key ก่อน"));
        }
        const chat = !command && (CHAT_CLIS.includes(agentType) || isCloud(agentType || '')) && req.body.view !== "terminal";
        const session = chat
          ? this.terminalManager.addDormant({ id: randomUUID(), options: { ...spawnOptions, cwd: workingDir || process.cwd() } })
          : this.terminalManager.spawnSession(spawnOptions);
        this.views.set(session.id, chat ? "chat" : "terminal");
        this.saveSessions();

        // Link to thread if provided
        if (wsId && threadId) {
          this.workspaceRegistry.updateThread(String(wsId), String(threadId), {
            sessionId: session.id,
            status: "running",
          });
        }

        res.json({
          id: session.id,
          name: session.name,
          command: session.command,
          cwd: session.cwd,
          mode: session.mode,
          status: session.status,
          agentType: session.agentType,
          accountId: session.accountId,
          wsId: session.wsId,
          dormant: !!session.dormant,
          view: this.viewOf(session.id),
        });
      } catch (err: any) {
        res
          .status(/1 session/.test(err.message) ? 409 : 400)
          .json({ error: err.message });
      }
    });

    this.app.post("/api/terminals/:id/kill", (req: Request, res: Response) => {
      const killed = this.closeSession(String(req.params.id));
      this.saveSessions();
      res.json({ success: killed });
    });

    // Switch a session between its chat and its terminal; both continue the same conversation.
    this.app.post("/api/terminals/:id/view", async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const session = this.terminalManager.getSession(id);
      if (!session) return res.status(404).json({ error: tr("ไม่พบ session นี้แล้ว") });
      const view = req.body?.view === "terminal" ? "terminal" : "chat";
      if (isCloud(session.agentType || '')) {
        if (view === 'terminal') return res.status(400).json({ error: tr("API Provider ใช้หน้าคุย ไม่มีโปรเซส CLI") });
        this.views.set(id, 'chat'); return res.json({ success: true, view: 'chat' });
      }
      if (view === "chat" && session.restart?.authOnly) return res.status(400).json({ error: tr("แท็บนี้ใช้เข้าสู่ระบบ กรุณากลับไปแท็บแชตเดิมแล้วกดตรวจบัญชีอีกครั้ง") });
      if (view === "chat" && !CHAT_CLIS.includes(session.agentType || "")) return res.status(400).json({ error: tr("CLI นี้ยังไม่รองรับมุมมองแชต") });
      if ((session.sleeping || session.status === "stopping") && !(view === "chat" && session.sleeping && session.exitObserved && session.terminationConfirmed)) return res.status(409).json({ error: tr("Terminal กำลังปิด กรุณารอให้ปิดเสร็จก่อน") });
      try {
        if (view === "terminal") {
          if (this.chats.isRunning(id)) return res.status(409).json({ error: tr("รอให้แชตตอบเสร็จหรือกดหยุดก่อน แล้วค่อยสลับไป Terminal") });
          if (session.status !== "running" && session.status !== "stopping") this.terminalManager.restartSession(id, this.chats.conversationId(id));
        } else if (session.status === "running") {
          // Carry on in the chat from where the terminal got to, then stop the TUI so only one writes.
          const conversation = this.terminalManager.conversationOf(id);
          if (conversation) this.chats.setConversation(id, conversation);
          await this.terminalManager.sleepSession(id);
        } else {
          await this.terminalManager.sleepSession(id);
        }
        if (this.terminalManager.getSession(id) !== session) return res.status(409).json({ error: tr("session เปลี่ยนไปแล้ว กรุณาลองใหม่") });
        this.views.set(id, view);
        this.saveSessions();
        res.json({ success: true, view });
      } catch (err: any) {
        res.status(400).json({ error: err.message });
      }
    });

    const registerBranches = (route: string, directory: (req: Request) => string | undefined) => {
      this.app.get(route, async (req, res) => {
        const cwd = directory(req);
        if (!cwd) return res.status(404).json({ error: tr("ไม่พบโฟลเดอร์ที่เลือก") });
        try { res.json(await branchChoices(cwd)); }
        catch (error) { res.status(400).json({ error: (error as Error).message }); }
      });
      this.app.post(route, async (req, res) => {
        const cwd = directory(req);
        if (!cwd) return res.status(404).json({ error: tr("ไม่พบโฟลเดอร์ที่เลือก") });
        if (typeof req.body?.branch !== 'string' || !req.body.branch || req.body.branch.length > 512) return res.status(400).json({ error: tr("กรุณาเลือก branch จากรายการ") });
        if (typeof req.body?.cwd !== 'string' || path.resolve(req.body.cwd) !== path.resolve(cwd)) return res.status(409).json({ error: tr("โฟลเดอร์เปลี่ยนไปแล้ว กรุณาเปิดเมนู branch ใหม่") });
        if (this.branchChanging || this.busy().length) return res.status(409).json({ error: tr("รอให้งาน AI เสร็จและปิด Terminal ที่กำลังทำงาน ก่อนสลับ branch") });
        this.branchChanging = true;
        try { res.json(await selectBranch(cwd, req.body.branch)); }
        catch (error) { res.status(400).json({ error: (error as Error).message }); }
        finally { this.branchChanging = false; }
      });
    };
    registerBranches('/api/workspaces/:wsId/branches', req => this.workspaceRegistry.getWorkspace(String(req.params.wsId))?.rootPath);
    registerBranches('/api/terminals/:id/branches', req => this.terminalManager.getSession(String(req.params.id))?.cwd);
    this.app.get('/api/workspaces/:wsId/context', async (req, res) => {
      const workspace = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!workspace) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      res.json(await workingContext(workspace.rootPath));
    });
    this.app.get('/api/terminals/:id/context', async (req, res) => {
      const session = this.terminalManager.getSession(String(req.params.id));
      if (!session) return res.status(404).json({ error: tr("ไม่พบ session") });
      res.json(await workingContext(session.cwd));
    });
    // Chat view of a Code session: the same CLI, model and folder, driven through its JSON stream.
    this.app.get("/api/terminals/:id/chat/settings", async (req, res) => {
      const session = this.terminalManager.getSession(String(req.params.id));
      if (!session) return res.status(404).json({ error: tr("ไม่พบ session นี้แล้ว") });
      const skills = isCloud(session.agentType || '') ? [] : await chatSkillsAsync(session.cwd, session.agentType || "", undefined, accounts.environment(session.agentType || "", session.accountId));
      res.json({ agent: session.agentType, accountId: session.accountId || "system", accountName: accounts.list(session.agentType || "").find(p => p.id === (session.accountId || "system"))?.name || tr("บัญชีไม่พร้อม"), model: session.restart?.model || session.restart?.openCodeModel || "", effort: session.restart?.effort || "",
        skills });
    });
    this.app.get("/api/terminals/:id/chat", (req: Request, res: Response) => {
      res.json(this.chats.snapshot(String(req.params.id)));
    });
    this.app.get('/api/workspaces/:wsId/project-context', (req, res) => {
      const workspace = this.workspaceRegistry.getWorkspace(String(req.params.wsId));
      if (!workspace) return res.status(404).json({ error: tr("ไม่พบโปรเจกต์") });
      try { res.json(buildProjectContext(workspace, workspace.rootPath)); }
      catch (error) { res.status(400).json({ error: (error as Error).message }); }
    });
    this.app.get('/api/terminals/:id/project-context', (req, res) => {
      const session = this.terminalManager.getSession(String(req.params.id));
      if (!session) return res.status(404).json({ error: tr("ไม่พบห้องคุย") });
      try { res.json(buildProjectContext(session.wsId ? this.workspaceRegistry.getWorkspace(session.wsId) : undefined, session.cwd, { native: nativeRuleFiles(session.agentType || "") })); }
      catch (error) { res.status(400).json({ error: (error as Error).message }); }
    });
    this.app.post('/api/terminals/:id/name', (req, res) => {
      const session = this.terminalManager.getSession(String(req.params.id));
      if (!session) return res.status(404).json({ error: tr("ไม่พบห้องคุย") });
      const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
      if (!name || name.length > 60) return res.status(400).json({ error: tr("ชื่อห้องต้องมี 1–60 ตัวอักษร") });
      session.name = name; session.restart = { ...session.restart, name }; this.saveSessions();
      res.json({ ...this.terminalManager.listSessions().find(item => item.id === session.id), view: this.viewOf(session.id) });
    });
    // Checkpoints: rewind the project's files to before a chat message (and undo that).
    this.app.get('/api/terminals/:id/chat/checkpoint', async (req: Request, res: Response) => {
      try { res.json({ files: await this.chats.checkpointPreviewAsync(String(req.params.id), String(req.query.item || '')) }); }
      catch (error) { res.status(400).json({ error: (error as Error).message }); }
    });
    this.app.post('/api/terminals/:id/chat/checkpoint/rewind', async (req: Request, res: Response) => {
      try { res.json({ files: await this.chats.rewindAsync(String(req.params.id), String(req.body?.itemId || '')) }); }
      catch (error) { res.status(400).json({ error: (error as Error).message }); }
    });
    this.app.post('/api/terminals/:id/chat/checkpoint/undo', async (req: Request, res: Response) => {
      try { res.json({ files: await this.chats.undoRewindAsync(String(req.params.id)) }); }
      catch (error) { res.status(400).json({ error: (error as Error).message }); }
    });
    this.app.post('/api/terminals/:id/chat/fork', (req: Request, res: Response) => {
      const source = this.terminalManager.getSession(String(req.params.id));
      if (!source) return res.status(404).json({ error: tr("ไม่พบห้องต้นทาง") });
      if ((!CHAT_CLIS.includes(source.agentType || '') && !isCloud(source.agentType || '')) || this.viewOf(source.id) !== 'chat') return res.status(400).json({ error: tr("แยกบทสนทนาได้จากห้องแชต AI เท่านั้น") });
      try {
        if (typeof req.body?.messageId !== 'string') throw new Error(tr("กรุณาระบุข้อความต้นทาง"));
        if (req.body.selection !== undefined && (typeof req.body.selection !== 'string' || !req.body.selection.trim())) throw new Error(tr("กรุณาเลือกข้อความสำหรับ Side chat"));
        const fork = this.chats.forkData(source.id, req.body.messageId, req.body.selection);
        const session = this.terminalManager.addDormant({ id: randomUUID(), options: {
          agentType: source.agentType, accountId: source.accountId || "system", cwd: source.cwd, wsId: source.wsId,
          name: `${req.body.selection !== undefined ? 'Side chat' : 'Fork'} · ${source.name}`.slice(0, 100),
          model: source.restart?.model, effort: source.restart?.effort, openCodeModel: source.restart?.openCodeModel,
        } });
        this.chats.installFork(session.id, fork);
        this.views.set(session.id, 'chat'); this.saveSessions();
        res.json({ ...this.terminalManager.listSessions().find(item => item.id === session.id), view: 'chat' });
      } catch (error: any) { res.status(400).json({ error: error.message }); }
    });
    this.app.post("/api/terminals/:id/chat", async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const session = this.terminalManager.getSession(id);
      if (!session) return res.status(404).json({ error: tr("ไม่พบ session นี้แล้ว กรุณาเปิด session ใหม่") });
      const agent = session.agentType || "";
      if (!CHAT_CLIS.includes(agent) && !isCloud(agent)) return res.status(400).json({ error: tr("ผู้ให้บริการนี้ยังไม่รองรับมุมมองแชต") });
      // One writer per conversation: while its terminal is open, the chat waits.
      if (this.viewOf(id) !== "chat") return res.status(409).json({ error: tr("session นี้เปิดอยู่ในโหมด Terminal กรุณาสลับเป็นแชตก่อน") });
      if (session.sleeping || ["running", "stopping"].includes(session.status)) return res.status(409).json({ error: tr("Terminal ยังปิดไม่เสร็จ กรุณารอก่อนส่งข้อความ") });
      const files: unknown[] = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
      const attachments = files.filter((f): f is string => typeof f === "string" && path.isAbsolute(f) && fs.existsSync(f));
      try {
        if (typeof req.body?.text !== "string" || !req.body.text.trim()) throw new Error(tr("กรุณาพิมพ์ข้อความ"));
        if (!isFolder(session.cwd)) throw new Error(folderGone(session.cwd));
        const chosen = this.sessionModel(agent,
          req.body.model === undefined ? session.restart?.model || (agent === "opencode" ? session.restart?.openCodeModel : "") : req.body.model,
          req.body.effort === undefined ? session.restart?.effort : req.body.effort);
        if (req.body.skillId !== undefined && (typeof req.body.skillId !== "string" || !/^[a-f0-9]{20}$/.test(req.body.skillId))) throw new Error(tr("skill ไม่ถูกต้อง"));
        if (req.body.permission !== undefined && !CHAT_PERMISSIONS.includes(req.body.permission)) throw new Error(tr("สิทธิ์ของแชตไม่ถูกต้อง"));
        if (req.body.permission !== undefined && !supportsChatPermission(agent, req.body.permission)) throw new Error(tr("สิทธิ์นี้ไม่รองรับสำหรับ provider นี้"));
        if (req.body.includeProjectContext !== undefined && typeof req.body.includeProjectContext !== 'boolean') throw new Error(tr("การตั้งค่าบริบทโปรเจกต์ไม่ถูกต้อง"));
        const style = responseStyle(req.body.responseStyle);
        // "@room" in the composer: hand this AI a summary of what that room did.
        const from: unknown[] = Array.isArray(req.body.handoffFrom) ? req.body.handoffFrom : [];
        if (from.length > 3 || from.some(item => typeof item !== "string")) throw new Error(tr("อ้างอิงห้องอื่นได้ไม่เกิน 3 ห้องต่อข้อความ"));
        const handoff = handoffBlock([...new Set(from as string[])].filter(sourceId => sourceId !== id).flatMap(sourceId => {
          const source = this.terminalManager.getSession(sourceId);
          return source ? [{ name: source.name, agent: source.agentType || "", cwd: source.cwd, ...this.chats.handoffItems(sourceId) }] : [];
        }));
        if (!isCloud(agent)) await cliAuth.requireReady(agent, session.accountId || "system");
        if (this.terminalManager.getSession(id) !== session || this.viewOf(id) !== "chat") return res.status(409).json({ error: tr("session เปลี่ยนไปแล้ว กรุณาลองใหม่") });
        if (session.sleeping || ["running", "stopping"].includes(session.status)) return res.status(409).json({ error: tr("Terminal ยังปิดไม่เสร็จ กรุณารอก่อนส่งข้อความ") });
        if (this.branchChanging) return res.status(409).json({ error: tr("กำลังสลับ branch กรุณารอก่อนส่งข้อความ") });
        const prevRestart = JSON.stringify(session.restart || {});
        const outcome = await this.chats.sendAsync(id, {
          agent,
          accountId: session.accountId || "system",
          cwd: session.cwd,
          text: typeof req.body?.text === "string" ? req.body.text : "",
          draftText: typeof req.body?.draftText === "string" ? req.body.draftText : undefined,
          ...chosen,
          skillId: req.body.skillId,
          permission: req.body.permission,
          attachments,
          projectContext: req.body.includeProjectContext === false ? { text: '', instructions: false, files: [], preparedAt: Date.now(), chunks: [] } : buildProjectContext(session.wsId ? this.workspaceRegistry.getWorkspace(session.wsId) : undefined, session.cwd, { native: nativeRuleFiles(agent) }),
          responseStyle: style,
          ...(handoff ? { handoff } : {}),
        // Enter while the chat is answering waits for the current turn (like Codex and Claude Code);
        // Ctrl+Enter (`interrupt: true`) stops that turn and sends at once.
        }, { queue: req.body.interrupt !== true, interrupt: req.body.interrupt === true, deferCheckpoint: true });
        session.restart = { ...session.restart, ...chosen };
        // `sendAsync` already triggered `saveSessions()` via `onChange`; only write again if restart prefs changed.
        if (JSON.stringify(session.restart) !== prevRestart) this.saveSessions();
        res.json({ success: true, queued: outcome === "queued", interrupted: outcome === "interrupted" });
      } catch (err: any) {
        res.status(/ยังตอบ/.test(err.message) ? 409 : 400).json({ error: err.message });
      }
    });
    // The user's choices on a question card the AI asked.
    this.app.post("/api/terminals/:id/chat/question", (req: Request, res: Response) => {
      try {
        if (typeof req.body?.itemId !== "string") throw new Error(tr("ไม่พบคำถาม"));
        res.json(this.chats.answerQuestion(String(req.params.id), req.body.itemId, { answers: req.body.answers, skip: req.body.skip }));
      } catch (error: any) { res.status(400).json({ error: error.message }); }
    });
    // The user's answer to a permission card (Claude asked to use a tool its mode does not cover).
    this.app.post("/api/terminals/:id/chat/permission", async (req: Request, res: Response) => {
      const decision = req.body?.decision;
      if (typeof req.body?.requestId !== "string" || !["allow", "always", "deny"].includes(decision)) return res.status(400).json({ error: tr("คำตอบไม่ถูกต้อง") });
      if (!await this.chats.answerPermissionAsync(String(req.params.id), req.body.requestId, decision)) return res.status(409).json({ error: tr("คำขอหมดอายุหรือส่งคำตอบไม่สำเร็จ") });
      res.json({ success: true });
    });
    // Guess the user's next message after a finished turn (grey text in the composer, Tab accepts).
    this.app.post("/api/terminals/:id/chat/next-prompt", async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const session = this.terminalManager.getSession(id);
      const agent = session?.agentType || "";
      if (isCloud(agent)) return res.json({ text: '' });
      if (!session || !CHAT_CLIS.includes(agent)) return res.status(404).json({ error: tr("ไม่พบห้องแชต") });
      const chat = this.chats.snapshot(id);
      // Nothing to guess while answering or when a message is already waiting to go (interrupt, queue).
      if (chat.running || chat.queued.length) return res.json({ text: "" });
      const prompt = nextPromptRequest(chat.items);
      if (!prompt) return res.json({ text: "" });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 60_000);
      res.on("close", () => { if (!res.writableEnded) controller.abort(); });
      try {
        await cliAuth.requireReady(agent, session.accountId || "system");
        const seat = predictionSeat(agent, session.restart?.model || (agent === "opencode" ? session.restart?.openCodeModel : "") || "");
        const reply = await new CliProvider(`cli:${agent}`, session.cwd, controller.signal, false, seat.model, false, [], seat.effort, undefined, undefined, session.accountId || "system")
          .generate([{ role: "user", content: prompt }]);
        res.json({ text: cleanPrediction(reply.text) });
      } catch (err: any) {
        if (!res.headersSent) res.status(400).json({ error: err.message });
      } finally { clearTimeout(timer); }
    });
    this.app.post("/api/terminals/:id/chat/cancel", (req: Request, res: Response) => {
      res.json({ success: this.chats.cancel(String(req.params.id)) });
    });
    this.app.post("/api/terminals/:id/chat/wait", (req: Request, res: Response) => {
      res.json({ success: this.chats.wait(String(req.params.id)) });
    });
    // Queued messages (Ctrl+Enter): send one now, or take it back.
    this.app.post("/api/terminals/:id/chat/queue/:queued/send", async (req: Request, res: Response) => {
      res.json({ success: await this.chats.sendNextAsync(String(req.params.id), String(req.params.queued)) });
    });
    this.app.post("/api/terminals/:id/chat/queue/:queued/remove", (req: Request, res: Response) => {
      const draft = this.chats.unqueue(String(req.params.id), String(req.params.queued));
      res.json({ success: !!draft, draft });
    });

    this.app.post("/api/terminals/:id/restart", (req: Request, res: Response) => {
      try {
        const id = String(req.params.id);
        if (this.chats.isRunning(id)) return res.status(409).json({ error: tr("แชตยังตอบข้อความก่อนหน้าอยู่ กรุณารอให้เสร็จก่อนเปิด Terminal") });
        const session = this.terminalManager.restartSession(id, this.viewOf(id) === "chat" ? this.chats.conversationId(id) : undefined);
        this.saveSessions();
        res.json({ id: session.id, status: session.status, name: session.name, agentType: session.agentType });
      } catch (err: any) {
        res.status(400).json({ error: err.message });
      }
    });

    this.app.post("/api/terminals/:id/input", (req: Request, res: Response) => {
      const id = String(req.params.id);
      const { input } = req.body;
      const ok = this.terminalManager.submitInput(id, typeof input === "string" ? input : "");
      res.json({ success: ok });
    });

    // Pasted / dropped images and PDFs are saved into the project folder so the
    // CLI working there can read them by path.
    const attachmentUpload = (folder: (req: Request) => string | undefined, missing: string) => [
      express.raw({ type: () => true, limit: MAX_ATTACHMENT_BYTES }),
      (req: Request, res: Response) => {
        const root = folder(req);
        if (!root) return res.status(404).json({ error: missing });
        try {
          res.json(saveAttachment(root, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)));
        } catch (error: any) {
          res.status(error instanceof AttachmentError ? error.status : 500).json({ error: error.message });
        }
      },
    ];
    this.app.post(
      "/api/terminals/:id/attachments",
      ...attachmentUpload(
        (req) => this.terminalManager.getSession(String(req.params.id))?.cwd,
        tr("ไม่พบ session นี้แล้ว กรุณาเปิด session ใหม่แล้วแนบไฟล์อีกครั้ง"),
      ),
    );
    this.app.post(
      "/api/workspaces/:wsId/attachments",
      ...attachmentUpload((req) => {
        const root = this.workspaceRegistry.getWorkspace(String(req.params.wsId))?.rootPath;
        return root && fs.existsSync(root) ? root : undefined;
      }, tr("ไม่พบโฟลเดอร์โปรเจกต์ กรุณาตรวจโฟลเดอร์ในการตั้งค่าโปรเจกต์")),
    );

    const errors:ErrorRequestHandler=(error,_req,res,next)=>{
      if(res.headersSent)return next(error);
      res.status(error.status||500).json({error:error.status===413?(_req.path.endsWith('/attachments')?tr("ไฟล์ใหญ่เกิน 20 MB กรุณาย่อรูปหรือแยกไฟล์ PDF ให้เล็กลงแล้วลองใหม่"):tr("คำขอยาวเกินไป กรุณาลดข้อความแล้วลองใหม่")):error.message||tr("ระบบทำรายการไม่สำเร็จ กรุณาลองใหม่")});
    };
    this.app.use(errors);
    this.app.use("/api", (_req, res) =>
      res.status(404).json({ error: tr("ไม่พบ API นี้") }),
    );

    // Serve the built UI (packages/studio/client/dist), resolved relative to this
    // file so it works no matter which folder the app is launched from.
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    this.fallbackClientDist = [
      path.resolve(moduleDir, "../client/dist"),
      path.join(process.cwd(), "packages", "studio", "client", "dist"),
    ].find((p) => fs.existsSync(path.join(p, "index.html"))) || "";

    if (!this.clientDistPath || !fs.existsSync(path.join(this.clientDistPath, "index.html"))) {
      this.clientDistPath = this.fallbackClientDist;
    }

    if (this.clientDistPath) {
      console.log(
        `[StudioServer] Serving static client dist from: ${this.clientDistPath}`,
      );
      this.app.use((req, res, next) => {
        if (req.path.startsWith("/api") || req.path.startsWith("/ws")) return next();
        const dist = this.clientDistPath || this.fallbackClientDist;
        if (!dist) return next();
        express.static(dist)(req, res, next);
      });
      this.app.get("/{*splat}", (_req: Request, res: Response) => {
        const dist = this.clientDistPath || this.fallbackClientDist;
        res.sendFile(path.join(dist, "index.html"));
      });
    } else {
      console.warn(`[StudioServer] WARNING: client dist index.html not found!`);
    }

    this.app.get("/api/client-bundle/status", (_req: Request, res: Response) => {
      res.json({
        activeSource: this.clientDistPath === this.fallbackClientDist ? "builtin" : "dynamic",
        activeDist: this.clientDistPath,
        fallbackDist: this.fallbackClientDist,
      });
    });
  }

  private setupWebSockets(): void {
    // Errors (e.g. port in use) are surfaced through start(); don't crash here.
    this.wss.on("error", () => {});

    this.wss.on("connection", (ws: WebSocket, req: http.IncomingMessage) => {
      const url = new URL(req.url || "/", `http://localhost:${this.port}`);
      const pathname = url.pathname;

      if (pathname.startsWith("/ws/terminal/")) {
        const sessionId = pathname.replace("/ws/terminal/", "");
        const session = this.terminalManager.getSession(sessionId);

        if (!session) {
          ws.send(
            JSON.stringify({
              type: "error",
              message: `Terminal session ${sessionId} not found`,
            }),
          );
          ws.close();
          return;
        }

        // Subscribe to terminal output
        const unsubscribe = this.terminalManager.subscribe(
          sessionId,
          (chunk: string) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "output", data: chunk }));
            }
          },
        );

        // Handle keyboard input and terminal resize
        ws.on("message", (message: string) => {
          try {
            const data = JSON.parse(message.toString());
            if (data.type === "input" && typeof data.data === "string") {
              this.terminalManager.writeInput(sessionId, data.data);
            } else if (data.type === "resize") {
              this.terminalManager.resize(
                sessionId,
                Number(data.cols),
                Number(data.rows),
              );
            }
          } catch {
            // raw string fallback
            this.terminalManager.writeInput(sessionId, message.toString());
          }
        });

        ws.on("close", () => {
          unsubscribe();
        });
      } else if (pathname.startsWith("/ws/chat/")) {
        const unsubscribe = this.chats.subscribe(pathname.replace("/ws/chat/", ""), (message) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
        });
        ws.on("close", unsubscribe);
      } else {
        // Generic event listener
        ws.send(JSON.stringify({ type: "connected", time: Date.now() }));
      }
    });
  }

  public getTerminalManager(): TerminalSessionManager {
    return this.terminalManager;
  }

  public getWorkspaceRegistry(): WorkspaceRegistry {
    return this.workspaceRegistry;
  }

  public getPort(): number {
    return this.port;
  }

  public setClientDist(newDist: string): boolean {
    if (newDist && fs.existsSync(path.join(newDist, "index.html"))) {
      this.clientDistPath = newDist;
      console.log(`[StudioServer] Switched active client dist to: ${newDist}`);
      return true;
    }
    return false;
  }

  public getClientDist(): string {
    return this.clientDistPath;
  }

  /** General chat uses an app-owned folder, never an arbitrary user project. */
  private quickChatWorkspace() {
    const rootPath = path.join(path.dirname(this.sessionsFile), "general-chat");
    fs.mkdirSync(rootPath, { recursive: true });
    return this.workspaceRegistry.getWorkspaces().find(ws => ws.rootPath === rootPath)
      || this.workspaceRegistry.createWorkspace(tr("แชตทั่วไป"), rootPath);
  }

  public start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const onError = (err: Error) => {
        this.server.off("listening", onListening);
        reject(err);
      };
      const onListening = () => {
        this.server.off("error", onError);
        const address = this.server.address();
        if (address && typeof address === "object") this.port = address.port;
        setBrowserBase(`http://127.0.0.1:${this.port}`);
        this.loadSessions();
        this.restoreSessions();
        try { this.workspaceRegistry.dropMisplacedDefault([...this.terminalManager.records().map((r) => r.options.wsId), ...this.agentRuns.projectIds()]); }
        catch { /* the list could not be saved: keep it as it is and start anyway */ }
        // A terminal's conversation id is only known once its CLI has written it: save now and then.
        this.saveTimer = setInterval(() => this.saveSessions(), 60_000);
        this.saveTimer.unref();
        resolve();
      };
      this.server.once("error", onError);
      this.server.once("listening", onListening);
      this.server.listen(this.port, "127.0.0.1");
    });
  }

  /** What an update would interrupt right now: running Agent/Chat work and CLIs still answering. */
  public busy(): string[] {
    const chats = this.chats.running().map((id) => tr`แชตของ ${this.terminalManager.getSession(id)?.name || "session"}`);
    return [...(this.agentRuns.running() ? [tr("งานใน Agent/Chat")] : []), ...this.terminalManager.activeSessions(), ...chats];
  }

  /** Save the open tabs so the next start reopens them on the same conversations. */
  public saveRestore(): number {
    const sessions = this.terminalManager.snapshot();
    writeFileSafely(this.restoreFile, JSON.stringify({ savedAt: Date.now(), sessions }));
    return sessions.length;
  }

  public discardRestore() {
    fs.rmSync(this.restoreFile, { force: true });
  }

  private restoreSessions() {
    try {
      if (!fs.existsSync(this.restoreFile)) return;
      const saved = JSON.parse(fs.readFileSync(this.restoreFile, "utf8"));
      fs.rmSync(this.restoreFile, { force: true });
      // Only right after an update: an old file (the update never finished) is ignored.
      if (Date.now() - Number(saved?.savedAt) > 30 * 60_000 || !Array.isArray(saved?.sessions)) return;
      this.terminalManager.restore(saved.sessions);
    } catch {
      // a broken file must not stop the app from starting
    }
  }

  public stop(): Promise<void> {
    return new Promise((resolve, reject) => {
      clearInterval(this.saveTimer);
      this.saveSessions();
      // Turns cancelled below still report back, after killAll() has emptied the room list:
      // saving then would write "no rooms" over the list just saved.
      this.sessionsLoaded = false;
      this.agentRuns.stop();
      void closeExternal();
      this.chats.stopAll();
      this.cliInstalls.stop();
      this.terminalManager.killAll();
      for (const client of this.wss.clients) client.terminate();
      this.wss.close(() => {
        this.server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    });
  }
}

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { Workspace, AgentThread } from "./types.js";
import { tr } from './i18n.js';
import { damagedNotice, readJsonSafely, writeFileSafely } from './SafeFile.js';

const DEFAULT_ID = "ws-default";

/** Folders the app may be started from that are nobody's project: its own install folder (removed by
 *  an uninstall), a whole disk (macOS starts apps in "/"), the home folder and the Windows folder. */
export function isProjectFolder(root: string, appDir = path.dirname(process.execPath)): boolean {
  const key = (p: string) => { const full = path.resolve(p); return process.platform === "linux" ? full : full.toLowerCase(); };
  const inside = (parent: string) => key(root) === key(parent) || key(root).startsWith(key(parent) + path.sep);
  if (path.parse(path.resolve(root)).root === path.resolve(root) || key(root) === key(os.homedir())) return false;
  return !inside(appDir) && !(process.env.SystemRoot && inside(process.env.SystemRoot));
}

export class WorkspaceRegistry {
  private storagePath: string;
  private workspaces: Map<string, Workspace> = new Map();
  private lastSaved = "";
  /** What to tell the user when the saved list was damaged. */
  public warning?: string;

  constructor(customPath?: string) {
    if (customPath) {
      this.storagePath = customPath;
    } else {
      const configDir = path.join(os.homedir(), ".opencode-multi");
      if (!fs.existsSync(configDir)) {
        fs.mkdirSync(configDir, { recursive: true });
      }
      this.storagePath = path.join(configDir, "studio-workspaces.json");
    }

    this.load();
    if (this.workspaces.size === 0) {
      this.initDefaults();
    }
  }

  private initDefaults(): void {
    const cwd = process.cwd();
    // Without a real project folder the app starts with none: chats then use the general chat folder.
    if (!isProjectFolder(cwd)) return;
    const defaultWorkspaces: Workspace[] = [
      {
        id: DEFAULT_ID,
        name: path.basename(cwd) || tr("โปรเจกต์ของฉัน"),
        rootPath: cwd,
        threads: [],
      },
    ];

    for (const ws of defaultWorkspaces) {
      this.workspaces.set(ws.id, ws);
    }
    this.save();
  }

  /** Up to v1.3.6 the first project could be the app's own folder. Take that entry off the list when
   *  nothing uses it; files in the folder are left alone. */
  public dropMisplacedDefault(usedIds: Iterable<string | undefined>): void {
    const ws = this.workspaces.get(DEFAULT_ID);
    if (!ws || ws.threads.length || ws.instructions || ws.pinnedFiles?.length || ws.favorite) return;
    if (isProjectFolder(ws.rootPath) || [...usedIds].includes(DEFAULT_ID)) return;
    this.workspaces.delete(DEFAULT_ID);
    this.save();
  }

  private load(): void {
    // A damaged list must not keep the app from opening: use the previous copy, else start with none.
    // The damaged file is kept next to it as "<file>.broken-<time>".
    const valid = (list: unknown): list is Workspace[] => Array.isArray(list) && list.every(ws => ws && typeof ws.id === "string" && typeof ws.name === "string" && typeof ws.rootPath === "string" && Array.isArray(ws.threads));
    const { value, missing, recovered } = readJsonSafely(this.storagePath, valid);
    if (!missing && (recovered || value === undefined)) this.warning = damagedNotice(tr("รายการโปรเจกต์"), this.storagePath, recovered);
    if (value === undefined) return;
    for (const ws of value as Workspace[]) this.workspaces.set(ws.id, ws);
    this.lastSaved = JSON.stringify(value);
  }

  private save(): void {
    try {
      const list = Array.from(this.workspaces.values());
      const content=JSON.stringify(list, null, 2);
      writeFileSafely(this.storagePath, content, { backup: true });
      this.lastSaved=content;
    } catch {
      if(this.lastSaved)this.workspaces=new Map((JSON.parse(this.lastSaved) as Workspace[]).map(ws=>[ws.id,ws]));
      throw new Error(tr`บันทึกข้อมูลโปรเจกต์ไม่ได้: ${this.storagePath} กรุณาตรวจสิทธิ์เขียนและพื้นที่ว่าง`);
    }
  }

  public getWorkspaces(): Workspace[] {
    return Array.from(this.workspaces.values());
  }

  public getWorkspace(id: string): Workspace | undefined {
    return this.workspaces.get(id);
  }

  public createWorkspace(name: string, rootPath: string, instructions?: string, pinnedFiles?: string[]): Workspace {
    const ws: Workspace = {
      id: `ws-${Date.now()}-${randomUUID().slice(0, 4)}`,
      name,
      rootPath,
      instructions: instructions?.trim(),
      pinnedFiles: Array.isArray(pinnedFiles) ? pinnedFiles : [],
      threads: [],
    };
    this.workspaces.set(ws.id, ws);
    this.save();
    return ws;
  }

  public updateWorkspace(
    id: string,
    updates: { name?: string; rootPath?: string; instructions?: string; pinnedFiles?: string[]; favorite?: boolean },
  ): Workspace | undefined {
    const ws = this.workspaces.get(id);
    if (!ws) return undefined;
    if (updates.favorite !== undefined && typeof updates.favorite !== 'boolean') throw new Error(tr("สถานะโปรเจกต์โปรดไม่ถูกต้อง"));
    if (updates.name !== undefined) {
      if (!updates.name.trim()) throw new Error(tr("กรุณาระบุชื่อโปรเจกต์"));
      ws.name = updates.name.trim();
    }
    if (updates.rootPath !== undefined) {
      if (
        !fs.existsSync(updates.rootPath) ||
        !fs.statSync(updates.rootPath).isDirectory()
      )
        throw new Error(tr("ไม่พบโฟลเดอร์โปรเจกต์"));
      ws.rootPath = path.resolve(updates.rootPath);
    }
    if (updates.instructions !== undefined) {
      ws.instructions = updates.instructions.trim();
    }
    if (updates.pinnedFiles !== undefined) {
      ws.pinnedFiles = Array.isArray(updates.pinnedFiles) ? [...new Set(updates.pinnedFiles)] : [];
    }
    if (updates.favorite !== undefined) ws.favorite = updates.favorite;
    this.save();
    return ws;
  }

  public deleteWorkspace(id: string): boolean {
    const removed = this.workspaces.delete(id);
    if (removed) this.save();
    return removed;
  }

  public addThread(
    workspaceId: string,
    threadData: Partial<AgentThread>,
  ): AgentThread {
    const ws = this.workspaces.get(workspaceId);
    if (!ws) {
      throw new Error(`Workspace ${workspaceId} not found`);
    }

    const thread: AgentThread = {
      id: `th-${Date.now()}-${randomUUID().slice(0, 4)}`,
      title: threadData.title || "New Thread",
      type: threadData.type || "terminal",
      status: threadData.status || "idle",
      unreadCount: 0,
      sessionId: threadData.sessionId,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      thoughts: threadData.thoughts || [],
    };

    ws.threads.push(thread);
    if (!ws.activeThreadId) {
      ws.activeThreadId = thread.id;
    }
    this.save();
    return thread;
  }

  public updateThread(
    workspaceId: string,
    threadId: string,
    updates: Partial<AgentThread>,
  ): AgentThread | undefined {
    const ws = this.workspaces.get(workspaceId);
    if (!ws) return undefined;

    const thread = ws.threads.find((t) => t.id === threadId);
    if (!thread) return undefined;

    const { title, status, unreadCount, sessionId, thoughts } = updates;
    Object.assign(
      thread,
      Object.fromEntries(
        Object.entries({
          title,
          status,
          unreadCount,
          sessionId,
          thoughts,
        }).filter(([, value]) => value !== undefined),
      ),
      { lastActiveAt: Date.now() },
    );
    this.save();
    return thread;
  }

  public setActiveThread(workspaceId: string, threadId: string): void {
    const ws = this.workspaces.get(workspaceId);
    if (ws && ws.threads.some((t) => t.id === threadId)) {
      ws.activeThreadId = threadId;
      // Clear unread count when activated
      const th = ws.threads.find((t) => t.id === threadId);
      if (th) th.unreadCount = 0;
      this.save();
    }
  }

  public deleteThread(workspaceId: string, threadId: string): boolean {
    const ws = this.workspaces.get(workspaceId);
    if (!ws) return false;

    const index = ws.threads.findIndex((t) => t.id === threadId);
    if (index === -1) return false;

    ws.threads.splice(index, 1);
    if (ws.activeThreadId === threadId) {
      ws.activeThreadId = ws.threads[0]?.id;
    }
    this.save();
    return true;
  }
}

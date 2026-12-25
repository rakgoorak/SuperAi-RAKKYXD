import { app, BrowserWindow, ipcMain, shell, dialog, clipboard, ClipboardItem, nativeImage, nativeTheme, Notification, Tray, Menu, powerMonitor, session, systemPreferences, desktopCapturer } from "electron";
import path from "node:path";
import fs from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import { randomBytes } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BrowserController } from "./browser.mjs";
import { createBrowserAutomation } from "./browser-automation.mjs";
import { createComputerControl } from "./computer-control.mjs";
import { normalizeBrowserUrl } from "./browser-url.mjs";
import { prepareDesktopPath } from "./platform-env.mjs";
import { Updater, STORE_URL } from "./updater.mjs";
import { ClientBundleUpdater } from "./client-updater.mjs";
import { UsagePing } from "./usage.mjs";
import { createTrayController } from './tray.mjs';
import { createExitGuard } from './exit-guard.mjs';
import { tr } from './i18n.mjs';
import { createQuickAsk, keyLabel } from "./quick-ask.mjs";
prepareDesktopPath();
// Started from inside a Claude Code session: do not pass its session markers on to the CLIs
// opened here (with CLAUDE_CODE_CHILD_SESSION, Claude Code stops saving conversations).
for (const name of ["CLAUDECODE", "CLAUDE_CODE_CHILD_SESSION", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_HOST_SESSION_ID", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_MESSAGING_SOCKET", "CLAUDE_CODE_MESSAGING_TOKEN", "CLAUDE_PID"])
  delete process.env[name];
const directory = path.dirname(fileURLToPath(import.meta.url));
if (process.env.SUPERAI_DATA_DIR)
  app.setPath("userData", process.env.SUPERAI_DATA_DIR);
// Multithreaded on-device speech recognition (speak-to-type) needs SharedArrayBuffer.
app.commandLine.appendSwitch("enable-features", "SharedArrayBuffer");
// Avoid GPU process crash loops / device contention in automated tests and headless environments
if (process.env.SUPERAI_TEST_MODE === "1" || process.argv.includes("--disable-gpu")) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch("disable-gpu");
  app.commandLine.appendSwitch("disable-software-rasterizer");
}
app.commandLine.appendSwitch("disable-gpu-process-crash-limit");
// Start in a given interface language (tests, or anyone who wants it). Otherwise the language picked
// in the installer (or later in the app), and English, the app's first language, when none was picked:
// the computer's own language is not used.
const chosenLanguage = (() => {
  try { return readFileSync(path.join(process.env.SUPERAI_DATA_DIR || path.join(os.homedir(), ".opencode-multi"), "locale.txt"), "utf8").trim(); } catch { return ""; }
})();
const startLanguage = process.env.SUPERAI_LANG || chosenLanguage || "en";
if (/^[a-z]{2}(-[A-Za-z]{2})?$/.test(startLanguage)) app.commandLine.appendSwitch("lang", startLanguage);
// Microsoft Store install: Electron sets process.windowsStore; scripts/package-msix.mjs also marks the
// staged package.json, so the Store build is recognised even where that flag is missing.
const storeManaged = process.windowsStore === true || (() => {
  try { return JSON.parse(readFileSync(path.join(app.getAppPath(), "package.json"), "utf8")).distribution === "microsoft-store"; } catch { return false; }
})();
// Same id as the installer's shortcuts: Windows groups the taskbar button with them and shows our toasts.
// A Store (MSIX) app gets its id from the package, so it must not set one of its own.
if (process.platform === "win32" && !storeManaged) app.setAppUserModelId("com.rakgoorak.superai");
let window, server, browser, trayController, browserAutomation, computer;
const updater = new Updater({
  currentVersion: app.getVersion(),
  storeManaged,
  // SUPERAI_UPDATE_TEST lets a dev build exercise the real download/install path.
  packaged: app.isPackaged || process.env.SUPERAI_UPDATE_TEST === "1",
  onState: (state) => window?.webContents.send("update:state", state),
});
const clientUpdater = new ClientBundleUpdater({
  appVersion: app.getVersion(),
  userDataDir: app.getPath("userData"),
  builtInDist: path.resolve(directory, "../studio/client/dist"),
  preferBuiltIn: !updater.packaged,
  onState: (state) => window?.webContents.send("client-update:state", state),
});
const sanitizeLog = (str) => {
  return String(str || "")
    .replace(/(sk-[a-zA-Z0-9_-]{20,})/g, "sk-***[REDACTED]")
    .replace(/(ghp_[a-zA-Z0-9]{20,})/g, "ghp_***[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1***[REDACTED]")
    .replace(/((?:password|token|secret|apiKey|api_key)["']?\s*[:=]\s*["'])([^"']{4,})(["'])/gi, "$1***[REDACTED]$3");
};
const logFile = path.join(process.env.SUPERAI_DATA_DIR || path.join(os.homedir(), ".opencode-multi"), "desktop.log");
const LOG_LIMIT = 5 * 1024 * 1024;
let logging = Promise.resolve();
const log = (text) => logging = logging.then(async () => {
  try {
    await fs.mkdir(path.dirname(logFile), { recursive: true, mode: 0o700 });
    // One older file is kept, so the log never grows past twice the limit.
    const size = await fs.stat(logFile).then((stat) => stat.size, () => 0);
    if (size > LOG_LIMIT) await fs.rename(logFile, `${logFile}.old`);
    await fs.appendFile(logFile, `[${new Date().toISOString()}] ${sanitizeLog(text).slice(0, 20_000)}\n`, { mode: 0o600 });
  } catch {}
});
// Every room runs in this process: one failed request must not take the others down with it.
process.on("unhandledRejection", (reason) => log(`Unhandled rejection: ${reason?.stack || reason}`));
process.on("uncaughtException", (error) => log(`Uncaught exception: ${error?.stack || error}`));
function trusted(event) {
  if (
    !window ||
    event.sender.id !== window.webContents.id ||
    event.senderFrame !== window.webContents.mainFrame
  )
    throw new Error(tr("ไม่อนุญาตการเรียกจากหน้าเว็บภายนอก"));
}
ipcMain.handle("app:folder", async (e) => {
  trusted(e);
  const r = await dialog.showOpenDialog(window, {
    title: tr("เลือกโฟลเดอร์โปรเจกต์"),
    properties: ["openDirectory", "createDirectory"],
  });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle("app:external", async (e, url) => {
  trusted(e);
  await shell.openExternal(normalizeBrowserUrl(url));
});
// Right-click "Show in folder" on a file linked in the chat. Only selects an existing file in
// Explorer / Finder; nothing is opened or run.
ipcMain.handle("app:reveal", async (e, file) => {
  trusted(e);
  if (typeof file !== "string" || !path.isAbsolute(file) || /[\u0000-\u001f]/.test(file)) throw new Error(tr("ที่อยู่ไฟล์ไม่ถูกต้อง"));
  await fs.stat(file).catch(() => { throw new Error(tr("ไม่พบไฟล์นี้แล้ว")); });
  shell.showItemInFolder(path.normalize(file));
});
// Settings > macOS privacy: status of each permission, the system Allow prompt where macOS has one,
// and the matching System Settings pane where it does not.
const macPrivacySections = {
  microphone: "Privacy_Microphone",
  camera: "Privacy_Camera",
  screen: "Privacy_ScreenCapture",
  accessibility: "Privacy_Accessibility",
  fullDiskAccess: "Privacy_AllFiles",
};
function macPermissionStatus() {
  return {
    microphone: systemPreferences.getMediaAccessStatus("microphone"),
    camera: systemPreferences.getMediaAccessStatus("camera"),
    screen: systemPreferences.getMediaAccessStatus("screen"),
    accessibility: systemPreferences.isTrustedAccessibilityClient(false),
  };
}
function macOnly() {
  if (process.platform !== "darwin") throw new Error(tr("สิทธิ์นี้ใช้ได้บน macOS เท่านั้น"));
}
ipcMain.handle("mac-permissions:status", (e) => {
  trusted(e);
  macOnly();
  return macPermissionStatus();
});
ipcMain.handle("mac-permissions:request", async (e, permission) => {
  trusted(e);
  macOnly();
  if (permission === "microphone" || permission === "camera") {
    const granted = await systemPreferences.askForMediaAccess(permission);
    return { granted, status: macPermissionStatus() };
  }
  if (permission === "screen") {
    if (systemPreferences.getMediaAccessStatus("screen") !== "granted") {
      // Electron has no askForMediaAccess('screen'). Request a screen source only after the user
      // presses the explicit button; macOS owns the consent prompt and the final decision.
      let timeout;
      const captureRequest = desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } }).catch(() => []);
      await Promise.race([captureRequest, new Promise((resolve) => { timeout = setTimeout(resolve, 1500); })]);
      clearTimeout(timeout);
    }
    const status = macPermissionStatus();
    return { granted: status.screen === "granted", status };
  }
  if (permission === "accessibility") {
    const granted = systemPreferences.isTrustedAccessibilityClient(true);
    return { granted, status: macPermissionStatus() };
  }
  throw new Error(tr("คำขอสิทธิ์ไม่ถูกต้อง"));
});
ipcMain.handle("mac-permissions:open-settings", async (e, permission) => {
  trusted(e);
  macOnly();
  if (!Object.hasOwn(macPrivacySections, permission)) throw new Error(tr("ไม่พบหมวดสิทธิ์ macOS นี้"));
  await shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${macPrivacySections[permission]}`);
});
ipcMain.handle("clipboard:stage-image", async (e, filePath) => {
  trusted(e);
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new Error(tr("ตำแหน่งไฟล์ไม่ถูกต้อง"));
  }
  const cleanPath = path.resolve(filePath.trim());
  const ext = path.extname(cleanPath).toLowerCase();
  const ALLOWED_EXTS = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"];
  if (!ALLOWED_EXTS.includes(ext)) {
    throw new Error(tr("รองรับเฉพาะไฟล์รูปภาพ"));
  }
  const stat = await fs.stat(cleanPath);
  if (!stat.isFile() || stat.size > 20 * 1024 * 1024) {
    throw new Error(tr("ไฟล์รูปภาพต้องมีขนาดไม่เกิน 20 MB"));
  }
  const img = nativeImage.createFromPath(cleanPath);
  if (img.isEmpty()) {
    throw new Error(tr("ไม่สามารถอ่านข้อมูลรูปภาพได้"));
  }
  // Electron 44+: the clipboard is async and takes W3C-style ClipboardItems.
  await clipboard.write([new ClipboardItem({ "image/png": new Blob([img.toPNG()], { type: "image/png" }) })]);
  return { success: true };
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let applying = null;
/**
 * "Update now": finish the download, wait until nothing is mid-answer (unless forced),
 * save the open tabs so they come back on the same conversations, then install and restart.
 */
function applyUpdate() {
  applying ??= (async () => {
    try {
      // Look again first: a newer release may have come out since the last check or download,
      // and the user should land on the newest version in one step, not one version at a time.
      if (["available", "ready", "error", "idle", "latest"].includes(updater.state.status)) await updater.check();
      if (updater.state.status === "available" || (updater.state.status === "error" && updater.state.asset)) await updater.download();
      while (["downloading", "extracting", "checking"].includes(updater.state.status)) await sleep(400);
      if (!["ready", "waiting"].includes(updater.state.status)) return updater.state;
      for (;;) {
        const busy = updater.force ? [] : server?.busy() || [];
        if (!busy.length) break;
        updater.set({ status: "waiting", waitingFor: busy });
        await sleep(2000);
        if (updater.state.status !== "waiting") return updater.state; // cancelled
      }
      updater.set({ waitingFor: [] });
      server?.saveRestore();
      try {
        const state = await updater.install();
        await log(`Installing update ${state.latestVersion}`);
        exitGuard.allow();
        setTimeout(() => app.quit(), 300);
        return state;
      } catch (error) {
        server?.discardRestore();
        updater.set({ status: "ready" });
        throw error;
      }
    } finally {
      updater.force = false;
      applying = null;
    }
  })();
  return applying;
}
// Check shortly after launch and every 30 minutes; a newer release downloads in the background.
async function checkForUpdate() {
  const state = await updater.check();
  if (state.status === "available" && updater.packaged && !updater.storeManaged) void updater.download();
}
ipcMain.handle("update:action", async (e, action) => {
  trusted(e);
  if (action === "state") return updater.state;
  if (action === "check") return updater.check();
  // Microsoft Store install: the Store installs updates, so every install action opens its page.
  if (updater.storeManaged) {
    if (["download", "apply", "force", "install"].includes(action)) await shell.openExternal(STORE_URL);
    return updater.state;
  }
  if (action === "download") return updater.download();
  if (action === "apply") return applyUpdate();
  if (action === "force") {
    updater.force = true;
    return applying ? updater.state : applyUpdate();
  }
  if (action === "cancel") {
    if (updater.state.status === "waiting") return updater.set({ status: "ready", waitingFor: [] });
    return updater.cancel(), updater.state;
  }
  if (action === "install") return applyUpdate();
  throw new Error(tr("คำสั่งอัปเดตไม่ถูกต้อง"));
});
ipcMain.handle("client-update:action", async (e, action, payload) => {
  trusted(e);
  if (action === "state") return clientUpdater.state;
  if (action === "check") return clientUpdater.check();
  if (action === "sync") {
    const res = await clientUpdater.sync();
    if (res.status === "ready") server?.setClientDist(clientUpdater.getActiveDist());
    return res;
  }
  if (action === "apply-local") {
    const res = await clientUpdater.applyLocalBundle(payload);
    if (res.status === "ready") server?.setClientDist(clientUpdater.getActiveDist());
    return res;
  }
  if (action === "reload") {
    if (window && !window.isDestroyed()) window.webContents.reload();
    return { reloaded: true };
  }
  if (action === "reset") {
    const res = await clientUpdater.resetToBuiltIn();
    server?.setClientDist(clientUpdater.getActiveDist());
    if (window && !window.isDestroyed()) window.webContents.reload();
    return res;
  }
  throw new Error(tr("คำสั่งอัปเดต UI ไม่ถูกต้อง"));
});
// Anonymous usage count (see usage.mjs). Only installed builds count, never dev or test runs.
let usage;
const usagePing = () => usage ||= new UsagePing({
  dir: app.getPath("userData"),
  version: app.getVersion(),
  // SUPERAI_TEST_USAGE=1 lets smoke tests show the first-launch question.
  // Never in the Microsoft Store build: its privacy policy (PRIVACY-STORE.md) promises no usage analytics.
  active: (app.isPackaged && !storeManaged && !process.env.SUPERAI_TEST_MODE) || process.env.SUPERAI_TEST_USAGE === "1",
});
// "Let the AI control this computer" (Settings > AI control): read and switched by the window only.
ipcMain.handle("computer:action", async (e, action, value) => {
  trusted(e);
  if (!computer) throw new Error(tr("คำสั่งไม่ถูกต้อง"));
  if (action === "state") return computer.state();
  if (action === "set") return computer.setEnabled(value === true);
  // Forget every "Allow" given so far: the next computer_ call asks again.
  if (action === "revoke") return computer.revoke();
  // macOS: open System Settings at Accessibility or Screen Recording (and ask the OS first).
  if (action === "os-settings") { computer.openOsSettings(String(value)); return computer.state(); }
  // macOS: the switch shows "on" but this build is not counted (usually after an update): forget it and ask again.
  if (action === "os-reset") return computer.resetOsAccess(String(value));
  throw new Error(tr("คำสั่งไม่ถูกต้อง"));
});
// Quick ask (global shortcut): the window reads which key works and can open the box itself.
let quick;
ipcMain.handle("quick:action", async (e, action) => {
  trusted(e);
  if (action === "state") return { key: quick?.key() ? keyLabel(quick.key()) : "" };
  if (action === "open") { quick?.open(); return { key: quick?.key() ? keyLabel(quick.key()) : "" }; }
  throw new Error(tr("คำสั่งไม่ถูกต้อง"));
});
ipcMain.handle("usage:action", async (e, action, value) => {
  trusted(e);
  if (action === "state") return usagePing().state();
  if (action === "set") return usagePing().setEnabled(value === true);
  throw new Error(tr("คำสั่งไม่ถูกต้อง"));
});
ipcMain.handle("browser:action", async (e, action, payload) => {
  trusted(e);
  if (
    ![
      "create",
      "close",
      "select",
      "navigate",
      "back",
      "forward",
      "reload",
      "stop",
      "state",
      "bounds",
    ].includes(action)
  )
    throw new Error(tr("คำสั่ง browser ไม่ถูกต้อง"));
  return browser.action(action, payload);
});
// Kept referenced until closed: a garbage-collected Notification loses its click handler.
const notices = new Set();
ipcMain.handle("app:notify", async (e, notice) => {
  trusted(e);
  if (!window || !notice || typeof notice.title !== "string") return;
  if (!window.isFocused()) window.flashFrame(true);
  if (!Notification.isSupported()) return;
  const shown = new Notification({
    title: notice.title.slice(0, 120),
    body: String(notice.body || "").slice(0, 240),
    icon: path.join(directory, "assets", process.platform === "win32" ? "icon.ico" : "icon.png"),
  });
  notices.add(shown);
  const forget = () => notices.delete(shown);
  shown.on("close", forget);
  shown.on("click", () => {
    forget();
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    window.webContents.send("notify:open", notice.target);
  });
  shown.show();
});
ipcMain.handle("credentials:forget", async (e, service) => {
  trusted(e);
  try {
    const { BrowserLoginManager } = await import("@superai-rakkyxd/core/dist/providers/BrowserLogin.js");
    await new BrowserLoginManager().logout(service);
    // Preview tabs share one partition: close them before clearing its session data.
    await browser.forgetSession();
    return { success: true, previewCleared: true };
  } catch {
    return { success: false, error: tr("ลืมข้อมูลไม่สำเร็จ กรุณาตรวจคลัง credential ของระบบ") };
  }
});
const exitGuard = createExitGuard({
  // Tests close the app themselves and have nobody to answer.
  busy: () => (process.env.SUPERAI_TEST_MODE && !process.env.SUPERAI_TEST_EXIT) || applying || !window ? [] : server?.busy() || [],
  ask: async (work) => {
    if (window.isMinimized()) window.restore();
    window.show();
    const names = work.slice(0, 5).map((name) => `• ${name}`).join("\n") + (work.length > 5 ? "\n…" : "");
    const { response } = await dialog.showMessageBox(window, {
      type: "warning",
      title: "SuperAi & RAKKYXD",
      message: tr("AI ยังทำงานอยู่ ออกจากโปรแกรมเลยไหม?"),
      detail: tr`ถ้าออกตอนนี้ งานเหล่านี้จะหยุดกลางคัน:\n${names}`,
      buttons: [tr("ทำงานต่อ"), tr("ออกจากโปรแกรม")],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    return response === 1;
  },
  quit: () => app.quit(),
});
/** The page's process died or hangs: bring the same page back. The rooms run on in this process. */
function keepPageAlive(target) {
  let restarts = [];
  target.webContents.on("render-process-gone", async (_event, details) => {
    await log(`Window process gone: ${details.reason} (${details.exitCode})`);
    if (details.reason === "clean-exit" || target.isDestroyed()) return;
    restarts = [...restarts.filter((at) => Date.now() - at < 5 * 60_000), Date.now()];
    if (restarts.length > 3) {
      const { response } = await dialog.showMessageBox(target, {
        type: "error",
        title: "SuperAi & RAKKYXD",
        message: tr("หน้าจอของโปรแกรมหยุดทำงานหลายครั้งติดกัน"),
        detail: tr`งานของ AI ยังทำอยู่เบื้องหลัง (สาเหตุ: ${details.reason})`,
        buttons: [tr("เปิดหน้าจอใหม่"), tr("ออกจากโปรแกรม")],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (response === 1) return app.quit();
      restarts = [];
    }
    if (!target.isDestroyed()) target.webContents.reload();
  });
  let asking = null;
  target.on("unresponsive", async () => {
    if (asking || process.env.SUPERAI_TEST_MODE) return;
    await log("Window does not respond");
    asking = new AbortController();
    const { response } = await dialog.showMessageBox(target, {
      type: "warning",
      title: "SuperAi & RAKKYXD",
      message: tr("หน้าจอไม่ตอบสนอง"),
      detail: tr("รอต่อได้ หรือโหลดหน้าจอใหม่ งานของ AI ยังทำอยู่เบื้องหลัง"),
      buttons: [tr("รอต่อ"), tr("โหลดหน้าจอใหม่")],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      signal: asking.signal,
    });
    asking = null;
    // A hung page cannot reload itself: end its process, which brings it back above.
    if (response === 1 && !target.isDestroyed()) target.webContents.forcefullyCrashRenderer();
  });
  target.on("responsive", () => asking?.abort());
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
  });
  app.whenReady().then(async () => {
    // The UI is dark-only; without this Windows draws <select> popups and scrollbars in the light OS theme.
    nativeTheme.themeSource = "dark";
    try {
      const { StudioServer, ACCESS_COOKIE } = await import(
        pathToFileURL(path.resolve(directory, "../studio/dist/StudioServer.js"))
          .href
      );
      // The page's saved state (tab layout, mode, unsent text) belongs to its origin, so the
      // last port is tried first: after an update the app comes back on the same address.
      const portFile = path.join(app.getPath("userData"), "last-port.json");
      const lastPort = await fs.readFile(portFile, "utf8").then((t) => Number(JSON.parse(t).port)).catch(() => 0);
      const ports = Array.from({ length: 12 }, (_, i) => 3888 + i);
      if (ports.includes(lastPort)) ports.unshift(...ports.splice(ports.indexOf(lastPort), 1));
      // Only this window may use the app's server: other pages and programs on this computer do not know the key.
      const accessKey = randomBytes(32).toString("hex");
      for (const port of ports) {
        const candidate = new StudioServer({
          port,
          // The AI's browser tools act on the side browser panel of this window.
          browser: (tool, args, caller) => {
            if (tool.startsWith("computer_")) return computer ? computer.run(tool, args, caller) : Promise.reject(new Error("The SuperAi window is not open yet"));
            if (!browserAutomation) return Promise.reject(new Error("The SuperAi window is not open yet"));
            return browserAutomation(tool, args);
          },
          customWorkspacePath: process.env.SUPERAI_DATA_DIR
            ? path.join(process.env.SUPERAI_DATA_DIR, "workspaces.json")
            : undefined,
          clientDist: clientUpdater.getActiveDist(),
          accessKey,
        });
        try {
          await candidate.start();
          server = candidate;
          break;
        } catch {
          await candidate.stop().catch(() => {});
        }
      }
      if (!server) throw new Error(tr("พอร์ต 3888–3899 ถูกใช้งานทั้งหมด"));
      await fs.mkdir(path.dirname(portFile), { recursive: true }).catch(() => {});
      await fs.writeFile(portFile, JSON.stringify({ port: server.getPort() })).catch(() => {});
      window = new BrowserWindow({
        width: 1540,
        height: 980,
        minWidth: 1040,
        minHeight: 680,
        title: "SuperAi & RAKKYXD",
        icon: path.join(directory, "assets", process.platform === "win32" ? "icon.ico" : "icon.png"),
        backgroundColor: "#242422",
        show: false,
        autoHideMenuBar: true,
        titleBarStyle: "hidden",
        ...(process.platform === "darwin"
          // macOS: the system's standard-size buttons, centred in the window's 38px top bar like other
          // Mac apps (their top is 12px down; the bar's left padding in index.css leaves room for them).
          // No titleBarOverlay here: a taller system title bar makes macOS draw larger buttons.
          ? { trafficLightPosition: { x: 14, y: 12 } }
          : { titleBarOverlay: { color: "#0d1117", symbolColor: "#e2e8f0", height: 38 } }),
        webPreferences: {
          preload: path.join(directory, "preload.cjs"),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      keepPageAlive(window);
      // The computer is shutting down: nothing may hold it up.
      window.on("session-end", () => exitGuard.allow());
      powerMonitor.on("shutdown", () => exitGuard.allow());
      browser = new BrowserController(window);
      computer = createComputerControl({
        settingsFile: path.join(app.getPath("userData"), "computer-use.json"),
        // The Stop button on the bar turns it off; the settings screen shows the new state.
        onStop: () => { if (!window.isDestroyed()) window.webContents.send("computer:state", computer.state()); },
        // Allow / revoke / switch changes: Settings shows the chats that may control the computer.
        onChange: (state) => { if (window && !window.isDestroyed()) window.webContents.send("computer:state", state); },
      });
      browserAutomation = createBrowserAutomation(browser, {
        reveal: () => { if (!window.isDestroyed()) window.webContents.send("browser:reveal", {}); },
      });
      try {
        // Windows picks the right size out of the .ico; elsewhere the 1024px PNG must be shrunk
        // to menu-bar size or it would cover the whole bar.
        trayController = createTrayController({ app, window, Tray, Menu,
          icon: process.platform === 'win32' ? path.join(directory, 'assets', 'icon.ico')
            : nativeImage.createFromPath(path.join(directory, 'assets', 'icon.png')).resize({ width: 18, height: 18 }) });
      } catch (error) {
        // If the OS cannot create a tray icon, closing still exits instead of hiding an unreachable app.
        await log(`System tray unavailable: ${error.message}`);
      }
      window.once("ready-to-show", () => window.show());
      window.webContents.setWindowOpenHandler(({ url }) => {
        try {
          shell.openExternal(normalizeBrowserUrl(url));
        } catch {}
        return { action: "deny" };
      });
      const appUrl = `http://127.0.0.1:${server.getPort()}`;
      window.webContents.on("will-navigate", (event, url) => {
        if (new URL(url).origin !== appUrl) event.preventDefault();
      });
      window.webContents.on("console-message", ({ message }) => log(message));
      window.webContents.on("before-input-event", (event, input) => {
        if (input.key === "F12") {
          window.webContents.toggleDevTools();
          event.preventDefault();
        }
      });
      window.on("resize", () => browser.layout());
      window.on("focus", () => window.flashFrame(false));
      window.on("closed", () => {
        window = null;
        if (!app.isQuitting) app.quit();
      });
      await window.webContents.session.cookies.set({ url: appUrl, name: ACCESS_COOKIE, value: accessKey, httpOnly: true, sameSite: "strict" });
      // And the side browser, which the AI drives, cannot open the app inside itself.
      const { isAppAddress } = await import("../studio/dist/BrowserTools.js");
      session.fromPartition("persist:superai-preview").webRequest.onBeforeRequest((details, done) => done({ cancel: isAppAddress(details.url) }));
      await window.loadURL(appUrl).catch((error) => {
        // A reload (Ctrl+R, the error screen's reload button) before the first load finished
        // replaces it and rejects this promise with ERR_ABORTED. The page is fine: never show
        // "could not open" and quit for that.
        if (error?.code !== "ERR_ABORTED" && error?.errno !== -3) throw error;
      });
      await log(`SuperAi & RAKKYXD ${app.getVersion()} started at ${appUrl}`);
      usagePing().start();
      quick = createQuickAsk({
        directory,
        labels: { placeholder: tr("ถาม AI อะไรก็ได้…"), hint: tr("Enter ส่งไปที่แชทใหม่ในโปรแกรม · Shift+Enter ขึ้นบรรทัดใหม่ · Esc ปิด") },
        onSubmit: (text) => {
          if (!window || window.isDestroyed()) return;
          if (window.isMinimized()) window.restore();
          window.show(); window.focus();
          window.webContents.send("quick:ask", text);
        },
      });
      // Tests open the box through quick:action instead of taking a key on the machine running them.
      if (!process.env.SUPERAI_TEST_MODE) {
        const key = quick.register();
        await log(key ? `Quick ask shortcut: ${key}` : "Quick ask shortcut: every candidate is taken by another app");
      }
      if (updater.packaged && !process.env.SUPERAI_TEST_MODE) {
        setTimeout(() => void checkForUpdate(), 4000);
        setInterval(() => void checkForUpdate(), 30 * 60_000);
      }
      async function checkClientBundle() {
        try {
          const state = await clientUpdater.check();
          if (state.status === "available") {
            const syncState = await clientUpdater.sync();
            if (syncState.status === "ready") {
              server?.setClientDist(clientUpdater.getActiveDist());
              window?.webContents.send("client-update:ready", {
                installedAt: syncState.bundleInfo?.installedAt,
                releaseTag: syncState.bundleInfo?.releaseTag,
              });
              await log(`Dynamic client bundle updated from ${syncState.bundleInfo?.releaseTag}`);
            }
          }
        } catch (err) {
          await log(`Client bundle check failed: ${err.message}`);
        }
      }
      if (updater.packaged && !process.env.SUPERAI_TEST_MODE) {
        setTimeout(() => void checkClientBundle(), 6000);
        setInterval(() => void checkClientBundle(), 60 * 60_000);
      }
    } catch (error) {
      await log(error.stack || error.message);
      dialog.showErrorBox(
        tr("เปิด SuperAi & RAKKYXD ไม่สำเร็จ"),
        tr`${error.message}\nลอง npm run build แล้วเปิดใหม่`,
      );
      app.quit();
    }
  });
  let installedOnQuit = false;
  app.on("will-quit", () => quick?.unregister());
  app.on("before-quit", (event) => {
    if (exitGuard.holds(event)) return;
    // Like Claude Desktop: a downloaded update installs quietly when the app exits; it opens on the new version next time.
    if (!installedOnQuit && !applying && updater.state.status === "ready" && updater.packaged && !updater.storeManaged && !process.env.SUPERAI_TEST_MODE) {
      installedOnQuit = true;
      event.preventDefault();
      updater.install({ relaunch: false })
        .then((state) => log(`Installing update ${state.latestVersion} on exit`))
        .catch((error) => log(`Update on exit failed: ${error.message}`))
        .finally(() => app.quit());
      return;
    }
    app.isQuitting = true;
    browser?.destroy();
    computer?.dispose();
    server?.stop().catch(() => {});
  });
  app.on("window-all-closed", () => app.quit());
}

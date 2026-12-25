import { toastRecovery } from "./recovery";
import { ChangesPanel } from "./components/ChangesPanel";
import { InteractiveTour } from "./components/InteractiveTour";
import { HistoryPanel, type HistoryEntry } from "./components/HistoryPanel";
import { RunActions } from "./components/RunActions";
import { SlashMenu, type SlashMenuHandle } from "./components/SlashMenu";
import { MentionMenu, type MentionMenuHandle, type MentionSession } from "./components/MentionMenu";
import { findHandoffSources } from "./handoffUtils";
import { CommandPalette } from "./components/CommandPalette";
import { useTranslation, dateLocale } from "./i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Folder,
  FolderPlus,
  Plus,
  Minus,
  ChevronRight,
  ChevronDown,
  Terminal,
  MessageSquare,
  Bot,
  Settings,
  Globe,
  Columns2,
  PanelLeftClose,
  PanelLeftOpen,
  Send,
  Square,
  Sparkles,
  Pin,
  X,
  Check,
  Search,
  MoreHorizontal,
  Pencil,
  Trash2,
  LoaderCircle,
  RefreshCw,
  AlertCircle,
  Columns3,
  Layers,
  Plug,
  Puzzle,
  Download,
  Users,
  ExternalLink,
  Server,
  Languages,
} from "lucide-react";
import { api, post, Workspace, Cli, Session, Run, Seat, togglePinnedFile } from "./api";
import { MessageContextChips } from './components/MessageContextChips';
import { contextPrompt, saveMessageContexts } from './conversationContext';
import { useResponseStyle } from './responseStyle';
import { loadTokenSaver, styleToSend } from './tokenSaver';
import { ResponseStyleSelect } from './components/ResponseStyleSelect';
import { ComposerOptions } from './components/ComposerOptions';
import { ProjectContextStatus } from './components/ProjectContextStatus';
import { ConversationExport } from './components/ConversationExport';
import { namedSessions, sessionAliases } from './sessionNames';
import { Star } from 'lucide-react';
import './usability.css';
import { CHAT_CLIS, paneView } from "./paneView";
import { RoomMenu, type RoomAction } from "./components/RoomMenu";
import { RoomDot } from "./components/RoomState";
import { finishedRooms, roomState } from "./roomState";
import { PROVIDER_LABEL, useCloudKeys, isCloud as isApiProvider } from './providers';
import { chatPrefs, sendChatCommand, setChatPrefs } from "./chatControls";
import { SessionChatControls } from "./components/SessionChatControls";
import { ComposerLocation } from "./components/ComposerLocation";
import { SessionCanvas, type CanvasLayout } from "./components/SessionCanvas";
import { RightDock, type DockView } from "./components/RightDock";
import { parsePreviewTarget, type PreviewRequest, renderTextWithLinks, findUrlAtPosition, extractUrls, openExternalLink } from './previewLinks';
import { AgentConfigEditor, AgentRunView, type AgentConfig } from "./components/AgentPanel";
import { ClarifyCard } from "./components/ClarifyCard";
import { ChatConfigEditor, ChatRunView, type ChatConfig } from "./components/ChatPanel";
import { SkillsPanel } from "./components/SkillsPanel";
import { UpdatePanel, UpdatePrompt, useUpdateState } from "./components/UpdatePanel";
import { AccountsPanel } from "./components/AccountsPanel";
import { UsageButton } from "./components/UsagePanel";
import { CliVersionsPanel, OutdatedNotice } from "./components/CliVersions";
import { ProviderDefaults } from "./components/ProviderDefaults";
import { SeatPicker } from "./components/SeatPicker";
import { Markdown } from "./components/Markdown";
import { ImageEndpointContext } from "./components/MarkdownImage";
import { HEADLESS, readyApis, type CloudKeyStatus, loadDefaults, saveDefaults, seatFor, confirmDefaults } from "./providers";
import { LaunchPresets, type LaunchSeat } from "./components/LaunchPresets";
import { VoiceSettingsPanel } from "./components/VoiceSettingsPanel";
import { NotifySettingsPanel } from "./components/NotifySettingsPanel";
import { UsageConsent } from "./components/UsageConsent";
import { ComputerUsePanel } from "./components/ComputerUsePanel";
import { MacPermissionsPanel } from "./components/MacPermissionsPanel";
import { ApiKeysPanel } from "./components/ApiKeysPanel";
import { McpManagerPanel } from "./components/McpManagerPanel";
import { finishedRuns, notifyDone, onNoticeOpen, runNotice } from "./completionNotify";
import { onChatRunning, onNextPrompt } from "./nextPrompt";
import { DictationButton } from "./components/DictationButton";
import { AttachMenu, AttachmentCards, ComposerDropOverlay, useComposerAttachments, useWindowDrop } from "./components/ComposerAttachments";
import { attachMode, formatPath, pastedFiles, uploadAttachment, type SavedAttachment } from "./attachments";
import { SetupGuide, setupNeeded } from "./components/SetupGuide";
import { CONNECTABLE, ConnectAi, embeddedSignIns } from "./components/ConnectAi";
import { loadVoiceSettings, saveVoiceSettings, type VoiceSettings } from "./voice/speech";
import { getSuggestions } from "./suggestions";
import { NextSteps } from "./components/NextSteps";
import { MessageAttachments } from "./components/MessageAttachments";
import { WorkspaceWelcome } from "./components/WorkspaceWelcome";
import { QuickChatControls } from "./components/QuickChatControls";
import { ProviderBadge } from "./components/ProviderBadge";
import { providerIdentity } from "./providerIdentity";
import { firstReady } from "./providers";
import { loadQuickConversationState, saveQuickConversationState, type PendingQuickConversation } from "./quickConversationState";
import { composerDraftKey, useComposerDrafts } from "./composerDrafts";
import { tr } from './i18n';
// Last, so the shared buttons and colours win over the older screen styles.
import './design.css';
import "./rooms.css";

type Mode = "agent" | "code" | "chat";
type Dialog = "history" | "changes" | "session-delete" | "session" | "settings" | "project" | "delete" | "clear" | "setup" | "skills" | "update" | null;
/** Built-in AIs go by the same name on every screen; providers the person added keep the name they were given. */
const roomName = (cli: Cli) => CONNECTABLE.includes(cli.id) ? PROVIDER_LABEL[cli.id] : cli.name;
const modeLabels: Record<Mode, string> = {
  agent: "Agent",
  code: "Code",
  chat: "Chat",
};
function initial(key: string, fallback: string) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function App() {
  const { locale, setLocale, cycleLocale, t, languages } = useTranslation();
  const statusText: Record<string, string> = {
    running: tr("กำลังทำงาน"),
    stopping: tr("กำลังปิด"),
    exited: tr("จบการทำงาน"),
    error: tr("มีข้อผิดพลาด"),
    completed: tr("เสร็จแล้ว"),
    failed: tr("ไม่สำเร็จ"),
    cancelled: tr("ยกเลิกแล้ว"),
  };
  const slashMenu = useRef<SlashMenuHandle>(null);
  const mentionMenu = useRef<MentionMenuHandle>(null);
  /** Room names picked from the @ menu → the exact room, for "continue from @room". */
  const handoffPicks = useRef(new Map<string, string>());
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWs, setActiveWs] = useState(initial("superai-workspace", ""));
  const [openProjectIds, setOpenProjectIds] = useState<string[]>(() => activeWs ? [activeWs] : []);
  useEffect(() => {
    if (activeWs) setOpenProjectIds(ids => ids.includes(activeWs) ? ids : [...ids, activeWs]);
  }, [activeWs]);
  const activeWsRef = useRef(activeWs);
  activeWsRef.current = activeWs;
  const [sessions, setSessions] = useState<Session[]>([]);
  const [clis, setClis] = useState<Cli[]>([]);
  const [quickState] = useState(loadQuickConversationState);
  const [selected, setSelected] = useState(() => initial("superai-selected", ""));
  const newConversationWorkspace = useRef<string | null>(quickState.pending?.wsId || (quickState.aliases[activeWs] ? activeWs : null));
  useEffect(() => { try { localStorage.setItem("superai-selected", selected); } catch {} }, [selected]);
  const [historyRun, setHistoryRun] = useState("");
  const [mode, setMode] = useState<Mode>(() => {
    const saved = initial("superai-mode", "code");
    return saved === "agent" || saved === "chat" ? saved : "code";
  });
  const [preview, setPreview] = useState(
    initial("superai-preview", "false") === "true",
  );
  const [sidebar, setSidebar] = useState(true);
  const [layout, setLayout] = useState<CanvasLayout>(() => {
    const saved = initial("superai-canvas-layout-v2", "tabs");
    return ["auto", "tabs", "stack", "split", "3", "4"].includes(saved) ? saved as CanvasLayout : "tabs";
  });
  const [gridLayout, setGridLayout] = useState<CanvasLayout>(() => {
    const saved = initial("superai-grid-layout", layout);
    return ["auto", "stack", "split", "3", "4"].includes(saved) ? saved as CanvasLayout : "auto";
  });
  const [zoomed, setZoomed] = useState(false);
  const [composerExpanded, setComposerExpanded] = useState(false);
  const [composerPanelOpen, setComposerPanelOpen] = useState(false);
  useEffect(() => { setComposerPanelOpen(false); }, [activeWs, selected, mode]);
  const [dockView, setDockView] = useState<DockView>("browser");
  const [previewRequest, setPreviewRequest] = useState<PreviewRequest>();
  const [launchPlan, setLaunchPlan] = useState<LaunchSeat[] | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [returnToSetup, setReturnToSetup] = useState(false);
  const [deleteSession, setDeleteSession] = useState<{id: string; name: string} | null>(null);
  useEffect(() => { const request = (event: Event) => { setDeleteSession((event as CustomEvent<{id: string; name: string}>).detail); setDialog("session-delete"); }; window.addEventListener("superai:delete-session", request); return () => window.removeEventListener("superai:delete-session", request); }, []);
  const [settingsTab, setSettingsTab] = useState("tools");
  const [usageOpen, setUsageOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // The tour's language buttons reload the window; it comes back open afterwards.
  const [interactiveTourOpen, setInteractiveTourOpen] = useState(() => {
    try { const resume = sessionStorage.getItem('superai-tour-open') === '1'; sessionStorage.removeItem('superai-tour-open'); return resume; } catch { return false; }
  });
  useEffect(() => {
    const openTour = () => setInteractiveTourOpen(true);
    window.addEventListener("superai:open-tour", openTour);
    return () => window.removeEventListener("superai:open-tour", openTour);
  }, []);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  /** Saved data that was damaged and what became of it: shown until the user closes it. */
  const [storageWarnings, setStorageWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const [pty, setPty] = useState(false);
  const [search, setSearch] = useState("");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [answerStyle, setAnswerStyle] = useResponseStyle(mode === 'code' ? 'quick-chat' : `${activeWs}:${mode}`);
  const [target, setTarget] = useState<"active" | "all">("active");
  // Alias only the first app-managed workspace to its originating draft; other projects stay isolated.
  const starterDraftScopes = useRef(new Map<string, string>(Object.entries(quickState.aliases)));
  const draftScope = mode === "code" && !selected && target === "active"
    ? starterDraftScopes.current.get(activeWs) || composerDraftKey(activeWs, mode, selected, target)
    : composerDraftKey(activeWs, mode, selected, target);
  const { draft, setDraft, setDraftFor } = useComposerDrafts(draftScope);
  const [quickChoice, setQuickChoice] = useState(() => initial("superai-quick-provider", ""));
  const [quickAccount, setQuickAccount] = useState<string | undefined>();
  const connectedApis = useCloudKeys();
  // The list of API providers arrives a moment after the window: until then an API chosen earlier stands.
  const quickProvider = clis.some(cli => cli.id === quickChoice && cli.available && HEADLESS.includes(cli.id))
    || isApiProvider(quickChoice) && (!connectedApis.length || readyApis(connectedApis).some(key => key.id === quickChoice))
    ? quickChoice : firstReady(clis) || readyApis(connectedApis)[0]?.id || "";
  const sending = useRef(false);
  const pendingQuick = useRef<PendingQuickConversation | undefined>(quickState.pending);
  const chooseQuickProvider = (id: string) => {
    newConversationWorkspace.current = activeWs;
    setQuickChoice(id);
    try { localStorage.setItem("superai-quick-provider", id); } catch {}
    requestAnimationFrame(() => composer.current?.focus());
  };
  const [launchType, setLaunchType] = useState("claude-code");
  const [sessionWs, setSessionWs] = useState("");
  const [count, setCount] = useState(1);
  const launchSeats: LaunchSeat[] = launchPlan || [{ type: launchType, count }];
  const launchTotal = launchSeats.reduce((n, seat) => n + seat.count, 0);
  const setLaunchCount = (type: string, amount: number) => {
    const next = launchSeats.some(seat => seat.type === type) ? launchSeats.map(seat => seat.type === type ? { type, count: amount } : seat) : [...launchSeats, { type, count: amount }];
    chooseLaunch(next.filter(seat => seat.count > 0));
  };
  // One kind of AI keeps its own model choice; a mix uses each AI's default.
  const chooseLaunch = (seats: LaunchSeat[]) => {
    if (seats.length === 1) { setLaunchType(seats[0].type); setCount(seats[0].count); setLaunchPlan(null); }
    else setLaunchPlan(seats);
  };
  const [projectName, setProjectName] = useState("");
  const [projectPath, setProjectPath] = useState("");
  const [projectInstructions, setProjectInstructions] = useState("");
  const [editing, setEditing] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [modelError, setModelError] = useState("");
  const [allowTools, setAllowTools] = useState(false);
  const [agentConfig, setAgentConfig] = useState<AgentConfig | null>(null);
  const [chatConfig, setChatConfig] = useState<ChatConfig | null>(null);
  // Model/effort for the CLI chosen in the "open session" dialog (Code mode).
  const [sessionSeat, setSessionSeat] = useState<Seat>(() => seatFor("claude-code", ""));
  const [runs, setRuns] = useState<Run[]>([]);
  // Agent team / multi-AI: Enter while a run is working queues the message (with its uploaded files)
  // and it goes out by itself once that run ends, like a CLI chat's queue.
  const queuedSending = useRef(false);
  const [queuedRun, setQueuedRun] = useState<{ wsId: string; mode: "agent" | "chat"; prompt: string; draftText: string; body: Record<string, unknown> } | null>(null);
  const restoreQueuedRun = () => {
    if (!queuedRun) return;
    setDraftFor(composerDraftKey(queuedRun.wsId, queuedRun.mode, "", "active"),
      current => [current, queuedRun.draftText].filter(Boolean).join("\n\n"));
    setQueuedRun(null);
    setMode(queuedRun.mode);
    requestAnimationFrame(() => composer.current?.focus());
  };
  const [menu, setMenu] = useState("");
  const composer = useRef<HTMLTextAreaElement>(null);
  const update = useUpdateState();
  // Record the project folder as trusted in Claude Code / Codex / Antigravity so new tabs skip their "trust this folder?" prompt.
  const [trustFolders, setTrustFolders] = useState(() => initial("superai-trust-folders", "1") === "1");
  useEffect(() => {
    try { localStorage.setItem("superai-trust-folders", trustFolders ? "1" : "0"); } catch {}
  }, [trustFolders]);

  useEffect(() => {
    const desktop = window.superai;
    if (!desktop?.onClientUpdateReady) return;
    return desktop.onClientUpdateReady(() => {
      setNotice(tr("หน้าตาโปรแกรมได้รับการอัปเดตเบื้องหลังแล้ว กด Ctrl+R หรือเปิดใหม่เพื่อเริ่มใช้"));
    });
  }, []);
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(loadVoiceSettings);
  const setupShown = useRef(false);
  const [checkingModels, setCheckingModels] = useState(false);
  const [openCodeModel, setOpenCodeModel] = useState(
    initial("superai-opencode-model", "auto"),
  );
  const workspace = workspaces.find((w) => w.id === activeWs);
  const isGeneralChatWorkspace = (ws?: Workspace | null) =>
    Boolean(ws && (ws.id === "general" || ws.name === "แชตทั่วไป" || /[\\/]general-chat$/i.test(ws.rootPath)));
  const [pinnedPickerOpen, setPinnedPickerOpen] = useState(false);
  const [pinnedSearch, setPinnedSearch] = useState("");
  const [projectFileList, setProjectFileList] = useState<string[]>([]);
  const pinPickerWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pinnedPickerOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (pinPickerWrapRef.current && !pinPickerWrapRef.current.contains(e.target as Node)) {
        setPinnedPickerOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPinnedPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [pinnedPickerOpen]);

  const loadProjectFiles = useCallback(async () => {
    if (!workspace) return;
    try {
      const res = await api<{ files: string[] }>(`/api/workspaces/${workspace.id}/files`);
      setProjectFileList(Array.isArray(res.files) ? res.files : []);
    } catch {}
  }, [workspace]);

  const handleTogglePin = async (filePath: string) => {
    if (!workspace) return;
    try {
      const updated = await togglePinnedFile(workspace.id, filePath);
      setWorkspaces((prev) => prev.map((w) => (w.id === updated.id ? updated : w)));
      setNotice(tr("อัปเดตไฟล์ปักหมุดแล้ว"));
    } catch (err: any) {
      showError(err.message);
    }
  };
  const [hiddenSessions, setHiddenSessions] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem("superai-hidden-sessions") || "[]");
      return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("superai-hidden-sessions", JSON.stringify(hiddenSessions));
    } catch {}
  }, [hiddenSessions]);
  const workspaceSessions = sessions.filter((s) => s.wsId === activeWs);
  const visible = workspaceSessions.filter((s) => !hiddenSessions.includes(s.id));
  const several = layout !== "tabs" && !zoomed;
  // Rooms taken off the screen only to show two side by side; they come back with "one at a time".
  const setAside = useRef<string[]>([]);
  /** Takes a room off the screen. Its conversation stays, and the side bar opens it again. */
  const hideSession = useCallback((id: string) => {
    setHiddenSessions((prev) => (prev.includes(id) ? prev : [...prev, id]));
    const left = workspaceSessions.filter((s) => s.id !== id && !hiddenSessions.includes(s.id));
    if (selected === id) {
      setSelected(left[0]?.id || "");
      setZoomed(false);
    }
    if (left.length < 2 && !zoomed) setLayout("tabs");
    try {
      const told = Number(localStorage.getItem("superai-close-told") || 0);
      if (told < 3) { localStorage.setItem("superai-close-told", String(told + 1)); setNotice(tr("ปิดจากหน้าจอแล้ว · ห้องยังอยู่ในแถบซ้าย คลิกเพื่อเปิดอีกครั้ง")); }
    } catch {}
  }, [selected, workspaceSessions, hiddenSessions, zoomed]);
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const unhideSession = useCallback((id: string) => {
    setHiddenSessions((prev) => prev.filter((item) => item !== id));
    // A session in another folder opens in one click: switch to its folder first,
    // otherwise the selection is dropped because it isn't in the active folder's list.
    const wsId = sessionsRef.current.find((s) => s.id === id)?.wsId;
    if (wsId && wsId !== activeWsRef.current) setActiveWs(wsId);
    setSelected(id);
    setMode("code");
  }, []);
  const selectedSession = visible.find((s) => s.id === selected);
  const showOne = () => {
    const back = setAside.current; setAside.current = [];
    if (back.length) setHiddenSessions(current => current.filter(id => !back.includes(id)));
    setLayout("tabs"); setZoomed(false);
  };
  const showSeveral = () => {
    // With one room open, bring in the next few so there is something to see side by side.
    if (visible.length < 2) {
      const add = workspaceSessions.filter(s => hiddenSessions.includes(s.id)).slice(-3).map(s => s.id);
      setHiddenSessions(current => current.filter(id => !add.includes(id)));
    }
    setZoomed(false); setLayout(gridLayout);
  };
  /** Shows exactly these rooms of the project; the others stay in the side bar. */
  const showTogether = (ids: string[], wsId = activeWs) => {
    const others = sessionsRef.current.filter(s => s.wsId === wsId && !ids.includes(s.id)).map(s => s.id);
    setHiddenSessions(current => {
      setAside.current = [...new Set([...setAside.current, ...others.filter(id => !current.includes(id))])];
      return [...new Set([...current, ...others])].filter(id => !ids.includes(id));
    });
    setZoomed(false); setLayout(gridLayout);
  };
  const openBeside = (id: string, side: "left" | "right" = "right") => {
    const room = sessions.find(s => s.id === id);
    if (!room || room.wsId !== activeWs || !selectedSession || id === selectedSession.id) { unhideSession(id); return; }
    window.dispatchEvent(new CustomEvent("superai:place-room", { detail: { id, next: selectedSession.id, side } }));
    if (several) setHiddenSessions(current => current.filter(item => item !== id));
    else showTogether([selectedSession.id, id]);
    setSelected(id); setTarget("active"); setMode("code");
  };
  const renameRoom = async (id: string, name: string) => {
    setError('');
    const updated = await post<Session>(`/api/terminals/${id}/name`, { name });
    const aliases = sessionAliases(); delete aliases[id];
    try { localStorage.setItem('superai-pane-names', JSON.stringify(aliases)); } catch { /* The canonical name is already saved on the server. */ }
    setSessions(current => current.map(item => item.id === id ? { ...item, ...updated } : item));
  };
  const onScreen = (id: string) => mode === "code" && !!selectedSession && (several ? visible.some(s => s.id === id) : selected === id);
  // Rooms whose AI finished while the user looked elsewhere keep a mark until they are opened.
  const [finished, setFinished] = useState<Set<string>>(new Set());
  const activityBefore = useRef(new Map<string, string | undefined>());
  useEffect(() => {
    const done = finishedRooms(activityBefore.current, sessions, new Set(sessions.filter(s => onScreen(s.id)).map(s => s.id)));
    activityBefore.current = new Map(sessions.map(s => [s.id, s.activity]));
    setFinished(current => {
      const next = new Set([...current, ...done].filter(id => !onScreen(id) && sessions.some(s => s.id === id)));
      return next.size === current.size && [...next].every(id => current.has(id)) ? current : next;
    });
  }, [sessions, selected, mode, several, hiddenSessions]);
  // The one menu for a room: right-click, or "…" in the side bar, on a tab or on a pane.
  const [roomMenu, setRoomMenu] = useState<{ id: string; x: number; y: number; list?: boolean; extra?: RoomAction[] } | null>(null);
  const closeRoomMenu = useCallback(() => setRoomMenu(null), []);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [dragRoom, setDragRoom] = useState("");
  const roomActions = (room: Session, list = false, extra: RoomAction[] = []): RoomAction[] => {
    const shown = onScreen(room.id), here = room.wsId === activeWs, open = here && !hiddenSessions.includes(room.id), chat = paneView(room) === "chat";
    const tool = (name: "find" | "export") => () => {
      setSelected(room.id);
      setTimeout(() => window.dispatchEvent(new CustomEvent("superai:room-tool", { detail: { id: room.id, tool: name } })), 30);
    };
    return [
      ...(list && !shown ? [{ label: tr("เปิดห้องนี้"), icon: MessageSquare, run: () => unhideSession(room.id) }] : []),
      ...(!shown && mode === "code" && selectedSession ? [{ label: tr("เปิดข้างห้องที่ดูอยู่"), icon: Columns2, disabled: !here, note: here ? undefined : tr("ใช้ได้กับห้องในโปรเจกต์เดียวกัน"), run: () => openBeside(room.id) }] : []),
      { label: tr("เปลี่ยนชื่อ"), icon: Pencil, line: true, run: () => { if (list) setRenaming({ id: room.id, name: room.name }); else window.dispatchEvent(new CustomEvent("superai:rename-session", { detail: room.id })); } },
      ...(chat && shown ? [
        { label: tr("ค้นหาในบทสนทนา"), icon: Search, keys: "Ctrl+F", run: tool("find") },
        { label: tr("ส่งออกบทสนทนา"), icon: Download, run: tool("export") }] : []),
      ...(CHAT_CLIS.includes(room.agentType) && !room.authOnly ? [{ label: chat ? tr("เปลี่ยนเป็นมุมมอง Terminal") : tr("เปลี่ยนเป็นมุมมองแชต"), icon: chat ? Terminal : MessageSquare, run: () => switchView(room.id, chat ? "terminal" : "chat") }] : []),
      { label: tr`เปิดห้องใหม่กับ ${providerIdentity(room.agentType).label}`, icon: Plus, run: () => openSession(room.agentType, room.wsId) },
      ...extra,
      ...(open ? [{ label: tr("ปิดจากหน้าจอ"), icon: X, line: true, note: tr("ห้องยังอยู่ในแถบซ้าย"), run: () => hideSession(room.id) }] : []),
      { label: tr("ลบห้องนี้…"), icon: Trash2, danger: true, line: !open, disabled: busy, run: () => { setDeleteSession({ id: room.id, name: room.name }); setDialog("session-delete"); } },
    ];
  };
  const menuRoom = roomMenu && sessions.find(s => s.id === roomMenu.id);
  // Chat sessions take messages without a running terminal.
  const running = visible.filter((s) => s.status === "running" || paneView(s) === "chat");
  // The one chat session the composer sends to gets its Model/Effort/skills/account controls there.
  const composerTarget = target === "all" ? undefined : selectedSession;
  const chatTarget = mode === "code" && composerTarget && paneView(composerTarget) === "chat" ? composerTarget : undefined;
  // Rooms the composer can continue from with "@": every other room, this folder's first.
  const mentionSessions: MentionSession[] = sessions
    .filter(s => s.id !== composerTarget?.id)
    .sort((a, b) => Number(b.wsId === activeWs) - Number(a.wsId === activeWs))
    .map(s => ({ id: s.id, name: s.name, agentType: s.agentType, detail: `${providerIdentity(s.agentType).label} · ${workspaces.find(w => w.id === s.wsId)?.name || ""}` }));
  const [nextPrompts, setNextPrompts] = useState<Record<string, string>>({});
  useEffect(() => onNextPrompt((sessionId, text) => setNextPrompts(current => ({ ...current, [sessionId]: text }))), []);
  const nextPrompt = chatTarget && !draft ? nextPrompts[chatTarget.id] || "" : "";
  const [chatsRunning, setChatsRunning] = useState<Record<string, boolean>>({});
  useEffect(() => onChatRunning((sessionId, value) => setChatsRunning(current => current[sessionId] === value ? current : { ...current, [sessionId]: value })), []);
  const chatBusy = !!chatTarget && !!chatsRunning[chatTarget.id];
  const conversation = runs.filter((r) => r.mode === mode);
  const latestRun = conversation[conversation.length - 1] || null;
  const suggestions = getSuggestions({
    mode,
    lastRun: latestRun ? { ...latestRun, output: latestRun.output || latestRun.panel?.filter(answer => answer.status === "completed").map(answer => answer.output).join("\n\n") || "" } : null,
  });
  const activeRun = runs.find((r) => r.status === "running");
  const sessionProviders = [...clis, ...connectedApis.map(provider => ({ id: provider.id, name: `${provider.name} · API`, available: provider.hasKey, maxSessions: 6, command: '', teamSupported: true }))];
  const launchCli = sessionProviders.find((c) => c.id === launchType);
  const showError = useCallback((text: string) => {
    setError(text);
  }, []);
  const refreshSeq = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++refreshSeq.current;
    const [w, s] = await Promise.all([
      api<Workspace[]>("/api/workspaces"),
      api<Session[]>("/api/terminals"),
    ]);
    if (seq !== refreshSeq.current) return;
    // A sign-in shown inside the connect screen is not a room of its own.
    const named = namedSessions(s.filter(session => !embeddedSignIns.has(session.id)));
    setWorkspaces((prev) => (JSON.stringify(prev) === JSON.stringify(w) ? prev : w));
    setSessions((prev) => (JSON.stringify(prev) === JSON.stringify(named) ? prev : named));
    setConnected(true);
    setActiveWs((current) =>
      w.some((x) => x.id === current) ? current : w[0]?.id || "",
    );
  }, []);
  const checkClis = useCallback(async () => {
    setClis(await api<Cli[]>("/api/clis"));
  }, []);
  const attachments = useComposerAttachments(showError, draftScope);
  const attachToComposer = useCallback((files: File[]) => {
    attachments.add(files);
    requestAnimationFrame(() => composer.current?.focus());
  }, [attachments.add]);
  const task = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);
  const loadModels = useCallback(async () => {
    setCheckingModels(true);
    setModelError("");
    try {
      const data = await api<{ models: string[] }>("/api/ollama/models");
      setModels(data.models);
      if (!data.models.length)
        setModelError(
          tr("ยังไม่มี model ใช้คำสั่ง ollama pull qwen2.5-coder:7b ใน terminal"),
        );
    } catch (e) {
      setModels([]);
      setModelError((e as Error).message);
    } finally {
      setCheckingModels(false);
    }
  }, []);
  useEffect(() => {
    void task(async () => {
      const health = await api("/api/health");
      setPty(health.pty);
      setStorageWarnings(Array.isArray(health.warnings) ? health.warnings : []);
      await Promise.all([refresh(), checkClis()]);
    });
    let pending = false;
    const timer = setInterval(async () => {
      if (pending) return;
      pending = true;
      try {
        await refresh();
      } catch {
        setConnected(false);
      } finally {
        pending = false;
      }
    }, 1800);
    return () => clearInterval(timer);
  }, [refresh, checkClis, task]);
  useEffect(() => {
    localStorage.setItem("superai-workspace", activeWs);
    if (connected) setSelected(current => sessions.some(session => session.id === current && session.wsId === activeWs) ? current : "");
    setTarget("active");
    setRuns([]);
  }, [activeWs]);
  useEffect(() => {
    if (visible.length && !visible.some((s) => s.id === selected) && (selected || (newConversationWorkspace.current !== activeWs && !starterDraftScopes.current.has(activeWs))))
      setSelected(visible[0].id);
  }, [visible, selected, activeWs]);
  useEffect(() => {
    localStorage.setItem("superai-canvas-layout-v2", layout);
    if (layout !== "tabs") { setGridLayout(layout); localStorage.setItem("superai-grid-layout", layout); }
  }, [layout]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    localStorage.setItem("superai-preview", String(preview));
  }, [preview]);
  useEffect(() => {
    try { localStorage.setItem("superai-mode", mode); } catch {}
  }, [mode]);
  useEffect(() => {
    if (connected) void loadModels();
  }, [connected, loadModels]);
  useEffect(() => {
    setSessionSeat(seatFor(launchType, ""));
  }, [launchType, dialog]);
  useEffect(() => {
    if (!activeWs) return;
    let ignore = false;
    const load = async () => {
      try {
        const data = await api<Run[]>(`/api/conversations/${activeWs}`);
        if (!ignore) setRuns(data);
      } catch {}
    };
    void load();
    const timer = setInterval(load, 1000);
    return () => {
      ignore = true;
      clearInterval(timer);
    };
  }, [activeWs]);
  const runStatuses = useRef(new Map<string, Run["status"]>());
  useEffect(() => {
    for (const run of finishedRuns(runStatuses.current, runs))
      notifyDone(runNotice(run, workspaces.find(w => w.id === run.wsId)?.name));
  }, [runs]);
  useEffect(() => onNoticeOpen(target => {
    if (target.kind === "run") { setActiveWs(target.wsId); setMode(target.mode); return; }
    const session = sessionsRef.current.find(s => s.id === target.id);
    if (!session) return;
    if (session.wsId) setActiveWs(session.wsId);
    setHiddenSessions(current => current.filter(id => id !== session.id));
    setMode("code");
    setSelected(session.id);
    setTarget("active");
  }), []);
  useEffect(() => saveVoiceSettings(voiceSettings), [voiceSettings]);
  // First launch: walk new users through Node, Git, CLI, project and login.
  useEffect(() => {
    if (setupShown.current || !connected || !clis.length) return;
    setupShown.current = true;
    const hasApi = async () => readyApis(await api<CloudKeyStatus[]>("/api/cloud-keys").catch(() => [])).length > 0;
    let dismissed = false;
    try { dismissed = localStorage.getItem("superai-setup-dismissed") === "1"; } catch {}
    if (!dismissed && setupNeeded(clis, workspaces)) void hasApi().then(has => { if (setupNeeded(clis, workspaces, has)) setDialog("setup"); });
  }, [connected, clis, workspaces]);
  useEffect(() => {
    if (!dialog) return;
    const previous = document.activeElement;
    const panel = document.querySelector<HTMLElement>('[role="dialog"]');
    if (!panel) return;
    const controls = () => Array.from(panel.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]',
    )).filter((element) => element.getClientRects().length > 0);
    (dialog === "session-delete" ? panel.querySelector<HTMLElement>(".dialog-footer .secondary") : controls()[0])?.focus();
    const keepFocus = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = controls();
      const first = items[0];
      const last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first?.focus();
      }
    };
    panel.addEventListener("keydown", keepFocus);
    return () => {
      panel.removeEventListener("keydown", keepFocus);
      if (
        previous instanceof HTMLElement &&
        previous.isConnected &&
        !document.activeElement?.closest("[data-terminal-pane]")
      ) {
        previous.focus();
      }
    };
  }, [dialog]);
  const loadOpenCodeModels = useCallback(async () => {
    try {
      const data = await api<{ models: string[] }>("/api/opencode/models");
      const free = data.models.find((m) => m.startsWith('opencode/') && m.endsWith('-free')) || '';
      setOpenCodeModel((current) => current === 'auto' ? free : current);
      // First run: OpenCode starts on a free model until the user picks another one.
      const defaults = loadDefaults();
      if (free && !defaults.opencode) saveDefaults({ ...defaults, opencode: { model: free, effort: "" } });
    } catch {
      // The app asked by itself, so there is nothing to tell the user yet: opening OpenCode asks again,
      // and the model list in Settings shows its own error.
    }
  }, []);
  useEffect(() => {
    if (clis.some((c) => c.id === "opencode" && c.available))
      void loadOpenCodeModels();
  }, [clis, loadOpenCodeModels]);
  useEffect(() => {
    localStorage.setItem("superai-opencode-model", openCodeModel);
  }, [openCodeModel]);
  const openSession = (type?: string, targetWsId?: string) => {
    if (type) setLaunchType(type);
    const preferredWs = targetWsId !== undefined ? targetWsId : activeWs;
    const wsObj = workspaces.find((w) => w.id === preferredWs);
    setSessionWs(wsObj && !isGeneralChatWorkspace(wsObj) ? wsObj.id : "");
    setCount(1);
    setLaunchPlan(type ? null : []);
    setDialog("session");
  };
  const spawn = () =>
    task(async () => {
      const plan = launchPlan || [{ type: launchType, count }];
      if (plan.some(seat => seat.type === "opencode") && openCodeModel === "auto" && !(launchPlan ? loadDefaults().opencode?.model : sessionSeat.model)) {
        void loadOpenCodeModels();
        throw new Error(tr("กำลังตรวจรุ่น OpenCode กรุณารอ หรือเลือกรุ่นเอง"));
      }
      const totals = new Map<string, number>();
      for (const seat of plan) totals.set(seat.type, (totals.get(seat.type) || 0) + seat.count);
      for (const [type, amount] of totals) {
        const cli = sessionProviders.find(c => c.id === type);
        if (!cli?.available) throw new Error(tr`ไม่พบ CLI ${cli?.name || type} กรุณาติดตั้งก่อน`);
        const capacity = cli.maxSessions - sessions.filter(s => s.agentType === type && ["running", "stopping", "error"].includes(s.status)).length;
        if (amount > capacity) throw new Error(tr`${cli.name} เปิดเพิ่มได้อีก ${Math.max(0, capacity)} ห้อง`);
      }
      const targetWorkspace = (sessionWs ? workspaces.find(w => w.id === sessionWs) : undefined)
        || await post<Workspace>("/api/workspaces/quick-chat");
      setWorkspaces(current => current.some(item => item.id === targetWorkspace.id) ? current : [...current, targetWorkspace]);
      setActiveWs(targetWorkspace.id);
      const remaining = plan.flatMap(seat => Array.from({ length: seat.count }, () => seat.type));
      let opened = 0;
      let lastOpenedId = "";
      const openedIds: string[] = [];
      try {
        for (const type of [...remaining]) {
          const cli = sessionProviders.find(c => c.id === type)!;
            const chosen = !launchPlan && type === launchType ? sessionSeat : seatFor(type, "");
            const supportsModel = HEADLESS.includes(type) || isApiProvider(type);
            const session = await post<Session>("/api/terminals/spawn", {
              agentType: type, wsId: targetWorkspace.id,
              name: [cli.name, supportsModel && chosen.model].filter(Boolean).join(" · "),
              openCodeModel: type === "opencode" && !chosen.model && openCodeModel !== "auto" ? openCodeModel : undefined,
              ...(supportsModel ? { model: chosen.model, effort: chosen.effort, accountId: chosen.accountId } : {}),
              trustFolder: trustFolders,
            });
            if (session.status === "error") throw new Error(tr`เปิด ${cli.name} ไม่สำเร็จ กรุณาตรวจการติดตั้ง CLI`);
            const created = namedSessions([session])[0];
            if (supportsModel && (chosen.model || chosen.effort)) setChatPrefs(created.id, { model: chosen.model, effort: chosen.effort });
            lastOpenedId = created.id; openedIds.push(created.id);
            refreshSeq.current++;
            setSessions(current => current.some(item => item.id === created.id) ? current : [...current, created]);
            setHiddenSessions(current => current.filter(id => id !== created.id));
            newConversationWorkspace.current = null;
            setSelected(created.id);
            setTarget("active");
            setZoomed(false);
            remaining.shift(); opened++;
        }
        setMode("code");
        setDialog(null);
        setLaunchPlan(null);
        // Opening several at once is for seeing them together.
        if (openedIds.length > 1 && !several) showTogether(openedIds, targetWorkspace.id);
      } catch (e) {
        const pending = new Map<string, number>();
        remaining.forEach(type => pending.set(type, (pending.get(type) || 0) + 1));
        setLaunchPlan([...pending].map(([type, amount]) => ({ type, count: amount })));
        throw new Error(tr`เปิดสำเร็จ ${opened} ห้อง · เหลือ ${remaining.length} ห้องที่ยังไม่ได้เปิด ลองใหม่จะเปิดเฉพาะที่เหลือ: ${(e as Error).message}`);
      } finally {
        await refresh().catch(() => {
          setConnected(false);
          setError(tr("อ่านสถานะล่าสุดไม่ได้ กำลังลองเชื่อมต่อใหม่ · ห้องที่เปิดสำเร็จยังทำงานอยู่"));
        });
        if (lastOpenedId) {
          setSelected(lastOpenedId);
          setTarget("active");
        }
      }
      setNotice(tr`เปิดแล้ว ${launchTotal} ห้อง`);
      requestAnimationFrame(() => composer.current?.focus());
    });
  const closeSession = (id: string) =>
    task(async () => {
      const result = await post(`/api/terminals/${id}/kill`);
      if (!result.success)
        throw new Error(tr("ปิดห้องไม่สำเร็จ กรุณาลองใหม่"));
      if (pendingQuick.current?.session.id === id) {
        pendingQuick.current = undefined;
        saveQuickConversationState(starterDraftScopes.current);
      }
      setHiddenSessions((prev) => prev.filter((item) => item !== id));
      await refresh();
    });
  const restartSession = useCallback((id: string) =>
    void task(async () => {
      await post(`/api/terminals/${id}/restart`);
      await refresh();
    }), [task, refresh]);
  const switchView = useCallback((id: string, view: "chat" | "terminal") =>
    void task(async () => {
      await post(`/api/terminals/${id}/view`, { view });
      await refresh();
    }), [task, refresh]);
  useEffect(() => {
    const opened = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      setMode("code"); setDialog(null);
      setHiddenSessions(current => current.filter(item => item !== id));
      newConversationWorkspace.current = null;
      void refresh().then(() => { setSelected(id); setTarget("active"); }, (e) => showError((e as Error).message));
    };
    window.addEventListener("superai:login-session", opened);
    return () => window.removeEventListener("superai:login-session", opened);
  }, [refresh, showError]);
  const retryRun = (previous: Run) => task(async () => {
    if (activeRun || busy) return;
    const created = await post<Run>(`/api/conversations/${previous.wsId}`, {
      mode: previous.mode, prompt: previous.prompt, attachments: previous.attachments || [],
      allowTools: previous.allowTools, main: previous.main, subagents: previous.subagents,
      panel: previous.panel?.map(answer => answer.seat), summarizer: previous.summarizer,
        summaryStyle: previous.summaryStyle, responseStyle: previous.responseStyle,
    });
    // Apply the returned run before releasing shared busy state: all rows and Send stay locked.
    if (activeWsRef.current === previous.wsId) setRuns(current => [...current.filter(run => run.id !== created.id), created]);
  });
  // Quick ask (global shortcut box): its text starts a new chat here, the same way as New + Send.
  // It waits until the app is connected and idle, then goes through the new chat's own draft: the
  // draft setter belongs to one chat, so it must be the one of the screen shown at that moment.
  const [quickAsk, setQuickAsk] = useState("");
  const quickAskText = useRef(""), draftBeforeQuickAsk = useRef("");
  useEffect(() => window.superai?.onQuickAsk?.((text) => {
    if (typeof text === "string" && text.trim()) setQuickAsk(current => [current, text].filter(Boolean).join("\n\n"));
  }), []);
  useEffect(() => {
    if (!quickAsk || !connected || busy) return;
    if (mode !== "code" || target !== "active" || selected) {
      newConversationWorkspace.current = activeWs;
      setMode("code"); setSelected(""); setTarget("active"); setZoomed(false);
      return;
    }
    newConversationWorkspace.current = activeWs; setZoomed(false);
    quickAskText.current = quickAsk; draftBeforeQuickAsk.current = draft;
    setQuickAsk(""); setDraft(quickAsk);
  }, [quickAsk, connected, busy, mode, target, selected, activeWs]);
  useEffect(() => {
    if (!quickAskText.current || draft !== quickAskText.current || mode !== "code" || target !== "active" || selected) return;
    quickAskText.current = "";
    // Text that was already typed for a new chat comes back once the question is sent.
    const typed = draftBeforeQuickAsk.current, scope = draftScope;
    void send().then(() => { if (typed) setDraftFor(scope, current => [current, typed].filter(Boolean).join("\n\n")); });
  }, [draft, mode, target, selected]);
  useEffect(() => {
    const next = queuedRun;
    if (!next || queuedSending.current || activeWs !== next.wsId || runs.some((r) => r.wsId === next.wsId && r.status === "running")) return;
    // `runs` is empty for a moment after a project is opened, so the server's own list decides, and
    // the message leaves the queue only once it was accepted.
    queuedSending.current = true;
    void task(async () => {
      const latest = await api<Run[]>(`/api/conversations/${next.wsId}`);
      if (activeWsRef.current === next.wsId) setRuns(latest);
      if (latest.some((r) => r.status === "running")) return;
      try {
        await post(`/api/conversations/${next.wsId}`, next.body);
      } catch (error) {
        setQueuedRun(current => current === next ? null : current);
        setDraftFor(composerDraftKey(next.wsId, next.mode, "", "active"), current => [current, next.draftText].filter(Boolean).join("\n\n"));
        throw error;
      }
      setQueuedRun(current => current === next ? null : current);
      if (activeWsRef.current === next.wsId) setRuns(await api<Run[]>(`/api/conversations/${next.wsId}`));
    }).finally(() => { queuedSending.current = false; });
  }, [queuedRun, runs, activeWs]);
  /** Enter while a chat is answering queues the message for after that turn; `interruptNow` (Ctrl+Enter) stops the turn and sends at once. */
  // Like Claude: the box grows with what is typed and shrinks back to one line once it is sent or cleared.
  useEffect(() => { if (!draft) setComposerExpanded(false); }, [draft]);
  const send = async (interruptNow = false) => {
    if (sending.current) return;
    sending.current = true;
    try { await task(async () => {
      if (!draft.trim() && !attachments.items.length) return;
      if (mode === "code" && target === "active" && !composerTarget) {
        if (!quickProvider) throw new Error(tr("ยังไม่มี AI พร้อมใช้ เปิดเริ่มต้นใช้งานเพื่อติดตั้งและเชื่อมบัญชีก่อน"));
        // Said before a room is made, so no empty room is left behind.
        if (isApiProvider(quickProvider) && attachments.items.length) throw new Error(tr`${providerIdentity(quickProvider).label} เชื่อมด้วย API จึงยังไม่รองรับไฟล์แนบ เอาไฟล์ออก หรือเลือก AI ตัวอื่น`);
        const ws = workspace || await post<Workspace>("/api/workspaces/quick-chat");
        if (!workspace) {
          starterDraftScopes.current.set(ws.id, draftScope);
          saveQuickConversationState(starterDraftScopes.current, pendingQuick.current);
        }
        newConversationWorkspace.current = ws.id;
        const chosen = seatFor(quickProvider, "");
        let session = pendingQuick.current?.wsId === ws.id && pendingQuick.current.session.agentType === quickProvider && (pendingQuick.current.accountSelection || "") === (quickAccount || "") ? pendingQuick.current.session : undefined;
        if (!session) {
          session = await post<Session>("/api/terminals/spawn", { agentType: quickProvider, accountId: quickAccount, wsId: ws.id,
            name: draft.trim().split('\n')[0].slice(0, 60) || providerIdentity(quickProvider).label, model: chosen.model, effort: chosen.effort,
            view: "chat", trustFolder: false });
          if (session.status === "error") throw new Error(tr`เปิด ${providerIdentity(quickProvider).label} ไม่สำเร็จ ตรวจการติดตั้งแล้วลองอีกครั้ง`);
          pendingQuick.current = { session, wsId: ws.id, accountSelection: quickAccount || "" };
          saveQuickConversationState(starterDraftScopes.current, pendingQuick.current);
          // New conversations start in "auto" like every other chat; the user can change it in the composer.
          setChatPrefs(session.id, { model: chosen.model, effort: chosen.effort, permission: "auto", responseStyle: answerStyle });
        }
        const files: SavedAttachment[] = [];
        for (const item of attachments.items) files.push(await uploadAttachment(`/api/workspaces/${ws.id}/attachments`, item.file));
        await post(`/api/terminals/${session.id}/chat`, { text: draft.trim() || tr("ดูไฟล์แนบนี้"),
          model: chosen.model, effort: chosen.effort, permission: "auto", responseStyle: styleToSend(answerStyle), attachments: files.map(file => file.path),
          handoffFrom: findHandoffSources(draft, sessions, { targetId: session.id, workspaceId: ws.id, picked: handoffPicks.current }) });
        setChatPrefs(session.id, { responseStyle: answerStyle });
        const created = namedSessions([session])[0];
        refreshSeq.current++;
        setWorkspaces(current => current.some(item => item.id === ws.id) ? current : [...current, ws]);
        setSessions(current => current.some(item => item.id === created.id) ? current : [...current, created]);
        setHiddenSessions(current => current.filter(id => id !== created.id));
        newConversationWorkspace.current = null;
        setActiveWs(ws.id); setSelected(created.id); setTarget("active");
        setDraft(""); attachments.clear(); pendingQuick.current = undefined; starterDraftScopes.current.delete(ws.id);
        saveQuickConversationState(starterDraftScopes.current);
        setNotice(tr`เริ่มคุยกับ ${providerIdentity(quickProvider).label} แล้ว`);
        return;
      }
      let queuedCount = 0, interruptedCount = 0, optimisticCleared = false;
      if (!workspace) throw new Error(tr("กรุณาสร้างโปรเจกต์ก่อน"));
      // Save attached images/PDFs into <project>/.superai/attachments first.
      if (mode === "chat" && /^\/skills?\s*$/.test(draft.trim())) { setNotice(tr("เลือก skill จากรายการเหนือช่องพิมพ์ แล้วระบุงานที่ต้องการ")); return; }
      if (mode === "code") {
        const recipients =
          target === "all"
            ? running
            : running.filter(
                (s) => s.id === selected,
              );
        if (!recipients.length)
          throw new Error(
            tr("ไม่มี terminal ที่กำลังทำงาน กรุณาเปิดห้องก่อน"),
          );
        const allChat = recipients.every((recipient) => paneView(recipient) === "chat");
        if (allChat) {
          const text = draft.trim() || tr("ดูไฟล์แนบนี้");
          if (recipients.length === 1 && /^\/(skills?|login)\s*$/.test(text)) {
            sendChatCommand(recipients[0].id, text.startsWith("/login") ? "login" : "skills");
            if (text.startsWith("/login")) setDraft("");
            return;
          }
          if (recipients.length === 1 && text === "/model") throw new Error(tr("เลือก Model จากช่องคำสั่งด้านล่าง ใช้กับข้อความถัดไป"));
          for (const recipient of recipients) {
            const prefs = chatPrefs(recipient.id);
            if (prefs.blocked) throw new Error(`${recipient.name}: ${prefs.note || tr("กรุณาเข้าสู่ระบบก่อนส่งข้อความ")}`);
          }
        }
        const saved: SavedAttachment[] = [];
        for (const item of attachments.items)
          saved.push(await uploadAttachment(`/api/workspaces/${workspace.id}/attachments`, item.file));
        const submittedText = draft;
        const submittedScope = draftScope;
        if (allChat) {
          setDraftFor(submittedScope, "");
          optimisticCleared = true;
        }
        try {
          for (const recipient of recipients) {
            // A pane in chat view takes the message as a chat turn; files go along as paths.
            if (paneView(recipient) === "chat") {
              const text = submittedText.trim() || tr("ดูไฟล์แนบนี้");
              const prefs = chatPrefs(recipient.id);
              // Composer commands for one chat: handled by its controls, not sent to the AI.
              if (recipients.length === 1 && /^\/(skills?|login)\s*$/.test(text)) {
                sendChatCommand(recipient.id, text.startsWith("/login") ? "login" : "skills");
                if (text.startsWith("/login")) setDraftFor(submittedScope, "");
                return;
              }
              if (recipients.length === 1 && text === "/model") throw new Error(tr("เลือก Model จากช่องคำสั่งด้านล่าง ใช้กับข้อความถัดไป"));
              if (prefs.blocked) throw new Error(`${recipient.name}: ${prefs.note || tr("กรุณาเข้าสู่ระบบก่อนส่งข้อความ")}`);
              const hasSkill = /(?:^|\s)\/(?:skill\s+)?([\w.:-]+)/.test(text);
              const skillId = prefs.skillId && hasSkill ? prefs.skillId : "";
              // Enter while the chat is answering waits for it; Ctrl+Enter stops that answer and sends this one.
              const result = await post<{ queued?: boolean; interrupted?: boolean }>(`/api/terminals/${recipient.id}/chat`, {
                text: contextPrompt(recipient.id, text),
                draftText: submittedText,
                model: prefs.model,
                effort: prefs.effort,
                permission: prefs.permission,
                responseStyle: styleToSend(prefs.responseStyle),
                includeProjectContext: prefs.includeProjectContext,
                ...(skillId ? { skillId } : {}),
                attachments: saved.map((file) => file.path),
                handoffFrom: findHandoffSources(submittedText, sessions, { targetId: recipient.id, workspaceId: workspace.id, picked: handoffPicks.current }),
                ...(interruptNow ? { interrupt: true } : {}),
              });
              if (result.queued) queuedCount++;
              if (result.interrupted) interruptedCount++;
              try { saveMessageContexts(recipient.id, []); }
              catch { setNotice(tr("ส่งข้อความแล้ว แต่ล้างบริบทที่บันทึกไว้ไม่ได้ กรุณาเอาบริบทออกก่อนส่งครั้งถัดไป")); }
              if (prefs.skillId) setChatPrefs(recipient.id, { skillId: "" });
              continue;
            }
            // Codex gets project-relative paths: typed ":" and "\" can be lost through ConPTY.
            const relative = attachMode(recipient.agentType) === "clipboard" && recipient.cwd === workspace.rootPath;
            const paths = saved.map((file) => formatPath(relative ? file.relativePath : file.path)).join("").trim();
            const result = await post(`/api/terminals/${recipient.id}/input`, {
              input: [submittedText.trim() || (paths ? tr("ดูไฟล์แนบนี้") : ""), paths].filter(Boolean).join(" ") + "\r",
            });
            if (!result.success)
              throw new Error(
                tr`ส่งไป ${recipient.name} ไม่สำเร็จ กรุณาตรวจห้อง`,
              );
          }
        } catch (err) {
          if (optimisticCleared) setDraftFor(submittedScope, (cur) => cur || submittedText);
          throw err;
        }
        // A chat shows its own message at once; only say something when the send did more than that.
        const sentNotice = queuedCount
          ? tr("ต่อคิวแล้ว · ส่งเองเมื่องานก่อนหน้าเสร็จ")
          : interruptedCount
            ? tr("หยุดคำตอบเดิม แล้วส่งข้อความใหม่ทันที")
            : target === "all"
              ? tr`ส่งให้ ${recipients.length} ห้องในโปรเจกต์นี้แล้ว`
              : recipients.every(r => paneView(r) === "chat") ? "" : tr("ส่งคำสั่งแล้ว");
        if (sentNotice) setNotice(sentNotice);
      } else {
        const saved: SavedAttachment[] = [];
        for (const item of attachments.items)
          saved.push(await uploadAttachment(`/api/workspaces/${workspace.id}/attachments`, item.file));
        const prompt = draft.trim() || tr("ช่วยดูไฟล์แนบนี้");
        const files = saved.map((file) => file.path);
        let body: Record<string, unknown>;
        if (mode === "agent") {
          if (!agentConfig) throw new Error(tr("กรุณาเลือก Main และ Sub-agent ก่อน"));
          body = { mode, prompt, attachments: files, allowTools: agentConfig.allowTools ?? allowTools, main: agentConfig.main, subagents: agentConfig.subagents, responseStyle: styleToSend(answerStyle), tokenSaver: loadTokenSaver(), clarify: agentConfig.clarify };
        } else {
          if (!chatConfig) throw new Error(tr("กรุณาเลือก AI ที่จะถามก่อน"));
          body = { mode, prompt, attachments: files, panel: chatConfig.panel, summarizer: chatConfig.summarizer, summaryStyle: chatConfig.style, responseStyle: styleToSend(answerStyle), tokenSaver: loadTokenSaver(), clarify: chatConfig.clarify };
        }
        if (activeRun && activeRun.wsId === workspace.id) {
          if (queuedRun) throw new Error(tr("มีข้อความรอคิวอยู่แล้ว ยกเลิกข้อความนั้นก่อน หรือรอให้ส่งไป"));
          setQueuedRun({ wsId: workspace.id, mode, prompt, draftText: draft, body });
          setNotice(tr("ต่อคิวแล้ว · ส่งเองเมื่องานก่อนหน้าเสร็จ"));
        } else {
          await post(`/api/conversations/${workspace.id}`, body);
          setRuns(await api<Run[]>(`/api/conversations/${workspace.id}`));
        }
      }
      // What was typed while this was on its way is the next message: only the sent text is cleared.
      if (!optimisticCleared) setDraftFor(draftScope, current => current === draft ? "" : current);
      attachments.clear();
    }); } finally { sending.current = false; }
  };
  useEffect(() => {
    const prepareComposer = (event: Event) => {
      const detail = (event as CustomEvent<{ text: string; mode?: Mode; sessionId?: string; expand?: boolean }>).detail;
      const targetMode: Mode = detail.mode || "code";
      setMode(targetMode);
      if (detail.sessionId) {
        const session = sessions.find((s) => s.id === detail.sessionId);
        if (session?.wsId) setActiveWs(session.wsId);
        setHiddenSessions(current => current.filter(id => id !== detail.sessionId));
        setSelected(detail.sessionId);
        setTarget("active");
        setDraftFor(composerDraftKey(session?.wsId || activeWs, targetMode, detail.sessionId, "active"), detail.text);
      } else {
        setDraft(detail.text);
        if (activeWs) {
          setDraftFor(composerDraftKey(activeWs, targetMode, selected || "all", target), detail.text);
        }
      }
      setComposerExpanded(detail.expand !== false);
      requestAnimationFrame(() => composer.current?.focus());
    };
    const prepare = (event: Event) => {
      const detail = (event as CustomEvent<{text: string; sessionId?: string; expand?: boolean; append?: boolean}>).detail;
      if (detail.sessionId) {
        const session = sessions.find(s => s.id === detail.sessionId);
        if (session?.wsId) setActiveWs(session.wsId);
        setHiddenSessions(current => current.filter(id => id !== detail.sessionId));
        setMode("code"); setSelected(detail.sessionId); setTarget("active");
        setDraftFor(composerDraftKey(session?.wsId || activeWs, "code", detail.sessionId, "active"), current => detail.append ? [current, detail.text].filter(Boolean).join('\n\n') : detail.text);
      } else {
        setDraft(current => detail.append ? [current, detail.text].filter(Boolean).join('\n\n') : detail.text);
      }
      setComposerExpanded(detail.expand !== false);
      requestAnimationFrame(() => composer.current?.focus());
    };
    const changes = (event: Event) => {
      const id = (event as CustomEvent<{sessionId?: string}>).detail?.sessionId;
      const session = sessions.find(s => s.id === id);
      if (session?.wsId) setActiveWs(session.wsId);
      setDialog("changes");
    };
    const setup = () => setDialog("setup");
    const forkCreated = (event: Event) => {
      const { session, sourceId, side } = (event as CustomEvent<{ session: Session; sourceId: string; side: boolean }>).detail;
      const sourcePrefs = chatPrefs(sourceId);
      setChatPrefs(session.id, { model: sourcePrefs.model, effort: sourcePrefs.effort, permission: sourcePrefs.permission, responseStyle: sourcePrefs.responseStyle });
      const created = namedSessions([session])[0];
      refreshSeq.current++;
      setSessions(current => current.some(item => item.id === created.id) ? current : [...current, created]);
      if (created.wsId) setActiveWs(created.wsId);
      if (side) showTogether([sourceId, created.id], created.wsId);
      else { setHiddenSessions(current => current.filter(id => id !== created.id)); setZoomed(false); setLayout('tabs'); }
      newConversationWorkspace.current = null;
      setSelected(created.id); setTarget('active'); setMode('code');
      setNotice(side ? tr("เปิด Side chat แล้ว · บริบทพร้อมสำหรับข้อความถัดไป") : tr("สร้างห้องแยกพร้อมประวัติแล้ว · ห้องเดิมยังอยู่"));
      requestAnimationFrame(() => composer.current?.focus());
    };
    const openLink = (event: Event) => {
      try {
        const href = (event as CustomEvent<{ href: string }>).detail.href;
        const target = parsePreviewTarget(href);
        setPreviewRequest({ id: crypto.randomUUID(), workspaceId: activeWs || undefined, target });
        setDockView('browser'); setPreview(true);
      } catch (error) { showError((error as Error).message); }
    };
    const openArtifactEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ title: string; language: string; content: string }>).detail;
      setPreviewRequest({
        id: crypto.randomUUID(),
        workspaceId: activeWs || undefined,
        target: { kind: 'artifact', title: detail.title, language: detail.language, content: detail.content },
      });
      setDockView('browser'); setPreview(true);
    };
    const reload = () => { if (activeWs) void api<Run[]>(`/api/conversations/${activeWs}`).then(setRuns, error => showError(error.message)); };
    // The AI's browser tools act on the side browser: open it so the user watches.
    const stopReveal = window.superai?.onBrowserReveal?.(() => { setDockView('browser'); setPreview(true); });
    window.addEventListener("superai:prepare-composer", prepareComposer);
    window.addEventListener("superai:prepare-message", prepare);
    window.addEventListener("superai:show-changes", changes);
    window.addEventListener("superai:open-setup", setup);
    window.addEventListener('superai:fork-created', forkCreated);
    window.addEventListener('superai:open-preview-link', openLink);
    window.addEventListener('superai:open-artifact', openArtifactEvent);
    window.addEventListener("superai:refresh-runs", reload);
    return () => {
      stopReveal?.();
      window.removeEventListener("superai:prepare-composer", prepareComposer);
      window.removeEventListener("superai:prepare-message", prepare);
      window.removeEventListener("superai:show-changes", changes);
      window.removeEventListener("superai:open-setup", setup);
      window.removeEventListener('superai:fork-created', forkCreated);
      window.removeEventListener('superai:open-preview-link', openLink);
      window.removeEventListener('superai:open-artifact', openArtifactEvent);
      window.removeEventListener("superai:refresh-runs", reload);
    };
  }, [sessions, activeWs, gridLayout, showError, setDraft, setDraftFor]);
  useEffect(() => {
    const handlePaletteKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    const handleGlobalPaste = (e: ClipboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'textarea' || tag === 'input') return;
      const files = pastedFiles(e.clipboardData);
      if (!files.length) return;
      e.preventDefault();
      attachToComposer(files);
      composer.current?.focus();
      setNotice(tr`แนบรูปภาพจากคลิปบอร์ดแล้ว (${files.length} ไฟล์)`);
    };
    window.addEventListener('keydown', handlePaletteKey);
    window.addEventListener('paste', handleGlobalPaste);
    return () => {
      window.removeEventListener('keydown', handlePaletteKey);
      window.removeEventListener('paste', handleGlobalPaste);
    };
  }, [attachToComposer]);
  useEffect(() => { if (historyRun && runs.some(run => run.id === historyRun)) { document.getElementById('run-' + historyRun)?.scrollIntoView({ block: 'start' }); setHistoryRun(''); } }, [historyRun, runs]);
  const openHistoryEntry = (entry: HistoryEntry) => {
    setActiveWs(entry.wsId); setMode(entry.mode); setDialog(null);
    if (entry.sessionId) { setHiddenSessions(current => current.filter(id => id !== entry.sessionId)); setSelected(entry.sessionId); setTarget("active"); try { localStorage.setItem('superai-jump:' + entry.sessionId, entry.id); window.dispatchEvent(new CustomEvent('superai:jump-message', {detail:entry.sessionId})); } catch {} }
    else setHistoryRun(entry.id);
  };
  const dropTarget = useWindowDrop(attachToComposer, connected && !dialog);
  const interrupt = () =>
    task(async () => {
      if (mode !== "code" && activeRun) {
        await post(`/api/runs/${activeRun.id}/cancel`);
        setNotice(tr("ส่งคำขอยกเลิกงานแล้ว"));
      } else {
        const recipients =
          target === "all"
            ? running
            : running.filter(
                (s) => s.id === selected,
              );
        if (!recipients.length) throw new Error(tr("ไม่มีห้องที่กำลังทำงาน"));
        for (const s of recipients) {
          if (paneView(s) === "chat") {
            await post(`/api/terminals/${s.id}/chat/cancel`);
            continue;
          }
          const r = await post(`/api/terminals/${s.id}/input`, {
            input: "\u0003",
          });
          if (!r.success) throw new Error(tr("ส่งคำสั่งหยุดไม่สำเร็จ"));
        }
        setNotice(tr("ส่ง Ctrl+C ให้ห้องที่เลือกแล้ว"));
      }
    });
  const folder = () =>
    task(async () => {
      const value = await window.superai?.pickFolder();
      if (value) {
        setProjectPath(value);
        if (!projectName)
          setProjectName(
            value.split(/[\\/]/).filter(Boolean).at(-1) || tr("โปรเจกต์"),
          );
      }
    });
  const saveProject = () =>
    task(async () => {
      if (!projectName.trim() || !projectPath.trim())
        throw new Error(tr("กรุณาระบุชื่อและโฟลเดอร์โปรเจกต์"));
      const result = await api<Workspace>(
        editing ? `/api/workspaces/${editing}` : "/api/workspaces",
        {
          method: editing ? "PATCH" : "POST",
          body: JSON.stringify({
            name: projectName.trim(),
            rootPath: projectPath.trim(),
            instructions: projectInstructions.trim(),
          }),
        },
      );
      await refresh();
      setActiveWs(result.id);
      setDialog(returnToSetup ? "setup" : null);
      setReturnToSetup(false);
      setNotice(editing ? tr("แก้ไขโปรเจกต์แล้ว") : tr("เพิ่มโปรเจกต์แล้ว"));
    });
  const openProject = (ws?: Workspace) => {
    setEditing(ws?.id || "");
    setProjectName(ws?.name || "");
    setProjectPath(ws?.rootPath || "");
    setProjectInstructions(ws?.instructions || "");
    setMenu("");
    setDialog("project");
  };
  const openSettings = () => {
    setDialog("settings");
    void loadModels();
    void checkClis().catch((e) => setError(e.message));
  };
  const closeSetup = (tour = true) => {
    try { localStorage.setItem("superai-setup-dismissed", "1"); } catch {}
    setDialog(null);
    // New users get the tour once, right after the first-run setup guide (the tour stays hidden
    // while any dialog is open, so it cannot start earlier). Not over a chat they have just started.
    if (!tour) return;
    try {
      if (!localStorage.getItem("superai-tour-dismissed") && !localStorage.getItem("superai-tutorial-dismissed")) setInteractiveTourOpen(true);
    } catch {}
  };
  const closeDialog = () => {
    if (dialog === "project" && returnToSetup) { setReturnToSetup(false); setDialog("setup"); }
    else if (dialog === "setup") closeSetup();
    else setDialog(null);
  };
  const startNewChat = () => {
    newConversationWorkspace.current = activeWs;
    setMode("code");
    setSelected("");
    setTarget("active");
    setZoomed(false);
    requestAnimationFrame(() => composer.current?.focus());
  };
  /** From the first-run guide. No folder chosen: a general chat in the app's own folder. */
  const startFromSetup = async (type: string, folder: string) => {
    const ws = folder ? workspaces.find(w => w.id === folder) : await post<Workspace>("/api/workspaces/quick-chat");
    if (ws && !workspaces.some(w => w.id === ws.id)) setWorkspaces(current => current.some(w => w.id === ws.id) ? current : [...current, ws]);
    const wsId = ws?.id || "";
    const cli = clis.find(c => c.id === type && c.available);
    if (!ws || !cli) throw new Error(tr("ยังไม่พบโฟลเดอร์หรือผู้ช่วยที่เลือก กลับไปตรวจความพร้อมอีกครั้ง"));
    let session = sessions.find(s => s.wsId === wsId && s.agentType === type && s.status === "running");
    if (!session) {
      const chosen = seatFor(type, "");
      session = await post<Session>("/api/terminals/spawn", { agentType: type, wsId, name: cli.name,
        ...(HEADLESS.includes(type) ? { model: chosen.model, effort: chosen.effort } : {}), trustFolder: trustFolders });
      if (session.status === "error") throw new Error(tr`เปิด ${cli.name} ไม่สำเร็จ ตรวจการติดตั้งและบัญชีแล้วลองอีกครั้ง`);
      const created = namedSessions([session])[0];
      refreshSeq.current++;
      setSessions(current => current.some(s => s.id === created.id) ? current : [...current, created]);
      session = created;
    }
    setHiddenSessions(current => current.filter(id => id !== session.id));
    newConversationWorkspace.current = null;
    setActiveWs(wsId); setSelected(session.id); setTarget("active"); setMode("code");
    confirmDefaults(); closeSetup(false);
    await refresh().catch(() => showError(tr("เปิดห้องคุยแล้ว แต่ยังอ่านสถานะล่าสุดไม่ได้ กรุณาตรวจการเชื่อมต่อ")));
    setSelected(session.id); setTarget("active");
    requestAnimationFrame(() => composer.current?.focus());
  };

  return (
    <div className={`app-shell ${window.superai?.platform === "darwin" ? "platform-mac" : ""}`}>
      <ComposerDropOverlay active={dropTarget === "composer"} />
      <header className="titlebar app-drag">
        {/* Left: Sidebar toggle, Brand logo & Workspace breadcrumb */}
        <div className="titlebar-left">
          <button
            type="button"
            className="icon-button titlebar-btn titlebar-sidebar-toggle"
            title={sidebar ? t("titlebar.sidebar_hide", "ซ่อนแถบข้าง") : t("titlebar.sidebar_show", "แสดงแถบข้าง")}
            onClick={() => setSidebar((s) => !s)}
            aria-label={t("titlebar.sidebar_toggle", "สลับแถบข้าง")}
          >
            {sidebar ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
          </button>

          <div className="brand" title="SuperAi & RAKKYXD">
            <img className="brand-logo" src="/brand/mark.png" alt="" draggable={false} />
            <img className="brand-wordmark" src="/brand/wordmark.png" alt="SuperAi" draggable={false} />
          </div>

          <div className="titlebar-breadcrumb" title={workspace?.rootPath || ""}>
            <span className="breadcrumb-divider">/</span>
            <Folder size={13} className="breadcrumb-icon" />
            <span className="breadcrumb-name">{workspace?.name || t("sidebar.start_here", "เริ่มต้นใช้งาน")}</span>
            {mode === "code" && selectedSession && (
              <>
                <ChevronRight size={11} className="breadcrumb-chevron" />
                <span className="breadcrumb-session">{selectedSession.name}</span>
              </>
            )}
            {!connected && <span className="breadcrumb-offline" role="status">{t("titlebar.reconnecting", "กำลังเชื่อมต่อใหม่")}</span>}
          </div>
        </div>

        {/* Center: Sleek Compact Mode Switcher (Claude style) */}
        <nav className="workspace-mode-tabs titlebar-mode-tabs" data-tour="mode-tabs" aria-label={tr("โหมดทำงาน")}>
          {(["code", "chat", "agent"] as Mode[]).map((m) => (
            <button
              key={m}
              type="button"
              className={`workspace-mode-tab ${mode === m ? "active" : ""}`}
              aria-label={modeLabels[m]}
              aria-pressed={mode === m}
              title={
                m === "agent"
                  ? t("mode.agent_desc", "ทีม Agent: ให้ AI แบ่งงานและลงมือทำ")
                  : m === "chat"
                  ? t("mode.chat_desc", "ถามหลาย AI: ถามคำถามเดียวเทียบคำตอบ")
                  : t("mode.code_desc", "Terminal: ผู้ช่วย AI และเขียนโค้ดลงเครื่อง")
              }
              onClick={() => {
                setMode(m);
                if (m === "agent") setPreview(false);
              }}
            >
              {m === "agent" ? <Users size={14} /> : m === "chat" ? <Columns3 size={14} /> : <MessageSquare size={14} />}
              <span>{m === "agent" ? t("mode.agent", "ทีม Agent") : m === "chat" ? t("mode.chat", "ถามหลาย AI") : t("mode.code", "แชต")}</span>
            </button>
          ))}
        </nav>

        {/* Right: Actions before Windows window controls */}
        <div className="titlebar-right">
          <div className="toolbar-actions titlebar-actions" data-tour="toolbar-actions">
            <button
              type="button"
              className="toolbar-button titlebar-btn lang-switch-btn"
              aria-label={t("titlebar.lang_switch", "เปลี่ยนภาษา (Switch Language)")}
              title={t("titlebar.lang_switch", "เปลี่ยนภาษา (Switch Language)")}
              onClick={() => cycleLocale()}
            >
              <Languages size={13} />
              <b className="lang-code-badge">{locale.toUpperCase()}</b>
            </button>
            <UsageButton open={usageOpen} onOpenChange={setUsageOpen} />
            <button
              className={`toolbar-button titlebar-btn ${preview && dockView === "files" ? "selected" : ""}`}
              aria-label={t("nav.files", "ไฟล์")}
              title={t("nav.files_desc", "เปิดไฟล์และแก้ไขด่วน")}
              onClick={() => {
                setDockView("files");
                setPreview(dockView === "files" ? !preview : true);
              }}
            >
              <Folder size={13} />
              <span className="btn-label">{t("nav.files", "ไฟล์")}</span>
            </button>
            <button
              aria-label={t("nav.preview", "Preview")}
              title={t("nav.preview_desc", "เปิด Preview หน้าเว็บ")}
              className={`toolbar-button titlebar-btn ${preview && dockView === "browser" ? "selected" : ""}`}
              onClick={() => {
                setDockView("browser");
                setPreview(dockView === "browser" ? !preview : true);
              }}
            >
              <Globe size={13} />
              <span className="btn-label">{t("nav.preview", "Preview")}</span>
            </button>
            <button
              className="toolbar-button titlebar-btn"
              aria-label={t("nav.terminal", "เปิดหลายห้อง")}
              title={t("nav.terminal_desc", "เปิดหลายห้องพร้อมกัน หรือเปิด Terminal")}
              onClick={() => openSession()}
            >
              <Terminal size={13} />
              <span className="btn-label">{t("nav.terminal", "เปิดหลายห้อง")}</span>
            </button>
            {/* The side bar has this button at its top; it is only needed here while that bar is hidden. */}
            {!sidebar && <button
              className="toolbar-button titlebar-btn titlebar-new"
              aria-label={t("sidebar.new_session", "แชตใหม่")}
              title={t("nav.new_desc", "เริ่มแชตใหม่")}
              disabled={busy}
              onClick={startNewChat}
            >
              <Plus size={13} />
              <span className="btn-label">{t("sidebar.new_session", "แชตใหม่")}</span>
            </button>}
          </div>
        </div>
      </header>
      <div className="workspace-shell">
        {sidebar && (
          <aside className="project-sidebar">
            <div className="sidebar-top">
              <div className="sidebar-primary-row">
                <button
                  type="button"
                  className="sidebar-new-session-btn primary"
                  disabled={busy}
                  onClick={startNewChat}
                >
                  <Plus size={16} /> {t("sidebar.new_session", "แชตใหม่")}
                </button>
                <button
                  type="button"
                  className="icon-button new-project"
                  aria-label={t("sidebar.add_project", "เพิ่มโปรเจกต์")}
                  title={t("sidebar.add_project", "เพิ่มโปรเจกต์")}
                  onClick={() => openProject()}
                >
                  <FolderPlus size={15} />
                </button>
                <button
                  type="button"
                  className="icon-button sidebar-collapse-btn"
                  title={t("sidebar.hide", "ซ่อนแถบโปรเจกต์")}
                  onClick={() => setSidebar(false)}
                >
                  <PanelLeftClose size={15} />
                </button>
              </div>
              <div className="sidebar-search-row">
                <label className="project-search">
                  <Search size={13} />
                  <input
                    placeholder={t("sidebar.search_projects", "ค้นหาโปรเจกต์")}
                    aria-label={t("sidebar.search_projects", "ค้นหาโปรเจกต์")}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="icon-button favorite-filter"
                  aria-label={t("sidebar.favorites", "โปรเจกต์โปรด")}
                  title={t("sidebar.favorites", "โปรเจกต์โปรด")}
                  aria-pressed={favoritesOnly}
                  onClick={() => setFavoritesOnly((value) => !value)}
                >
                  <Star size={13} />
                </button>
              </div>
            </div>
            <div className="sidebar-heading">
              <span>{t("sidebar.heading", "พื้นที่ทำงาน")}</span>
            </div>
            <div className="project-list">
              {favoritesOnly && !workspaces.some(item => item.favorite) && <p className="muted" style={{ padding: '8px 14px', fontSize: 12 }}>{t("sidebar.no_favorites", "ยังไม่มีโปรเจกต์โปรด เพิ่มได้จากเมนู … ของโปรเจกต์")}</p>}
              {workspaces
                .filter((w) =>
                  w.name.toLowerCase().includes(search.toLowerCase()) && (!favoritesOnly || w.favorite === true),
                )
                .sort((a, b) => Number(isGeneralChatWorkspace(b)) - Number(isGeneralChatWorkspace(a)) || Number(b.favorite === true) - Number(a.favorite === true))
                .map((ws) => {
                  const entries = sessions.filter((s) => s.wsId === ws.id);
                  const isGeneral = isGeneralChatWorkspace(ws);
                  const isExpanded = openProjectIds.includes(ws.id);
                  return (
                    <div className="project-group" key={ws.id}>
                      <div
                        className={`project-row ${activeWs === ws.id ? "active" : ""}`}
                      >
                        <button
                          className="project-select"
                          aria-expanded={isExpanded}
                          onClick={() => {
                            if (activeWs === ws.id) {
                              setOpenProjectIds(ids => ids.includes(ws.id) ? ids.filter(id => id !== ws.id) : [...ids, ws.id]);
                            } else {
                              setActiveWs(ws.id);
                            }
                            setMenu("");
                          }}
                          title={isGeneral ? ws.name : ws.rootPath}
                        >
                          {isExpanded ? (
                            <ChevronDown size={13} />
                          ) : (
                            <ChevronRight size={13} />
                          )}
                          {isGeneral ? <MessageSquare size={15} /> : <Folder size={15} />}
                          <span>{ws.name}</span>
                          {ws.favorite && <Star size={12} className="project-favorite-mark" aria-label={tr("โปรเจกต์โปรด")} />}
                          {!isExpanded && <RoomDot state={entries.some(s => s.activity === "waiting") ? "waiting" : entries.some(s => s.activity === "working") ? "working" : entries.some(s => finished.has(s.id)) ? "done" : ""} />}
                          {!isExpanded && entries.length > 0 && <small title={tr`${entries.length} ห้อง`}>{entries.length}</small>}
                        </button>
                        <button
                          className="icon-button project-more"
                          title={tr`จัดการโปรเจกต์ ${ws.name}`}
                          onClick={() => setMenu(menu === ws.id ? "" : ws.id)}
                        >
                          <MoreHorizontal size={15} />
                        </button>
                      </div>
                      {menu === ws.id && (
                        <div className="project-menu">
                          <button onClick={() => void task(async () => {
                            const updated = await api<Workspace>(`/api/workspaces/${ws.id}`, { method: 'PATCH', body: JSON.stringify({ favorite: !ws.favorite }) });
                            setWorkspaces(current => current.map(item => item.id === ws.id ? updated : item)); setMenu('');
                          })}><Star size={13} />{ws.favorite ? tr("เอาออกจากโปรเจกต์โปรด") : tr("เพิ่มในโปรเจกต์โปรด")}</button>
                          {entries.length > 1 && <button onClick={() => {
                            setHiddenSessions(current => current.filter(id => !entries.some(s => s.id === id)));
                            setActiveWs(ws.id); setSelected(entries.some(s => s.id === selected) ? selected : entries[0].id); setMode("code"); setZoomed(false); setLayout(gridLayout); setMenu("");
                          }}><Columns2 size={13} /> {tr("ดูทุกห้องพร้อมกัน")}</button>}
                          <button onClick={() => openProject(ws)}>
                            <Pencil size={13} /> {tr("แก้ไขชื่อ / คำสั่งประจำโปรเจกต์")}
                          </button>
                          <button
                            className="danger-text"
                            onClick={() => {
                              setEditing(ws.id);
                              setDialog("delete");
                              setMenu("");
                            }}
                          >
                            <Trash2 size={13} /> {tr("ลบจากรายการ")}
                          </button>
                        </div>
                      )}
                      {isExpanded && (
                        <div className="project-sessions">
                          {entries.map((s) => {
                            const providerLabel = providerIdentity(s.agentType).label;
                            const duplicateProvider = s.name.toLowerCase().startsWith(providerLabel.toLowerCase()) && paneView(s) !== "terminal";
                            return (
                              <div key={s.id} className={`sidebar-session-row ${onScreen(s.id) ? "on-screen" : ""} ${roomMenu?.id === s.id ? "menu-open" : ""}`}
                                draggable={renaming?.id !== s.id}
                                onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("application/x-superai-room", s.id); setTimeout(() => setDragRoom(s.id)); }}
                                onDragEnd={() => setDragRoom("")}
                                onContextMenu={(e) => { e.preventDefault(); setRoomMenu({ id: s.id, x: e.clientX, y: e.clientY, list: true }); }}
                              >
                                {renaming?.id === s.id ? (
                                  <form className="sidebar-session-rename" onSubmit={(e) => { e.preventDefault(); const { id, name } = renaming; if (name.trim()) void renameRoom(id, name.trim()).then(() => setRenaming(null), (problem) => showError((problem as Error).message)); }}>
                                    <input autoFocus aria-label={tr("ชื่อห้องใหม่")} maxLength={60} value={renaming.name} onFocus={(e) => e.target.select()}
                                      onChange={(e) => setRenaming({ id: s.id, name: e.target.value })} onKeyDown={(e) => { if (e.key === "Escape") setRenaming(null); }} />
                                    <button type="submit" className="icon-button" disabled={!renaming.name.trim()} title={tr("บันทึกชื่อ")} aria-label={tr("บันทึกชื่อ")}><Check size={14} /></button>
                                  </form>
                                ) : (<>
                                <button
                                  className={`sidebar-session ${s.id === selected && mode === "code" && !hiddenSessions.includes(s.id) ? "active" : ""}`}
                                  title={s.name}
                                  onClick={() => unhideSession(s.id)}
                                >
                                  <ProviderBadge provider={s.agentType} compact />
                                  <span className="sidebar-session-copy"><span>{s.name}</span><small className={duplicateProvider ? "sr-only" : ""}>{providerLabel}{paneView(s) === "terminal" ? ' · Terminal' : ''}</small></span>
                                  <RoomDot state={roomState(s, finished.has(s.id))} />
                                </button>
                                <button
                                  className="sidebar-session-more"
                                  aria-haspopup="menu"
                                  title={tr`ตัวเลือกของ ${s.name}`}
                                  aria-label={tr`ตัวเลือกของ ${s.name}`}
                                  onClick={(e) => { const box = e.currentTarget.getBoundingClientRect(); setRoomMenu({ id: s.id, x: box.left, y: box.bottom + 4, list: true }); }}
                                >
                                  <MoreHorizontal size={14} />
                                </button>
                                </>)}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              {!workspaces.length && (
                <p className="sidebar-empty">
                  {t("sidebar.empty_sessions", "บทสนทนาแรกจะปรากฏที่นี่ · เริ่มพิมพ์ได้เลย")}
                </p>
              )}
            </div>
            <div className="sidebar-bottom">
              <button className="sidebar-connect" onClick={() => setDialog("setup")} title={t("sidebar.getting_started_sub", "ตรวจความพร้อมและตั้งค่าเริ่มต้น")}>
                <Plug size={14} />
                <span>
                  {t("sidebar.getting_started", "เริ่มต้นใช้งาน")}<small>{t("sidebar.getting_started_sub", "ตรวจ Node, Git, CLI และบัญชี")}</small>
                </span>
              </button>
              <button onClick={() => setDialog("history")} title={t("sidebar.search_history", "ค้นหาประวัติ")}>
                <Search size={14} />
                <span>{t("sidebar.search_history", "ค้นหาประวัติ")}</span>
              </button>
              <button onClick={() => setDialog("skills")} disabled={!workspace} title={t("sidebar.skills_sub", "ให้ AI เสนอ skill ที่จำเป็นต่อโปรเจกต์นี้")}>
                <Puzzle size={14} />
                <span>{t("sidebar.skills", "Skills")}<small>{t("sidebar.skills_sub", "AI เสนอ คุณกดติดตั้ง")}</small></span>
              </button>
              <button
                data-tour="sidebar-mcp"
                onClick={() => {
                  setSettingsTab("mcp");
                  openSettings();
                }}
                title={t("sidebar.mcp_sub", "จัดการ MCP Servers และเครื่องมือภายนอกของ AI แต่ละ Provider")}
              >
                <Server size={14} />
                <span>{t("sidebar.mcp", "MCP Servers")}<small>{t("sidebar.mcp_sub", "เชื่อมเครื่องมือ AI แต่ละค่าย")}</small></span>
              </button>
              <button onClick={openSettings} title={t("sidebar.settings", "การตั้งค่า")}>
                <Settings size={14} />
                <span>{t("sidebar.settings", "การตั้งค่า")}</span>
              </button>
              {update && (
                <button onClick={() => setDialog("update")} className={update.status === "available" || update.status === "ready" ? "update-ready" : ""}
                  title={update.storeManaged ? tr("ตรวจเวอร์ชันใหม่ แล้วอัปเดตผ่าน Microsoft Store") : tr("ตรวจและติดตั้งเวอร์ชันใหม่จาก GitHub Releases")}>
                  {update.status === "checking" ? (
                    <LoaderCircle size={14} className="spin" />
                  ) : update.status === "latest" ? (
                    <Check size={14} />
                  ) : (
                    <Download size={14} />
                  )}
                  <span>
                    {update.status === "available"
                      ? tr`อัปเดตเป็น v${update.latestVersion}`
                      : update.status === "ready"
                      ? tr("พร้อมติดตั้งอัปเดต")
                      : update.status === "checking"
                      ? tr("กำลังตรวจอัปเดต…")
                      : update.status === "latest"
                      ? tr("เวอร์ชันล่าสุดแล้ว")
                      : tr("อัปเดตโปรแกรม")}
                    <small>{update.status === "downloading" ? tr`กำลังดาวน์โหลด ${update.progress || 0}%` : tr`เวอร์ชัน ${update.currentVersion}`}</small>
                  </span>
                  {(update.status === "available" || update.status === "ready") && <span className="update-dot" aria-label={tr("มีอัปเดตใหม่")} />}
                </button>
              )}
            </div>
          </aside>
        )}
        <div className="main-column">
          <div className="canvas-row">
            <main className={`work-canvas ${mode === "code" ? "code-mode" : mode === "agent" ? "agent-mode" : ""}`}>
          {!error && !notice && storageWarnings.length > 0 && (
            <div className="message-banner error" role="alert">
              <AlertCircle size={15} />
              <span>{storageWarnings.join(" ")}</span>
              <button className="icon-button" title={tr("ปิดข้อความแจ้งเตือน")} onClick={() => setStorageWarnings([])}><X size={14} /></button>
            </div>
          )}
          {(error || notice) && (
            <div
              className={`message-banner ${error ? "error" : ""}`}
              role={error ? "alert" : "status"}
            >
              {error ? <AlertCircle size={15} /> : <Check size={15} />}
              <span>{error || notice}{error && (() => {
                const { hint, account } = toastRecovery(error);
                return (hint || account) && <small className="banner-guidance">{hint}{account && <button onClick={() => setDialog("setup")}>{tr("ตรวจบัญชี")}</button>}</small>;
              })()}</span>
              <button
                className="icon-button"
                title={tr("ปิดข้อความแจ้งเตือน")}
                onClick={() => {
                  setError("");
                  setNotice("");
                }}
              >
                <X size={14} />
              </button>
            </div>
          )}
              {mode !== "code" && <div className="canvas-heading">
                <div>
                  <span className="section-icon">{mode === "agent" ? <Layers size={16} /> : <MessageSquare size={16} />}</span>
                  <h1>{mode === "agent" ? t("mode.agent", "ทีม Agent") : t("mode.chat", "ถามหลาย AI")}</h1>
                  {conversation.length > 0 && <span className="count-badge">{conversation.length} {t(conversation.length === 1 ? "canvas.tasks_unit_one" : "canvas.tasks_unit", "งาน")}</span>}
                </div>
                <div className="inline">
                      {mode === "agent" ? (
                        <AgentConfigEditor key={`agent-${activeWs}`} workspaceId={activeWs} clis={clis} ollamaModels={models} disabled={!!activeRun || busy} onChange={setAgentConfig} onFixTools={() => openSession()} />
                      ) : (
                        <ChatConfigEditor key={`chat-${activeWs}`} workspaceId={activeWs} clis={clis} ollamaModels={models} disabled={!!activeRun || busy} onChange={setChatConfig} />
                      )}
                      <button className="text-button" onClick={() => setDialog("skills")} disabled={!workspace} title={tr("ให้ AI เลือก skill ที่จำเป็นต่อโปรเจกต์")}>
                        <Puzzle size={13} /> Skills
                      </button>
                      {workspace && <ConversationExport title={`${workspace.name}-${mode}`} workspaceId={workspace.id} mode={mode === 'agent' ? 'agent' : 'chat'} />}
                      <button
                        className="icon-button"
                        title={tr("ล้างประวัติ Agent และ Chat ของโปรเจกต์")}
                        disabled={!!activeRun || !runs.length}
                        onClick={() => setDialog("clear")}
                      >
                        <Trash2 size={15} />
                      </button>
                </div>
              </div>}
              <div
                className={`code-workspace ${mode !== "code" ? "not-visible" : ""}`}
              >
                {workspaceSessions.length > 0 && selectedSession ? (
                  <SessionCanvas sessions={workspaceSessions} hiddenIds={hiddenSessions} workspaceId={activeWs} selected={selected} layout={layout} zoomed={zoomed} active={mode === "code"}
                    finished={finished} incoming={dragRoom} rename={renameRoom}
                    select={setSelected} zoom={id => { setSelected(id); setZoomed(true); }} hide={hideSession}
                    beside={(id, side) => { setDragRoom(""); openBeside(id, side); }} menu={(id, at, extra) => setRoomMenu({ id, ...at, extra })}
                    showOne={showOne} showSeveral={showSeveral} arrange={next => { setZoomed(false); setLayout(next); }}
                    close={closeSession} restart={restartSession} newChat={startNewChat} switchView={switchView}
                    refresh={() => void refresh().catch(() => {})} onError={showError} />
                ) : (
                  <WorkspaceWelcome clis={clis} apis={connectedApis} openSession={openSession} onMode={setMode} onConnect={() => setDialog("setup")} provider={quickProvider} onProvider={chooseQuickProvider} disabled={busy} />
                )}
              </div>
              {mode !== "code" && (
                <ImageEndpointContext.Provider value={`/api/workspaces/${encodeURIComponent(activeWs)}/preview-file`}><div className="conversation-scroll">
                  
                  {!conversation.length ? (
                    <div className="conversation-empty compact">
                      <div className="empty-command">
                        {mode === "agent" ? <Users size={26} /> : <MessageSquare size={26} />}
                      </div>
                      <h2>{mode === "agent" ? t("canvas.agent_empty_title", "บอกเป้าหมาย แล้วให้ทีมแบ่งงานกันทำ") : t("canvas.chat_empty_title", "พิมพ์คำถามครั้งเดียว ได้ความเห็นจากทุก AI")}</h2>
                      <p>
                        {mode === "agent"
                          ? t("canvas.agent_empty_desc", "พิมพ์เป้าหมายและเกณฑ์ตรวจรับด้านล่าง Main จะแจกงานให้ Sub-agent และคุณจะเห็นว่าแต่ละตัวกำลังทำอะไร")
                          : t("canvas.chat_empty_desc", "แต่ละ AI ตอบแยกกัน แล้วผู้สรุปจะรวมผลพร้อมบอกว่าใครแนะนำอะไร")}
                      </p>
                    </div>
                  ) : (
                    conversation.map((run) => (
                      <article className="conversation-run" id={`run-${run.id}`} key={run.id}>
                        <div className={`user-message ${run.mode === "agent" ? "mission-brief" : ""}`}>
                          <span className="message-author">
                            {tr("คุณ")}{" "}
                            <time>
                              {new Date(run.createdAt).toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" })}
                            </time>
                          </span>
                          <p>{renderTextWithLinks(run.prompt)}</p>
                          <MessageAttachments paths={run.attachments} endpoint={`/api/workspaces/${encodeURIComponent(run.wsId)}/preview-file`} />
                        </div>
                        {run.clarify && <ClarifyCard run={run} onError={showError} />}
                        {run.mode === "chat" && run.panel ? <ChatRunView run={run} /> : run.main ? <AgentRunView run={run} onFixTools={() => setDialog("setup")} /> : null}
                        {(!run.main && (run.mode === "agent" || !run.panel)) && (
                          <div className="assistant-message">
                            <div className="message-author">
                              <img className="small-brand" src="/brand/mark.png" alt="" />{" "}
                              SuperAi{" "}
                              <span className={`run-state ${run.status === "failed" ? "danger-text" : ""}`}>
                                {run.status === "running" && <LoaderCircle size={12} className="spin" />}
                                {statusText[run.status]}
                              </span>
                            </div>
                            {run.output ? (
                              <Markdown text={run.output} />
                            ) : run.status === "running" ? (
                              <p className="muted">{tr("รอ Main สรุปเมื่อ Sub-agent ทำงานเสร็จ…")}</p>
                            ) : null}
                          </div>
                        )}
                        <RunActions run={run} blocked={!!activeRun || busy} onRetry={retryRun} />
                        {run.id === latestRun?.id && !activeRun && <NextSteps items={suggestions} disabled={busy} onSelect={text => { setDraft(text); requestAnimationFrame(() => composer.current?.focus()); }} />}
                        {run.error && <div className="inline-error" role="alert">{run.error}<button className="secondary" onClick={() => setDialog("setup")}>{tr("ตรวจเครื่องมือและบัญชี")}</button></div>}
                      </article>
                    ))
                  )}
                </div></ImageEndpointContext.Provider>
              )}
              <div className={`composer-area composer-balanced ${mode === "code" && !composerExpanded ? "compact-code" : ""} ${chatTarget ? "chat-minimal" : ""} ${chatBusy || mode !== 'code' && activeRun ? "chat-busy" : ""} ${draft.trim() || attachments.items.length ? "has-draft" : ""}`}>
                <section className="composer-project-panel" aria-label={tr("บริบทและการทำงาน")} hidden={!composerPanelOpen} onKeyDown={event => {
                  if (event.key === 'Escape' && !event.defaultPrevented) {
                    event.stopPropagation();
                    if (pinnedPickerOpen) setPinnedPickerOpen(false);
                    else { setComposerPanelOpen(false); requestAnimationFrame(() => composer.current?.closest('.composer-area')?.querySelector<HTMLButtonElement>('.attach-menu > button')?.focus()); }
                  }
                }}>
                  <header><strong>{tr("บริบทและการทำงาน")}</strong><button type="button" aria-label={tr("ปิดบริบทและการทำงาน")} onClick={() => { setComposerPanelOpen(false); requestAnimationFrame(() => composer.current?.closest('.composer-area')?.querySelector<HTMLButtonElement>('.attach-menu > button')?.focus()); }}><X size={14} /></button></header>
                <div className="composer-context-tags">
                    {(mode !== 'code' || !composerTarget || chatTarget) && <ProjectContextStatus workspaceId={workspace?.id} sessionId={chatTarget?.id} revision={JSON.stringify([workspace?.instructions, workspace?.pinnedFiles])} />}
                  {workspace?.instructions && (
                    <button
                      type="button"
                      className="composer-instructions-pill"
                      title={tr`คำสั่งประจำโปรเจกต์: ${workspace.instructions} (คลิกเพื่อแก้ไข)`}
                      onClick={() => openProject(workspace)}
                    >
                      <Sparkles size={12} />
                      <span>{tr("กฎโปรเจกต์:")} {workspace.instructions}</span>
                    </button>
                  )}
                  {workspace?.pinnedFiles && workspace.pinnedFiles.length > 0 && (
                    <div className="composer-pinned-group">
                      <span className="pinned-label">
                        <Pin size={11} /> {tr("ปักหมุด (")}{workspace.pinnedFiles.length}):
                      </span>
                      {workspace.pinnedFiles.map((file) => {
                        const fileName = file.split(/[\\/]/).pop() || file;
                        return (
                          <span
                            key={file}
                            className="composer-pinned-chip"
                            title={tr`${file} (คลิกเพื่อเปิดดูใน Preview)`}
                          >
                            <span
                              className="pinned-chip-name"
                              onClick={() => {
                                setPreviewRequest({
                                  id: crypto.randomUUID(),
                                  workspaceId: workspace.id,
                                  target: { kind: "file", path: file },
                                });
                                setDockView("browser");
                                setPreview(true);
                              }}
                            >
                              {fileName}
                            </span>
                            <button
                              type="button"
                              className="pinned-chip-remove"
                              title={tr`เลิกปักหมุด ${file}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleTogglePin(file);
                              }}
                            >
                              <X size={10} />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  )}
                  <div className="composer-pin-picker-wrap" ref={pinPickerWrapRef}>
                    <button
                      type="button"
                      className="composer-add-pin-btn"
                      title={tr("ปักหมุดไฟล์เป็น Context ให้ AI อัตโนมัติ")}
                      onClick={() => {
                        setPinnedPickerOpen((v) => {
                          const next = !v;
                          if (next) void loadProjectFiles();
                          return next;
                        });
                      }}
                    >
                      <Pin size={11} />
                      <span>{tr("+ ปักหมุดไฟล์")}</span>
                    </button>
                    {pinnedPickerOpen && (
                      <div className="composer-pin-dropdown">
                        <div className="pin-dropdown-header">
                          <input
                            type="text"
                            placeholder={tr("ค้นหาไฟล์ในโปรเจกต์...")}
                            value={pinnedSearch}
                            onChange={(e) => setPinnedSearch(e.target.value)}
                            autoFocus
                          />
                          <button
                            type="button"
                            className="pin-close-btn"
                            onClick={() => setPinnedPickerOpen(false)}
                          >
                            <X size={12} />
                          </button>
                        </div>
                        <div className="pin-dropdown-list">
                          {projectFileList
                            .filter((filePath) =>
                              typeof filePath === "string" &&
                              filePath.toLowerCase().includes(pinnedSearch.toLowerCase())
                            )
                            .slice(0, 30)
                            .map((filePath) => {
                              const fileName = filePath.split(/[\\/]/).pop() || filePath;
                              const isPinned = Boolean(workspace?.pinnedFiles?.includes(filePath));
                              return (
                                <button
                                  key={filePath}
                                  type="button"
                                  className={`pin-dropdown-item ${isPinned ? "is-pinned" : ""}`}
                                  onClick={() => {
                                    void handleTogglePin(filePath);
                                  }}
                                >
                                  <span className="item-name">{fileName}</span>
                                  <span className="item-path">{filePath}</span>
                                  <span className="item-status">
                                    {isPinned ? tr("✓ ปักหมุดแล้ว") : tr("+ ปักหมุด")}
                                  </span>
                                </button>
                              );
                            })}
                          {projectFileList.length === 0 && (
                            <div className="pin-dropdown-empty">{tr("กำลังโหลดไฟล์หรือไม่มีไฟล์ในโปรเจกต์...")}</div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
                {/* Code mode has no row above the box: its target and size controls sit in the bottom row, like Claude's. */}
                {mode !== "code" && <div className="composer-context">
                  <div className="inline">
                    {(
                      <>
                        <Bot size={13} />
                        <span>
                          {mode === "agent"
                            ? tr`Main: ${agentConfig?.main.name || "-"} · Sub-agent ${agentConfig?.subagents.length || 0} ตัว`
                            : tr`ถาม ${chatConfig?.panel.length || 0} AI${chatConfig?.summarizer ? tr` · สรุปโดย ${chatConfig.summarizer.name}` : ""}`}
                        </span>
                        {mode === "agent" && (
                          <label className="tool-permission">
                            <input
                              type="checkbox"
                              checked={allowTools}
                              onChange={(e) => setAllowTools(e.target.checked)}
                              disabled={!!activeRun}
                            />{" "}
                            {tr("อนุญาตให้ Sub-agent แก้ไฟล์และรันคำสั่ง")}
                          </label>
                        )}
                      </>
                    )}
                  </div>
                </div>}
                </section>
                <div className={`composer-box ${chatTarget ? "has-session-controls" : ""}`}>
                  <div className="composer-leading"><AttachMenu onFiles={attachToComposer} disabled={busy || (!workspace && mode !== "code")} actions={[
                    { label: tr("บริบทและไฟล์ปักหมุด"), selected: composerPanelOpen, onSelect: () => setComposerPanelOpen(value => !value) },
                    ...(nextPrompt ? [{ label: tr("ใช้ข้อความแนะนำ (Tab)"), onSelect: () => { setDraft(nextPrompt); requestAnimationFrame(() => composer.current?.focus()); } }] : []),
                  ]} /></div>
                  <div className="composer-attachments-row">
                  <AttachmentCards items={attachments.items} onRemove={attachments.remove} disabled={busy} />
                    {mode === 'code' && chatTarget && <MessageContextChips sessionId={chatTarget.id} />}
                  </div>
                  <div className="composer-input-container" data-tour="composer">
                    <SlashMenu ref={slashMenu} draft={draft} sessionId={chatTarget?.id} workspaceId={mode === "chat" ? workspace?.id : undefined} providers={mode === "chat" ? [...new Set((chatConfig?.panel || []).filter(seat => seat.provider.startsWith("cli:")).map(seat => `${seat.provider.slice(4)}:${seat.accountId || ""}`))] : []} onDraft={text => { setDraft(text); requestAnimationFrame(() => composer.current?.focus()); }} />
                    <MentionMenu ref={mentionMenu} draft={draft} workspaceId={workspace?.id} onDraft={text => { setDraft(text); requestAnimationFrame(() => composer.current?.focus()); }}
                      sessions={mentionSessions} onSessionPick={room => handoffPicks.current.set(room.name, room.id)} />
                    <textarea
                      ref={composer}
                      rows={mode === "code" ? 1 : 3}
                      aria-label={tr("คำสั่ง")}
                      placeholder={mode === 'code' ? target === 'all' ? t("composer.placeholder_all", 'ส่งข้อความถึงทุกห้อง…') : several && visible.length > 1 && selectedSession ? tr`พิมพ์ถึง ${selectedSession.name}…` : t("composer.placeholder_code", 'พิมพ์ข้อความ…') : mode === 'agent' ? t("composer.placeholder_agent", 'บอกสิ่งที่ต้องการให้ทีมทำ…') : t("composer.placeholder_chat", 'ถาม AI ที่เลือก…')}
                      title={nextPrompt ? tr("มีข้อความแนะนำ: กด Tab เพื่อใช้ หรือเปิดเมนู + เพื่อดูตัวเลือก") : t("composer.shortcut_hint", 'Enter ส่ง · Shift+Enter ขึ้นบรรทัดใหม่')}
                      value={draft}
                      onChange={(e) => {
                        setDraft(e.target.value);
                      }}
                      onPaste={(e) => {
                        const files = pastedFiles(e.clipboardData);
                        if (!files.length) return;
                        e.preventDefault();
                        attachToComposer(files);
                        setNotice(tr`แนบรูปภาพจากคลิปบอร์ดแล้ว (${files.length} ไฟล์)`);
                      }}
                      onClick={(e) => {
                        if (e.ctrlKey || e.metaKey) {
                          const textarea = e.currentTarget;
                          const pos = textarea.selectionStart;
                          const url = findUrlAtPosition(textarea.value, pos);
                          if (url) {
                            e.preventDefault();
                            openExternalLink(url);
                            setNotice(tr`เปิดลิงก์: ${url}`);
                          }
                        }
                      }}
                      onKeyDown={(e) => {
                        if (slashMenu.current?.keyDown(e)) return;
                        if (mentionMenu.current?.keyDown(e)) return;
                        if (e.key === "Tab" && !e.shiftKey && nextPrompt) {
                          e.preventDefault();
                          setDraft(nextPrompt);
                          return;
                        }
                        if (
                          e.key === "Enter" &&
                          !e.shiftKey &&
                          !e.nativeEvent.isComposing
                        ) {
                          e.preventDefault();
                          void send(mode === "code" && (e.ctrlKey || e.metaKey));
                        }
                      }}
                    />
                  </div>
                  <div className="composer-bottom">
                    <div className="inline" data-tour="dictation">
                      <DictationButton
                        settings={voiceSettings}
                        onSettingsChange={setVoiceSettings}
                        onError={showError}
                        onText={(text) => {
                          setDraft((current) => (current.trim() ? `${current.replace(/\s+$/, "")} ${text}` : text));
                          requestAnimationFrame(() => composer.current?.focus());
                        }}
                      />
                      <button
                        className="icon-button composer-stop"
                        title={
                          mode === "code"
                            ? tr("หยุดคำสั่ง (Ctrl+C)")
                            : tr("หยุดงานของ AI ทุกตัว")
                        }
                        disabled={
                          busy ||
                          (mode === "code" ? !running.length : !activeRun)
                        }
                        onClick={interrupt}
                      >
                        <Square size={14} />
                      </button>
                      <button
                        className="send-button"
                        aria-label={tr("ส่งคำสั่ง (Enter)")} title={tr("ส่งคำสั่ง (Enter)")}
                        disabled={
                          busy ||
                          (!draft.trim() && !attachments.items.length) ||
                          (!workspace && mode !== "code") ||
                          (mode === "code" && !composerTarget && target === "active" && !quickProvider) ||
                          (mode !== "code" && !!activeRun)
                        }
                        onClick={() => send()}
                      >
                        {busy ? (
                          <LoaderCircle size={16} className="spin" />
                        ) : (
                          <Send size={16} />
                        )}
                        <span className="send-label">{tr("ส่ง")}</span>
                      </button>
                    </div>
                  </div>
                </div>
                <div className="composer-meta" aria-label={tr("การตั้งค่าข้อความ")}>
                <ComposerLocation workspace={workspace} workspaces={workspaces} recipients={mode === 'code' ? target === 'all' ? running : composerTarget ? [composerTarget] : [] : undefined}
                  onSelectWorkspace={id => { setActiveWs(id); setTarget('active'); }} onOpenFolder={() => openProject()}
                  onSelectWorktree={rootPath => { void task(async () => {
                    const normalized = (value: string) => value.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
                    let item = workspaces.find(candidate => normalized(candidate.rootPath) === normalized(rootPath));
                    if (!item) { item = await post<Workspace>('/api/workspaces', { name: rootPath.split(/[\\/]/).filter(Boolean).pop() || 'Worktree', rootPath }); await refresh(); }
                    setActiveWs(item.id); setTarget('active');
                  }); }} />
                    {mode === "code" && (composerTarget || target === "all") && (running.length > 1 || target !== "active") && (
                      <select
                        className="composer-target"
                        aria-label={tr("เป้าหมายคำสั่ง")}
                        value={target}
                        title={target === "all" ? tr`ส่งถึงทุกห้องที่เปิดอยู่ (${running.length})` : tr`ส่งถึง ${selectedSession?.name || tr("ห้องที่เลือก")}`}
                        onChange={(e) => setTarget(e.target.value === "all" ? "all" : "active")}
                      >
                        <option value="active">
                          {tr("ห้องนี้")}
                        </option>
                        <option value="all">
                          {tr`ทุกห้องที่เปิดอยู่ (${running.length})`}
                        </option>
                      </select>
                    )}
                  {chatTarget && <SessionChatControls key={chatTarget.id} sessionId={chatTarget.id} name={chatTarget.name} disabled={busy} />}
                  {mode === "code" && !composerTarget && target === "active" && <QuickChatControls clis={clis} apis={connectedApis} provider={quickProvider} accountId={quickAccount} onAccount={setQuickAccount} onProvider={id => { setQuickAccount(undefined); chooseQuickProvider(id); }} disabled={busy} onSetup={() => setDialog("setup")} style={answerStyle} onStyle={setAnswerStyle} />}
                  {mode !== 'code' && <ComposerOptions label={tr("ตัวเลือกคำตอบ")}><ResponseStyleSelect value={answerStyle} onChange={setAnswerStyle} disabled={busy || !!activeRun} /></ComposerOptions>}
                  {mode === "code" && composerTarget && !chatTarget && <div className="terminal-provider-context"><ProviderBadge provider={composerTarget.agentType} /><span>{providerIdentity(composerTarget.agentType).connection}</span></div>}
                </div>
                {extractUrls(draft).length > 0 && (
                  <div className="composer-detected-links">
                    <span className="detected-links-label">{tr("🔗 ลิงก์ที่พบ:")}</span>
                    {extractUrls(draft).map((url, i) => (
                      <button
                        key={i}
                        type="button"
                        className="composer-link-chip"
                        title={tr`คลิกหรือ Ctrl+Click ในช่องเพื่อเปิด ${url}`}
                        onClick={() => openExternalLink(url)}
                      >
                        <ExternalLink size={11} />
                        <span>{url.replace(/^https?:\/\//, '')}</span>
                      </button>
                    ))}
                  </div>
                )}
                {queuedRun && queuedRun.wsId === activeWs && (
                  <div className="queued-run" role="status">
                    <span>{tr("รอคิว:")} {queuedRun.prompt.split("\n")[0].slice(0, 120)}</span>
                    <button type="button" className="text-button" onClick={restoreQueuedRun}>{tr("แก้ไข")}</button>
                    <button type="button" className="text-button" onClick={restoreQueuedRun}>{tr("ยกเลิก")}</button>
                  </div>
                )}
                <div className="composer-hint">
                  <span>{tr("Enter ส่ง")}{chatTarget ? tr(" (ขณะ AI ทำงาน = ต่อคิว) · Ctrl+Enter แทรกทันที") : mode === "code" ? tr(" · Ctrl+Enter แทรกทันที") : tr(" (ขณะ AI ทำงาน = ต่อคิว)")} {tr("· Shift + Enter ขึ้นบรรทัดใหม่ · Ctrl+Click เพื่อเปิดลิงก์")}</span>
                  <span>{tr("ตรวจคำสั่งก่อนส่งเสมอ")}</span>
                </div>
              </div>
            </main>
            <RightDock open={preview} view={dockView} setView={setDockView} close={() => setPreview(false)} suspended={!!dialog || usageOpen}
              workspace={workspace} workspaces={workspaces} sessions={sessions} runs={runs} selected={selected} previewRequest={previewRequest}
              onSelect={session => { setActiveWs(session.wsId || activeWs); unhideSession(session.id); }}
              onPrompt={text => {
                setDraft(text);
                setComposerExpanded(true);
                requestAnimationFrame(() => {
                  composer.current?.focus();
                  if (composer.current) {
                    const len = composer.current.value.length;
                    composer.current.setSelectionRange(len, len);
                  }
                });
              }} onError={showError} />
          </div>
          <div className="statusbar sr-only" style={{ display: "none" }} aria-hidden="true">
            {connected ? tr("เชื่อมต่อแล้ว") : tr("เชื่อมต่อขาดหาย")}
            {pty ? " · pty" : ""}
          </div>
        </div>
      </div>
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        workspaces={workspaces}
        activeWs={activeWs}
        onSelectWorkspace={(wsId) => {
          setActiveWs(wsId);
        }}
        sessions={sessions}
        selectedSession={selected}
        onSelectSession={(sessId) => {
          unhideSession(sessId);
        }}
        onAction={(actionName) => {
          if (actionName === "session") setDialog("session");
          else if (actionName === "project") openProject();
          else if (actionName === "settings") openSettings();
          else if (actionName === "history") setDialog("history");
          else if (actionName === "changes") setDialog("changes");
          else if (actionName === "setup") setDialog("setup");
          else if (actionName === "tour") setInteractiveTourOpen(true);
          else if (actionName === "preview") {
            setDockView("browser");
            setPreview(true);
          }
        }}
      />
      {dialog && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busy) closeDialog();
          }}
        >
          <section
            className={`dialog ${dialog === "setup" ? "setup-dialog" : ""} ${dialog === "settings" || dialog === "skills" || dialog === "history" || dialog === "changes" ? "settings-dialog" : ""} ${dialog === "changes" ? "changes-dialog" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="dialog-title"
            onKeyDown={(e) => {
              if (e.key === "Escape" && !busy) { e.stopPropagation(); closeDialog(); }
            }}
          >
            <div className="dialog-heading">
              <div>
                <h2 id="dialog-title">
                  {dialog === "history" ? tr("ค้นหาประวัติบทสนทนา") : dialog === "changes" ? tr("ไฟล์ที่เปลี่ยนและผลงาน") : dialog === "session-delete" ? tr("ลบห้องนี้?") : dialog === "session"
                    ? tr("เปิดหลายห้อง")
                    : dialog === "settings"
                      ? tr("การตั้งค่า")
                      : dialog === "project"
                        ? editing
                          ? tr("แก้ไขโปรเจกต์")
                          : tr("เพิ่มโปรเจกต์")
                        : dialog === "delete"
                          ? tr("ลบโปรเจกต์จากรายการ?")
                          : dialog === "setup"
                            ? tr("เชื่อมต่อ AI")
                            : dialog === "skills"
                              ? tr("Skills ของโปรเจกต์")
                              : dialog === "update"
                                ? tr("อัปเดตโปรแกรม")
                              : tr("ล้างประวัติ Agent และ Chat?")}
                </h2>
                <p>
                  {dialog === "session"
                    ? tr("กด + ที่ AI ที่อยากเปิด แต่ละห้องคุยแยกกัน และแสดงพร้อมกันในหน้าจอเดียว")
                    : dialog === "settings"
                      ? tr("เชื่อมต่อ AI เลือกรุ่นที่ใช้ และปรับการทำงานของแอป")
                      : dialog === "project"
                        ? tr("เลือกโฟลเดอร์ที่ใช้ทำงานจริงบนเครื่อง")
                        : dialog === "setup"
                          ? tr("เลือก AI ที่คุณมีบัญชีอยู่ ตัวเดียวก็เริ่มได้ แอปจะติดตั้งและเปิดหน้าเข้าสู่ระบบให้")
                          : dialog === "skills"
                            ? tr`${workspace?.name || ""} · AI เสนอ คุณเป็นคนกดติดตั้ง`
                            : dialog === "update"
                              ? update?.storeManaged
                                ? tr("ตรวจเวอร์ชันใหม่จาก GitHub Releases แล้วอัปเดตผ่าน Microsoft Store")
                                : tr("ดาวน์โหลดเวอร์ชันใหม่จาก GitHub Releases แล้วติดตั้งทับให้เอง")
                            : dialog === "history" ? tr("ค้นหาข้อความและคำตอบที่บันทึกไว้ แล้วเปิดกลับไปทำงานต่อ") : dialog === "changes" ? tr("ตรวจไฟล์และ diff ของโปรเจกต์ หรือเปิดตัวอย่างผลงาน") : tr("กรุณาตรวจสอบก่อนดำเนินการ")}
                </p>
              </div>
              <button
                className="icon-button"
                title={tr("ปิดหน้าต่าง")}
                aria-label={tr("ปิดหน้าต่าง")}
                disabled={busy}
                onClick={closeDialog}
              >
                <X size={18} />
              </button>
            </div>
            {error && (
              <div className="dialog-error" role="alert">
                <AlertCircle size={15} />
                {dialog === "setup" ? tr("ดำเนินการไม่สำเร็จ กรุณาตรวจเครื่องมือหรือลองใหม่") : error}
              </div>
            )}
            {dialog === "history" && <HistoryPanel workspaces={workspaces} sessions={sessions} onSelect={openHistoryEntry} />}
            {dialog === "changes" && workspace && <ChangesPanel workspaceId={workspace.id} sessions={sessions} onSelectSession={(id) => { unhideSession(id); setDialog(null); }} onPreview={() => { setDialog(null); setDockView("browser"); setPreview(true); }} />}
            {dialog === "session-delete" && deleteSession && <><p className="confirm-description"><strong>{deleteSession.name}</strong><br />{tr("บทสนทนาในห้องนี้จะถูกลบถาวร เรียกคืนไม่ได้ ถ้าแค่ไม่อยากเห็นตอนนี้ ให้ปิดจากหน้าจอแทน")}</p><div className="dialog-footer"><button className="secondary" autoFocus onClick={closeDialog}>{tr("ยกเลิก")}</button>{!hiddenSessions.includes(deleteSession.id) && <button className="secondary" disabled={busy} onClick={() => { hideSession(deleteSession.id); setDialog(null); }}>{tr("ปิดจากหน้าจอแทน")}</button>}<button className="danger-button" disabled={busy} onClick={() => { closeSession(deleteSession.id); setDialog(null); }}>{tr("ลบห้องนี้")}</button></div></>}
            {dialog === "session" && (
              <>
                {sessionProviders.some(c => !c.available && !c.id.startsWith("custom-")) && <p className="session-connect-hint">{tr("ไม่เห็น AI ที่ต้องการ?")} <button type="button" className="text-button" onClick={() => setDialog("setup")}>{tr("เชื่อมต่อ AI เพิ่ม")}</button></p>}
                <div className="open-rooms" role="group" aria-label={tr("เลือก AI และจำนวนห้อง")}>
                  {sessionProviders.filter(c => c.available || c.id === launchType && !launchPlan).map((c) => {
                    const wanted = launchSeats.find(seat => seat.type === c.id)?.count || 0;
                    const openNow = sessions.filter((s) => s.agentType === c.id && s.status === "running").length;
                    const most = Math.max(0, Math.min(6, c.maxSessions - openNow));
                    return (
                      <div className={`cli-option ${wanted ? "selected" : ""}`} key={c.id}>
                        <button type="button" className="cli-option-name" disabled={!c.available || (!wanted && (!most || launchTotal >= 12))} onClick={() => setLaunchCount(c.id, wanted ? 0 : 1)}>
                          <ProviderBadge provider={c.id} compact />
                          <span><strong>{roomName(c)}</strong>
                            {(!c.available || openNow > 0 || !most) && <small>{!c.available ? tr("ยังไม่ได้เชื่อมต่อ") : !most ? tr`เปิดครบ ${c.maxSessions} ห้องแล้ว ลบห้องที่ไม่ใช้ก่อน` : tr`เปิดอยู่แล้ว ${openNow} ห้อง`}</small>}</span>
                        </button>
                        <div className="count-stepper">
                          <button type="button" aria-label={tr`ลดห้อง ${roomName(c)}`} disabled={!wanted} onClick={() => setLaunchCount(c.id, wanted - 1)}><Minus size={14} /></button>
                          <output aria-label={tr`จำนวนห้อง ${roomName(c)}`}>{wanted}</output>
                          <button type="button" aria-label={tr`เพิ่มห้อง ${roomName(c)}`} disabled={!c.available || wanted >= most || launchTotal >= 12} onClick={() => setLaunchCount(c.id, wanted + 1)}><Plus size={14} /></button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <LaunchPresets clis={clis} seats={launchSeats} onChoose={chooseLaunch} onError={showError} />
                {!launchPlan && launchCli?.available && launchType !== "terminal" && !isApiProvider(launchType) && <OutdatedNotice key={launchType} cliId={launchType} onError={showError} />}
                {!launchPlan && (HEADLESS.includes(launchType) || isApiProvider(launchType)) && launchCli?.available && (
                  <details className="settings-more session-model">
                    <summary>{tr("เลือกรุ่น AI หรือบัญชีเอง (ไม่บังคับ)")}</summary>
                    <SeatPicker named={false} fixedProvider label={launchCli.name} clis={clis} ollamaModels={[]} seat={sessionSeat} onChange={setSessionSeat} />
                  </details>
                )}
                <div className="dialog-field-row">
                  <div className="session-folder-field" role="group" aria-label={tr("โฟลเดอร์ทำงาน")}>
                    <span>{tr("ให้ AI ทำงานในโฟลเดอร์ไหน")}</span>
                    <div className="session-folder-choices">
                      <button
                        type="button"
                        className={`secondary ${sessionWs === "" ? "selected" : ""}`}
                        aria-pressed={sessionWs === ""}
                        onClick={() => setSessionWs("")}
                      >
                        <MessageSquare size={13} />
                        <span>{tr("คุยทั่วไปโดยไม่เลือกโฟลเดอร์")}</span>
                      </button>
                      {workspaces
                        .filter((w) => !isGeneralChatWorkspace(w))
                        .map((w) => (
                          <button
                            type="button"
                            key={w.id}
                            className={`secondary ${sessionWs === w.id ? "selected" : ""}`}
                            aria-pressed={sessionWs === w.id}
                            onClick={() => setSessionWs(w.id)}
                          >
                            <Folder size={13} />
                            <span>{w.name}</span>
                          </button>
                        ))}
                    </div>
                  </div>
                </div>
                {launchCli && !launchCli.available && (
                  <p className="inline-error">
                    {tr("ยังไม่ได้ติดตั้ง")} {launchCli.name} {tr("ติดตั้ง CLI แล้วกดตรวจสอบเครื่องมือในตั้งค่า")}
                  </p>
                )}
                <div className="dialog-footer">
                  <button className="secondary" onClick={() => setDialog(null)}>
                    {tr("ยกเลิก")}
                  </button>
                  <button
                    className="primary"
                    disabled={busy || !launchTotal || (launchPlan ? launchPlan.some(seat => !sessionProviders.find(c => c.id === seat.type)?.available) : !launchCli?.available)}
                    onClick={spawn}
                  >
                    {busy ? (
                      <LoaderCircle size={15} className="spin" />
                    ) : launchTotal > 0 && (
                      <Plus size={15} />
                    )}{" "}
                    {launchTotal ? tr`เปิด ${launchTotal} ห้อง` : tr("ยังไม่ได้เลือก AI")}
                  </button>
                </div>
              </>
            )}
            {dialog === "setup" && (
              <>
                <SetupGuide clis={clis} workspaces={workspaces.filter(w => !isGeneralChatWorkspace(w))} workspaceId={activeWs} refreshClis={checkClis}
                  onStart={startFromSetup} onClose={() => closeSetup()} addProject={() => { setReturnToSetup(true); openProject(); }} />
              </>
            )}
            {dialog === "update" && (
              <>
                <div className="settings-content">
                  <UpdatePanel state={update} onError={showError} />
                </div>
                <div className="dialog-footer">
                  <span className="muted">{tr("ตรวจให้เองตอนเปิดโปรแกรมและทุก 30 นาที")}</span>
                  <button className="primary" onClick={() => setDialog(null)}>{tr("ปิด")} <Check size={15} /></button>
                </div>
              </>
            )}
            {dialog === "skills" && (
              <>
                <div className="settings-content">
                  <SkillsPanel workspace={workspace} clis={clis} ollamaModels={models} onError={showError} onNotice={setNotice} />
                </div>
                <div className="dialog-footer">
                  <span className="muted">{tr("ตรวจไฟล์ของ skill บน GitHub ได้ก่อนติดตั้ง")}</span>
                  <button className="primary" onClick={() => setDialog(null)}>{tr("เสร็จแล้ว")} <Check size={15} /></button>
                </div>
              </>
            )}
            {dialog === "project" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveProject();
                }}
              >
                <div className="dialog-fields">
                  <label>
                    {tr("โฟลเดอร์โปรเจกต์")}
                    <div className="input-action">
                      <input
                        aria-label={tr("โฟลเดอร์โปรเจกต์")}
                        value={projectPath}
                        autoFocus={!editing}
                        onChange={(e) => {
                          const last = (value: string) => value.split(/[\\/]/).filter(Boolean).at(-1) || "";
                          // The name follows the folder until the user writes their own.
                          if (!editing && (!projectName || projectName === last(projectPath))) setProjectName(last(e.target.value));
                          setProjectPath(e.target.value);
                        }}
                        placeholder={window.superai?.platform === "darwin" ? "~/Projects/my-app" : "D:\\Projects\\my-app"}
                        required
                      />
                      {window.superai && (
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={folder}
                        >
                          <FolderPlus size={16} /> {tr("เลือก")}
                        </button>
                      )}
                    </div>
                  </label>
                  <label>
                    {tr("ชื่อโปรเจกต์")}
                    <input
                      autoFocus={!!editing}
                      value={projectName}
                      onChange={(e) => setProjectName(e.target.value)}
                      placeholder={tr("เช่น เว็บไซต์ร้านของฉัน")}
                      required
                    />
                  </label>
                  <label>
                    {tr("คำแนะนำสำหรับ AI (ไม่บังคับ)")}
                    <textarea
                      rows={3}
                      value={projectInstructions}
                      onChange={(e) => setProjectInstructions(e.target.value)}
                      placeholder={tr("เช่น ตอบเป็นภาษาไทยเสมอ, เน้นเขียน TypeScript + React, ห้ามใช้ any...")}
                    />
                  </label>
                  {editing && (
                    <p className="muted">
                      {tr("ห้องที่เปิดอยู่จะใช้โฟลเดอร์เดิมจนกว่าจะเปิดห้องใหม่")}
                    </p>
                  )}
                </div>
                <div className="dialog-footer">
                  <button
                    type="button"
                    className="secondary"
                    onClick={closeDialog}
                  >
                    {tr("ยกเลิก")}
                  </button>
                  <button className="primary" disabled={busy} type="submit">
                    {busy ? (
                      <LoaderCircle size={15} className="spin" />
                    ) : (
                      <Check size={15} />
                    )}{" "}
                    {tr("บันทึกโปรเจกต์")}
                  </button>
                </div>
              </form>
            )}
            {dialog === "settings" && (
              <>
                <div className="mission-settings">
<nav className="settings-nav" aria-label={tr("หมวดการตั้งค่า")}>{[["tools", t("settings.tab_tools", "เชื่อมต่อ AI")], ["apikeys", t("settings.tab_apikeys", "API Key")], ["mcp", t("settings.tab_mcp", "MCP Servers")], ["models", t("settings.tab_models", "Model และ Effort")], ["folders", t("settings.tab_folders", "โฟลเดอร์")], ["voice", t("settings.tab_voice", "เสียง")], ["notify", t("settings.tab_notify", "แจ้งเตือนและคำแนะนำ")], ["computer", tr("ควบคุมคอมพิวเตอร์")], ["language", t("settings.tab_language", "ภาษา / Language")], ...(window.superai?.platform === "darwin" ? [["macPermissions", tr("สิทธิ์ macOS")]] : [])].map(([id, label]) => <button key={id} aria-current={settingsTab === id ? "page" : undefined} onClick={() => setSettingsTab(id)}>{label}</button>)}</nav>
<div className="settings-content">
<section hidden={settingsTab !== "language"}>
  <div className="settings-section-title">
    <h3>{t("settings.lang_heading", "เลือกภาษาการแสดงผล (Display Language)")}</h3>
  </div>
  <p className="muted">
    {t("settings.lang_desc", "เปลี่ยนภาษาเมนูและปุ่มสั่งงานทั้งหมดในโปรแกรมได้ทันที")}
  </p>
  <div className="language-selector-grid" >
    {languages.map((lang) => (
      <button
        key={lang.code}
        type="button"
        aria-pressed={locale === lang.code}
        onClick={() => setLocale(lang.code)}
      >
        <span>{lang.flag}</span>
        <div>
          <strong>{lang.nativeName}</strong>
          <small>{lang.label}</small>
        </div>
      </button>
    ))}
  </div>
</section>
{settingsTab === "tools" && <section>
                  <div className="settings-section-title"><h3>{tr("AI ที่ใช้กับแอปนี้")}</h3></div>
                  <ConnectAi clis={clis} refreshClis={checkClis} />
                  <p className="muted connect-keys">{tr("มี API key ของ OpenRouter, DeepSeek หรือ Groq?")} <button type="button" className="text-button" onClick={() => setSettingsTab("apikeys")}>{tr("ใส่ API key")}</button></p>
                  <details className="settings-more"><summary>{tr("ใช้หลายบัญชีกับ AI ตัวเดียวกัน")}</summary><AccountsPanel wsId={activeWs || undefined} /></details>
                  <details className="settings-more"><summary>{tr("เวอร์ชันของเครื่องมือ AI")}</summary><CliVersionsPanel onError={showError} /></details></section>}<section hidden={settingsTab !== "folders"}>
                  <div className="settings-section-title">
                    <h3>{tr("โฟลเดอร์โปรเจกต์")}</h3>
                  </div>
                  <label className="tool-permission settings-toggle">
                    <input type="checkbox" checked={trustFolders} onChange={(e) => setTrustFolders(e.target.checked)} />
                    {tr("เชื่อถือโฟลเดอร์โปรเจกต์ให้ CLI อัตโนมัติ (ไม่ต้องตอบ “trust this folder” ทุกครั้งที่เปิดแท็บ)")}
                  </label>
                  <p className="muted">
                    {tr("ใช้กับ Claude Code, Codex และ Antigravity เฉพาะโฟลเดอร์ที่คุณเพิ่มเป็นโปรเจกต์ เทียบเท่ากับการกด “Yes, I trust this folder” เอง ปิดไว้ถ้าต้องการให้ CLI ถามก่อนทุกครั้ง")}
                  </p>
                  </section><section hidden={settingsTab !== "models"}><div className="settings-section-title">
                    <h3>{tr("รุ่น AI ที่ใช้เมื่อเปิดแชตใหม่")}</h3>
                  </div>
                  <p className="muted">
                    {tr("เว้นไว้ก็ได้ AI แต่ละตัวจะใช้รุ่นที่ตั้งไว้ในบัญชีของมันเอง เปลี่ยนเฉพาะห้องได้ใต้ช่องพิมพ์ รุ่นที่เก่งกว่ามักใช้โควตามากกว่า")}
                  </p>
                  <ProviderDefaults clis={clis} />
                  <div className="settings-section-title">
                    <h3>{tr("Ollama บนเครื่อง (ไม่บังคับ)")}</h3>
                    <button className="text-button" disabled={checkingModels} onClick={loadModels}>
                      <RefreshCw className={checkingModels ? "spin" : ""} size={13} /> {tr("ตรวจ model")}
                    </button>
                  </div>
                  <p className="muted">
                    {modelError ? modelError : models.length ? tr`พบ ${models.length} รุ่น: ${models.slice(0, 6).join(", ")} · เลือกได้ในช่องผู้ให้บริการ “Ollama บนเครื่อง”` : tr("ยังไม่พบ model")}
                  </p>
                  <div className="setup-command">
                    <Terminal size={14} />
                    <code>ollama pull qwen2.5-coder:7b</code>
                    <button
                      className="text-button"
                      onClick={() => {
                        setDraftFor(composerDraftKey(activeWs, "code", selected, target), "ollama pull qwen2.5-coder:7b");
                        setMode("code");
                        setDialog(null);
                      }}
                    >
                      {tr("ใส่ในช่องคำสั่ง")}
                    </button>
                  </div>
                  </section><section hidden={settingsTab !== "computer"}><ComputerUsePanel onError={showError} /></section><section hidden={settingsTab !== "mcp"}><McpManagerPanel cwd={workspace?.rootPath} onError={showError} onNotice={setNotice} /></section><section hidden={settingsTab !== "voice"}><VoiceSettingsPanel settings={voiceSettings} onChange={setVoiceSettings} /></section><section hidden={settingsTab !== "notify"}><NotifySettingsPanel /></section><section hidden={settingsTab !== "macPermissions"}><MacPermissionsPanel /></section><section hidden={settingsTab !== "apikeys"}><ApiKeysPanel onNotice={setNotice} /></section></div>
                </div>
                <div className="dialog-footer">
                  <span className="muted">{tr("บันทึกการตั้งค่าอัตโนมัติ")}</span>
                  <button className="primary" onClick={() => setDialog(null)}>
                    {tr("เสร็จแล้ว")} <Check size={15} />
                  </button>
                </div>
              </>
            )}
            {(dialog === "delete" || dialog === "clear") && (
              <>
                <p className="confirm-description">
                  {dialog === "delete"
                    ? tr`ลบ “${workspaces.find((w) => w.id === editing)?.name}” จากรายการและปิดห้องที่เกี่ยวข้อง ไฟล์ในโฟลเดอร์จะยังอยู่`
                    : tr("ล้างประวัติ Agent และ Chat ทั้งหมดของโปรเจกต์นี้ การล้างไม่ลบไฟล์โปรเจกต์")}
                </p>
                <div className="dialog-footer">
                  <button className="secondary" onClick={() => setDialog(null)}>
                    {tr("ยกเลิก")}
                  </button>
                  <button
                    className="danger-button"
                    disabled={busy}
                    onClick={() =>
                      task(async () => {
                        if (dialog === "delete") {
                          await api(`/api/workspaces/${editing}`, {
                            method: "DELETE",
                          });
                          await refresh();
                        } else {
                          await api(`/api/conversations/${activeWs}`, {
                            method: "DELETE",
                          });
                          setRuns([]);
                        }
                        setDialog(null);
                        setNotice(
                          dialog === "delete"
                            ? tr("ลบจากรายการแล้ว")
                            : tr("ล้างประวัติแล้ว"),
                        );
                      })
                    }
                  >
                    <Trash2 size={15} />
                    {dialog === "delete" ? tr("ลบจากรายการ") : tr("ล้างประวัติ")}
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}
      <InteractiveTour
        active={interactiveTourOpen && !dialog}
        onClose={() => setInteractiveTourOpen(false)}
      />
      <UpdatePrompt state={update} onError={showError} onDetails={() => setDialog("update")} />
      <UsageConsent hidden={!!dialog || interactiveTourOpen} />
      {roomMenu && menuRoom && <RoomMenu x={roomMenu.x} y={roomMenu.y} label={tr`ตัวเลือกของ ${menuRoom.name}`} actions={roomActions(menuRoom, roomMenu.list, roomMenu.extra)} onClose={closeRoomMenu} />}
    </div>
  );
}

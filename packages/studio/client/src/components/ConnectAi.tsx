import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronDown, LoaderCircle, Plug, RefreshCw, TriangleAlert } from "lucide-react";
import { api, post, type Cli, type CliAuthStatus, type NodeStatus } from "../api";
import { fetchModels, PROVIDER_LABEL } from "../providers";
import { ProviderBadge } from "./ProviderBadge";
import { tr } from "../i18n";
import "../connect-ai.css";

const TerminalPane = lazy(() => import("./TerminalPane").then((m) => ({ default: m.TerminalPane })));

export const CONNECTABLE = ["claude-code", "codex", "antigravity", "opencode", "freebuff"];
/** These can never say whether somebody is signed in, so the person confirms it once. */
const UNCHECKED = ["antigravity", "freebuff"];
const CONFIRMED = "superai-setup-login:";
const RESUME = "superai-connecting";
/** Sign-in sessions this screen shows itself, so the list of rooms leaves them out. */
export const embeddedSignIns = new Set<string>();
const confirmed = (id: string) => { try { return localStorage.getItem(CONFIRMED + id) === "1"; } catch { return false; } };

interface GitStatus { required: boolean; installed: boolean }
interface Job { id: string; cliId: string; status: "running" | "completed" | "failed" | "cancelled"; error?: string }
type Stage = "install" | "signin";
interface Work { id: string; stage: Stage; note: string; job?: string; session?: string; answer?: (again: boolean) => void }
export type Connection = "ready" | "signin" | "missing" | "checking";

export function connectionOf(cli: Cli | undefined, auth: CliAuthStatus | undefined): Connection {
  if (!cli?.available || auth?.status === "not-installed") return "missing";
  if (cli.id === "opencode") return "ready"; // free models need no account
  if (!auth) return "checking";
  if (auth.status === "authenticated" || (auth.status === "unknown" && confirmed(cli.id))) return "ready";
  return "signin";
}

function about(id: string) {
  switch (id) {
    case "claude-code": return tr("ใช้บัญชี Claude ของคุณ");
    case "codex": return tr("ใช้บัญชี ChatGPT ของคุณ");
    case "antigravity": return tr("ใช้บัญชี Google ของคุณ");
    case "opencode": return tr("เริ่มได้โดยไม่ต้องมีบัญชี บางรุ่นใช้ฟรี");
    default: return tr("ใช้ได้เฉพาะในหน้าต่าง Terminal");
  }
}
const pause = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * One row and one button for each AI. The button does whatever is still missing, in order: the tools the
 * computer needs, the AI itself, then its sign-in page, and notices by itself when the sign-in is done.
 */
export function ConnectAi({ clis, refreshClis, chosen, onChoose, onConnections }: {
  clis: Cli[]; refreshClis: () => Promise<void>; chosen?: string;
  /** Lets a ready AI be picked (first-run guide). Without it the rows only show their state. */
  onChoose?: (id: string) => void;
  onConnections?: (state: Record<string, Connection>) => void;
}) {
  const [auth, setAuth] = useState<Record<string, CliAuthStatus>>({});
  const [work, setWork] = useState<Work | null>(null);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [terminal, setTerminal] = useState(false);
  const [, redraw] = useState(0);
  const run = useRef(0);
  const rows = CONNECTABLE.map((id) => clis.find((c) => c.id === id)).filter((c): c is Cli => !!c);
  const states = Object.fromEntries(rows.map((c) => [c.id, connectionOf(c, auth[c.id])])) as Record<string, Connection>;
  const signature = JSON.stringify(states);
  useEffect(() => { onConnections?.(JSON.parse(signature)); }, [signature, onConnections]);

  const readAuth = useCallback(async (id: string, refresh = false) => {
    const status = await api<CliAuthStatus>(`/api/clis/${id}/auth?refresh=${refresh ? "1" : "0"}`);
    setAuth((current) => ({ ...current, [id]: status }));
    return status;
  }, []);
  const installed = rows.filter((c) => c.available && c.id !== "opencode").map((c) => c.id).join();
  useEffect(() => {
    const read = (refresh: boolean) => installed.split(",").filter(Boolean).forEach((id) => void readAuth(id, refresh)
      .catch(() => setAuth((current) => current[id] ? current : { ...current, [id]: { id, status: "unknown", note: "", checkedAt: 0, loginCommand: "" } as CliAuthStatus })));
    read(false);
    // Coming back from the browser is the usual moment a sign-in has just finished.
    const back = () => read(true);
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [installed, readAuth]);

  const stop = useCallback(() => { run.current++; try { sessionStorage.removeItem(RESUME); } catch {} setWork(null); setTerminal(false); }, []);
  // Leaving the screen only stops watching: an install goes on in the app and is picked up again on return.
  const resumed = useRef(false);
  useEffect(() => () => { run.current++; resumed.current = false; }, []);

  const connect = useCallback(async (id: string) => {
    const turn = ++run.current;
    const live = () => run.current === turn;
    const name = PROVIDER_LABEL[id] || id;
    try { sessionStorage.setItem(RESUME, id); } catch {}
    setFailed((current) => { const { [id]: _gone, ...rest } = current; return rest; });
    setTerminal(false);
    setWork({ id, stage: "install", note: tr("กำลังตรวจเครื่อง…") });
    const finish = async (job: Job, note: string) => {
      setWork({ id, stage: "install", note, job: job.id });
      while (job.status === "running") {
        await pause(1000);
        if (!live()) return job;
        job = (await api<Job[]>("/api/cli-installs")).find((j) => j.id === job.id) || { ...job, status: "failed" };
      }
      return job;
    };
    /** Installs one tool. The app installs one at a time, so a job that is already running is waited for first. */
    const install = async (tool: string, url: string, note: string) => {
      const busy = (await api<Job[]>("/api/cli-installs")).find((j) => j.status === "running");
      if (!live()) return false;
      let job = busy && await finish(busy, busy.cliId === tool ? note : tr("กำลังรอการติดตั้งอื่นให้เสร็จก่อน"));
      if (!live()) return false;
      if (job?.cliId !== tool) job = await finish(await post<Job>(url), note);
      if (!live()) return false;
      if (job.status !== "completed") throw new Error(tr("ติดตั้งไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วกดลองอีกครั้ง"));
      return true;
    };
    try {
      const [node, git] = await Promise.all([api<NodeStatus>("/api/node/status"), api<GitStatus>("/api/git/status")]);
      if (!live()) return;
      if (!node.ready && !await install("node", "/api/node/install", tr("กำลังเตรียมเครื่อง ขั้นนี้ทำแค่ครั้งแรก"))) return;
      if (git.required && !git.installed && !await install("git", "/api/git/install", tr("กำลังเตรียมเครื่อง ขั้นนี้ทำแค่ครั้งแรก"))) return;
      // Asked now, not taken from the screen: the AI may have been removed or installed since it was drawn.
      const current = await api<Cli[]>("/api/clis");
      if (!live()) return;
      if (!current.find((c) => c.id === id)?.available) {
        if (!await install(id, `/api/clis/${id}/install`, tr`กำลังติดตั้ง ${name}`)) return;
      }
      await refreshClis();
      if (!live()) return;
      if (id !== "opencode") {
        let status = await readAuth(id, true);
        if (!live()) return;
        if (status.status === "unknown" && !confirmed(id) && !UNCHECKED.includes(id)) {
          // Usually a check that took too long. Starting a sign-in throws away the one the AI already has
          // (Codex deletes it at once), so that is only done when the person asks for it.
          const again = await new Promise<boolean>((answer) => setWork({ id, stage: "signin", answer, note: "" }));
          if (!live()) return;
          if (!again) { try { localStorage.setItem(CONFIRMED + id, "1"); } catch {} }
        }
        if (status.status !== "authenticated" && !(status.status === "unknown" && confirmed(id))) {
          const session = await post<{ id: string }>(`/api/clis/${id}/login`, {});
          embeddedSignIns.add(session.id);
          if (!live()) return;
          // Without a way to check, the person follows the steps on screen and says when it is done.
          const byHand = status.status === "unknown";
          setTerminal(byHand);
          setWork({ id, stage: "signin", session: session.id, note: byHand
            ? tr("ทำตามขั้นตอนในช่องด้านล่าง เสร็จแล้วกด “เข้าสู่ระบบแล้ว”")
            : tr("เข้าสู่ระบบในเบราว์เซอร์ที่เปิดขึ้น เสร็จแล้วหน้านี้จะไปต่อเอง") });
          while (status.status !== "authenticated" && !confirmed(id)) {
            await pause(2500);
            if (!live()) return;
            status = await readAuth(id, true).catch(() => status);
            if (!live()) return;
          }
          void post(`/api/terminals/${session.id}/kill`).catch(() => {});
        }
      }
      void fetchModels(id, true).catch(() => {});
      stop();
      onChoose?.(id);
    } catch (error) {
      if (!live()) return;
      stop();
      setFailed((current) => ({ ...current, [id]: (error as Error).message || tr("เชื่อมต่อไม่สำเร็จ ลองอีกครั้ง") }));
    }
  }, [onChoose, readAuth, refreshClis, stop]);

  useEffect(() => {
    if (resumed.current || !clis.length) return;
    resumed.current = true;
    let id: string | null = null;
    try { id = sessionStorage.getItem(RESUME); } catch {}
    if (id && CONNECTABLE.includes(id)) void connect(id);
  }, [clis.length, connect]);

  const cancel = () => {
    if (work?.job) void post(`/api/cli-installs/${work.job}/cancel`).catch(() => {});
    if (work?.session) void post(`/api/terminals/${work.session}/kill`).catch(() => {});
    stop();
  };
  const confirmSignIn = (id: string) => {
    try { localStorage.setItem(CONFIRMED + id, "1"); } catch {}
    redraw((n) => n + 1);
  };

  if (!rows.length) return <p className="connect-loading" role="status"><LoaderCircle size={15} className="spin" /> {tr("กำลังโหลดรายชื่อ AI…")}</p>;
  return <ul className="connect-list" aria-label={tr("AI ที่เชื่อมต่อได้")}>
    {rows.map((cli) => {
      const { id } = cli, name = PROVIDER_LABEL[id] || cli.name, state = states[id], active = work?.id === id;
      const picked = !!onChoose && chosen === id && state === "ready";
      const problem = failed[id];
      return <li key={id} className={`connect-row ${active ? "is-working" : state}${picked ? " is-chosen" : ""}`} data-provider={id}>
        <div className="connect-main">
          <span className="connect-mark"><ProviderBadge provider={id} compact /></span>
          <div className="connect-name"><strong>{name}</strong><small>{about(id)}</small></div>
          {!active && state === "ready" && <span className="connect-ready"><Check size={15} aria-hidden="true" /> {tr("พร้อมใช้")}</span>}
          {active
            ? <button type="button" className="secondary" onClick={cancel}>{tr("ยกเลิก")}</button>
            : state === "ready"
              ? onChoose && <button type="button" className="secondary" aria-pressed={picked} onClick={() => onChoose(id)}>{picked ? tr("เลือกอยู่") : tr("เลือก")}</button>
              : <button type="button" className="secondary connect-button" disabled={!!work || state === "checking"} aria-label={problem ? tr`ลองเชื่อมต่อ ${name} อีกครั้ง` : tr`เชื่อมต่อ ${name}`} onClick={() => void connect(id)}>
                {state === "checking" ? <LoaderCircle size={14} className="spin" /> : problem ? <RefreshCw size={14} /> : <Plug size={14} />}
                {state === "checking" ? tr("กำลังตรวจ…") : problem ? tr("ลองอีกครั้ง") : tr("เชื่อมต่อ")}
              </button>}
        </div>
        {problem && !active && <p className="connect-problem" role="alert"><TriangleAlert size={14} aria-hidden="true" /> {problem}</p>}
        {active && work && <div className="connect-progress">
          <ol className="connect-track" aria-label={tr("ความคืบหน้า")}>
            {([["install", tr("ติดตั้ง")], ...(id === "opencode" ? [] : [["signin", tr("เข้าสู่ระบบ")]]), ["ready", tr("พร้อมใช้")]] as [string, string][]).map(([key, label]) =>
              <li key={key} className={key === work.stage ? "now" : key === "install" && work.stage === "signin" ? "done" : ""} aria-current={key === work.stage ? "step" : undefined}>{label}</li>)}
          </ol>
          {work.answer ? <>
            <p role="status">{tr("แอปยังเช็กบัญชีนี้ไม่ได้ ถ้าเคยเข้าสู่ระบบไว้แล้วใช้ต่อได้เลย การเข้าสู่ระบบใหม่จะแทนที่บัญชีเดิม")}</p>
            <div className="connect-answers"><button type="button" className="primary" onClick={() => work.answer!(false)}>{tr("ใช้บัญชีเดิม")}</button>
              <button type="button" className="secondary" onClick={() => work.answer!(true)}>{tr("เข้าสู่ระบบใหม่")}</button></div>
          </> : <p role="status"><LoaderCircle size={14} className="spin" aria-hidden="true" /> {work.note}</p>}
          {work.session && <>
            {auth[id]?.status !== "unknown" ? <button type="button" className="text-button" aria-expanded={terminal} onClick={() => setTerminal((open) => !open)}>
              <ChevronDown size={14} className={terminal ? "connect-open" : ""} /> {tr("เบราว์เซอร์ไม่เปิด หรือมีรหัสให้วาง")}</button>
              : <button type="button" className="primary" onClick={() => confirmSignIn(id)}><Check size={15} /> {tr("เข้าสู่ระบบแล้ว")}</button>}
            {terminal && <div className="connect-terminal"><Suspense fallback={null}><TerminalPane visible focused showHeader={false}
              tab={{ id: work.session, sessionId: work.session, authOnly: true, name, type: id, status: "running", view: "terminal" }}
              onFocus={() => {}} onClose={cancel} onExit={() => {}} registerSender={() => {}} /></Suspense></div>}
          </>}
        </div>}
      </li>;
    })}
  </ul>;
}

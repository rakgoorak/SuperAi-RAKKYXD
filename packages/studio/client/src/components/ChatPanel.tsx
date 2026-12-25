import { MessagesSquare, Plus, Sparkles } from "lucide-react";
import type { Cli, Run, Seat } from "../api";
import { HEADLESS, firstReady, seatFor } from "../providers";
import { SeatPicker } from "./SeatPicker";
import { ConfigShell } from "./ConfigShell";
import { useTeamDraft } from "./useTeamDraft";
import { ProviderAccess } from "./ProviderAccess";
import { ComparisonArena } from "./ComparisonArena";
import { tr } from '../i18n';

export { ComparisonArena };

export interface ChatConfig { panel: Seat[]; summarizer: Seat | null; style: "merge" | "best"; clarify?: boolean; }
const MAX_PANEL = 5;

function validSeat(s: any): s is Seat {
  return s && ["name", "provider", "model", "effort"].every((k) => typeof s[k] === "string");
}
function defaultConfig(clis: Cli[]): ChatConfig {
  const ready = HEADLESS.filter((id) => clis.some((c) => c.id === id && c.available));
  const id = ready[0] || HEADLESS[0];
  return { panel: [seatFor(id, "Main 1")], summarizer: null, style: "merge", clarify: false };
}

export function ChatConfigEditor({ workspaceId, clis, ollamaModels, disabled, onChange }: {
  workspaceId: string; clis: Cli[]; ollamaModels: string[]; disabled: boolean; onChange: (c: ChatConfig) => void;
}) {
  const key = `superai-chat-v1:${workspaceId}`;
  const team = useTeamDraft<ChatConfig>(key, () => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (saved && Array.isArray(saved.panel) && saved.panel.length && saved.panel.every(validSeat) && (saved.summarizer === null || validSeat(saved.summarizer))) return { ...saved, style: saved.style === "best" ? "best" : "merge" };
    } catch {}
    return defaultConfig(clis);
  }, onChange);
  const { config, saved, edit: setConfig } = team;
  const edit = (index: number, seat: Seat) => setConfig((c) => ({ ...c, panel: c.panel.map((s, i) => (i === index ? seat : s)) }));
  return (
    <ConfigShell label={tr("ตั้งค่าทีม Chat")} action={tr("เลือก AI")} title={<><MessagesSquare size={19} /> {tr("ทีม Chat")}</>}
      description={tr("เลือก AI ที่ร่วมตอบคำถามเดียวกัน และกำหนดว่าจะให้ใครสรุปผล")}
      summary={`${saved.panel.length} AI · ${saved.summarizer ? tr("มีผู้สรุป") : tr("แยกคำตอบ")}`}
      disabled={disabled} onOpen={team.begin} onSave={team.save} onCancel={team.cancel}>
      <section aria-label={tr("AI ที่ร่วมตอบ")}><h3>{tr("AI ที่ร่วมตอบ")}</h3>
      <p className="team-section-description">{tr("แต่ละตัวได้รับคำถามแยกกัน และใช้โควตาของตัวเอง")}</p>
      {config.panel.map((seat, index) => (
        <div className="seat-row" key={index}>
          <span className="seat-badge">Main {index + 1}</span>
          <SeatPicker seat={seat} label={`Main ${index + 1}`} clis={clis} ollamaModels={ollamaModels} disabled={disabled}
            onChange={(s) => edit(index, s)}
            onRemove={config.panel.length > 1 ? () => setConfig((c) => ({ ...c, panel: c.panel.filter((_, i) => i !== index) })) : undefined} />
        </div>
      ))}
      <button className="text-button add-seat" disabled={disabled || config.panel.length >= MAX_PANEL}
        onClick={() => setConfig((c) => ({ ...c, panel: [...c.panel, seatFor(firstReady(clis, c.panel.map((s) => s.provider.slice(4))) || HEADLESS[0], `Main ${c.panel.length + 1}`)] }))}>
        <Plus size={13} /> {tr("เพิ่ม Main (")}{config.panel.length}/{MAX_PANEL})
      </button>
      </section>
      <section aria-label={tr("สรุปคำตอบ")}><h3>{tr("สรุปคำตอบ")}</h3>
      <p className="team-section-description">{tr("เรียก AI เพิ่มอีกครั้งเพื่ออ่านคำตอบทั้งหมดและสรุปผล")}</p>
      <div className="summarizer-row">
        <label className="tool-permission">
          <input type="checkbox" checked={!!config.summarizer} disabled={disabled}
            onChange={(e) => setConfig((c) => ({ ...c, summarizer: e.target.checked ? c.panel[0] ? { ...c.panel[0], name: tr("ผู้สรุป") } : seatFor(HEADLESS[0], tr("ผู้สรุป")) : null }))} />
          {tr("ให้ AI สรุปผลรวม")}
        </label>
        {config.summarizer && (
          <select aria-label={tr("วิธีสรุป")} value={config.style} disabled={disabled} onChange={(e) => setConfig((c) => ({ ...c, style: e.target.value as ChatConfig["style"] }))}>
            <option value="merge">{tr("รวมทุกความเห็น")}</option>
            <option value="best">{tr("คัดส่วนที่ดี ตัดส่วนที่อ่อนออก")}</option>
          </select>
        )}
      </div>
      {config.summarizer && (
        <div className="seat-row">
          <span className="seat-badge"><Sparkles size={13} /> {tr("ผู้สรุป")}</span>
          <SeatPicker seat={config.summarizer} label={tr("ผู้สรุป")} clis={clis} ollamaModels={ollamaModels} disabled={disabled}
            onChange={(summarizer) => setConfig((c) => ({ ...c, summarizer }))} />
        </div>
      )}
      </section>
      <div className="team-access" aria-label={tr("ความพร้อมของทีม")}>{Array.from(new Set([...config.panel, ...(config.summarizer ? [config.summarizer] : [])].filter(s => s.provider.startsWith("cli:")).map(s => `${s.provider.slice(4)}:${s.accountId || ""}`))).map(provider => <ProviderAccess key={provider} provider={provider.split(":")[0]} accountId={provider.split(":")[1] || undefined} wsId={workspaceId} compact />)}</div>
      <div className="summarizer-row">
        <label className="tool-permission">
          <input type="checkbox" checked={config.clarify === true} disabled={disabled} onChange={(e) => setConfig((c) => ({ ...c, clarify: e.target.checked }))} />
          {tr("ถามกลับแบบมีตัวเลือกก่อนตอบเมื่อคำถามกำกวม (เหมือน Claude)")}
        </label>
      </div>
    </ConfigShell>
  );
}

export function ChatRunView({ run }: { run: Run }) {
  return <ComparisonArena run={run} />;
}

import { useCallback, useState } from "react";
import { FolderPlus, Languages, LoaderCircle, MessageSquare } from "lucide-react";
import type { Cli, Workspace } from "../api";
import { defaultsConfirmed, PROVIDER_LABEL } from "../providers";
import { CONNECTABLE, ConnectAi, type Connection } from "./ConnectAi";
import "../beginner-experience.css";
import { tr, useTranslation } from '../i18n';

/** `hasApi`: someone who chats with their own API key needs no CLI, and no Node for one. */
export function setupNeeded(clis: Cli[], workspaces: Workspace[], hasApi = false) {
  if (hasApi) return false;
  return !(clis[0]?.nodeReady ?? true) || !clis.some(c => CONNECTABLE.includes(c.id) && c.available) || !workspaces.length || !defaultsConfirmed();
}
interface Props {
  clis: Cli[]; workspaces: Workspace[]; workspaceId?: string;
  refreshClis: () => Promise<void>; addProject: () => void; onClose: () => void;
  /** Opens a chat with this AI. Without a folder it is a general chat. */
  onStart: (cliId: string, workspaceId: string) => Promise<void>;
}

/** The first screen of a new install: connect one AI, then start. A folder can wait. */
export function SetupGuide({ clis, workspaces, workspaceId, refreshClis, addProject, onClose, onStart }: Props) {
  const { locale, setLocale, languages } = useTranslation();
  const [connections, setConnections] = useState<Record<string, Connection>>({});
  const [chosen, setChosen] = useState("");
  const [folder, setFolder] = useState(workspaceId || "");
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState("");
  const onConnections = useCallback((state: Record<string, Connection>) => setConnections(state), []);
  const ready = CONNECTABLE.filter(id => connections[id] === "ready");
  const assistant = ready.includes(chosen) ? chosen : ready[0];
  const workspace = workspaces.find(w => w.id === folder);
  return <div className="setup-guide">
    <label className="setup-language"><Languages size={15} aria-hidden="true" />
      <select value={locale} onChange={(e) => setLocale(e.target.value as typeof locale)} aria-label="Language">
        {languages.map((lang) => <option key={lang.code} value={lang.code}>{lang.nativeName}</option>)}
      </select>
    </label>
    <ConnectAi clis={clis} refreshClis={refreshClis} chosen={assistant} onChoose={setChosen} onConnections={onConnections} />
    {ready.length > 0 && <div className="setup-folder">
      <label><span>{tr("ให้ AI ทำงานในโฟลเดอร์")}</span>
        <select aria-label={tr("โฟลเดอร์ทำงาน")} value={workspace ? folder : ""} onChange={event => setFolder(event.target.value)}>
          <option value="">{tr("ยังไม่เลือก คุยทั่วไปก่อน")}</option>
          {workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
      </label>
      <button type="button" className="text-button" onClick={addProject}><FolderPlus size={15} /> {tr("เพิ่มโฟลเดอร์")}</button>
    </div>}
    {problem && <p role="alert" className="connect-problem">{problem}</p>}
    <div className="dialog-footer setup-guide-footer">
      <button type="button" className="secondary" onClick={onClose}>{tr("ปิดไว้ก่อน")}</button>
      <div className="setup-start">
        {!assistant && <small>{tr("เชื่อมต่อ AI อย่างน้อยหนึ่งตัวก่อน")}</small>}
        <button type="button" className="primary" disabled={!assistant || starting} onClick={async () => {
          setStarting(true); setProblem("");
          try { await onStart(assistant, workspace ? folder : ""); }
          catch (error) { setProblem((error as Error).message || tr("เปิดห้องคุยไม่สำเร็จ ลองอีกครั้ง")); }
          finally { setStarting(false); }
        }}>{starting ? <LoaderCircle size={15} className="spin" /> : <MessageSquare size={15} />} {assistant ? tr`เริ่มแชตกับ ${PROVIDER_LABEL[assistant]}` : tr("เริ่มแชต")}</button>
      </div>
    </div>
  </div>;
}

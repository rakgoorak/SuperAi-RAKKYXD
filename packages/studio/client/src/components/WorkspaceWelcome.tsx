import { ArrowUpRight, MessageSquare, Users } from 'lucide-react';
import type { Cli } from '../api';
import { HEADLESS, readyApis, type CloudKeyStatus } from '../providers';
import { ProviderBadge } from './ProviderBadge';
import { useTranslation } from '../i18n';
import { tr } from '../i18n';

export function WorkspaceWelcome({ clis, apis, openSession, onMode, onConnect, provider, onProvider, disabled }: {
  clis: Cli[]; apis: CloudKeyStatus[]; openSession: (type?: string) => void; onMode: (mode: 'agent' | 'chat') => void;
  onConnect: () => void; provider: string; onProvider: (provider: string) => void; disabled?: boolean;
}) {
  const { t } = useTranslation();
  return <div className="workspace-welcome">
    <h2>{t('welcome.title', 'วันนี้อยากทำอะไร?')}</h2>
    <p>{t('welcome.subtitle', 'เลือกผู้ช่วย แล้วเริ่มพิมพ์ด้านล่างได้เลย')}</p>
    <div className="welcome-providers" aria-label={tr("เลือกผู้ช่วย AI")}>
      {clis.filter(cli => cli.id !== 'terminal').map(cli => <button key={cli.id} disabled={disabled} aria-pressed={HEADLESS.includes(cli.id) && provider === cli.id} onClick={() => !cli.available ? onConnect() : HEADLESS.includes(cli.id) ? onProvider(cli.id) : openSession(cli.id)}>
        <ProviderBadge provider={cli.id} />{!cli.available ? <small>{t('welcome.install', 'ติดตั้ง')}</small> : !HEADLESS.includes(cli.id) && <small>Terminal</small>}
      </button>)}
      {readyApis(apis).map(key => <button key={key.id} disabled={disabled} aria-pressed={provider === key.id} onClick={() => onProvider(key.id)}><ProviderBadge provider={key.id} /><small>API</small></button>)}
      <button disabled={disabled} onClick={() => openSession('terminal')} title={t('welcome.open_terminal_desc', 'หน้าต่างพิมพ์คำสั่ง สำหรับผู้ที่คุ้นเคยกับ Terminal')}>{t('welcome.open_terminal', 'เปิด Terminal')}<ArrowUpRight size={13} /></button>
    </div>
    <div className="welcome-workflows">
      <button disabled={disabled} onClick={() => onMode('agent')} title={t('welcome.agent_btn_desc', 'แบ่งงานให้ผู้ช่วยหลายตัว แล้วติดตามผลในหน้าเดียว')}><Users size={15} /><span>{t('welcome.agent_btn', 'ให้ทีม AI ช่วยลงมือทำ')}</span></button>
      <button disabled={disabled} onClick={() => onMode('chat')} title={t('welcome.chat_btn_desc', 'ถามหลาย AI พร้อมกัน แล้วเลือกแนวทางที่เหมาะ')}><MessageSquare size={15} /><span>{t('welcome.chat_btn', 'คุยและเปรียบเทียบคำตอบ')}</span></button>
    </div>
  </div>;
}

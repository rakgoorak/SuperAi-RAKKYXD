import { useState } from 'react';
import type { Cli } from '../api';
import { HEADLESS, isCloud, loadDefaults, readyApis, saveDefaults, useModels, type CloudKeyStatus } from '../providers';
import { providerIdentity } from '../providerIdentity';
import { ProviderBadge } from './ProviderBadge';
import { AccountPicker } from './AccountPicker';
import { ModelCombo } from './ModelCombo';
import { ComposerOptions } from './ComposerOptions';
import { ResponseStyleSelect } from './ResponseStyleSelect';
import type { ResponseStyle } from '../responseStyle';
import { tr } from '../i18n';

/** An API provider has no model of its own to fall back on like a CLI, so the model is chosen right here. */
function ApiModel({ provider, disabled }: { provider: string; disabled: boolean }) {
  const { list, refresh } = useModels(provider);
  const [model, setModel] = useState(() => loadDefaults()[provider]?.model || '');
  return <div className="chat-model-controls"><label>Model<ModelCombo label={tr`Model ของ ${providerIdentity(provider).label}`} value={model} options={list?.models || []} labels={list?.modelLabels}
    onOpen={refresh} placeholder={list?.models[0] && provider.startsWith('custom-') ? list.models[0] : tr("ใช้รุ่นเริ่มต้นได้")} disabled={disabled}
    onChange={value => { setModel(value); saveDefaults({ ...loadDefaults(), [provider]: { model: value.trim(), effort: '' } }); }} /></label></div>;
}

export function QuickChatControls({ clis, apis, provider, onProvider, accountId, onAccount, disabled, onSetup, style = 'normal', onStyle }: {
  clis: Cli[]; apis: CloudKeyStatus[]; provider: string; onProvider: (id: string) => void; disabled: boolean; onSetup: () => void; style?: ResponseStyle; onStyle?: (value: ResponseStyle) => void;
  accountId?: string; onAccount?: (id: string | undefined) => void;
}) {
  const ready = clis.filter(cli => cli.available && HEADLESS.includes(cli.id));
  const connected = readyApis(apis), any = ready.length + connected.length > 0;
  const defaults = loadDefaults()[provider];
  return <div className="quick-chat-controls">
    {provider && <ProviderBadge provider={provider} />}
    <label>{tr("ผู้ช่วย AI")}<select aria-label={tr("AI สำหรับบทสนทนาใหม่")} value={provider} onChange={event => onProvider(event.target.value)} disabled={disabled || !any}>
      {!any && <option value="">{tr("ยังไม่มี AI พร้อมใช้")}</option>}
      {ready.map(cli => <option key={cli.id} value={cli.id}>{providerIdentity(cli.id).label}</option>)}
      {connected.length > 0 && <optgroup label={tr("API ภายนอก (ใช้ key ของคุณ)")}>{connected.map(key => <option key={key.id} value={key.id}>{key.name}</option>)}</optgroup>}
    </select></label>
    {onAccount && <AccountPicker provider={provider} value={accountId} onChange={onAccount} disabled={disabled} label={tr("บัญชีสำหรับบทสนทนาใหม่")} />}
    {isCloud(provider) ? <ApiModel key={provider} provider={provider} disabled={disabled} />
      : <span className="quick-chat-model" title={tr("ใช้รุ่นและระดับการคิดจากการตั้งค่าของคุณ")}>{defaults?.model || tr("ใช้รุ่นที่ตั้งไว้")}</span>}
    <ComposerOptions label={tr("ตัวเลือกบทสนทนาใหม่")}>
      {onStyle && <ResponseStyleSelect value={style} onChange={onStyle} disabled={disabled} />}
      {provider && <><strong>{providerIdentity(provider).label}</strong><p>{providerIdentity(provider).connection}</p><p>{providerIdentity(provider).attachments}</p></>}
      <p>{tr("เริ่มด้วยสิทธิ์อ่านและวางแผน ปรับสิทธิ์แก้ไฟล์และรันคำสั่งได้ในห้องคุย")}</p>
      {!isCloud(provider) && <small>{tr("มุมมองนี้ใช้ CLI ความสามารถจึงอาจต่างจากแอป Desktop ของผู้ให้บริการ")}</small>}
    </ComposerOptions>
    {!any && <button type="button" className="text-button" disabled={disabled} onClick={onSetup}>{tr("เชื่อมต่อ AI")}</button>}
  </div>;
}

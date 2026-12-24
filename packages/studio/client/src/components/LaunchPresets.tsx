import { useState } from 'react';
import { X } from 'lucide-react';
import type { Cli } from '../api';
import { tr } from '../i18n';
export interface LaunchSeat { type: string; count: number; }
interface Preset { id: string; name: string; seats: LaunchSeat[]; }
/** Sets of AIs the user opens together often: one press fills in the numbers above. */
export function LaunchPresets({ clis, seats, onChoose, onError }: {
  clis: Cli[]; seats: LaunchSeat[]; onChoose: (seats: LaunchSeat[]) => void; onError: (text: string) => void;
}) {
  const [presets, setPresets] = useState<Preset[]>(() => {
    try { const data = JSON.parse(localStorage.getItem('superai-launch-presets-v1') || '[]');
      // Gemini CLI was retired; saved sets carry over to its replacement.
      if (Array.isArray(data)) for (const p of data) for (const s of p?.seats || []) if (s?.type === 'gemini') s.type = 'antigravity';
      return Array.isArray(data) ? data.filter(p => p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.seats) && p.seats.length && p.seats.every((s: LaunchSeat) => typeof s.type === 'string' && Number.isInteger(s.count) && s.count >= 1 && s.count <= 12)) : [];
    } catch { return []; }
  });
  const [name, setName] = useState<string | null>(null);
  const update = (next: Preset[]) => {
    try { localStorage.setItem('superai-launch-presets-v1', JSON.stringify(next)); setPresets(next); }
    catch { onError(tr("บันทึกชุดบนเครื่องไม่ได้")); }
  };
  const label = (list: LaunchSeat[]) => list.map(s => `${clis.find(c => c.id === s.type)?.name || s.type} ×${s.count}`).join(' + ');
  const total = seats.reduce((n, s) => n + s.count, 0);
  const same = (a: LaunchSeat[], b: LaunchSeat[]) => a.length === b.length && a.every(x => b.some(y => y.type === x.type && y.count === x.count));
  const canSave = total > 1 && !presets.some(p => same(p.seats, seats));
  if (!presets.length && !canSave) return null;
  return <section className="launch-presets" aria-label={tr("ชุดที่บันทึกไว้")}>
    {presets.length > 0 && <><span>{tr("ชุดที่บันทึกไว้")}</span>{presets.map(p => <div className="preset-card" key={p.id}>
      <button type="button" title={label(p.seats)} disabled={p.seats.some(s => !clis.find(c => c.id === s.type)?.available)} onClick={() => onChoose(p.seats)}>{p.name}</button>
      <button type="button" className="preset-remove" title={tr`ลบชุด ${p.name}`} aria-label={tr`ลบชุด ${p.name}`} onClick={() => update(presets.filter(x => x.id !== p.id))}><X size={12} /></button>
    </div>)}</>}
    {name === null ? canSave && <button type="button" className="text-button" onClick={() => setName('')}>{tr("บันทึกชุดนี้ไว้ใช้อีก")}</button>
      : <form className="preset-save" onSubmit={e => { e.preventDefault(); if (!name.trim()) return; update([...presets, { id: crypto.randomUUID(), name: name.trim(), seats }]); setName(null); }}>
        <input autoFocus aria-label={tr("ชื่อชุด")} placeholder={tr("เช่น ทีมสร้างเว็บไซต์")} maxLength={60} value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setName(null); } }} />
        <button className="secondary compact" disabled={!name.trim()}>{tr("บันทึกชุด")}</button></form>}
  </section>;
}

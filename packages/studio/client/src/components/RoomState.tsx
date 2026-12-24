import type { RoomState } from '../roomState';
import { tr } from '../i18n';

/** The mark after a room's name, everywhere a room is listed. */
export function RoomDot({ state }: { state: RoomState }) {
  if (!state) return null;
  const label = state === 'waiting' ? tr("รอคุณตอบ") : state === 'working' ? tr("AI กำลังทำงาน") : state === 'done' ? tr("ทำเสร็จแล้ว ยังไม่ได้เปิดดู")
    : state === 'error' ? tr("เกิดปัญหา") : tr("หยุดอยู่");
  return <span className={`room-dot ${state}`} role="img" aria-label={label} title={label} />;
}

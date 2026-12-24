import type { Session } from './api';
import { paneView } from './paneView';

/** What a room needs the user to know: the AI is answering, it waits for an answer, it finished while
 *  the user looked elsewhere, or something broke. A quiet room shows nothing. */
export type RoomState = 'waiting' | 'working' | 'done' | 'error' | 'off' | '';

export function roomState(room: Pick<Session, 'status' | 'activity' | 'agentType' | 'view'>, finished = false): RoomState {
  if (room.activity) return room.activity;
  if (room.status === 'error') return 'error';
  if (finished) return 'done';
  return room.status !== 'running' && paneView(room) !== 'chat' ? 'off' : '';
}

/** Rooms whose AI stopped working since the last look, except the ones the user is looking at. */
export function finishedRooms(before: Map<string, string | undefined>, rooms: Pick<Session, 'id' | 'activity'>[], watching: Set<string>): string[] {
  return rooms.filter(room => before.get(room.id) === 'working' && !room.activity && !watching.has(room.id)).map(room => room.id);
}

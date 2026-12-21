import type { CharacterId } from './config';

export type Phase = 'LOBBY' | 'CATEGORY_VOTE';
export interface PlayerView {
  id: string;
  name: string;
  characterId: CharacterId | null;
  connected: boolean;
}
export interface RoomView {
  code: string;
  phase: Phase;
  phaseId: number;
  version: number;
  partyNumber: number;
  deadline: number | null;
  serverTime: number;
  players: PlayerView[];
  canStart: boolean;
  startBlock: string | null;
}
export type Session = { role: 'display' | 'player'; code: string; token: string };
export type ClientCommand =
  | { type: 'create'; token: string }
  | { type: 'resume'; session: Session }
  | { type: 'join'; code: string; name: string; token: string }
  | { type: 'select'; characterId: CharacterId; phaseId: number }
  | { type: 'hold.begin' | 'hold.complete' | 'hold.cancel'; phaseId: number; holdId: string }
  | { type: 'leave' };
export type ClientMessage = ClientCommand & { requestId: string };
export type ErrorCode = 'BAD_REQUEST' | 'ROOM_NOT_FOUND' | 'SESSION_EXPIRED' | 'ROOM_FULL'
  | 'GAME_RUNNING' | 'UNAUTHORIZED' | 'CHARACTER_TAKEN' | 'INVALID_PHASE'
  | 'NOT_READY' | 'HOLD_TOO_SHORT' | 'HOLD_EXPIRED';
export interface Ack {
  type: 'ack';
  requestId: string;
  ok: boolean;
  error?: { code: ErrorCode; message: string };
  session?: Session;
}
export type ServerMessage = Ack | {
  type: 'state';
  room: RoomView;
  self: { playerId: string } | null;
} | { type: 'session.replaced' };

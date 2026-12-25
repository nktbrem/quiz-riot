import type { CharacterId } from './config';

export type Phase = 'LOBBY' | 'CATEGORY_VOTE' | 'CATEGORY_RESULT' | 'CHOICE_REVEAL' | 'ROUND_RESULT' | 'INTERMISSION' | 'FINAL_SETUP' | 'WINNER' | 'QUESTION_READ' | 'QUESTION_ANSWER' | 'ANSWER_REVEAL' | 'SCORE';
export interface PlayerView {
  id: string;
  name: string;
  characterId: CharacterId | null;
  connected: boolean;
  score: number;
  answered: boolean;
}
export interface RoomView {
  code: string;
  phase: Phase;
  phaseId: number;
  version: number;
  partyNumber: number;
  roundNumber: number;
  questionNumber: number;
  final: boolean;
  winnerId: string | null;
  stalled: boolean;
  tiers: Record<string,number>;
  votes: Record<string,string>;
  totalRounds: number;
  deadline: number | null;
  serverTime: number;
  players: PlayerView[];
  categories: { name: string; votes: number | null }[];
  voteCount: number;
  votedCategory: string | null;
  question: { category: string; id: string; text: string; options: string[]; correctOption: number | null; explanation: string | null } | null;
  results: { playerId: string; option: number | null; correct: boolean; points: number }[];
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
  | { type: 'vote'; phaseId: number; category: string }
  | { type: 'answer'; phaseId: number; questionId: string; option: number }
  | { type: 'leave' };
export type ClientMessage = ClientCommand & { requestId: string };
export type ErrorCode = 'BAD_REQUEST' | 'ROOM_NOT_FOUND' | 'SESSION_EXPIRED' | 'ROOM_FULL'
  | 'GAME_RUNNING' | 'UNAUTHORIZED' | 'CHARACTER_TAKEN' | 'INVALID_PHASE'
  | 'NOT_READY' | 'HOLD_TOO_SHORT' | 'HOLD_EXPIRED' | 'ALREADY_ANSWERED' | 'ALREADY_VOTED';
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
  self: { playerId: string; answer: number | null; vote: string | null } | null;
} | { type: 'session.replaced' };

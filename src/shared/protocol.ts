import type { CharacterId } from './config';

export type CategoryId = 'space' | 'animals' | 'math' | 'words' | 'calendar';
export type Phase = 'LOBBY' | 'CATEGORY_VOTE' | 'CATEGORY_RESULT' | 'CHOICE_REVEAL' | 'ROUND_RESULT' | 'INTERMISSION' | 'MINI_PLAY' | 'MINI_REVEAL' | 'MINI_RESULT' | 'FINAL_SETUP' | 'WINNER' | 'QUESTION_READ' | 'QUESTION_ANSWER' | 'ANSWER_REVEAL' | 'SCORE';
export interface PlayerView {
  id: string;
  name: string;
  characterId: CharacterId | null;
  connected: boolean;
  score: number;
  answered: boolean;
}
export type MiniInput =
  | { kind: 'trueFalse'; choice: boolean }
  | { kind: 'timeline'; order: string[]; confirmed: boolean };

export type MiniView = {
  points: Record<string, number>;
  ready: number;
} & (
  | { kind: 'trueFalse'; number: number; total: number; text: string;
      solution: {truth: boolean; detail: string} | null }
  | { kind: 'timeline'; cards: {id: string; text: string; year?: number}[] }
);

export type TestStage = 'round' | 'vote' | 'final' | MiniView['kind'];
export type HostAction = TestStage | 'stop';

export interface RoomView {
  testStage: TestStage | null;
  mini: MiniView | null;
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
  votes: Record<string,CategoryId>;
  totalRounds: number;
  deadline: number | null;
  serverTime: number;
  players: PlayerView[];
  categories: { id: CategoryId; votes: number | null }[];
  voteCount: number;
  votedCategory: CategoryId | null;
  question: { category: CategoryId | 'final'; id: string; text: string; options: string[]; correctOption: number | null; explanation: string | null } | null;
  results: { playerId: string; option: number | null; correct: boolean; points: number }[];
  canStart: boolean;
  startBlock: 'running' | 'minimum' | 'offline' | 'characters' | null;
}
export type Session = { role: 'display' | 'player'; code: string; token: string };
export type ClientCommand =
  | { type: 'host'; phaseId: number; action: HostAction }
  | { type: 'create'; token: string }
  | { type: 'resume'; session: Session }
  | { type: 'join'; code: string; name: string; token: string }
  | { type: 'select'; characterId: CharacterId; phaseId: number }
  | { type: 'hold.begin' | 'hold.complete' | 'hold.cancel'; phaseId: number; holdId: string }
  | { type: 'vote'; phaseId: number; category: CategoryId }
  | { type: 'mini'; phaseId: number; input: MiniInput }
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
  self: { miniInput: MiniInput | null; playerId: string; answer: number | null; vote: CategoryId | null } | null;
} | { type: 'session.replaced' };

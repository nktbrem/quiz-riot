import { categories, QUESTIONS } from './questions';
import { randomInt, randomUUID } from 'node:crypto';
import { CHARACTERS, CONFIG, type CharacterId } from '../shared/config';
import type { ErrorCode, Phase, PlayerView, RoomView } from '../shared/protocol';

export class RuleError extends Error {
  constructor(public code: ErrorCode, message: string) { super(message); }
}
type Player = PlayerView & { token: string; connection: string | null; disconnectedAt: number | null };
type Hold = { id: string; beganAt: number; rosterRevision: number; completed: boolean };
export class Room {
  readonly players = new Map<string, Player>();
  phase: Phase = 'LOBBY';
  phaseId = 1;
  version = 1;
  partyNumber = 0;
  deadline: number | null = null;
  displayConnection: string | null = null;
  private votes = new Map<string, string>();
  private votedCategory: string | null = null;
  private nextQuestion = new Map<string, number>();
  private question: typeof QUESTIONS[number] | null = null;
  private answers = new Map<string, { option: number; points: number }>();
  private answerStartedAt = 0;
  private rosterRevision = 0;
  private holds = new Map<string, Hold>();

  constructor(readonly code: string, readonly displayToken: string) {}

  private changed(rosterChanged = false) {
    this.version++;
    if (rosterChanged) { this.rosterRevision++; this.holds.clear(); }
  }

  get startBlock(): string | null {
    if (this.phase !== 'LOBBY') return 'Партия уже началась';
    if (this.players.size < CONFIG.minPlayers) return 'Нужно минимум 2 игрока';
    if ([...this.players.values()].some(p => !p.connected)) return 'Ожидаем переподключения игроков';
    if ([...this.players.values()].some(p => !p.characterId)) return 'Все должны выбрать персонажей';
    return null;
  }

  snapshot(now: number): RoomView {
    const revealed = this.phase === 'ANSWER_REVEAL' || this.phase === 'SCORE';
    const q = this.question;
    return {
      code: this.code, phase: this.phase, phaseId: this.phaseId, version: this.version,
      partyNumber: this.partyNumber, deadline: this.deadline, serverTime: now,
      players: [...this.players.values()].map(({id, name, characterId, connected, score}) => ({id, name, characterId, connected, score, answered: this.answers.has(id)})),
      categories: categories.map(name => ({ name, votes: this.votedCategory ? this.countVotes(name) : null })),
      voteCount: this.votes.size, votedCategory: this.votedCategory,
      question: q ? { category: q.category, id: q.id, text: q.text, options: [...q.options], correctOption: revealed ? q.correctOption : null, explanation: revealed ? q.explanation : null } : null,
      results: revealed ? [...this.players.keys()].map(playerId => {
        const a = this.answers.get(playerId);
        return { playerId, option: a?.option ?? null, correct: a?.option === q?.correctOption, points: a?.points ?? 0 };
      }) : [],
      canStart: this.startBlock === null, startBlock: this.startBlock,
    };
  }

  findByToken(token: string) { return [...this.players.values()].find(p => p.token === token); }
  player(id: string) {
    const p = this.players.get(id);
    if (!p) throw new RuleError('SESSION_EXPIRED', 'Участник больше не в комнате');
    return p;
  }
  join(name: string, token: string, connection: string, now: number) {
    this.tick(now);
    // A replay of an acknowledged (or lost-ack) join is a resume, not a second player.
    const existing = this.findByToken(token);
    if (existing) { this.reconnect(existing.id, connection); return existing; }
    this.assertLobby();
    if (this.players.size >= CONFIG.maxPlayers) throw new RuleError('ROOM_FULL', 'В комнате уже 8 игроков');
    const clean = name.trim();
    if (!clean || Array.from(clean).length > CONFIG.maxNameLength) {
      throw new RuleError('BAD_REQUEST', 'Имя должно содержать от 1 до 20 символов');
    }
    const p: Player = { id: randomUUID(), token, name: clean, characterId: null,
      connected: true, connection, disconnectedAt: null, score: 0, answered: false };
    this.players.set(p.id, p); this.changed(true); return p;
  }
  reconnect(id: string, connection: string) {
    const p = this.player(id);
    if (p.connection !== connection || !p.connected) {
      p.connection = connection; p.connected = true; p.disconnectedAt = null;
      this.changed(true);
    }
    return p;
  }
  disconnect(id: string, connection: string, now: number) {
    const p = this.players.get(id);
    if (p?.connection !== connection) return;
    p.connected = false; p.connection = null; p.disconnectedAt = now;
    this.changed(true);
  }
  select(id: string, characterId: CharacterId, phaseId: number) {
    this.assertLobby(phaseId);
    const p = this.player(id);
    if (!CHARACTERS.some(c => c.id === characterId)) throw new RuleError('BAD_REQUEST', 'Такого персонажа нет');
    if (p.characterId === characterId) return;
    if ([...this.players.values()].some(other => other.id !== id && other.characterId === characterId)) {
      throw new RuleError('CHARACTER_TAKEN', 'Этот персонаж уже занят');
    }
    p.characterId = characterId; this.changed(true);
  }
  leave(id: string) {
    this.assertLobby();
    this.player(id);
    this.players.delete(id);
    this.changed(true);
  }
  beginHold(id: string, holdId: string, phaseId: number, now: number) {
    this.assertLobby(phaseId); this.player(id);
    if (this.startBlock) throw new RuleError('NOT_READY', this.startBlock);
    if (this.holds.get(id)?.id === holdId) return;
    this.holds.set(id, { id: holdId, beganAt: now, rosterRevision: this.rosterRevision, completed: false });
  }
  cancelHold(id: string, holdId: string) {
    if (this.holds.get(id)?.id === holdId) this.holds.delete(id);
  }
  completeHold(id: string, holdId: string, phaseId: number, now: number) {
    this.assertLobby(phaseId);
    const hold = this.holds.get(id);
    if (!hold || hold.id !== holdId || hold.rosterRevision !== this.rosterRevision) {
      throw new RuleError('HOLD_EXPIRED', 'Состав лобби изменился. Удерживайте кнопку снова');
    }
    if (now - hold.beganAt < CONFIG.startHoldMs) throw new RuleError('HOLD_TOO_SHORT', 'Удерживайте кнопку две секунды');
    if (this.startBlock) throw new RuleError('NOT_READY', this.startBlock);
    hold.completed = true;
    if ([...this.holds.values()].filter(h => h.completed).length < 2) return;
    this.partyNumber++;
    this.answers.clear();
    for (const p of this.players.values()) p.score = 0;
    this.transition('CATEGORY_VOTE', now + CONFIG.categoryVoteMs);
  }
  privateVote(id: string) { return this.votes.get(id) ?? null; }

  private countVotes(name: string) {
    return [...this.votes.values()].filter(v => v === name).length;
  }

  private finishVote(at: number) {
    const max = Math.max(...categories.map(name => this.countVotes(name)));
    const leaders = categories.filter(name => this.countVotes(name) === max);
    this.votedCategory = leaders[randomInt(leaders.length)];
    const drawMs = leaders.length > 1 ? CONFIG.categoryDrawMs : 0;
    this.transition('CATEGORY_RESULT', at + drawMs + CONFIG.categoryResultMs);
  }

  private beginQuestion(at: number) {
    const category = this.votedCategory!;
    const pool = QUESTIONS.filter(q => q.category === category);
    const index = this.nextQuestion.get(category) ?? 0;
    this.question = pool[index];
    this.nextQuestion.set(category, (index + 1) % pool.length);
    this.transition('QUESTION_READ', at + CONFIG.questionReadMs);
  }

  vote(id: string, category: string, phaseId: number, now: number) {
    this.tick(now);
    this.player(id);
    if (phaseId !== this.phaseId || this.phase !== 'CATEGORY_VOTE')
      throw new RuleError('INVALID_PHASE', 'Время выбора истекло');
    if (!categories.includes(category)) throw new RuleError('BAD_REQUEST', 'Такой категории нет');
    if (this.votes.has(id)) throw new RuleError('ALREADY_VOTED', 'Ваш голос уже принят');
    this.votes.set(id, category);
    if (this.votes.size === this.players.size) return this.finishVote(now);
    this.changed();
  }
  private transition(phase: Phase, deadline: number | null) {
    this.phase = phase; this.phaseId++; this.deadline = deadline; this.changed(true);
  }
  private assertLobby(phaseId?: number) {
    if (phaseId !== undefined && phaseId !== this.phaseId)
      throw new RuleError('INVALID_PHASE', 'Эта фаза уже закончилась');
    if (this.phase !== 'LOBBY') throw new RuleError('GAME_RUNNING', 'Партия уже началась');
  }
  privateAnswer(id: string) { return this.answers.get(id)?.option ?? null; }
  answer(id: string, questionId: string, option: number, phaseId: number, now: number) {
    this.tick(now);
    this.player(id);
    if (this.phase !== 'QUESTION_ANSWER' || phaseId !== this.phaseId || questionId !== this.question?.id)
      throw new RuleError('INVALID_PHASE', 'Время ответа ещё не началось или уже закончилось');
    if (!Number.isInteger(option) || option < 0 || option >= this.question.options.length)
      throw new RuleError('BAD_REQUEST', 'Выберите один из вариантов ответа');
    const existing = this.answers.get(id);
    if (existing) {
      if (existing.option === option) return;
      throw new RuleError('ALREADY_ANSWERED', 'Ответ уже принят и не может быть изменён');
    }
    const bonus = Math.floor(50 * Math.max(0, 1 - (now - this.answerStartedAt) / CONFIG.questionAnswerMs));
    this.answers.set(id, { option, points: option === this.question.correctOption ? 100 + bonus : 0 });
    this.changed();
    if (this.answers.size === this.players.size) this.reveal(now);
  }
  private reveal(now: number) {
    for (const [id, a] of this.answers) this.player(id).score += a.points;
    this.transition('ANSWER_REVEAL', now + CONFIG.answerRevealMs);
  }
  tick(now: number) {
    while (this.phase !== 'LOBBY' && this.deadline !== null && now >= this.deadline) {
      const at = this.deadline;
      if (this.phase === 'CATEGORY_VOTE') {
        this.finishVote(at);
      } else if (this.phase === 'CATEGORY_RESULT') {
        this.beginQuestion(at);
      } else if (this.phase === 'QUESTION_READ') {
        this.answerStartedAt = at;
        this.transition('QUESTION_ANSWER', at + CONFIG.questionAnswerMs);
      } else if (this.phase === 'QUESTION_ANSWER') {
        this.reveal(at);
      } else if (this.phase === 'ANSWER_REVEAL') {
        this.transition('SCORE', at + CONFIG.scoreMs);
      } else {
        this.votes.clear();
        this.votedCategory = null;
        this.question = null;
        this.answers.clear();
        for (const p of this.players.values()) {
          p.characterId = null;
          if (!p.connected) p.disconnectedAt = now;
        }
        this.transition('LOBBY', null);
      }
    }
    if (this.phase === 'LOBBY') {
      let removed = false;
      for (const [id, p] of this.players) {
        if (!p.connected && p.disconnectedAt !== null && now - p.disconnectedAt >= CONFIG.lobbyReconnectGraceMs) {
          this.players.delete(id); removed = true;
        }
      }
      if (removed) this.changed(true);
    }
  }
}

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makeRoomCode(existing: ReadonlyMap<string, unknown>) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const code = Array.from({length: CONFIG.codeLength}, () => alphabet[randomInt(alphabet.length)]).join('');
    if (!existing.has(code)) return code;
  }
  throw new Error('Room code space temporarily exhausted');
}

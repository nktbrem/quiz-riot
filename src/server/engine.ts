import { statements, timelines, correctPairs } from './miniGames';
import { categories, MAIN, FINALS } from './questions';
import { randomInt, randomUUID } from 'node:crypto';
import { CHARACTERS, CONFIG, type CharacterId } from '../shared/config';
import type { CategoryId, HostAction, TestStage, ErrorCode, MiniInput, MiniView, Phase, PlayerView, RoomView } from '../shared/protocol';

export class RuleError extends Error {
  constructor(public code: ErrorCode, message: string) { super(message); }
}
type Player = PlayerView & { token: string; connection: string | null; disconnectedAt: number | null };
type Hold = { id: string; beganAt: number; rosterRevision: number; completed: boolean };
function shuffle<T>(input: T[]) {
  const values = [...input];
  for (let i=values.length-1;i>0;i--) {
    const j=randomInt(i+1);
    [values[i],values[j]]=[values[j],values[i]];
  }
  return values;
}

export class Room {
  readonly players = new Map<string, Player>();
  phase: Phase = 'LOBBY';
  phaseId = 1;
  version = 1;
  partyNumber = 0;
  private roundNumber = 0;
  private testStage: TestStage | null = null;
  deadline: number | null = null;
  displayConnection: string | null = null;
  private miniQueue: MiniView['kind'][] = [];
  private mini: null
    | {kind:'trueFalse'; items:typeof statements; index:number}
    | {kind:'timeline'; events:typeof timelines[number]; cards:{id:string;text:string}[]} = null;
  private miniInputs = new Map<string, MiniInput>();
  private miniPoints = new Map<string, number>();
  private votes = new Map<string, CategoryId>();
  private votedCategory: CategoryId | null = null;
  private offered: CategoryId[] = [];
  private used = new Set<CategoryId>();
  private deck: typeof MAIN = [];
  private questionNumber = 0;
  private final = false;
  private tiers = new Map<string,number>();
  private winnerId: string | null = null;
  private stalled = 0;
  private question: typeof MAIN[number] | null = null;
  private answers = new Map<string, { option: number; points: number }>();
  private rosterRevision = 0;
  private holds = new Map<string, Hold>();

  constructor(readonly code: string, readonly displayToken: string) {}

  private changed(rosterChanged = false) {
    this.version++;
    if (rosterChanged) { this.rosterRevision++; this.holds.clear(); }
  }

  get startBlock(): RoomView['startBlock'] {
    if (this.phase !== 'LOBBY') return 'running';
    if (this.players.size < CONFIG.minPlayers) return 'minimum';
    if ([...this.players.values()].some(p => !p.connected)) return 'offline';
    if ([...this.players.values()].some(p => !p.characterId)) return 'characters';
    return null;
  }

  snapshot(now: number): RoomView {
    const revealed = this.phase === 'ANSWER_REVEAL' || this.phase === 'SCORE';
    const q = this.question;
    return {
      testStage: this.testStage, mini: this.miniSnapshot(),
      code: this.code, phase: this.phase, phaseId: this.phaseId, version: this.version,
      questionNumber: this.questionNumber, final: this.final,
      tiers: Object.fromEntries(this.tiers), votes: Object.fromEntries(this.votes),
      winnerId: this.phase === 'WINNER' ? this.winnerId : null,
      stalled: this.stalled >= CONFIG.stalledLimit,
      roundNumber: this.roundNumber, totalRounds: this.testStage ? 1 : CONFIG.roundsPerParty,
      partyNumber: this.partyNumber, deadline: this.deadline, serverTime: now,
      players: [...this.players.values()].map(({id, name, characterId, connected, score}) => ({id, name, characterId, connected, score, answered: this.answers.has(id)})),
      categories: this.offered.map(id => ({ id, votes: this.countVotes(id) })),
      voteCount: this.votes.size, votedCategory: this.votedCategory,
      question: q ? { category: q.category, id: q.id, text: q.text, options: this.phase === 'QUESTION_READ' ? [] : [...q.options], correctOption: revealed ? q.correctOption : null, explanation: revealed ? q.explanation : null } : null,
      results: revealed || this.phase === 'CHOICE_REVEAL' ? [...this.players.keys()].map(playerId => {
        const a = this.answers.get(playerId);
        return { playerId, option: a?.option ?? null, correct: revealed && a?.option === q?.correctOption, points: revealed ? a?.points ?? 0 : 0 };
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
    this.tick(now);
    if (this.phase === 'QUESTION_ANSWER' && this.allAnswered())
      this.transition('CHOICE_REVEAL',now + CONFIG.choiceRevealMs);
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
    if (this.startBlock) throw new RuleError('NOT_READY', 'Комната ещё не готова к старту');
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
    if (this.startBlock) throw new RuleError('NOT_READY', 'Комната ещё не готова к старту');
    hold.completed = true;
    if ([...this.holds.values()].filter(h => h.completed).length < 2) return;
    this.partyNumber++;
    this.miniQueue = shuffle([...new Set(CONFIG.miniGames)]);
    this.used.clear();
    for (const p of this.players.values()) p.score = 0;
    this.beginRound(now);
  }

  hostAction(action: HostAction, phaseId: number, now: number) {
    this.tick(now);
    if (this.phaseId !== phaseId)
      throw new RuleError('INVALID_PHASE','Этап уже сменился. Повторите действие');
    if (action === 'stop') {
      if (this.phase === 'LOBBY') throw new RuleError('INVALID_PHASE','Игра уже остановлена');
      return this.finishParty(now,true);
    }
    if (action !== 'round' && action !== 'vote' && action !== 'final' &&
        action !== 'timeline' && action !== 'trueFalse')
      throw new RuleError('BAD_REQUEST','Неизвестный этап');
    if (![...this.players.values()].some(p=>p.connected))
      throw new RuleError('NOT_READY','Подключите хотя бы один телефон');

    this.resetGame(now,true);
    this.testStage = action;
    const available = CHARACTERS.filter(c=>![...this.players.values()].some(p=>p.characterId===c.id));
    for (const p of this.players.values()) {
      if (p.connected && !p.characterId) p.characterId = available.shift()!.id;
    }
    if (action === 'vote') return this.beginRound(now);
    this.roundNumber = 1;
    if (action === 'final') return this.startFinal(now);
    if (action === 'round') {
      const pool = this.availableCategories();
      this.prepareQuestions(pool[randomInt(pool.length)]);
      return this.beginQuestion(now);
    }
    this.miniQueue = [action];
    this.startMini(now);
  }

  private availableCategories() {
    return categories.filter(name => !this.used.has(name) &&
      MAIN.filter(q => q.category === name).length >= CONFIG.questionsPerRound);
  }

  private beginRound(now: number) {
    this.roundNumber++;
    this.questionNumber = 0;
    this.votes.clear();
    this.votedCategory = null;
    this.offered = shuffle(this.availableCategories()).slice(0,3);
    this.transition('CATEGORY_VOTE', now + CONFIG.categoryVoteMs);
  }
  privateVote(id: string) { return this.votes.get(id) ?? null; }

  private countVotes(name: string) {
    return [...this.votes.values()].filter(v => v === name).length;
  }


  private finishVote(at: number) {
    const max = Math.max(...this.offered.map(name => this.countVotes(name)));
    const leaders = this.offered.filter(name => this.countVotes(name) === max);
    this.prepareQuestions(leaders[randomInt(leaders.length)]);
    const drawMs = leaders.length > 1 ? CONFIG.categoryDrawMs : 0;
    this.transition('CATEGORY_RESULT', at + drawMs + CONFIG.categoryResultMs);
  }

  private prepareQuestions(category: CategoryId) {
    this.votedCategory = category;
    this.used.add(category);
    this.deck = shuffle(MAIN.filter(q => q.category === category));
  }

  private beginQuestion(at: number) {
    this.answers.clear();
    this.questionNumber++;
    this.question = this.deck.pop() ?? reserveQuestion(this.questionNumber);
    const readMs = 1000 * (2 + Math.ceil(Array.from(this.question.text).length / 25));
    this.transition('QUESTION_READ', at + Math.min(CONFIG.readMaxMs, Math.max(CONFIG.readMinMs,readMs)));
  }

  vote(id: string, category: CategoryId, phaseId: number, now: number) {
    this.tick(now);
    this.player(id);
    if (phaseId !== this.phaseId || this.phase !== 'CATEGORY_VOTE')
      throw new RuleError('INVALID_PHASE', 'Время выбора истекло');
    if (!this.offered.includes(category)) throw new RuleError('BAD_REQUEST', 'Такой категории нет');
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
    const bonus = Math.round(50 * (this.deadline! - now) / CONFIG.questionAnswerMs);
    this.answers.set(id, { option, points: !this.final && option === this.question.correctOption ? 100 + bonus : 0 });
    this.changed();
    if (this.allAnswered()) this.transition('CHOICE_REVEAL',now + CONFIG.choiceRevealMs);
  }

  private allAnswered() {
    return this.answers.size > 0 && [...this.players.values()].every(p => !p.connected || this.answers.has(p.id));
  }

  private startMini(at: number) {
    const kind = this.miniQueue.pop();
    if (!kind) return this.beginRound(at);
    if (kind === 'trueFalse') {
      this.mini = {kind, items:shuffle(statements).slice(0,CONFIG.statementCount), index:0};
    } else {
      const events = timelines[randomInt(timelines.length)];
      const cards = shuffle(events).map(({id,text})=>({id,text}));
      if (cards.every((card,i)=>card.id===events[i].id)) cards.reverse();
      this.mini = {kind, events, cards};
    }
    this.miniPoints = new Map([...this.players.keys()].map(id=>[id,0]));
    this.transition('INTERMISSION', at + CONFIG.miniIntroMs);
  }

  private miniSnapshot(): MiniView | null {
    const game = this.mini;
    if (!game) return null;
    const reveal = this.phase === 'MINI_REVEAL';
    const visible = reveal || this.phase === 'MINI_PLAY';
    const ready = [...this.miniInputs.values()].filter(a=>a.kind==='trueFalse'||a.confirmed).length;
    const common = {points:Object.fromEntries(this.miniPoints), ready};
    if (game.kind === 'timeline') {
      const cards = reveal ? game.events : visible ? game.cards : [];
      return {...common, kind:game.kind, cards:cards.map(card=>({...card}))};
    }
    const {text,truth,detail} = game.items[game.index];
    return {...common, kind:game.kind, number:game.index+1, total:game.items.length,
      text:visible ? text : '', solution:reveal ? {truth,detail} : null};
  }

  privateMini(id: string) {
    return this.miniInputs.get(id) ?? null;
  }

  submitMini(id: string, input: MiniInput, phaseId: number, now: number) {
    this.tick(now);
    this.player(id);
    const game = this.mini;
    if (!game || this.phase !== 'MINI_PLAY' || this.phaseId !== phaseId)
      throw new RuleError('INVALID_PHASE','Время для этого задания истекло');
    const previous = this.miniInputs.get(id);
    if (game.kind === 'trueFalse' && input?.kind === game.kind && typeof input.choice === 'boolean') {
      if (previous?.kind === 'trueFalse') {
        if (previous.choice === input.choice) return;
        throw new RuleError('ALREADY_ANSWERED','Ответ уже принят');
      }
      this.miniInputs.set(id,{kind:game.kind,choice:input.choice});
    } else if (game.kind === 'timeline' && input?.kind === game.kind &&
      typeof input.confirmed === 'boolean' && Array.isArray(input.order) &&
      input.order.length === game.cards.length && game.cards.every(c=>input.order.includes(c.id))) {
      if (previous?.kind === 'timeline' && previous.confirmed) {
        if (input.confirmed && previous.order.every((v,i)=>v===input.order[i])) return;
        throw new RuleError('ALREADY_ANSWERED','Порядок уже подтверждён');
      }
      this.miniInputs.set(id,{kind:game.kind,order:[...input.order],confirmed:input.confirmed});
    } else {
      throw new RuleError('BAD_REQUEST','Некорректный ответ мини-игры');
    }
    this.changed();
  }

  private playMini(at: number) {
    this.miniInputs.clear();
    this.transition('MINI_PLAY', at + (this.mini!.kind==='timeline' ? CONFIG.timelineMs : CONFIG.statementMs));
  }

  private revealMini(at: number) {
    const game = this.mini!;
    for (const [id,input] of this.miniInputs) {
      let units = 0;
      if (game.kind==='trueFalse' && input.kind==='trueFalse')
        units = Number(input.choice === game.items[game.index].truth);
      if (game.kind==='timeline' && input.kind==='timeline')
        units = correctPairs(input.order,game.events.map(e=>e.id));
      const points = units * CONFIG.miniPoints;
      this.miniPoints.set(id,this.miniPoints.get(id)! + points);
      this.player(id).score += points;
    }
    this.transition('MINI_REVEAL',at + (game.kind==='timeline' ? CONFIG.timelineRevealMs : CONFIG.statementRevealMs));
  }

  private startFinal(at:number) {
    this.final = true;
    this.questionNumber = 0;
    this.deck = shuffle(FINALS);
    const scores = [...this.players.values()].map(p => p.score);
    const low = Math.min(...scores), high = Math.max(...scores);
    for (const p of this.players.values()) {
      this.tiers.set(p.id, high === low ? 0 : Math.round(CONFIG.maxStartTier * (p.score-low)/(high-low)));
    }
    this.transition('FINAL_SETUP',at + CONFIG.finalSetupMs);
  }

  private advanceRace() {
    // Map insertion order is the server's acceptance order, even within a millisecond.
    let fastest = true;
    for (const [id,a] of this.answers) {
      if (a.option !== this.question!.correctOption) continue;
      a.points = Math.min(fastest ? 2 : 1, CONFIG.finishTier - this.tiers.get(id)!);
      fastest = false;
      const tier = this.tiers.get(id)! + a.points;
      this.tiers.set(id,tier);
      if (tier === CONFIG.finishTier) this.winnerId ??= id;
    }
    this.stalled = fastest ? this.stalled + 1 : 0;
    if (this.stalled >= CONFIG.stalledLimit) {
      const [leader] = [...this.players.values()].sort((a,b) =>
        this.tiers.get(b.id)! - this.tiers.get(a.id)! || b.score-a.score);
      this.winnerId = leader.id;
    }
  }

  private resetGame(now:number, keepCharacters:boolean) {
    this.testStage = null;
    this.miniQueue = [];
    this.mini = null;
    this.miniInputs.clear();
    this.miniPoints.clear();
    this.votes.clear();
    this.votedCategory = null;
    this.offered = [];
    this.answers.clear();
    this.question = null;
    this.roundNumber = this.questionNumber = this.stalled = 0;
    this.final = false;
    this.winnerId = null;
    this.tiers.clear();
    this.used.clear();
    this.deck = [];
    for (const p of this.players.values()) {
      p.score = 0;
      if (!keepCharacters) p.characterId = null;
      if (!p.connected) p.disconnectedAt = now;
    }
  }

  private finishParty(now:number, keepCharacters = this.testStage !== null) {
    this.resetGame(now,keepCharacters);
    this.transition('LOBBY',null);
  }

  tick(now: number) {
    while (this.deadline !== null && now >= this.deadline) {
      const at = this.deadline;
      switch (this.phase) {
        case 'CATEGORY_VOTE': this.finishVote(at); break;
        case 'CATEGORY_RESULT':
        case 'FINAL_SETUP': this.beginQuestion(at); break;
        case 'QUESTION_READ':
          this.transition('QUESTION_ANSWER',at + (this.final ? CONFIG.finalAnswerMs : CONFIG.questionAnswerMs));
          break;
        case 'QUESTION_ANSWER': this.transition('CHOICE_REVEAL',at + CONFIG.choiceRevealMs); break;
        case 'CHOICE_REVEAL':
          if (this.final) this.advanceRace();
          else for (const [id,a] of this.answers) this.player(id).score += a.points;
          this.transition('ANSWER_REVEAL',at + CONFIG.answerRevealMs);
          break;
        case 'ANSWER_REVEAL': this.transition('SCORE',at + CONFIG.scoreMs); break;
        case 'SCORE':
          this.answers.clear();
          this.question = null;
          if (this.winnerId) this.transition('WINNER',at + CONFIG.winnerMs);
          else if (this.final || this.questionNumber < CONFIG.questionsPerRound) this.beginQuestion(at);
          else {
            this.votes.clear();
            this.offered = [];
            this.votedCategory = null;
            this.transition('ROUND_RESULT',at + CONFIG.roundResultMs);
          }
          break;
        case 'ROUND_RESULT':
          if (this.testStage) this.finishParty(now);
          else if (this.roundNumber === CONFIG.roundsPerParty) this.startFinal(at);
          else this.startMini(at);
          break;
        case 'INTERMISSION': this.playMini(at); break;
        case 'MINI_PLAY': this.revealMini(at); break;
        case 'MINI_REVEAL':
          this.miniInputs.clear();
          if (this.mini?.kind === 'trueFalse' && this.mini.index+1 < this.mini.items.length) {
            this.mini.index++;
            this.playMini(at);
          } else this.transition('MINI_RESULT',at + CONFIG.miniResultsMs);
          break;
        case 'MINI_RESULT':
          if (this.testStage) { this.finishParty(now); break; }
          this.mini = null;
          this.miniPoints.clear();
          this.beginRound(at);
          break;
        case 'WINNER': this.finishParty(now); break;
        case 'LOBBY': return;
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

function reserveQuestion(n:number) {
  const a = 10 + n, b = randomInt(3,18);
  const sum = a+b, correctOption = randomInt(4);
  return { category:'final' as const, id:'reserve-'+n, text:`Сколько будет ${a} + ${b}?`,
    options:[0,1,2,3].map(i=>String(sum+i-correctOption)), correctOption, explanation:`${a} + ${b} = ${sum}.` };
}

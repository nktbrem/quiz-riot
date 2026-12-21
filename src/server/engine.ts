import { randomInt, randomUUID } from 'node:crypto';
import { CHARACTERS, CONFIG, type CharacterId } from '../shared/config';
import type { ErrorCode, Phase, PlayerView, RoomView } from '../shared/protocol';

export class RuleError extends Error {
  constructor(public code: ErrorCode, message: string) { super(message); }
}
type Player = PlayerView & { token: string; connection: string | null; disconnectedAt: number | null };
type Hold = { id: string; beganAt: number; rosterRevision: number };
export class Room {
  readonly players = new Map<string, Player>();
  phase: Phase = 'LOBBY';
  phaseId = 1;
  version = 1;
  partyNumber = 0;
  deadline: number | null = null;
  displayConnection: string | null = null;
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
    return {
      code: this.code, phase: this.phase, phaseId: this.phaseId, version: this.version,
      partyNumber: this.partyNumber, deadline: this.deadline, serverTime: now,
      players: [...this.players.values()].map(({id, name, characterId, connected}) => ({id, name, characterId, connected})),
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
      connected: true, connection, disconnectedAt: null };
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
    this.holds.set(id, { id: holdId, beganAt: now, rosterRevision: this.rosterRevision });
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
    this.partyNumber++;
    // Boundary for the next milestone; this is intentionally a timed placeholder, not a vote.
    this.transition('CATEGORY_VOTE', now + CONFIG.demoPhaseMs);
  }
  private transition(phase: Phase, deadline: number | null) {
    this.phase = phase; this.phaseId++; this.deadline = deadline; this.changed(true);
  }
  private assertLobby(phaseId?: number) {
    if (phaseId !== undefined && phaseId !== this.phaseId)
      throw new RuleError('INVALID_PHASE', 'Эта фаза уже закончилась');
    if (this.phase !== 'LOBBY') throw new RuleError('GAME_RUNNING', 'Партия уже началась');
  }
  tick(now: number) {
    if (this.phase !== 'LOBBY' && this.deadline !== null && now >= this.deadline) {
      // Re-enter the same room and allow new character selection.
      for (const p of this.players.values()) {
        p.characterId = null;
        if (!p.connected) p.disconnectedAt = now; // Fresh grace period on lobby return.
      }
      this.transition('LOBBY', null);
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

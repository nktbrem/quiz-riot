import type { Ack, ClientMessage, ServerMessage, Session } from '../shared/protocol';
import { makeRoomCode, Room, RuleError } from './engine';

type Connection = { send: (msg: ServerMessage) => void; binding?: { session: Session; playerId?: string }; recent: Map<string, Ack> };
const validToken = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const validCode = (x: unknown): x is string => typeof x === 'string' && /^[A-Z2-9]{4}$/.test(x);
const validId = (x: unknown): x is string => typeof x === 'string' && x.length >= 1 && x.length <= 100;

export class LobbyService {
  readonly rooms = new Map<string, Room>();
  private connections = new Map<string, Connection>();

  constructor(private now: () => number = Date.now) {}
  connect(id: string, send: Connection['send']) { this.connections.set(id, {send, recent: new Map()}); }
  disconnect(id: string) {
    const conn = this.connections.get(id);
    this.connections.delete(id);
    if (!conn?.binding) return;
    const {session, playerId} = conn.binding;
    const room = this.rooms.get(session.code);
    if (!room) return;
    if (playerId) room.disconnect(playerId, id, this.now());
    else if (room.displayConnection === id) room.displayConnection = null;
    this.publish(room);
  }

  handle(id: string, value: unknown) {
    const conn = this.connections.get(id);
    if (!conn) return;
    const msg = value as ClientMessage;
    if (!msg || typeof msg !== 'object' || !validId(msg.requestId) || typeof msg.type !== 'string') {
      conn.send({type:'ack', requestId: '', ok: false, error: {code:'BAD_REQUEST', message:'Некорректное действие'}});
      return;
    }
    const previous = conn.recent.get(msg.requestId);
    if (previous) { conn.send(previous); return; }
    let ack: Ack = {type:'ack', requestId:msg.requestId, ok:true};
    let affected: Room | undefined;
    try {
      if (msg.type === 'create' || msg.type === 'join' || msg.type === 'resume') {
        if (msg.type === 'create') {
          if (!validToken(msg.token)) throw new RuleError('BAD_REQUEST','Некорректный токен');
          affected = [...this.rooms.values()].find(r => r.displayToken === msg.token);
          if (conn.binding && (!affected || conn.binding.session.role !== 'display' || conn.binding.session.token !== msg.token))
            throw new RuleError('UNAUTHORIZED','Сначала покиньте текущую комнату');
          if (!affected) {
            affected = new Room(makeRoomCode(this.rooms),msg.token);
            this.rooms.set(affected.code,affected);
          }
          ack.session = { role:'display', code:affected.code, token:msg.token };
          this.bind(id, conn, affected, ack.session);
        } else if (msg.type === 'join') {
          if (!validCode(msg.code) || !validToken(msg.token) || typeof msg.name !== 'string')
            throw new RuleError('BAD_REQUEST','Введите корректные код и имя');
          affected = this.getRoom(msg.code);
          this.assertNotSwitched(conn, {role:'player',code:msg.code,token:msg.token});
          const player = affected.join(msg.name,msg.token,id,this.now());
          ack.session = {role:'player',code:affected.code,token:msg.token};
          this.bind(id,conn,affected,ack.session,player.id);
        } else {
          const s = msg.session;
          if (!s || !validCode(s.code) || !validToken(s.token) || !['display','player'].includes(s.role))
            throw new RuleError('BAD_REQUEST','Некорректная сессия');
          affected = this.rooms.get(s.code);
          if (!affected) throw new RuleError('SESSION_EXPIRED','Комната больше не существует');
          affected.tick(this.now());
          this.assertNotSwitched(conn,s);
          if (s.role === 'display') {
            if (affected.displayToken !== s.token) throw new RuleError('SESSION_EXPIRED','Экран не найден');
            this.bind(id,conn,affected,s);
          } else {
            const player = affected.findByToken(s.token);
            if (!player) throw new RuleError('SESSION_EXPIRED','Сессия игрока истекла');
            affected.reconnect(player.id,id);
            this.bind(id,conn,affected,s,player.id);
          }
          ack.session = s;
        }
      } else if (msg.type === 'host') {
        const session = conn.binding?.session;
        if (session?.role !== 'display') throw new RuleError('UNAUTHORIZED','Только для хоста');
        affected = this.getRoom(session.code);
        if (affected.displayConnection !== id || session.token !== affected.displayToken)
          throw new RuleError('UNAUTHORIZED','Сессия хоста недействительна');
        affected.hostAction(msg.action,msg.phaseId,this.now());
      } else {
        const binding = conn.binding;
        if (!binding?.playerId) throw new RuleError('UNAUTHORIZED','Действие доступно только игроку');
        affected = this.getRoom(binding.session.code);
        affected.tick(this.now());
        const pid = binding.playerId;
        if (affected.player(pid).connection !== id) throw new RuleError('UNAUTHORIZED','Сессия открыта на другом экране');
        switch (msg.type) {
          case 'select':
            if (!Number.isInteger(msg.phaseId)) throw new RuleError('BAD_REQUEST','Некорректная фаза');
            affected.select(pid,msg.characterId,msg.phaseId); break;
          case 'hold.begin':
          case 'hold.complete':
          case 'hold.cancel':
            if (!validId(msg.holdId) || !Number.isInteger(msg.phaseId)) throw new RuleError('BAD_REQUEST','Некорректное удержание');
            if (msg.type === 'hold.begin') affected.beginHold(pid,msg.holdId,msg.phaseId,this.now());
            else if (msg.type === 'hold.complete') affected.completeHold(pid,msg.holdId,msg.phaseId,this.now());
            else affected.cancelHold(pid,msg.holdId);
            break;
          case 'mini': affected.submitMini(pid,msg.input,msg.phaseId,this.now()); break;
          case 'vote':
            affected.vote(pid,msg.category,msg.phaseId,this.now()); break;
          case 'answer':
            if (!Number.isInteger(msg.phaseId) || typeof msg.questionId !== 'string') throw new RuleError('BAD_REQUEST','Некорректный ответ');
            affected.answer(pid,msg.questionId,msg.option,msg.phaseId,this.now()); break;
          case 'leave': affected.leave(pid); conn.binding = undefined; break;
          default: throw new RuleError('BAD_REQUEST','Неизвестное действие');
        }
      }
    } catch (e) {
      ack = {type:'ack',requestId:msg.requestId,ok:false,error:e instanceof RuleError
        ? {code:e.code,message:e.message} : {code:'BAD_REQUEST',message:'Не удалось выполнить действие'}};
    }
    conn.recent.set(msg.requestId,ack);
    if (conn.recent.size > 200) conn.recent.delete(conn.recent.keys().next().value!);
    conn.send(ack);
    if (affected) this.publish(affected);
  }

  tick() {
    for (const room of this.rooms.values()) {
      const before = room.version; room.tick(this.now());
      if (room.version !== before) this.publish(room);
    }
  }
  private getRoom(code: string) {
    const r = this.rooms.get(code);
    if (!r) throw new RuleError('ROOM_NOT_FOUND','Комната не найдена. Проверьте код');
    return r;
  }
  private assertNotSwitched(conn: Connection,s: Session) {
    const old = conn.binding?.session;
    if (old && (old.code !== s.code || old.token !== s.token || old.role !== s.role))
      throw new RuleError('UNAUTHORIZED','Сначала покиньте текущую комнату');
  }
  private bind(id: string,conn: Connection,room: Room,s: Session,playerId?:string) {
    this.assertNotSwitched(conn,s);
    // A participant can control their identity from one socket. A stale socket can't issue commands.
    for (const [otherId,other] of this.connections) {
      const old = other.binding?.session;
      if (otherId !== id && old?.code === s.code && old.token === s.token && old.role === s.role) {
        other.binding = undefined; other.recent.clear(); other.send({type:'session.replaced'});
      }
    }
    conn.binding = {session:s, playerId};
    if (s.role === 'display') room.displayConnection = id;
  }
  private publish(room: Room) {
    const publicView = room.snapshot(this.now());
    for (const conn of this.connections.values()) {
      const binding = conn.binding;
      if (binding?.session.code !== room.code) continue;
      conn.send({type:'state',room:publicView,self:binding.playerId ? {miniInput:room.privateMini(binding.playerId), playerId:binding.playerId, answer:room.privateAnswer(binding.playerId), vote:room.privateVote(binding.playerId)} : null});
    }
  }
}

import { categoryFrame } from '../src/client/categoryResult';
import test from 'node:test';
import assert from 'node:assert/strict';
import { LobbyService } from '../src/server/service';
import { CHARACTERS, CONFIG } from '../src/shared/config';
import type { Ack, ClientCommand, ServerMessage, Session } from '../src/shared/protocol';
import { qrMatrix } from '../src/client/qr';

const token = (n:number)=>n.toString(16).padStart(64,'0');
function setup(){
  let now=1000, request=0;
  const service=new LobbyService(()=>now);
  const connect=(id:string)=>{
    const messages:ServerMessage[]=[];
    service.connect(id,m=>messages.push(m));
    return {
      id,messages,
      send(cmd:ClientCommand, requestId=(++request).toString()){
        messages.length=0;service.handle(id,{...cmd,requestId});
        const ack=messages.find(m=>m.type==='ack') as Ack;
        assert.ok(ack);return ack;
      },
      state(){const s=[...messages].reverse().find(m=>m.type==='state');assert.ok(s?.type==='state');return s;},
      disconnect(){service.disconnect(id);}
    };
  };
  const display=connect('display');const created=display.send({type:'create',token:token(99)});assert.ok(created.session);
  const code=created.session.code;
  const join=(n:number)=>{const c=connect('p'+n);const ack=c.send({type:'join',code,name:'Player '+n,token:token(n)});return {c,ack};};
  const advance=(ms:number)=>{now+=ms;service.tick();};
  const ready=(n:number)=>{
    const {c,ack}=join(n);assert.equal(ack.ok,true);
    assert.equal(c.send({type:'select',characterId:CHARACTERS[n-1].id,phaseId:1}).ok,true);return c;
  };
  return {service,display,code,join,ready,connect,advance,displaySession:created.session};
}

test('creates unique room codes and isolates displays and phones',()=>{
  const s=setup();const second=s.connect('second');
  const ack=second.send({type:'create',token:token(90)});
  assert.notEqual(ack.session?.code,s.code);
  assert.equal(s.join(1).ack.ok,true);
  assert.equal(s.display.state().room.players.length,1);
  assert.equal(second.state().room.players.length,0);
  assert.equal(s.display.state().self,null);
  assert.ok(!JSON.stringify(s.display.state()).includes(token(1)));
  assert.equal(s.display.send({type:'select',characterId:'nerd',phaseId:1}).error?.code,'UNAUTHORIZED');
});
test('8 player limit, exclusive avatar, duplicate selection idempotent',()=>{
  const s=setup();
  const a=s.ready(1),b=s.join(2).c;
  assert.equal(b.send({type:'select',characterId:'nerd',phaseId:1}).error?.code,'CHARACTER_TAKEN');
  assert.equal(b.send({type:'select',characterId:'athlete',phaseId:1}).ok,true);
  for(let n=3;n<=8;n++) s.ready(n);
  assert.equal(s.join(9).ack.error?.code,'ROOM_FULL');
  assert.equal(s.display.state().room.players.length,8);
  assert.equal(s.display.state().room.canStart,true);
  const v=s.display.state().room.version;
  a.send({type:'select',characterId:'nerd',phaseId:1});
  assert.equal(s.display.state().room.version,v);
});
test('requires a minimum of two, all connected and all selected',()=>{
  const s=setup(),a=s.ready(1);
  assert.equal(a.send({type:'hold.begin',holdId:'h',phaseId:1}).error?.code,'NOT_READY');
  const b=s.join(2).c;
  assert.equal(a.send({type:'hold.begin',holdId:'h',phaseId:1}).error?.code,'NOT_READY');
  b.send({type:'select',characterId:'athlete',phaseId:1});
  assert.ok(s.display.state().room.canStart);
  b.disconnect();
  assert.equal(s.display.state().room.canStart,false);
});
test('short, cancelled and changed-roster holds do not start a match',()=>{
  const s=setup(),a=s.ready(1);s.ready(2);
  a.send({type:'hold.begin',holdId:'h',phaseId:1});s.advance(1999);
  assert.equal(a.send({type:'hold.complete',holdId:'h',phaseId:1}).error?.code,'HOLD_TOO_SHORT');
  a.send({type:'hold.cancel',holdId:'h',phaseId:1});s.advance(1000);
  assert.equal(a.send({type:'hold.complete',holdId:'h',phaseId:1}).error?.code,'HOLD_EXPIRED');
  a.send({type:'hold.begin',holdId:'h2',phaseId:1});
  s.ready(3);s.advance(2000);
  assert.equal(a.send({type:'hold.complete',holdId:'h2',phaseId:1}).error?.code,'HOLD_EXPIRED');
  assert.equal(s.display.state().room.phase,'LOBBY');
});
test('concurrent starts transition once, deny newcomers, auto-return and replay',()=>{
  const s=setup(),a=s.ready(1),b=s.ready(2);
  a.send({type:'hold.begin',holdId:'a',phaseId:1});b.send({type:'hold.begin',holdId:'b',phaseId:1});
  s.advance(CONFIG.startHoldMs);
  assert.ok(a.send({type:'hold.complete',holdId:'a',phaseId:1},'complete-once').ok);
  assert.ok(a.send({type:'hold.complete',holdId:'a',phaseId:1},'complete-once').ok);
  assert.equal(s.display.state().room.phase,'LOBBY');
  assert.ok(b.send({type:'hold.complete',holdId:'b',phaseId:1}).ok);
  assert.equal(a.send({type:'hold.complete',holdId:'a',phaseId:1}).error?.code,'INVALID_PHASE');
  assert.equal(s.display.state().room.partyNumber,1);
  assert.equal(s.display.state().room.phase,'CATEGORY_VOTE');
  assert.equal(s.join(3).ack.error?.code,'GAME_RUNNING');
  s.advance((CONFIG.categoryVoteMs+CONFIG.categoryDrawMs+CONFIG.categoryResultMs+CONFIG.questionReadMs+CONFIG.questionAnswerMs+CONFIG.answerRevealMs+CONFIG.scoreMs));
  assert.equal(s.display.state().room.phase,'LOBBY');
  assert.equal(s.display.state().room.players.length,2);
  assert.equal(s.display.state().room.players[0].characterId,null);
  assert.equal(a.send({type:'select',characterId:'nerd',phaseId:8}).ok,true);
  assert.equal(b.send({type:'select',characterId:'athlete',phaseId:8}).ok,true);
  a.send({type:'hold.begin',holdId:'c',phaseId:8});b.send({type:'hold.begin',holdId:'d',phaseId:8});s.advance(2000);
  assert.equal(a.send({type:'hold.complete',holdId:'c',phaseId:8}).ok,true);
  assert.equal(b.send({type:'hold.complete',holdId:'d',phaseId:8}).ok,true);
  assert.equal(s.display.state().room.partyNumber,2);
});
test('reconnect restores same player and character while lobby and question phase run',()=>{
  const s=setup(),a=s.ready(1),b=s.ready(2);const original=a.state().self!.playerId;
  a.disconnect();
  const again=s.connect('again');
  const session:Session={role:'player',code:s.code,token:token(1)};
  assert.ok(again.send({type:'resume',session}).ok);
  assert.equal(again.state().self?.playerId,original);
  assert.equal(again.state().room.players[0].characterId,'nerd');
  again.send({type:'hold.begin',holdId:'a',phaseId:1});
  b.send({type:'hold.begin',holdId:'h',phaseId:1});s.advance(2000);
  again.send({type:'hold.complete',holdId:'a',phaseId:1});
  b.send({type:'hold.complete',holdId:'h',phaseId:1});again.disconnect();s.advance(3000);
  const inGame=s.connect('ingame');
  assert.ok(inGame.send({type:'resume',session}).ok);
  assert.equal(inGame.state().room.phase,'CATEGORY_VOTE');
  assert.equal(inGame.state().self?.playerId,original);
  assert.equal(inGame.state().room.deadline!-inGame.state().room.serverTime,CONFIG.categoryVoteMs-3000);
});
test('explicit leave and grace expiry free reserved characters',()=>{
  const s=setup(),a=s.ready(1),b=s.ready(2);
  a.disconnect();s.advance(CONFIG.lobbyReconnectGraceMs-1);assert.equal(s.display.state().room.players.length,2);
  s.advance(1);assert.equal(s.display.state().room.players.length,1);
  assert.ok(b.send({type:'select',characterId:'nerd',phaseId:1}).ok);
  assert.ok(b.send({type:'leave'}).ok);
  assert.equal(s.display.state().room.players.length,0);
  const expired=s.connect('expired');
  assert.equal(expired.send({type:'resume',session:{role:'player',code:s.code,token:token(1)}}).error?.code,'SESSION_EXPIRED');
});
test('lost join acknowledgement and duplicated identity do not duplicate players',()=>{
  const s=setup(),a=s.ready(1),old=a.state().self?.playerId;
  const c=s.connect('replayed');
  assert.ok(c.send({type:'join',code:s.code,name:'Different name',token:token(1)}).ok);
  assert.equal(c.state().self?.playerId,old);
  assert.equal(c.state().room.players.length,1);
  assert.equal(c.state().room.players[0].name,'Player 1');
  assert.equal(a.send({type:'select',characterId:'athlete',phaseId:1}).error?.code,'UNAUTHORIZED');
  a.disconnect();assert.ok(c.state().room.players[0].connected);
});
test('display reload recovers same room; invalid sessions and room codes rejected',()=>{
  const s=setup();s.ready(1);s.display.disconnect();
  const d=s.connect('display-reload');
  assert.ok(d.send({type:'resume',session:s.displaySession}).ok);
  assert.equal(d.state().room.code,s.code);
  assert.equal(d.state().room.players.length,1);
  const other=s.connect('other');
  assert.equal(other.send({type:'resume',session:{role:'display',code:s.code,token:token(12)}}).error?.code,'SESSION_EXPIRED');
  assert.equal(other.send({type:'join',code:'0000',name:'X',token:token(12)}).error?.code,'BAD_REQUEST');
});
test('offline player during question does not prevent automatic return',()=>{
  const s=setup(),a=s.ready(1),b=s.ready(2);
  a.send({type:'hold.begin',holdId:'h',phaseId:1});b.send({type:'hold.begin',holdId:'b',phaseId:1});
  s.advance(2000);a.send({type:'hold.complete',holdId:'h',phaseId:1});b.send({type:'hold.complete',holdId:'b',phaseId:1});
  b.disconnect();s.advance((CONFIG.categoryVoteMs+CONFIG.categoryDrawMs+CONFIG.categoryResultMs+CONFIG.questionReadMs+CONFIG.questionAnswerMs+CONFIG.answerRevealMs+CONFIG.scoreMs));
  assert.equal(s.display.state().room.phase,'LOBBY');
  assert.equal(s.display.state().room.players.length,2);
});
test('QR v4-L builds 33x33 matrix for typical LAN URL and rejects excessive length',()=>{
  const matrix=qrMatrix('http://192.168.1.153:3000/play?code=ABCD');
  assert.equal(matrix.length,33);assert.ok(matrix.every(row=>row.length===33));
  assert.equal(matrix[0][0],true);assert.equal(matrix[1][1],false);assert.equal(matrix[3][3],true);
  assert.throws(()=>qrMatrix('x'.repeat(79)));
});

test('QR encoded stream has original payload and valid Reed–Solomon syndromes',()=>{
  const text='http://192.168.1.153:3000/play?code=ABCD';
  const m=qrMatrix(text);
  // Independently identify function modules by rectangular regions.
  const isFunction=(x:number,y:number)=>
    (x<=8&&y<=8)||(x>=25&&y<=8)||(x<=8&&y>=25)||
    x===6||y===6||(x>=24&&x<=28&&y>=24&&y<=28);
  const stream:number[]=[];
  for(let col=32;col>0;col-=2){
    if(col===6)col--;
    const fromBottom=[32,28,24,20,16,12,8,3].includes(col);
    for(let i=0;i<33;i++){
      const y=fromBottom?32-i:i;
      for(const x of [col,col-1])if(!isFunction(x,y))
        stream.push(Number(m[y][x])^Number((x+y)%2===0));
    }
  }
  assert.equal(stream.length,807);
  const read=(offset:number,n:number)=>stream.slice(offset,offset+n).reduce((a,b)=>a*2+b,0);
  assert.equal(read(0,4),4);assert.equal(read(4,8),text.length);
  assert.equal(String.fromCharCode(...Array.from({length:text.length},(_,i)=>read(12+i*8,8))),text);
  const codewords=Array.from({length:100},(_,i)=>read(i*8,8));
  // Evaluate the block at alpha^0 .. alpha^19 with logarithm/exponent tables.
  const exps:number[]=[],logs:number[]=[];let v=1;
  for(let i=0;i<255;i++){exps.push(v);logs[v]=i;v*=2;if(v>=256)v^=0x11d;}
  const multiply=(a:number,b:number)=>a&&b?exps[(logs[a]+logs[b])%255]:0;
  for(let i=0;i<20;i++)assert.equal(codewords.reduce((acc,b)=>multiply(acc,exps[i])^b,0),0);
});

test('requires two distinct completed holds still active at the same time',()=>{
  const s=setup(),a=s.ready(1),b=s.ready(2);
  a.send({type:'hold.begin',holdId:'a',phaseId:1});s.advance(2000);
  assert.ok(a.send({type:'hold.complete',holdId:'a',phaseId:1}).ok);
  assert.ok(a.send({type:'hold.complete',holdId:'a',phaseId:1}).ok);
  assert.equal(s.display.state().room.phase,'LOBBY');
  b.send({type:'hold.begin',holdId:'b',phaseId:1});s.advance(1999);
  assert.equal(b.send({type:'hold.complete',holdId:'b',phaseId:1}).error?.code,'HOLD_TOO_SHORT');
  a.send({type:'hold.cancel',holdId:'a',phaseId:1});s.advance(1);
  assert.ok(b.send({type:'hold.complete',holdId:'b',phaseId:1}).ok);
  assert.equal(s.display.state().room.phase,'LOBBY');
  a.send({type:'hold.begin',holdId:'new',phaseId:1});s.advance(2000);
  assert.ok(a.send({type:'hold.complete',holdId:'new',phaseId:1}).ok);
  assert.equal(s.display.state().room.phase,'CATEGORY_VOTE');
  assert.equal(s.display.state().room.partyNumber,1);
});

function startVote(s:ReturnType<typeof setup>) {
  const a=s.ready(1),b=s.ready(2);
  a.send({type:'hold.begin',holdId:'a',phaseId:1});
  b.send({type:'hold.begin',holdId:'b',phaseId:1});
  s.advance(CONFIG.startHoldMs);
  a.send({type:'hold.complete',holdId:'a',phaseId:1});
  b.send({type:'hold.complete',holdId:'b',phaseId:1});
  return {a,b};
}
function startQuestion(s:ReturnType<typeof setup>) {
  const {a,b}=startVote(s);
  for(const player of [a,b]) assert.ok(player.send({type:'vote',phaseId:2,category:'Космос'}).ok);
  s.advance(CONFIG.categoryResultMs);
  const questionId=s.display.state().room.question!.id;
  return {a,b,questionId};
}
test('answers stay private, immutable, resume correctly and score once on early reveal',()=>{
  const s=setup(),{a,b,questionId}=startQuestion(s);
  assert.equal(s.display.state().room.question!.correctOption,null);
  assert.equal(a.send({type:'answer',phaseId:4,questionId,option:1}).error?.code,'INVALID_PHASE');
  s.advance(CONFIG.questionReadMs);
  assert.equal(a.send({type:'answer',phaseId:5,questionId,option:4}).error?.code,'BAD_REQUEST');
  assert.equal(a.send({type:'answer',phaseId:5,questionId:'stale',option:1}).error?.code,'INVALID_PHASE');
  assert.ok(a.send({type:'answer',phaseId:5,questionId,option:1},'answer-once').ok);
  assert.ok(a.send({type:'answer',phaseId:5,questionId,option:1},'answer-once').ok);
  assert.ok(a.send({type:'answer',phaseId:5,questionId,option:1}).ok);
  assert.equal(a.state().self!.answer,1);
  assert.equal(b.state().self!.answer,null);
  assert.equal(s.display.state().self,null);
  assert.deepEqual(s.display.state().room.results,[]);
  assert.equal(s.display.state().room.players[0].score,0);
  assert.equal(a.send({type:'answer',phaseId:5,questionId,option:0}).error?.code,'ALREADY_ANSWERED');
  a.disconnect();const resumed=s.connect('answer-resume');
  resumed.send({type:'resume',session:{role:'player',code:s.code,token:token(1)}});
  assert.equal(resumed.state().self!.answer,1);
  assert.ok(resumed.state().room.players[0].answered);
  s.advance(10000);
  b.send({type:'answer',phaseId:5,questionId,option:0});
  const revealed=s.display.state().room;
  assert.equal(revealed.phase,'ANSWER_REVEAL');
  assert.equal(revealed.question!.correctOption,1);
  assert.equal(revealed.players[0].score,150);
  assert.equal(revealed.players[1].score,0);
  assert.equal(revealed.results[1].correct,false);
  assert.equal(b.send({type:'answer',phaseId:5,questionId,option:1}).error?.code,'INVALID_PHASE');
  s.advance(CONFIG.answerRevealMs);
  assert.equal(s.display.state().room.phase,'SCORE');
  assert.equal(s.display.state().room.players[0].score,150);
  s.advance(CONFIG.scoreMs);
  assert.equal(s.display.state().room.phase,'LOBBY');
  assert.equal(s.display.state().room.question,null);
  assert.equal(resumed.state().self!.answer,null);
});
test('server deadline rejects late answers and scores speed bonus and skipped players',()=>{
  const s=setup(),{a,b,questionId}=startQuestion(s);
  s.advance(CONFIG.questionReadMs+10000);
  a.send({type:'answer',phaseId:5,questionId,option:1});
  b.disconnect();
  s.advance(10000);
  assert.equal(s.display.state().room.phase,'ANSWER_REVEAL');
  assert.equal(s.display.state().room.players[0].score,125);
  assert.equal(s.display.state().room.results[1].option,null);
  assert.equal(s.display.state().room.results[1].points,0);
  const resumed=s.connect('late');
  resumed.send({type:'resume',session:{role:'player',code:s.code,token:token(2)}});
  assert.equal(resumed.send({type:'answer',phaseId:5,questionId,option:1}).error?.code,'INVALID_PHASE');
  s.advance(CONFIG.answerRevealMs+CONFIG.scoreMs);
  assert.equal(s.display.state().room.phase,'LOBBY');
});

test('answer exactly at deadline is rejected and unanswered players receive zero',()=>{
  const s=setup(),{a,questionId}=startQuestion(s);
  s.advance(CONFIG.questionReadMs+CONFIG.questionAnswerMs);
  assert.equal(a.send({type:'answer',phaseId:5,questionId,option:1}).error?.code,'INVALID_PHASE');
  assert.ok(s.display.state().room.results.every(r=>r.option===null&&r.points===0));
});
test('new party resets scores and answers and rotates the question',()=>{
  const s=setup(),{a,b,questionId}=startQuestion(s);
  s.advance(CONFIG.questionReadMs);
  a.send({type:'answer',phaseId:5,questionId,option:1});
  b.send({type:'answer',phaseId:5,questionId,option:1});
  s.advance(CONFIG.answerRevealMs+CONFIG.scoreMs);
  a.send({type:'select',characterId:'nerd',phaseId:8});
  b.send({type:'select',characterId:'athlete',phaseId:8});
  a.send({type:'hold.begin',holdId:'next-a',phaseId:8});
  b.send({type:'hold.begin',holdId:'next-b',phaseId:8});s.advance(2000);
  a.send({type:'hold.complete',holdId:'next-a',phaseId:8});
  b.send({type:'hold.complete',holdId:'next-b',phaseId:8});
  for(const player of [a,b]) player.send({type:'vote',phaseId:9,category:'Космос'});
  s.advance(CONFIG.categoryResultMs);
  const room=s.display.state().room;
  assert.equal(room.phase,'QUESTION_READ');
  assert.notEqual(room.question!.id,questionId);
  assert.ok(room.players.every(p=>p.score===0&&!p.answered));
  assert.equal(a.state().self!.answer,null);
});

test('private vote survives reconnect, majority determines the question at timeout',()=>{
  const s=setup(),{a,b}=startVote(s);
  const vote={type:'vote',phaseId:2,category:'Животные'} as const;
  assert.equal(s.display.send(vote).error?.code,'UNAUTHORIZED');
  assert.equal(a.send({...vote,category:'fake'}).error?.code,'BAD_REQUEST');
  assert.ok(a.send(vote).ok);
  assert.equal(a.state().self?.vote,vote.category);
  assert.equal(b.state().self?.vote,null);
  assert.ok(s.display.state().room.categories.every(c=>c.votes===null));
  assert.equal(s.display.state().room.question,null);
  a.disconnect();
  const back=s.connect('back');
  back.send({type:'resume',session:{role:'player',code:s.code,token:token(1)}});
  assert.equal(back.state().self?.vote,vote.category);
  assert.equal(back.send({...vote,category:'Космос'}).error?.code,'ALREADY_VOTED');
  s.advance(CONFIG.categoryVoteMs);
  assert.equal(b.send(vote).error?.code,'INVALID_PHASE');
  assert.equal(s.display.state().room.votedCategory,vote.category);
  const room=s.display.state().room;
  assert.equal(room.phase,'CATEGORY_RESULT');
  assert.equal(room.deadline,room.serverTime+CONFIG.categoryResultMs);
  assert.equal(categoryFrame(room,CONFIG.categoryResultMs).active,vote.category);
  s.advance(CONFIG.categoryResultMs);
  assert.equal(s.display.state().room.question?.category,vote.category);
});

function checkDraw(s:ReturnType<typeof setup>, candidates:string[]){
  const room=s.display.state().room;
  assert.equal(room.phase,'CATEGORY_RESULT');
  assert.equal(room.question,null);
  const duration=CONFIG.categoryDrawMs+CONFIG.categoryResultMs;
  assert.equal(room.deadline,room.serverTime+duration);
  const seen=new Set<string|null>();
  for(let left=duration;left>CONFIG.categoryResultMs;left-=40){
    const frame=categoryFrame(room,left);
    assert.ok(frame.drawing);
    seen.add(frame.active);
  }
  assert.deepEqual(seen,new Set(candidates));
  s.advance(CONFIG.categoryDrawMs);
  const back=s.connect('returning');
  back.send({type:'resume',session:s.displaySession});
  const resumed=back.state().room;
  const final=categoryFrame(resumed,resumed.deadline!-resumed.serverTime);
  assert.equal(final.drawing,false);
  assert.equal(final.active,room.votedCategory);
  s.advance(CONFIG.categoryResultMs);
  const read=back.state().room;
  assert.equal(read.phase,'QUESTION_READ');
  assert.equal(read.question?.category,final.active);
  assert.equal(read.deadline,read.serverTime+CONFIG.questionReadMs);
}

test('tie cycles only through leaders and holds the winning category before reading',()=>{
  const s=setup(),{a,b}=startVote(s);
  a.send({type:'vote',phaseId:2,category:'Космос'});
  b.send({type:'vote',phaseId:2,category:'Животные'});
  assert.equal(b.send({type:'vote',phaseId:2,category:'Математика'}).error?.code,'INVALID_PHASE');
  checkDraw(s,['Космос','Животные']);
  s.advance(CONFIG.questionReadMs+CONFIG.questionAnswerMs+CONFIG.answerRevealMs+CONFIG.scoreMs);
  assert.equal(b.state().room.votedCategory,null);
  assert.equal(b.state().room.voteCount,0);
});

test('no votes draws from every category at the deadline',()=>{
  const s=setup();
  startVote(s);
  s.advance(CONFIG.categoryVoteMs);
  const room=s.display.state().room;
  assert.ok(room.categories.every(c=>c.votes===0));
  checkDraw(s,room.categories.map(c=>c.name));
});

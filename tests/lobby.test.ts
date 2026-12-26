import { timelines, statements, correctPairs } from '../src/server/miniGames';
import { cardShift, moveCard, swipeChoice } from '../src/client/MiniGame';
import { categoryFrame } from '../src/client/categoryResult';
import test from 'node:test';
import assert from 'node:assert/strict';
import { LobbyService } from '../src/server/service';
import { CHARACTERS, CONFIG } from '../src/shared/config';
import type { CategoryId, Ack, ClientCommand, ServerMessage, Session } from '../src/shared/protocol';
import { qrMatrix } from '../src/client/qr';
import { MAIN, FINALS } from '../src/server/questions';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GameScreen } from '../src/client/GameScreen';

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
  s.advance(1000000);
  assert.equal(s.display.state().room.phase,'LOBBY');
  assert.equal(s.display.state().room.players.length,2);
  assert.equal(s.display.state().room.players[0].characterId,null);
  assert.equal(a.send({type:'select',characterId:'nerd',phaseId:s.display.state().room.phaseId}).ok,true);
  assert.equal(b.send({type:'select',characterId:'athlete',phaseId:s.display.state().room.phaseId}).ok,true);
  a.send({type:'hold.begin',holdId:'c',phaseId:s.display.state().room.phaseId});b.send({type:'hold.begin',holdId:'d',phaseId:s.display.state().room.phaseId});s.advance(2000);
  assert.equal(a.send({type:'hold.complete',holdId:'c',phaseId:s.display.state().room.phaseId}).ok,true);
  assert.equal(b.send({type:'hold.complete',holdId:'d',phaseId:s.display.state().room.phaseId}).ok,true);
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
  b.disconnect();s.advance(1000000);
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

function game(count=2){
  const s=setup();
  const extra=Array.from({length:count-2},(_,i)=>s.ready(i+3));
  const {a,b}=startVote(s);
  const room=()=>s.display.state().room;
  function next(){
    const r=room();
    assert.ok(r.deadline);
    s.advance(r.deadline-r.serverTime);
    return room();
  }
  function until(phase:ReturnType<typeof room>['phase']){
    for(let i=0;i<200 && room().phase!==phase;i++)next();
    assert.equal(room().phase,phase);
    return room();
  }
  const players=[a,b,...extra];
  const vote=(player:typeof a,index:number)=>player.send({type:'vote',phaseId:room().phaseId,category:room().categories[index].id});
  function answer(player:typeof a,correct=true){
    const r=room(),questionId=r.question!.id;
    const key=[...MAIN,...FINALS].find(q=>q.id===questionId)!.correctOption;
    const cmd={type:'answer',phaseId:r.phaseId,questionId,option:correct?key:(key+1)%4} as const;
    assert.ok(player.send(cmd).ok);
    return cmd;
  }
  return {...s,players,a,b,room,next,until,vote,answer};
}

test('content supports three fresh choices every round and a separate final',()=>{
  const questions=[...MAIN,...FINALS];
  assert.equal(new Set(questions.map(q=>q.id)).size,questions.length);
  assert.equal(new Set(questions.map(q=>q.text)).size,questions.length);
  assert.ok(FINALS.length>=15);
  assert.ok(new Set(MAIN.map(q=>q.category)).size>=CONFIG.roundsPerParty+2);
  for(const q of questions){
    assert.equal(new Set(q.options).size,4);
    assert.ok(q.options[q.correctOption]);
    assert.ok(q.explanation);
  }
  for(const q of MAIN)assert.ok(MAIN.filter(other=>other.category===q.category).length>=CONFIG.questionsPerRound);
});

test('votes are public and immutable, the last vote immediately resolves the majority',()=>{
  const g=game(3),{a,b,room}=g;
  const [first]=room().categories;
  assert.equal(a.send({type:'vote',phaseId:2,category:'Космос' as CategoryId}).error?.code,'BAD_REQUEST');
  assert.ok(g.vote(a,0).ok);
  assert.equal(room().votes[a.state().self!.playerId],first.id);
  assert.equal(g.vote(a,1).error?.code,'ALREADY_VOTED');
  g.vote(b,1);g.vote(g.players[2],0);
  assert.equal(room().phase,'CATEGORY_RESULT');
  assert.equal(room().votedCategory,first.id);
  assert.equal(categoryFrame(room(),1800).active,first.id);
});

test('abstention, tie and no votes draw only from leaders',()=>{
  for(const n of [0,1,2]){
    const g=game(3);
    const names=g.room().categories.map(c=>c.id);
    for(let i=0;i<n;i++)g.vote(g.players[i],i);
    const r=g.next();
    assert.equal(r.phase,'CATEGORY_RESULT');
    const frame=categoryFrame(r,r.deadline!-r.serverTime);
    assert.deepEqual(frame.leaders,n?names.slice(0,n):names);
    assert.equal(frame.drawing,n!==1);
    assert.ok(frame.leaders.includes(r.votedCategory!));
    assert.equal(g.next().question!.category,r.votedCategory);
  }
});

test('answers are private and immutable across reconnect, choices precede correctness and rounded scores',()=>{
  const g=game();
  const read=g.until('QUESTION_READ');
  assert.deepEqual(read.question!.options,[]);
  assert.equal(g.a.send({type:'answer',phaseId:read.phaseId,questionId:read.question!.id,option:0}).ok,false);
  g.next();g.advance(5000);
  const cmd=g.answer(g.a);
  assert.ok(g.a.send(cmd).ok);
  assert.equal(g.a.send({...cmd,option:(cmd.option+1)%4}).error?.code,'ALREADY_ANSWERED');
  assert.equal(g.room().results.length,0);
  assert.equal(g.b.state().self!.answer,null);
  g.a.disconnect();
  const back=g.connect('again');
  back.send({type:'resume',session:{role:'player',code:g.code,token:token(1)}});
  assert.equal(back.state().self!.answer,cmd.option);
  g.answer(g.b,false);
  assert.equal(g.room().phase,'CHOICE_REVEAL');
  assert.equal(g.room().question!.correctOption,null);
  assert.equal(g.room().results[0].option,cmd.option);
  assert.ok(g.room().results.every(a=>!a.correct&&!a.points));
  assert.equal(g.next().question!.correctOption,cmd.option);
  assert.equal(g.room().players[0].score,138);
  assert.equal(g.next().players[0].score,138);
  g.next();
  assert.equal(back.state().self!.answer,null);
  assert.ok(!back.send(cmd).ok);
});

test('answer timeout, stale commands and active players',()=>{
  const g=game();
  const r=g.until('QUESTION_ANSWER');
  g.advance(CONFIG.questionAnswerMs);
  assert.equal(g.a.send({type:'answer',phaseId:r.phaseId,questionId:r.question!.id,option:1}).error?.code,'INVALID_PHASE');
  assert.ok(g.next().results.every(a=>a.option===null&&!a.points));
  g.until('QUESTION_ANSWER');
  g.b.disconnect();
  g.answer(g.a);
  assert.equal(g.room().phase,'CHOICE_REVEAL');
});

test('eight phones play nine questions, two mini-games, a race and a second party in the same room',()=>{
  const g=game(8);
  const ids=new Set<string>(),used=new Set<string>();
  for(let round=1;round<=3;round++){
    const r=g.room();
    assert.equal(r.roundNumber,round);
    assert.equal(r.phase,'CATEGORY_VOTE');
    assert.equal(r.voteCount,0);
    assert.equal(r.categories.length,3);
    assert.ok(r.categories.every(c=>!used.has(c.id)));
    const category=r.categories[0].id;
    used.add(category);
    for(const p of g.players)assert.ok(g.vote(p,0).ok);
    for(let i=1;i<=3;i++){
      const q=g.until('QUESTION_ANSWER');
      assert.equal(q.questionNumber,i);
      assert.equal(q.question!.category,category);
      assert.ok(q.players.every(p=>p.characterId&&!p.answered));
      ids.add(q.question!.id);
      for(const p of g.players)g.answer(p,p===g.a||p===g.b&&i===1);
      g.next();g.next();g.next();
    }
    assert.equal(g.room().phase,'ROUND_RESULT');
    if(round<3){assert.equal(g.next().phase,'INTERMISSION');g.until('CATEGORY_VOTE');}
  }
  assert.equal(ids.size,9);
  const start=g.next(),id=g.a.state().self!.playerId;
  assert.equal(start.phase,'FINAL_SETUP');
  assert.equal(start.tiers[id],4);
  assert.equal(start.tiers[g.b.state().self!.playerId],1);
  assert.equal(start.tiers[start.players[0].id],0);
  for(let i=1;i<=3;i++){
    const q=g.until('QUESTION_ANSWER');
    assert.equal(q.deadline,q.serverTime+10000);
    assert.ok(!ids.has(q.question!.id));
    ids.add(q.question!.id);
    for(const p of g.players)g.answer(p);
    assert.equal(g.next().tiers[id],4+i*2);
  }
  const win=g.until('WINNER');
  assert.equal(win.winnerId,id);
  assert.equal(win.players.find(p=>p.id===id)!.score,1350);
  const lobby=g.next();
  assert.equal(lobby.phase,'LOBBY');
  assert.ok(lobby.players.every(p=>!p.characterId&&!p.score));
  const phaseId=lobby.phaseId;
  g.players.forEach((p,i)=>assert.ok(p.send({type:'select',characterId:CHARACTERS[i].id,phaseId}).ok));
  for(const p of [g.a,g.b])p.send({type:'hold.begin',phaseId,holdId:'again'});
  g.advance(2000);
  for(const p of [g.a,g.b])p.send({type:'hold.complete',phaseId,holdId:'again'});
  assert.equal(g.room().partyNumber,2);
  assert.equal(g.until('WINNER').stalled,true);
  assert.equal(g.next().phase,'LOBBY');
});

test('tied start, simultaneous finish resolved by server order',()=>{
  const g=game();
  assert.deepEqual(Object.values(g.until('FINAL_SETUP').tiers),[0,0]);
  for(let i=0;i<7;i++){
    g.until('QUESTION_ANSWER');
    const order=i<3?[g.a,g.b]:[g.b,g.a];
    for(const p of order)g.answer(p);
  }
  const winner=g.until('WINNER');
  assert.deepEqual(Object.values(winner.tiers),[10,10]);
  assert.equal(winner.winnerId,g.b.state().self!.playerId);
});

test('reserve after 15 questions, then bounded stop if nobody advances',()=>{
  const g=game();
  g.until('FINAL_SETUP');
  g.until('QUESTION_ANSWER');g.answer(g.b);
  for(let i=0;i<15;i++){
    g.next();
    const q=g.until('QUESTION_ANSWER');
    if(i===14)assert.match(q.question!.id,/^reserve-/);
  }
  const winner=g.until('WINNER');
  assert.ok(winner.stalled);
  assert.equal(winner.winnerId,g.b.state().self!.playerId);
});


test('TV and phone render every phase, with input only on the phone',()=>{
  const g=game();
  function screen(mobile:boolean){
    const self=mobile?g.a.state().self:null;
    return renderToStaticMarkup(createElement(GameScreen,{mobile,c:{
      room:g.room(),miniInput:self?.miniInput??null,status:'online',playerId:self?.playerId??null,answer:self?.answer??null,
      vote:self?.vote??null,act:async()=>{throw Error('unexpected input')},reportError:()=>{}
    }}));
  }
  g.vote(g.a,0);
  assert.match(screen(false),/Player 1/);
  const names = ['Космос','Математика','Животные','Слова','Календарь'];
  for(const mobile of [false,true]){
    const html = screen(mobile);
    assert.equal(names.filter(name=>html.includes(name)).length,3);
    assert.ok(!g.room().categories.some(c=>html.includes('>'+c.id+'<')));
  }
  g.vote(g.b,1);
  assert.doesNotMatch(screen(true),/<button/);
  assert.doesNotMatch(screen(false),/<button/);
  const seen=new Set<string>();
  while(g.room().phase!=='LOBBY'){
    const {phase,final}=g.room();
    const key=phase+final+g.room().mini?.kind;
    if(!seen.has(key)){
      seen.add(key);
      const tv=screen(false),phone=screen(true);
      assert.doesNotMatch(tv,/<button/);
      assert.doesNotMatch(phone+tv,/undefined|NaN/);
      if(phase==='QUESTION_ANSWER')assert.equal(phone.match(/<button/g)?.length,4);
      if(phase==='WINNER')assert.match(tv,/Победитель/);
      if(phase==='FINAL_SETUP')assert.match(tv,/class="race"/);
    }
    g.next();
  }
});

test('reconnect preserves a vote and the race position without double scoring',()=>{
  const g=game();
  g.vote(g.a,0);g.vote(g.b,1);
  function resume(id:string){
    const phone=g.connect(id);
    assert.ok(phone.send({type:'resume',session:{role:'player',code:g.code,token:token(1)}}).ok);
    return phone;
  }
  const phone=resume('back');
  assert.equal(phone.state().self!.vote,g.room().categories[0].id);
  g.until('FINAL_SETUP');g.until('QUESTION_ANSWER');
  g.answer(phone);g.answer(g.b);
  g.next();
  const back=resume('again').state();
  assert.equal(back.room.tiers[back.self!.playerId],2);
  assert.equal(g.next().tiers[back.self!.playerId],2);
});

test('both mini-games score once and influence final starting tiers',()=>{
  const g=game(3);
  const games=new Set<string>(), prompts=new Set<string>();
  const a=g.a.state().self!.playerId, b=g.b.state().self!.playerId;
  let total=0;
  for(let i=0;i<2;i++){
    const intro=g.until('INTERMISSION').mini!;
    games.add(intro.kind);
    const before=total;
    g.next();
    while(g.room().phase==='MINI_PLAY'){
      const {mini,phaseId,deadline,serverTime}=g.room();
      assert.ok(mini);
      assert.equal(g.a.state().self!.miniInput,null);
      if(mini.kind==='trueFalse'){
        assert.equal(deadline!-serverTime,5000);
        assert.equal(mini.solution,null);
        assert.ok(!prompts.has(mini.text));
        prompts.add(mini.text);
        const truth=statements.find(item=>item.text===mini.text)!.truth;
        const cmd={type:'mini',phaseId,input:{kind:'trueFalse',choice:truth}} as const;
        g.advance(4999);
        assert.ok(g.a.send(cmd).ok);
        assert.ok(g.a.send(cmd).ok);
        assert.equal(g.a.send({...cmd,input:{kind:'trueFalse',choice:!truth}}).error?.code,'ALREADY_ANSWERED');
        assert.equal(g.b.state().self!.miniInput,null);
        assert.equal(g.room().players.find(p=>p.id===a)!.score,total);
        assert.equal(g.room().mini!.ready,1);
        g.advance(1);
        const reveal=g.room().mini;
        assert.ok(reveal?.kind==='trueFalse'&&reveal.solution?.truth===truth);
        assert.equal(g.b.send(cmd).error?.code,'INVALID_PHASE');
        total+=25;
      } else {
        assert.equal(deadline!-serverTime,20000);
        assert.ok(mini.cards.every(c=>!('year' in c)));
        const events=timelines.find(set=>set.some(e=>e.id===mini.cards[0].id))!;
        const order=events.map(e=>e.id);
        const cmd={type:'mini',phaseId,input:{kind:'timeline',order,confirmed:true}} as const;
        assert.ok(g.a.send(cmd).ok);
        assert.ok(g.a.send(cmd).ok);
        assert.equal(g.a.send({...cmd,input:{...cmd.input,confirmed:false}}).error?.code,'ALREADY_ANSWERED');
        assert.equal(g.b.state().self!.miniInput,null);
        assert.equal(g.room().players.find(p=>p.id===a)!.score,total);
        const reveal=g.next().mini;
        assert.ok(reveal?.kind==='timeline');
        assert.deepEqual(reveal.cards,events);
        total+=150;
      }
      assert.equal(g.room().phase,'MINI_REVEAL');
      assert.equal(g.room().players.find(p=>p.id===a)!.score,total);
      assert.equal(g.room().mini!.points[a],total-before);
      g.next();
    }
    assert.equal(g.room().phase,'MINI_RESULT');
    assert.equal(g.room().mini!.points[b],0);
    assert.equal(g.next().mini,null);
    assert.equal(g.room().players.find(p=>p.id===a)!.score,total);
  }
  assert.equal(games.size,2);
  assert.equal(prompts.size,8);
  assert.equal(total,350);
  assert.equal(g.until('FINAL_SETUP').tiers[a],4);
  assert.equal(g.room().tiers[b],0);
});

function miniSession(kind:'timeline'|'trueFalse') {
  const g=game();
  if (g.until('INTERMISSION').mini?.kind!==kind) {
    g.until('CATEGORY_VOTE');
    g.until('INTERMISSION');
  }
  g.next();
  assert.equal(g.room().mini!.kind,kind);
  return g;
}

test('timeline restores private drafts and scores the last valid order at timeout',()=>{
  const g=miniSession('timeline');
  const {mini,phaseId}=g.room();
  assert.ok(mini?.kind==='timeline');
  const order=timelines.find(set=>set.some(e=>e.id===mini.cards[0].id))!.map(e=>e.id);
  const input={kind:'timeline',order:moveCard(order,0,1),confirmed:false} as const;
  const cmd={type:'mini',phaseId,input} as const;
  assert.ok(g.a.send({...cmd,input:{...input,order:[...order].reverse()}}).ok);
  assert.ok(g.a.send(cmd).ok);
  for(const bad of [order.slice(1),order.map(()=>order[0]),[...order.slice(1),'unknown']]){
    assert.equal(g.a.send({...cmd,input:{...input,order:bad}}).error?.code,'BAD_REQUEST');
  }
  assert.equal(g.b.state().self!.miniInput,null);
  g.a.disconnect();
  const back=g.connect('draft');
  back.send({type:'resume',session:{role:'player',code:g.code,token:token(1)}});
  assert.deepEqual(back.state().self!.miniInput,input);
  assert.equal(g.next().players[0].score,125);
  assert.equal(back.send(cmd).error?.code,'INVALID_PHASE');
  assert.equal(g.next().players[0].score,125);
  assert.equal(back.state().self!.miniInput,null);
});

test('false choice survives reconnect and is cleared for the next statement',()=>{
  const g=miniSession('trueFalse');
  const input={kind:'trueFalse',choice:false} as const;
  const cmd={type:'mini',phaseId:g.room().phaseId,input} as const;
  assert.equal(g.display.send(cmd).error?.code,'UNAUTHORIZED');
  assert.ok(g.a.send(cmd).ok);
  g.a.disconnect();
  const back=g.connect('choice');
  back.send({type:'resume',session:{role:'player',code:g.code,token:token(1)}});
  assert.deepEqual(back.state().self!.miniInput,input);
  g.next();g.next();
  assert.equal(back.state().self!.miniInput,null);
  assert.equal(back.send(cmd).error?.code,'INVALID_PHASE');
});

test('mini-game gestures and content have unambiguous outcomes',()=>{
  assert.equal(swipeChoice(-60,10),false);
  assert.equal(swipeChoice(60,10),true);
  assert.equal(swipeChoice(40,0),null);
  assert.equal(swipeChoice(70,80),null);
  assert.equal(new Set(statements.map(s=>s.text)).size,statements.length);
  for(const set of timelines){
    assert.equal(new Set(set.map(c=>c.id)).size,4);
    assert.ok(set.every((event,i)=>!i||set[i-1].year<event.year));
    const order=set.map(c=>c.id);
    assert.equal(correctPairs(order,order),6);
    assert.equal(correctPairs(moveCard(order,3,0),order),3);
    assert.equal(correctPairs([...order].reverse(),order),0);
  }
});

test('timeline preview matches the dropped order for all four positions',()=>{
  const cards=['a','b','c','d'];
  for(let from=0;from<4;from++)for(let to=0;to<4;to++){
    const final=moveCard(cards,from,to);
    cards.forEach((card,i)=>{
      const preview=i===from?to:i+cardShift(i,from,to);
      assert.equal(final[preview],card);
    });
  }
});

test('only the current TV can start tests; rejects stale, malformed and empty-room launches',()=>{
  const s=setup();
  const cmd={type:'host',phaseId:1,action:'final'} as const;
  assert.equal(s.display.send(cmd).error?.code,'NOT_READY');
  const {c}=s.join(1);
  assert.equal(c.send(cmd).error?.code,'UNAUTHORIZED');
  const tv=s.connect('second-tv');
  tv.send({type:'resume',session:s.displaySession});
  assert.equal(s.display.send(cmd).error?.code,'UNAUTHORIZED');
  assert.equal(tv.send({...cmd,action:'unknown' as never}).error?.code,'BAD_REQUEST');
  assert.ok(tv.send(cmd,'start-final').ok);
  assert.ok(tv.send(cmd,'start-final').ok);
  assert.equal(c.state().room.phase,'FINAL_SETUP');
  assert.equal(c.state().room.phaseId,2);
  assert.equal(tv.send(cmd).error?.code,'INVALID_PHASE');
  assert.equal(tv.state().room.phase,'FINAL_SETUP');
});

test('one phone can test every stage independently and return to the same lobby',()=>{
  const s=setup(),{c}=s.join(1);
  const room=()=>s.display.state().room;
  const id=room().players[0].id;
  for (const action of ['round','vote','timeline','trueFalse','final'] as const){
    assert.ok(s.display.send({type:'host',action,phaseId:room().phaseId}).ok);
    assert.equal(room().testStage,action);
    assert.equal(room().phase,action==='round'?'QUESTION_READ':action==='vote'?'CATEGORY_VOTE':
      action==='final'?'FINAL_SETUP':'INTERMISSION');
    if(action==='trueFalse'||action==='timeline')assert.equal(room().mini?.kind,action);
    const character=room().players[0].characterId;
    assert.ok(character);
    let questions=0;
    for(let i=0;i<150&&room().phase!=='LOBBY';i++){
      const r=room();
      if(r.phase==='QUESTION_READ')questions++;
      if(action==='round'||action==='vote')assert.ok(!r.final&&!r.mini);
      else if(action==='final')assert.ok(r.final);
      else assert.equal(r.mini?.kind,action);
      s.advance(r.deadline!-r.serverTime);
    }
    assert.equal(room().phase,'LOBBY');
    assert.equal(room().testStage,null);
    assert.equal(room().deadline,null);
    if(action==='round'||action==='vote')assert.equal(questions,3);
    assert.equal(room().players[0].characterId,character);
    assert.equal(c.state().self!.playerId,id);
    assert.equal(room().code,s.code);
    assert.equal(room().canStart,false);
  }
});

test('host stop clears live answers, scores, votes and timers; rapid switches clear private drafts and tiers',()=>{
  const g=game();
  const host=(action:Extract<ClientCommand,{type:'host'}>['action'])=>{
    assert.ok(g.display.send({type:'host',phaseId:g.room().phaseId,action}).ok);
  };
  g.vote(g.a,0);g.vote(g.b,0);
  g.until('QUESTION_ANSWER');
  g.answer(g.a);g.answer(g.b);
  g.next();
  assert.ok(g.room().players[0].score>0);
  assert.equal(g.a.send({type:'host',phaseId:g.room().phaseId,action:'stop'}).error?.code,'UNAUTHORIZED');
  host('stop');
  g.advance(100000);
  assert.equal(g.room().phase,'LOBBY');
  assert.equal(g.room().question,null);
  assert.equal(g.room().voteCount,0);
  assert.equal(g.a.state().self!.vote,null);
  assert.equal(g.a.state().self!.answer,null);
  assert.ok(g.room().players.every(p=>!p.answered&&!p.score&&p.characterId));
  assert.ok(g.room().canStart);
  host('trueFalse');
  const play=g.until('MINI_PLAY');
  assert.ok(g.a.send({type:'mini',phaseId:play.phaseId,input:{kind:'trueFalse',choice:true}}).ok);
  host('final');
  assert.equal(g.room().mini,null);
  assert.equal(g.a.state().self!.miniInput,null);
  assert.equal(Object.keys(g.room().tiers).length,2);
  host('round');
  assert.deepEqual(g.room().tiers,{});
  assert.equal(g.room().final,false);
  assert.equal(g.room().questionNumber,1);
  host('stop');
  assert.equal(g.room().phase,'LOBBY');
});

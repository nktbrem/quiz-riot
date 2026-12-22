import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CHARACTERS, CONFIG, type CharacterId } from '../shared/config';
import type { PlayerView, RoomView } from '../shared/protocol';
import { id, useConnection } from './connection';
import { qrMatrix } from './qr';
import { categoryFrame } from './categoryResult';
import './style.css';

type Connection = ReturnType<typeof useConnection>;
const requestedCode = new URLSearchParams(location.search).get('code')?.toUpperCase() ?? '';
function character(cid:CharacterId|null) { return CHARACTERS.find(c=>c.id===cid); }
function Avatar({cid}:{cid:CharacterId|null}) {
  const c=character(cid);
  return <span className="avatar" style={{background:c?.color??'#e2e8f0'}} aria-hidden="true">{c?.symbol??'?'}</span>;
}
function ConnectionNotice({c}:{c:Connection}) {
  return <><div className={'connection '+(c.status==='online'?'good':'')} role="status">{c.status==='online'?'На связи':c.status==='replaced'?'Сессия открыта в другом окне':c.status==='connecting'?'Подключение…':'Связь потеряна · восстанавливаем'}</div>
    {c.status==='replaced'&&<button className="secondary" onClick={()=>location.reload()}>Вернуться в эту вкладку</button>}
    {c.error&&<p className="error" role="alert">{c.error}</p>}</>;
}
function QR({url}:{url:string}) {
  const canvas=useRef<HTMLCanvasElement>(null);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    try{
      const m=qrMatrix(url),ctx=canvas.current?.getContext('2d');if(!ctx)return;
      const scale=7,quiet=4;
      ctx.fillStyle='#fff';ctx.fillRect(0,0,(m.length+quiet*2)*scale,(m.length+quiet*2)*scale);
      ctx.fillStyle='#111827';
      m.forEach((row,y)=>row.forEach((v,x)=>{if(v)ctx.fillRect((x+quiet)*scale,(y+quiet)*scale,scale,scale);}));
      setFailed(false);
    }catch{setFailed(true);}
  },[url]);
  return <>{failed&&<p>Откройте ссылку вручную</p>}<canvas hidden={failed} ref={canvas} width={287} height={287} aria-label="QR-код для входа в комнату" className="qr"/></>;
}
function Countdown({room}:{room:RoomView}) {
  const anchor=useRef({receivedAt:performance.now(),serverTime:room.serverTime});
  const [left,setLeft]=useState(0);
  useEffect(()=>{
    anchor.current={receivedAt:performance.now(),serverTime:room.serverTime};
    const update=()=>setLeft(Math.max(0,Math.ceil(((room.deadline??room.serverTime)-anchor.current.serverTime-(performance.now()-anchor.current.receivedAt))/1000)));
    update();const t=setInterval(update,100);return()=>clearInterval(t);
  },[room.deadline,room.serverTime]);
  return <span>{left}</span>;
}
function TV() {
  const c=useConnection('display','');
  const [info,setInfo]=useState<{origin:string;origins:string[];lanAvailable:boolean}|null>(null);
  const [origin,setOrigin]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{fetch('/api/info').then(r=>r.json()).then(data=>{setInfo(data);setOrigin(data.origin);}).catch(()=>c.reportError('Не удалось получить адрес подключения'));},[]);
  const create=async()=>{setBusy(true);try{await c.act({type:'create',token:c.pendingToken('display')});}catch(e){c.reportError((e as Error).message);}finally{setBusy(false);}};
  const r=c.room;
  if(!r)return <main className="welcome"><h1>Quiz Game</h1><p>Общий экран для компании. Смартфоны — ваши контроллеры.</p><ConnectionNotice c={c}/><button className="primary big" disabled={busy||c.status!=='online'||!!c.session} onClick={create}>Создать комнату</button><a href="/play">Подключиться как игрок</a></main>;
  const base=origin||location.origin;
  const joinUrl=base+'/play?code='+r.code;
  return <main className="tv">
    <header className="tv-header"><div><h1>Quiz Game</h1><span>Комната {r.code} · {r.players.length}/{CONFIG.maxPlayers} игроков</span></div><ConnectionNotice c={c}/></header>
    {r.phase==='LOBBY' ? <div className="tv-layout">
      <section className="join-panel panel"><h2>Подключайтесь</h2><QR url={joinUrl}/><p>Наведите камеру телефона</p><div className="room-code">{r.code}</div><div className="join-url">{joinUrl}</div>
      {info&&!info.lanAvailable&&<p className="error">Локальный IP не найден. Проверьте Wi-Fi или PUBLIC_ORIGIN.</p>}
      {info&&info.origins.length>1&&<label>Сетевой адрес<select value={origin} onChange={e=>setOrigin(e.target.value)}>{info.origins.map(a=><option key={a}>{a}</option>)}</select></label>}
      <p className="muted">Телефоны и ноутбук должны быть в одной Wi-Fi сети.</p></section>
      <section className="panel players-panel"><h2>Игроки</h2><div className="tv-roster">{Array.from({length:CONFIG.maxPlayers},(_,i)=><PlayerTile key={r.players[i]?.id??i} p={r.players[i]}/>)}</div>
      <div className={'start-hint '+(r.canStart?'ready':'')}><strong>{r.canStart?'Все готовы!':r.startBlock}</strong><p>{r.canStart?'Два игрока должны удерживать «Старт» на телефонах по 2 секунды.':'Выберите персонажей на смартфонах.'}</p></div></section>
    </div>:<QuestionScreen c={c}/>}
  </main>;
}
function PlayerTile({p}:{p?:PlayerView}) {
  return <div className={'player-tile '+(!p?'empty':'')}>
    <Avatar cid={p?.characterId??null}/><strong>{p?.name??'Свободно'}</strong>
    <span>{p ? !p.connected?'Нет связи':p.characterId?(character(p.characterId)?.name??'Готов'):'Выбирает персонажа' : '—'}</span>
  </div>;
}
function HoldButton({c,room}:{c:Connection;room:RoomView}) {
  const active=useRef<{holdId:string;phaseId:number;timer?:number} | null>(null);
  const [holding,setHolding]=useState(false);
  const enabled=room.canStart&&c.status==='online';
  function cancel(){
    const a=active.current;if(!a)return;
    active.current=null;clearTimeout(a.timer);setHolding(false);
    void c.act({type:'hold.cancel',holdId:a.holdId,phaseId:a.phaseId}).catch(()=>{});
  }
  async function begin(){
    if(!enabled||active.current)return;
    const a:{holdId:string;phaseId:number;timer?:number}={holdId:id(),phaseId:room.phaseId};
    active.current=a;
    try{
      await c.act({type:'hold.begin',holdId:a.holdId,phaseId:a.phaseId});
      if(active.current!==a)return;
      setHolding(true);
      a.timer=window.setTimeout(async()=>{
        if(active.current!==a)return;
        try{await c.act({type:'hold.complete',holdId:a.holdId,phaseId:a.phaseId});}
        catch(e){cancel();c.reportError((e as Error).message);}
      },CONFIG.startHoldMs);
    }catch(e){if(active.current===a){active.current=null;setHolding(false);c.reportError((e as Error).message);}}
  }
  useEffect(()=>{if(!enabled)cancel();},[enabled,room.phaseId]);
  useEffect(()=>{
    const interrupt=()=>cancel();
    window.addEventListener('blur',interrupt);document.addEventListener('visibilitychange',interrupt);
    return()=>{window.removeEventListener('blur',interrupt);document.removeEventListener('visibilitychange',interrupt);cancel();};
  },[]);
  return <button className={'hold-button '+(holding?'holding':'')} disabled={!enabled}
    onPointerDown={e=>{if(e.button!==0)return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);void begin();}}
    onPointerUp={cancel} onPointerCancel={cancel} onLostPointerCapture={cancel}
    onKeyDown={e=>{if((e.key===' '||e.key==='Enter')&&!e.repeat){e.preventDefault();void begin();}}}
    onKeyUp={e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();cancel();}}}
    onContextMenu={e=>e.preventDefault()}>
    <span className="hold-progress"/><span>{holding?'Удерживайте…':'Старт · удерживать 2 сек.'}</span>
  </button>;
}
function Mobile() {
  const c=useConnection('player',requestedCode);
  const [code,setCode]=useState(requestedCode);
  const [name,setName]=useState('');
  const [busy,setBusy]=useState(false);
  const r=c.room;
  async function join(e:React.FormEvent){
    e.preventDefault();setBusy(true);
    try{const normalized=code.trim().toUpperCase();await c.act({type:'join',code:normalized,name:name.trim(),token:c.pendingToken(normalized)});}
    catch(e){c.reportError((e as Error).message);}finally{setBusy(false);}
  }
  async function leave(){
    if(!r)return;setBusy(true);
    try{await c.act({type:'leave'});c.forgetToken(r.code);c.clearSession();setCode(r.code);}
    catch(e){c.reportError((e as Error).message);}finally{setBusy(false);}
  }
  const self=r?.players.find(p=>p.id===c.playerId);
  return <main className="mobile"><header className="mobile-header"><h1>Quiz Game</h1><ConnectionNotice c={c}/></header>
    {!r||!self ? <form className="panel mobile-form" onSubmit={join}>
      <h2>Войти в комнату</h2>
      <label>Код комнаты<input value={code} onChange={e=>setCode(e.target.value.toUpperCase().replace(/[^A-Z2-9]/g,''))} required maxLength={4} minLength={4} placeholder="ABCD" autoCapitalize="characters" autoComplete="off"/></label>
      <label>Ваше имя<input value={name} onChange={e=>setName(e.target.value)} required maxLength={20} autoComplete="nickname" placeholder="Например, Никита"/></label>
      <button className="primary" disabled={busy||c.status!=='online'||!!c.session||!name.trim()||code.length!==4}>Войти</button>
      {c.session&&<p className="muted">Восстанавливаем предыдущую сессию…</p>}
      <a href="/tv">Открыть общий экран</a>
    </form>:r.phase==='LOBBY'?<>
      <section className="panel personal"><Avatar cid={self.characterId}/><div><h2>{self.name}</h2><p>Комната {r.code} · {r.players.length}/{CONFIG.maxPlayers}</p></div><button className="text-button" disabled={busy||c.status!=='online'} onClick={leave}>Выйти</button></section>
      <section className="panel"><h2>Выберите персонажа</h2><div className="character-grid">{CHARACTERS.map(ch=>{
        const taken=r.players.find(p=>p.characterId===ch.id&&p.id!==self.id);
        const selected=self.characterId===ch.id;
        return <button key={ch.id} className={'character '+(selected?'selected':'')} disabled={busy||!!taken||c.status!=='online'} aria-pressed={selected}
          onClick={async()=>{setBusy(true);try{await c.act({type:'select',characterId:ch.id,phaseId:r.phaseId});}catch(e){c.reportError((e as Error).message);}finally{setBusy(false);}}}>
          <Avatar cid={ch.id}/><strong>{ch.name}</strong><small>{taken?'Занят: '+taken.name:selected?'Выбран':'Свободен'}</small>
        </button>;
      })}</div></section>
      <section className="panel mobile-roster"><h2>В комнате</h2>{r.players.map(p=><div key={p.id}><span>{p.name}{p.id===self.id?' (вы)':''}</span><small>{!p.connected?'Нет связи':p.characterId?'Готов':'Выбирает'}</small></div>)}</section>
      <div className="mobile-start"><p>{r.canStart?'Для старта нужны два игрока: удерживайте кнопку вместе':r.startBlock}</p><HoldButton c={c} room={r}/></div>
    </>:<QuestionScreen c={c} mobile/>}
  </main>;
}
function CategoryScreen({c,mobile}:{c:Connection;mobile:boolean}) {
  const room=c.room!;
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function choose(category:string) {
    setBusy(true);
    setError('');
    try {
      await c.act({type:'vote',phaseId:room.phaseId,category});
    } catch(e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="panel question-screen">
    <div className="question-top"><strong>Голосование</strong>
      <span className="question-timer"><Countdown room={room}/> с</span>
    </div>
    <h2>Выберите категорию</h2>
    <p role="status">Проголосовали {room.voteCount} из {room.players.length}</p>
    <progress className="vote-progress" aria-label="Проголосовали" value={room.voteCount} max={room.players.length}/>
    <div className="category-grid">{room.categories.map(({name})=>{
      const selected=name===c.vote;
      const content=<><strong>{name}</strong>{selected&&<small>✓ Ваш голос</small>}</>;
      const style='answer-option category'+(selected?' chosen':'');
      return mobile ? <button key={name} className={style} aria-current={selected?'true':undefined} disabled={busy||!!c.vote||c.status!=='online'}
        onClick={()=>void choose(name)}>{content}</button>
        : <div key={name} className={style}>{content}</div>;
    })}</div>
    <p>{!mobile?'Голосуйте на телефонах.':c.vote?'Голос принят. Ждём остальных игроков.':'У вас один голос. Изменить его нельзя.'}</p>
    {error&&!c.vote&&<p role="alert" className="error">{error}</p>}
  </section>;
}

function CategoryResult({room}:{room:RoomView}) {
  const initial=(room.deadline??room.serverTime)-room.serverTime;
  const [remaining,setRemaining]=useState(initial);
  useEffect(()=>{
    const end=performance.now()+initial;
    const update=()=>setRemaining(end-performance.now());
    update();
    const timer=setInterval(update,40);
    return ()=>clearInterval(timer);
  },[initial]);
  const {leaders,drawing,active}=categoryFrame(room,remaining);
  const reason=!room.voteCount?'Никто не проголосовал':leaders.length>1?'Ничья':'По итогам голосования';
  return <section className="panel question-screen category-result">
    <div className="question-top"><strong>{reason}</strong>
      <span className="question-timer"><Countdown room={room}/> с</span>
    </div>
    <h2 role="status">{drawing?'Тянем жребий…':'Тема вопроса — '+active}</h2>
    <div className="category-grid">{room.categories.map(({name,votes})=>{
      const selected=name===active;
      const style=selected?(drawing?' drawing':' chosen'):leaders.includes(name)?'':' eliminated';
      return <div key={name} className={'answer-option category'+style}>
        <strong>{selected&&!drawing?'✓ ':''}{name}</strong>
        <small>Голосов — {votes}</small>
      </div>;
    })}</div>
    <p>{drawing?(room.voteCount?'Выбираем среди тем с равным числом голосов.':'Выбираем из всех тем.'):
      leaders.length>1?'Тему определил жребий. Сейчас появится вопрос.':'Эта тема набрала больше всего голосов.'}</p>
  </section>;
}

function QuestionScreen({c,mobile=false}:{c:Connection;mobile?:boolean}) {
  const r=c.room!;
  const q=r.question;
  const [busy,setBusy]=useState(false);
  if(r.phase==='CATEGORY_VOTE')
    return <CategoryScreen key={r.phaseId} c={c} mobile={mobile}/>;
  if(r.phase==='CATEGORY_RESULT'||(!q&&r.votedCategory))
    return <CategoryResult key={r.phaseId} room={r}/>;
  if(!q)return <section className="panel" role="status">Ждём вопрос…</section>;
  const revealed=r.phase==='ANSWER_REVEAL'||r.phase==='SCORE';
  const self=r.players.find(p=>p.id===c.playerId);
  const result=r.results.find(p=>p.playerId===c.playerId);
  const labels={LOBBY:'Лобби',QUESTION_READ:'Прочитайте вопрос',QUESTION_ANSWER:'Выберите ответ',ANSWER_REVEAL:'Правильный ответ',SCORE:'Итоги вопроса'};
  async function answer(option:number){
    if(busy)return;
    setBusy(true);
    try{await c.act({type:'answer',phaseId:r.phaseId,questionId:q!.id,option});}
    catch(e){c.reportError((e as Error).message);}finally{setBusy(false);}
  }
  return <section className="panel question-screen">
    <div className="question-top"><strong>{q.category} · {labels[r.phase]}</strong><span className="question-timer" aria-label="Осталось секунд"><Countdown room={r}/></span></div>
    {r.phase!=='SCORE'?<>
      <h2>{q.text}</h2>
      {r.phase==='QUESTION_READ'?<p>Прочитайте вопрос. Варианты появятся через несколько секунд.</p>:<div className="answer-grid">{q.options.map((option,i)=>{
        const selected=mobile&&c.answer===i;
        const correct=revealed&&q.correctOption===i;
        const label=String.fromCharCode(65+i);
        return mobile&&!revealed?<button key={i} className={'answer-option '+(selected?'chosen':'')} disabled={busy||c.status!=='online'||self?.answered} aria-pressed={selected} onClick={()=>void answer(i)}><b>{label}</b> {option}{selected?' · Ваш ответ':''}</button>:<div key={i} className={'answer-option '+(correct?'correct ':'')+(selected?'chosen':'')}><b>{label}</b> {option}{correct?' · Верно':''}{selected?' · Ваш ответ':''}</div>;
      })}</div>}
      {r.phase==='QUESTION_ANSWER'&&<p role="status">{mobile?(self?.answered?'Ответ принят. Ждём остальных игроков.':'Выбор окончательный: изменить ответ нельзя.'):`Ответили ${r.players.filter(p=>p.answered).length} из ${r.players.length}`}</p>}
      {revealed&&<><p>{q.explanation}</p>{mobile&&result&&<p className="personal-result" role="status">{result.option===null?'Вы не успели ответить':result.correct?'Верно!':'Неверный ответ'} · +{result.points} очков</p>}</>}
    </>:<><h2>Таблица очков</h2><p>За правильный ответ — 100 очков и до 50 за скорость.</p></>}
    {revealed&&<ol className="score-list">{[...r.players].sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name)).map(p=>{
      const a=r.results.find(v=>v.playerId===p.id);
      return <li key={p.id}><Avatar cid={p.characterId}/><div><strong>{p.name}{p.id===c.playerId?' (вы)':''}</strong><small>{a?.option==null?'Нет ответа':`${String.fromCharCode(65+a.option)} · ${a.correct?'Верно':'Неверно'}`} · +{a?.points??0}</small></div><b>{p.score}</b></li>;
    })}</ol>}
    {r.phase==='SCORE'&&<p>Скоро вернёмся в лобби. Можно будет сыграть следующий вопрос.</p>}
  </section>;
}
function Home(){return <main className="welcome"><h1>Quiz Game</h1><p>Викторина для компании</p><a className="primary big" href="/tv">Создать комнату · TV</a><a className="secondary big" href="/play">Войти · смартфон</a></main>;}
createRoot(document.getElementById('root')!).render(location.pathname==='/tv'?<TV/>:location.pathname==='/play'?<Mobile/>:<Home/>);

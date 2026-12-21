import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CHARACTERS, CONFIG, type CharacterId } from '../shared/config';
import type { PlayerView, RoomView } from '../shared/protocol';
import { id, useConnection } from './connection';
import { qrMatrix } from './qr';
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
      <div className={'start-hint '+(r.canStart?'ready':'')}><strong>{r.canStart?'Все готовы!':r.startBlock}</strong><p>{r.canStart?'Любой игрок удерживает «Старт» на телефоне 2 секунды.':'Выберите персонажей на смартфонах.'}</p></div></section>
    </div>:<section className="panel phase-screen"><h2>Партия {r.partyNumber} началась!</h2><p>Следующая фаза — выбор категории (пока тестовый экран).</p><div className="countdown"><Countdown room={r}/></div><p>Автоматический возврат в лобби</p><div className="small-roster">{r.players.map(p=><div key={p.id}><Avatar cid={p.characterId}/><p>{p.name}</p></div>)}</div></section>}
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
        active.current=null;setHolding(false);
        try{await c.act({type:'hold.complete',holdId:a.holdId,phaseId:a.phaseId});}
        catch(e){c.reportError((e as Error).message);}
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
      <div className="mobile-start"><p>{r.canStart?'Можно начинать':r.startBlock}</p><HoldButton c={c} room={r}/></div>
    </>:<section className="panel phase-screen"><Avatar cid={self.characterId}/><h2>Партия началась!</h2><p>Проверяем синхронизацию. Выбор категории будет на следующем этапе.</p><div className="countdown"><Countdown room={r}/></div><p>Возврат в лобби автоматически.</p></section>}
  </main>;
}
function Home(){return <main className="welcome"><h1>Quiz Game</h1><p>Викторина для компании</p><a className="primary big" href="/tv">Создать комнату · TV</a><a className="secondary big" href="/play">Войти · смартфон</a></main>;}
createRoot(document.getElementById('root')!).render(location.pathname==='/tv'?<TV/>:location.pathname==='/play'?<Mobile/>:<Home/>);

import { HostControls } from './HostControls';
import { Fullscreen } from './Fullscreen';
import { LanguageProvider, LanguageSelector, useT } from './i18n';
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CHARACTERS, CONFIG } from '../shared/config';
import type { PlayerView, RoomView } from '../shared/protocol';
import { id, useConnection } from './connection';
import { qrMatrix } from './qr';
import { Avatar, GameScreen } from './GameScreen';
import './style.css';

type Connection = ReturnType<typeof useConnection>;
const requestedCode = new URLSearchParams(location.search).get('code')?.toUpperCase() ?? '';
function ConnectionNotice({c}:{c:Connection}) {
  const t = useT();
  return <><div className={'connection '+(c.status==='online'?'good':'')} role="status">{c.status==='online'?t('connection.online'):c.status==='replaced'?t('connection.replaced'):c.status==='connecting'?t('connection.connecting'):t('connection.offline')}</div>
    {c.status==='replaced'&&<button className="secondary" onClick={()=>location.reload()}>{t('connection.return')}</button>}
    {c.error&&<p className="error" role="alert">{c.error}</p>}</>;
}
function QR({url}:{url:string}) {
  const t = useT();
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
  return <>{failed&&<p>{t('qr.manual')}</p>}<canvas hidden={failed} ref={canvas} width={287} height={287} aria-label={t('qr.label')} className="qr"/></>;
}
function StartHint({room, mobile=false}:{room:RoomView; mobile?:boolean}) {
  const t = useT();
  const reason = room.startBlock;
  if (!reason) return t(mobile ? 'start.hint' : 'room.ready');
  return reason === 'minimum' ? t('block.minimum', {min:CONFIG.minPlayers}) : t(`block.${reason}`);
}

function TV() {
  const t = useT();
  const c=useConnection('display','');
  const [info,setInfo]=useState<{origin:string;origins:string[];lanAvailable:boolean}|null>(null);
  const [origin,setOrigin]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{fetch('/api/info').then(r=>r.json()).then(data=>{setInfo(data);setOrigin(data.origin);}).catch(()=>c.reportError(t('room.addressFailed')));},[]);
  const create=async()=>{setBusy(true);try{await c.act({type:'create',token:c.pendingToken('display')});}catch(e){c.reportError((e as Error).message);}finally{setBusy(false);}};
  const r=c.room;
  if(!r)return <main className="welcome"><h1>Quiz Riot</h1><LanguageSelector/><p>{t('tv.intro')}</p><ConnectionNotice c={c}/><button className="primary big" disabled={busy||c.status!=='online'||!!c.session} onClick={create}>{t('tv.create')}</button><a href="/play">{t('tv.join')}</a></main>;
  const base=origin||location.origin;
  const joinUrl=base+'/play?code='+r.code;
  return <main className="tv">
    <header className="tv-header"><div><h1>Quiz Riot</h1>{r.phase==='LOBBY'&&<LanguageSelector/>}<span>{t('room.tv', {code:r.code, count:r.players.length, max:CONFIG.maxPlayers})}</span></div><ConnectionNotice c={c}/><HostControls room={r} c={c}/></header>
    {r.phase==='LOBBY' ? <div className="tv-layout">
      <section className="join-panel panel"><h2>{t('tv.connect')}</h2><QR url={joinUrl}/><p>{t('tv.scan')}</p><div className="room-code">{r.code}</div><div className="join-url">{joinUrl}</div>
      {info&&!info.lanAvailable&&<p className="error">{t('room.noIP')}</p>}
      {info&&info.origins.length>1&&<label>{t('room.address')}<select value={origin} onChange={e=>setOrigin(e.target.value)}>{info.origins.map(a=><option key={a}>{a}</option>)}</select></label>}
      <p className="muted">{t('room.wifi')}</p></section>
      <section className="panel players-panel"><h2>{t('room.players')}</h2><div className="tv-roster">{Array.from({length:CONFIG.maxPlayers},(_,i)=><PlayerTile key={r.players[i]?.id??i} p={r.players[i]}/>)}</div>
      <div className={'start-hint '+(r.canStart?'ready':'')}><strong><StartHint room={r}/></strong><p>{r.canStart?t('room.start'):t('room.choose')}</p></div></section>
    </div>:<GameScreen c={c}/>}
  </main>;
}
function PlayerTile({p}:{p?:PlayerView}) {
  const t = useT();
  return <div className={'player-tile '+(!p?'empty':'')}>
    <Avatar cid={p?.characterId??null}/><strong>{p?.name??t('player.empty')}</strong>
    <span>{p ? !p.connected?t('player.offline'):p.characterId?t(`character.${p.characterId}`):t('player.choosing') : '—'}</span>
  </div>;
}
function HoldButton({c,room}:{c:Connection;room:RoomView}) {
  const t = useT();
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
    <span className="hold-progress"/><span>{holding?t('start.holding'):t('start.button')}</span>
  </button>;
}
function Mobile() {
  const t = useT();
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
  const lobby=!r||r.phase==='LOBBY';
  const question=r?.question && r.phase!=='SCORE';
  return <main className={question?'mobile mobile-question':'mobile'}>
    <header className="mobile-header">
      <h1>Quiz Riot</h1>
      {lobby&&<LanguageSelector/>}
      <ConnectionNotice c={c}/>
      <Fullscreen lobby={lobby}/>
    </header>
    {!r||!self ? <form className="panel mobile-form" onSubmit={join}>
      <h2>{t('join.title')}</h2>
      {/iPhone/i.test(navigator.userAgent)&&!(navigator as Navigator & {standalone?:boolean}).standalone&&
        !window.matchMedia('(display-mode: standalone)').matches&&
        <aside className="iphone-tip"><strong>{t('iphone.title')}</strong><p>{t('iphone.tip')}</p></aside>}
      <label>{t('join.code')}<input value={code} onChange={e=>setCode(e.target.value.toUpperCase().replace(/[^A-Z2-9]/g,''))} required maxLength={4} minLength={4} placeholder="ABCD" autoCapitalize="characters" autoComplete="off"/></label>
      <label>{t('join.name')}<input value={name} onChange={e=>setName(e.target.value)} required maxLength={20} autoComplete="nickname" placeholder={t('join.example')}/></label>
      <button className="primary" disabled={busy||c.status!=='online'||!!c.session||!name.trim()||code.length!==4}>{t('join.submit')}</button>
      {c.session&&<p className="muted">{t('join.restoring')}</p>}
      <a href="/tv">{t('join.tv')}</a>
    </form>:r.phase==='LOBBY'?<>
      <section className="panel personal"><Avatar cid={self.characterId}/><div><h2>{self.name}</h2><p>{t('room.phone', {code:r.code, count:r.players.length, max:CONFIG.maxPlayers})}</p></div><button className="text-button" disabled={busy||c.status!=='online'} onClick={leave}>{t('room.leave')}</button></section>
      <section className="panel"><h2>{t('avatar.choose')}</h2><div className="character-grid">{CHARACTERS.map(ch=>{
        const taken=r.players.find(p=>p.characterId===ch.id&&p.id!==self.id);
        const selected=self.characterId===ch.id;
        return <button key={ch.id} className={'character '+(selected?'selected':'')} disabled={busy||!!taken||c.status!=='online'} aria-pressed={selected}
          onClick={async()=>{setBusy(true);try{await c.act({type:'select',characterId:ch.id,phaseId:r.phaseId});}catch(e){c.reportError((e as Error).message);}finally{setBusy(false);}}}>
          <Avatar cid={ch.id}/><strong>{t(`character.${ch.id}`)}</strong><small>{taken?t('avatar.taken', {name:taken.name}):selected?t('avatar.selected'):t('avatar.free')}</small>
        </button>;
      })}</div></section>
      <section className="panel mobile-roster"><h2>{t('room.roster')}</h2>{r.players.map(p=><div key={p.id}><span>{p.id===self.id?t('player.self', {name:p.name}):p.name}</span><small>{!p.connected?t('player.offline'):p.characterId?t('player.ready'):t('player.selecting')}</small></div>)}</section>
      <div className="mobile-start"><p><StartHint room={r} mobile/></p><HoldButton c={c} room={r}/></div>
    </>:<GameScreen c={c} mobile/>}
  </main>;
}
function Home(){
  const t = useT();
  return <main className="welcome"><h1>Quiz Riot</h1><LanguageSelector/><p>{t('home.title')}</p><a className="primary big" href="/tv">{t('home.tv')}</a><a className="secondary big" href="/play">{t('home.phone')}</a></main>;}
createRoot(document.getElementById('root')!).render(<LanguageProvider>{location.pathname==='/tv'?<TV/>:location.pathname==='/play'?<Mobile/>:<Home/>}</LanguageProvider>);

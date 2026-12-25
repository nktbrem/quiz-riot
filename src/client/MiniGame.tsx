import React, { useRef, useState } from 'react';
import { CONFIG } from '../shared/config';
import type { MiniInput, MiniView, RoomView } from '../shared/protocol';
import type { useConnection } from './connection';
import { useT } from './i18n';

type Controls = {
  input: MiniInput | null;
  disabled: boolean;
  send: (input:MiniInput) => void;
};

export function swipeChoice(dx:number, dy:number) {
  return Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy)*1.5 ? dx > 0 : null;
}

function Statement({game,input,disabled,send,mobile}:Controls & {
  game:Extract<MiniView,{kind:'trueFalse'}>; mobile:boolean;
}) {
  const t = useT();
  const start = useRef<{x:number;y:number;id:number}|null>(null);
  const [offset,setOffset] = useState(0);
  const choice = input?.kind==='trueFalse' ? input.choice : null;
  const locked = !mobile || disabled || choice!==null || !!game.solution;
  function submit(value:boolean) {
    if (!locked) send({kind:'trueFalse',choice:value});
  }
  return <>
    <strong>{t('mini.index',{number:game.number,total:game.total})}</strong>
    <div className="statement-area">
      <h2 className={'statement'+(locked?'':' swipeable')}
        style={{transform:'translateX('+offset+'px)'}}
        onPointerDown={e=>{
          if (locked || !e.isPrimary || e.button!==0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current={x:e.clientX,y:e.clientY,id:e.pointerId};
        }}
        onPointerMove={e=>{
          if (start.current?.id===e.pointerId) setOffset(Math.max(-55,Math.min(55,e.clientX-start.current.x)));
        }}
        onLostPointerCapture={()=>{start.current=null;setOffset(0);}}
        onPointerUp={e=>{
          const origin=start.current;
          if (!origin || origin.id!==e.pointerId) return;
          start.current=null;
          setOffset(0);
          const answer=swipeChoice(e.clientX-origin.x,e.clientY-origin.y);
          if(answer!==null)submit(answer);
        }}>{game.text}</h2>
    </div>
    {game.solution ? <div className="mini-feedback" role="status">
      <strong>{t(game.solution.truth?'mini.true':'mini.false')}</strong> {game.solution.detail}
      {mobile&&<p>{choice===null?t('question.timeout'):choice===game.solution.truth?
        t('mini.right',{points:CONFIG.miniPoints}):t('question.wrong')}</p>}
    </div> : mobile&&<>
      <div className="truth-buttons">{[false,true].map(value=>
        <button key={String(value)} disabled={locked} aria-pressed={choice===value}
          onClick={()=>submit(value)}>{t(value?'mini.yes':'mini.no')}</button>)}</div>
      <p role="status">{t(choice===null?'mini.swipe':'question.accepted')}</p>
    </>}
  </>;
}

export function moveCard(order:string[], from:number, to:number) {
  const next=[...order];
  next.splice(to,0,...next.splice(from,1));
  return next;
}

function Timeline({game,input,disabled,send,mobile,reveal,points}:Controls & {
  game:Extract<MiniView,{kind:'timeline'}>; mobile:boolean; reveal:boolean; points:number;
}) {
  const t=useT();
  const list=useRef<HTMLOListElement>(null);
  const [drag,setDrag]=useState<{from:number;to:number;id:number;y:number;dy:number}|null>(null);
  const draft=input?.kind==='timeline'?input:null;
  const order=!reveal&&draft?draft.order:game.cards.map(card=>card.id);
  const editable=mobile&&!reveal&&!draft?.confirmed;
  function move(from:number,to:number) {
    if (editable&&!disabled&&from!==to) send({kind:'timeline',order:moveCard(order,from,to),confirmed:false});
  }
  function position(y:number) {
    const rows=Array.from(list.current!.children) as HTMLElement[];
    const localY=y-list.current!.getBoundingClientRect().top;
    const index=rows.findIndex(row=>localY<row.offsetTop+row.offsetHeight+4);
    return index<0?rows.length-1:index;
  }
  return <>
    <strong>{t(reveal?'timeline.solution':'timeline.sort')}</strong>
    <ol className="timeline" ref={list}>{order.map((id,i)=>{
      const card=game.cards.find(c=>c.id===id)!;
      const moving=drag?.from===i;
      return <li key={id} className={moving?'moving':drag?.to===i?'target':''}
        style={moving?{transform:'translateY('+drag.dy+'px)'}:undefined}>
        <b>{card.year??i+1}</b>
        <span className={editable?'grab':''}
          onPointerDown={e=>{
            if(!editable||disabled||!e.isPrimary||e.button!==0)return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrag({from:i,to:i,id:e.pointerId,y:e.clientY,dy:0});
          }}
          onPointerMove={e=>{
            if(drag?.id===e.pointerId)setDrag({...drag,to:position(e.clientY),dy:e.clientY-drag.y});
          }}
          onLostPointerCapture={()=>setDrag(null)}
          onPointerUp={e=>{
            if(drag?.id!==e.pointerId)return;
            if(Math.abs(e.clientY-drag.y)>8) move(i,position(e.clientY));
            setDrag(null);
          }}>{card.text}</span>
        {editable&&([-1,1] as const).map(step=><button key={step}
          aria-label={t(step<0?'timeline.up':'timeline.down',{name:card.text})}
          disabled={disabled||!!drag||i+step<0||i+step>=order.length}
          onClick={()=>move(i,i+step)}>{step<0?'↑':'↓'}</button>)}
      </li>;
    })}</ol>
    {editable&&<button className="primary" disabled={disabled||!!drag}
      onClick={()=>send({kind:'timeline',order,confirmed:true})}>{t('timeline.confirm')}</button>}
    {mobile&&<p role="status">{reveal?draft?t('timeline.pairs',{pairs:points/CONFIG.miniPoints,points}):t('question.timeout')
      :draft?.confirmed?t('timeline.locked'):draft?t('timeline.saved'):t('timeline.drag')}</p>}
  </>;
}

type Props = {
  c:Pick<ReturnType<typeof useConnection>,'miniInput'|'status'|'act'|'playerId'>;
  room:RoomView; game:MiniView; mobile:boolean; timer:React.ReactNode;
};

export function MiniGame({c,room,game,mobile,timer}:Props) {
  const t=useT();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  async function send(input:MiniInput) {
    setBusy(true);
    setError(false);
    try { await c.act({type:'mini',phaseId:room.phaseId,input}); }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  const controls={input:c.miniInput, disabled:busy||c.status!=='online',send,mobile};
  const intro=room.phase==='INTERMISSION', result=room.phase==='MINI_RESULT';
  const points=c.playerId?game.points[c.playerId]:0;
  const title=t(`game.${game.kind}`);
  return <section className="panel question-screen mini-screen">
    <div className="question-top"><strong>{t('mini.title',{number:room.roundNumber})}</strong>
      <span className="question-timer">{timer}</span></div>
    <h2>{title}</h2>
    {intro?<div className="mini-rules">
      <p>{game.kind==='trueFalse'
        ?t('mini.rules',{total:game.total,seconds:CONFIG.statementMs/1000,points:CONFIG.miniPoints})
        :t('timeline.rules',{seconds:CONFIG.timelineMs/1000,points:CONFIG.miniPoints})}</p>
      <strong>{t('mini.max',{points:CONFIG.miniPoints*(game.kind==='trueFalse'?game.total:6)})}</strong>
    </div>:result?<>
      <strong>{t('mini.standings')}</strong>
      <ol className="score-list">{[...room.players].sort((a,b)=>b.score-a.score).map(p=>
        <li key={p.id}><div>{p.id===c.playerId?t('player.self',{name:p.name}):p.name}
          <small>{t('mini.gain',{points:game.points[p.id]})}</small></div><b>{p.score}</b></li>)}</ol>
      <p>{t('mini.next',{round:room.roundNumber+1})}</p>
    </>:<>
      {game.kind==='trueFalse'?<Statement {...controls} game={game}/>:
        <Timeline {...controls} game={game} reveal={room.phase==='MINI_REVEAL'} points={points}/>}
      {error&&<p role="alert" className="error">{t('mini.retry')}</p>}
      {!mobile&&room.phase==='MINI_PLAY'&&<p>{t(game.kind==='timeline'?'timeline.ready':'mini.ready',{count:game.ready,total:room.players.length})}</p>}
      {mobile&&<strong>{t('mini.gain',{points})}</strong>}
    </>}
  </section>;
}

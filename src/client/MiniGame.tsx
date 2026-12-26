import React, { useRef, useState } from 'react';
import { CONFIG } from '../shared/config';
import type { MiniInput, MiniView, RoomView } from '../shared/protocol';
import type { useConnection } from './connection';
import { useT } from './i18n';

type Controls = {
  input: MiniInput | null;
  disabled: boolean;
  send: (input:MiniInput) => Promise<boolean>;
};

export function swipeChoice(dx:number, dy:number) {
  return Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy)*1.5 ? dx > 0 : null;
}

function Statement({game,input,disabled,send,mobile}:Controls & {
  game:Extract<MiniView,{kind:'trueFalse'}>; mobile:boolean;
}) {
  const t = useT();
  const start = useRef<{x:number;y:number;id:number}|null>(null);
  const [offset,setOffset] = useState({x:0,y:0});
  const [leaving,setLeaving] = useState<boolean|null>(null);
  const choice = input?.kind==='trueFalse' ? input.choice : null;
  const locked = !mobile || disabled || choice!==null || leaving!==null || !!game.solution;
  const direction = game.solution ? null : leaving ?? choice;
  const preview = direction ?? swipeChoice(offset.x,offset.y);

  function reset() {
    start.current=null;
    setOffset({x:0,y:0});
  }
  async function submit(value:boolean) {
    if (locked) return;
    start.current=null;
    setLeaving(value);
    if (!await send({kind:'trueFalse',choice:value})) {
      setLeaving(null);
      reset();
    }
  }
  return <>
    <div className="statement-progress">
      <strong>{t('mini.index',{number:game.number,total:game.total})}</strong>
      {mobile&&<div aria-hidden="true">{Array.from({length:game.total},(_,i)=>
        <span key={i} className={i<game.number?'filled':''}/>)}</div>}
    </div>
    <div className="statement-area">
      {direction!==null&&<strong className="swipe-receipt">{t(direction?'mini.yes':'mini.no')}</strong>}
      <h2 className={'statement'+(locked?'':' swipeable')+(start.current?' tracking':'')+
          (direction!==null?' departing':'')+(preview===null?'':preview?' positive':' negative')}
        style={{
          transform:`translate3d(${offset.x}px,${offset.y}px,0) rotate(${Math.max(-18,Math.min(18,offset.x/10))}deg)`,
          '--side': direction ? 1 : -1,
          '--release-x':offset.x+'px',
          '--release-y':offset.y+'px',
        } as React.CSSProperties}
        onPointerDown={e=>{
          if (locked || !e.isPrimary || e.button!==0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current={x:e.clientX,y:e.clientY,id:e.pointerId};
        }}
        onPointerMove={e=>{
          const origin=start.current;
          if(origin?.id===e.pointerId) setOffset({x:e.clientX-origin.x,y:e.clientY-origin.y});
        }}
        onLostPointerCapture={e=>{if(start.current?.id===e.pointerId)reset();}}
        onPointerUp={e=>{
          const origin=start.current;
          if (!origin || origin.id!==e.pointerId) return;
          const answer=swipeChoice(e.clientX-origin.x,e.clientY-origin.y);
          if(answer===null)reset();
          else void submit(answer);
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

export function cardShift(index:number,from:number,to:number) {
  if (from<index && index<=to) return -1;
  if (to<=index && index<from) return 1;
  return 0;
}

function Timeline({game,input,disabled,send,mobile,reveal,points}:Controls & {
  game:Extract<MiniView,{kind:'timeline'}>; mobile:boolean; reveal:boolean; points:number;
}) {
  const t=useT();
  const list=useRef<HTMLOListElement>(null);
  const [drag,setDrag]=useState<{from:number;to:number;id:number;y:number;dy:number;step:number}|null>(null);
  const [selected,setSelected]=useState<number|null>(null);
  const dragged=useRef(false);
  const draft=input?.kind==='timeline'?input:null;
  const [pending,setPending]=useState<string[]|null>(null);
  const order=pending??(!reveal&&draft?draft.order:game.cards.map(card=>card.id));
  React.useEffect(()=>{
    if (disabled || !pending) return;
    if (draft?.order.every((id,i)=>id===pending[i])) setPending(null);
  },[draft,disabled,pending]);
  const editable=mobile&&!reveal&&!draft?.confirmed;
  function move(from:number,to:number) {
    setSelected(null);
    if (!editable||disabled||from===to) return;
    const next=moveCard(order,from,to);
    setPending(next);
    void send({kind:'timeline',order:next,confirmed:false}).then(ok=>{
      if(!ok)setPending(null);
    });
  }
  function position(y:number) {
    // Use layout coordinates so animated neighbours don't change the drop target.
    const rows=Array.from(list.current!.children) as HTMLElement[];
    const localY=y-list.current!.getBoundingClientRect().top;
    const index=rows.findIndex(row=>localY<row.offsetTop+row.offsetHeight+4);
    return index<0?rows.length-1:index;
  }
  return <>
    <strong>{t(reveal?'timeline.solution':'timeline.sort')}</strong>
    <ol className={drag?"timeline dragging":"timeline"} ref={list}>{order.map((id,i)=>{
      const card=game.cards.find(c=>c.id===id)!;
      const moving=drag?.from===i;
      const shift=drag?cardShift(i,drag.from,drag.to):0;
      const number=card.year??(moving?drag.to:i+shift)+1;
      const content=<><b>{number}</b><span>{card.text}</span></>;
      return <li key={id} className={moving?'moving':''}
        style={{transform:`translateY(${moving?drag.dy:shift*(drag?.step??0)}px)`}}>
        {editable?<button type="button" className="grab" aria-pressed={selected===i}
          disabled={disabled}
          onPointerDown={e=>{
            if(!e.isPrimary||e.button!==0)return;
            dragged.current=false;
            const row=e.currentTarget.parentElement!;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrag({from:i,to:i,id:e.pointerId,y:e.clientY,dy:0,step:row.offsetHeight+8});
          }}
          onPointerMove={e=>{
            if(drag?.id!==e.pointerId)return;
            const dy=e.clientY-drag.y;
            if(!dragged.current&&Math.abs(dy)<6)return;
            dragged.current=true;
            setSelected(null);
            setDrag({...drag,to:position(e.clientY),dy});
          }}
          onLostPointerCapture={()=>setDrag(null)}
          onPointerUp={e=>{
            if(drag?.id!==e.pointerId)return;
            if(dragged.current||Math.abs(e.clientY-drag.y)>6){
              dragged.current=true;
              move(i,position(e.clientY));
            }
            setDrag(null);
          }}
          onClick={e=>{
            if(e.detail&&dragged.current)return;
            if(selected===null)setSelected(i);
            else move(selected,i);
          }}>{content}<span className="grip" aria-hidden="true">⠿</span></button>:content}
      </li>;
    })}</ol>
    {editable&&<button className="primary" disabled={disabled||!!drag}
      onClick={()=>send({kind:'timeline',order,confirmed:true})}>{t('timeline.confirm')}</button>}
    {mobile&&<p role="status">{reveal?draft?t('timeline.pairs',{pairs:points/CONFIG.miniPoints,points}):t('question.timeout')
      :draft?.confirmed?t('timeline.locked'):selected!==null?t('timeline.place'):draft?t('timeline.saved'):t('timeline.drag')}</p>}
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
    try { await c.act({type:'mini',phaseId:room.phaseId,input}); return true; }
    catch { setError(true); return false; }
    finally { setBusy(false); }
  }
  const controls={input:c.miniInput, disabled:busy||c.status!=='online',send,mobile};
  const intro=room.phase==='INTERMISSION', result=room.phase==='MINI_RESULT';
  const points=c.playerId?game.points[c.playerId]:0;
  const title=t(`game.${game.kind}`);
  return <section className={'panel question-screen mini-screen'+(!intro&&!result?' play-'+game.kind:'')}>
    <div className="question-top"><strong>{mobile&&!intro&&!result&&game.kind==='trueFalse'
        ?t('mini.gain',{points}):t('mini.title',{number:room.roundNumber})}</strong>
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
      <p>{room.testStage?t('host.result'):t('mini.next',{round:room.roundNumber+1})}</p>
    </>:<>
      {game.kind==='trueFalse'?<Statement {...controls} game={game}/>:
        <Timeline {...controls} game={game} reveal={room.phase==='MINI_REVEAL'} points={points}/>}
      {error&&<p role="alert" className="error">{t('mini.retry')}</p>}
      {!mobile&&room.phase==='MINI_PLAY'&&<p>{t(game.kind==='timeline'?'timeline.ready':'mini.ready',{count:game.ready,total:room.players.length})}</p>}
      {mobile&&game.kind!=='trueFalse'&&<strong>{t('mini.gain',{points})}</strong>}
    </>}
  </section>;
}

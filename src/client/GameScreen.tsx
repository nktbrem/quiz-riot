import React, { useEffect, useRef, useState } from 'react';
import { CHARACTERS, CONFIG, type CharacterId } from '../shared/config';
import type { RoomView } from '../shared/protocol';
import type { useConnection } from './connection';
import { categoryFrame } from './categoryResult';

type Connection = Pick<ReturnType<typeof useConnection>,
  'room' | 'playerId' | 'vote' | 'answer' | 'status' | 'act' | 'reportError'>;

export function character(cid:CharacterId|null) { return CHARACTERS.find(c=>c.id===cid); }
export function Avatar({cid}:{cid:CharacterId|null}) {
  const c=character(cid);
  return <span className="avatar" style={{background:c?.color??'#e2e8f0'}} aria-hidden="true">{c?.symbol??'?'}</span>;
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
    <div className="question-top"><strong><RoundLabel room={room}/>Голосование</strong>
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
        : <div key={name} className={style}>{content}
          <div className="picks">{room.players.filter(p=>room.votes[p.id]===name).map(p=>
            <span key={p.id}><Avatar cid={p.characterId}/> {p.name}</span>)}</div></div>;
    })}</div>
    <p>{!mobile?'Голосуйте на телефонах.':c.vote?'Голос принят.':'Выберите одну тему.'}</p>
    {error&&!c.vote&&<p role="alert" className="error">{error}</p>}
  </section>;
}

function RoundLabel({room}:{room:RoomView}) {
  return <>Раунд {room.roundNumber} из {room.totalRounds} · </>;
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
    <div className="question-top"><strong><RoundLabel room={room}/>{reason}</strong>
      <span className="question-timer"><Countdown room={room}/> с</span>
    </div>
    <h2 role="status">{drawing?'Тянем жребий…':'Тема раунда — '+active}</h2>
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

function Race({r}:{r:RoomView}) {
  return <div className="race" aria-label="Гонка к звезде">
    <div className="star">★</div>
    {Array.from({length:CONFIG.finishTier+1},(_,i)=>
      <div className="branch" key={i} style={{width:(35+6*i)+'%'}}><span>{CONFIG.finishTier-i}</span></div>)}
    {r.players.map((p,i)=><div className="climber" key={p.id} title={p.name}
      style={{'--rise':(r.results.find(a=>a.playerId===p.id)?.points??0)*100/(CONFIG.finishTier+1)+'%','--start':(100*(r.tiers[p.id]+0.5)/(CONFIG.finishTier+1))+'%',left:(100*(i+0.5)/r.players.length)+'%'} as React.CSSProperties}>
      <Avatar cid={p.characterId}/>
    </div>)}
  </div>;
}

function Standings({r,me}:{r:RoomView;me:string|null}) {
  const sorted=[...r.players].sort((a,b)=>Number(b.id===r.winnerId)-Number(a.id===r.winnerId) ||
    (r.final?r.tiers[b.id]-r.tiers[a.id]:0) || b.score-a.score);
  return <ol className="score-list">{sorted.map(p=>{
    const a=r.results.find(v=>v.playerId===p.id);
    return <li key={p.id} className={p.id===r.winnerId?'champion':''}>
      <Avatar cid={p.characterId}/><div><strong>{p.name}{p.id===me?' (вы)':''}</strong>
      <small>{r.final && p.score+' очк. · '}{a ? (a.option===null?'Пропуск':a.correct?'Верно':'Ошибка')+' · +'+a.points : r.final?'Ярус':'Очки'}</small></div>
      <b>{r.final?r.tiers[p.id]+'/'+CONFIG.finishTier:p.score}</b>
    </li>;
  })}</ol>;
}

export function GameScreen({c,mobile=false}:{c:Connection;mobile?:boolean}) {
  const r=c.room!, q=r.question;
  const [busy,setBusy]=useState(false);
  const phase=r.phase;
  if(phase==='CATEGORY_VOTE') return <CategoryScreen key={r.phaseId} c={c} mobile={mobile}/>;
  if(phase==='CATEGORY_RESULT') return <CategoryResult key={r.phaseId} room={r}/>;
  const self=r.players.find(p=>p.id===c.playerId);
  const result=r.results.find(a=>a.playerId===c.playerId);
  const revealed=phase==='ANSWER_REVEAL';
  const winner=r.players.find(p=>p.id===r.winnerId);
  const ranking=phase==='ROUND_RESULT'||phase==='SCORE'||phase==='FINAL_SETUP'||phase==='WINNER';
  async function act(cmd:Parameters<Connection['act']>[0]){
    if(busy)return;
    setBusy(true);
    try{await c.act(cmd);}catch(e){c.reportError((e as Error).message);}finally{setBusy(false);}
  }
  return <section className="panel question-screen">
    <div className="question-top"><strong>
      {r.final?'Финал · Гонка к звезде':<><RoundLabel room={r}/>{q?.category??'Quiz Riot'}</>}
      {q&&<> · Вопрос {r.questionNumber}{!r.final&&' из '+CONFIG.questionsPerRound}</>}
    </strong><span className="question-timer"><Countdown room={r}/> с</span></div>
    {phase==='INTERMISSION'&&<><h2>Перерыв · {r.roundNumber===1?'Верю / не верю':'Хронология'}</h2>
      <p>В этой версии пропускаем мини-игру. Дальше — выбор темы раунда {r.roundNumber+1}.</p></>}
    {phase==='ROUND_RESULT'&&<h2>Итоги раунда · впереди {r.roundNumber===r.totalRounds?'финал':'перерыв'}</h2>}
    {phase==='FINAL_SETUP'&&<><h2>Первым к звезде!</h2><p>Очки дают до {CONFIG.maxStartTier} ярусов на старте. Верный ответ поднимает на один ярус, самый быстрый верный — на два. Цель — ярус {CONFIG.finishTier}.</p></>}
    {winner&&<><h2 className="victory">★ Победитель — {winner.name}</h2>
      <p>{r.stalled?'Гонка остановлена из-за отсутствия продвижения. Итог по ярусу, очкам и порядку входа.':'Звезда покорена!'} Скоро вернёмся в лобби.</p></>}
    {phase==='SCORE'&&<h2>{r.final?'Положение в гонке':'Общий счёт'}</h2>}
    {ranking&&<div className={r.final?'race-layout':''}>
      {r.final&&<Race r={r}/>}<Standings r={r} me={c.playerId}/>
    </div>}
    {r.final&&q&&!ranking&&<p className="race-progress">{self?'Ваш ярус '+r.tiers[self.id]:'Лидер на ярусе '+Math.max(...Object.values(r.tiers))} из {CONFIG.finishTier} · +2 за самый быстрый верный ответ, +1 за остальные верные</p>}
    {q&&!ranking&&<>
      <h2>{q.text}</h2>
      {phase==='QUESTION_READ'?<p>Прочитайте вопрос. Варианты скоро появятся.</p>:
        <div className="answer-grid">{q.options.map((option,i)=>{
          const selected=mobile&&c.answer===i;
          const correct=revealed&&q.correctOption===i;
          const style='answer-option'+(correct?' correct':'')+(selected?' chosen':'');
          const content=<><b>{String.fromCharCode(65+i)}</b>{option}{correct?' · Верно':''}{selected?' · Ваш ответ':''}</>;
          return mobile&&phase==='QUESTION_ANSWER'?<button key={i} className={style}
            disabled={busy||c.status!=='online'||self?.answered} aria-pressed={selected}
            onClick={()=>void act({type:'answer',phaseId:r.phaseId,questionId:q.id,option:i})}>{content}</button>:
            <div key={i} className={style}>{content}
              <div className="picks">{r.results.filter(a=>a.option===i).map(a=>
                <Avatar key={a.playerId} cid={r.players.find(p=>p.id===a.playerId)!.characterId}/>)}</div>
            </div>;
        })}</div>}
      {phase==='QUESTION_ANSWER'&&<p role="status">{mobile?(self?.answered?'Ответ принят.':'Выберите один вариант.'):
        `Ответили ${r.players.filter(p=>p.answered).length} из ${r.players.length}`}</p>}
      {phase==='CHOICE_REVEAL'&&<p>Выбор игроков</p>}
      {revealed&&<><p>{q.explanation}</p>{mobile&&result&&<p className="personal-result" role="status">
        {result.option===null?'Вы не успели ответить':result.correct?'Верно!':'Неверный ответ'} · +{result.points} {r.final?'к высоте':'очк.'}</p>}</>}
    </>}
  </section>;
}

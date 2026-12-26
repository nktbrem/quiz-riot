import { MiniGame } from './MiniGame';
import { useT } from './i18n';
import React, { useEffect, useRef, useState } from 'react';
import { CHARACTERS, CONFIG, type CharacterId } from '../shared/config';
import type { CategoryId, RoomView } from '../shared/protocol';
import type { useConnection } from './connection';
import { categoryFrame } from './categoryResult';

type Connection = Pick<ReturnType<typeof useConnection>,
  'room' | 'miniInput' | 'playerId' | 'vote' | 'answer' | 'status' | 'act' | 'reportError'>;

function character(cid:CharacterId|null) { return CHARACTERS.find(c=>c.id===cid); }
export function Avatar({cid}:{cid:CharacterId|null}) {
  const c=character(cid);
  return <span className="avatar" style={{background:c?.color??'#e2e8f0'}} aria-hidden="true">{c?.symbol??'?'}</span>;
}
function Countdown({room}:{room:RoomView}) {
  const t = useT();
  const anchor=useRef({receivedAt:performance.now(),serverTime:room.serverTime});
  const [left,setLeft]=useState(0);
  useEffect(()=>{
    anchor.current={receivedAt:performance.now(),serverTime:room.serverTime};
    const update=()=>setLeft(Math.max(0,Math.ceil(((room.deadline??room.serverTime)-anchor.current.serverTime-(performance.now()-anchor.current.receivedAt))/1000)));
    update();const t=setInterval(update,100);return()=>clearInterval(t);
  },[room.deadline,room.serverTime]);
  return <span>{t('timer.seconds', {seconds:left})}</span>;
}
function CategoryScreen({c,mobile}:{c:Connection;mobile:boolean}) {
  const t = useT();
  const room=c.room!;
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function choose(category:CategoryId) {
    setBusy(true);
    setError('');
    try {
      await c.act({type:'vote',phaseId:room.phaseId,category});
    } catch(e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="panel question-screen">
    <div className="question-top"><strong><RoundLabel room={room}/>{t('vote.title')}</strong>
      <span className="question-timer"><Countdown room={room}/></span>
    </div>
    <h2>{t('vote.choose')}</h2>
    <p role="status">{t('vote.progress', {count:room.voteCount, total:room.players.length})}</p>
    <progress className="vote-progress" aria-label={t('vote.label')} value={room.voteCount} max={room.players.length}/>
    <div className="category-grid">{room.categories.map(({id})=>{
      const selected=id===c.vote;
      const content=<><strong>{t(`category.${id}`)}</strong>{selected&&<small>{t('vote.yours')}</small>}</>;
      const style='answer-option category'+(selected?' chosen':'');
      return mobile ? <button key={id} className={style} aria-current={selected?'true':undefined} disabled={busy||!!c.vote||c.status!=='online'}
        onClick={()=>void choose(id)}>{content}</button>
        : <div key={id} className={style}>{content}
          <div className="picks">{room.players.filter(p=>room.votes[p.id]===id).map(p=>
            <span key={p.id}><Avatar cid={p.characterId}/> {p.name}</span>)}</div></div>;
    })}</div>
    <p>{!mobile?t('vote.tv'):c.vote?t('vote.accepted'):t('vote.one')}</p>
    {error&&!c.vote&&<p role="alert" className="error">{error}</p>}
  </section>;
}

function RoundLabel({room}:{room:RoomView}) {
  const t = useT();
  return <>{t('round.label', {round:room.roundNumber, total:room.totalRounds})} · </>;
}

function CategoryResult({room}:{room:RoomView}) {
  const t = useT();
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
  const reason=!room.voteCount?t('vote.none'):leaders.length>1?t('vote.tie'):t('vote.summary');
  return <section className="panel question-screen category-result">
    <div className="question-top"><strong><RoundLabel room={room}/>{reason}</strong>
      <span className="question-timer"><Countdown room={room}/></span>
    </div>
    <h2 role="status">{drawing?t('vote.drawing'):t('vote.result', {category:t(`category.${active!}`)})}</h2>
    <div className="category-grid">{room.categories.map(({id,votes})=>{
      const selected=id===active;
      const style=selected?(drawing?' drawing':' chosen'):leaders.includes(id)?'':' eliminated';
      return <div key={id} className={'answer-option category'+style}>
        <strong>{selected&&!drawing?'✓ ':''}{t(`category.${id}`)}</strong>
        <small>{t('vote.count', {count:votes??0})}</small>
      </div>;
    })}</div>
    <p>{drawing?(room.voteCount?t('vote.drawLeaders'):t('vote.drawAll')):
      leaders.length>1?t('vote.drawResult'):t('vote.majority')}</p>
  </section>;
}

function Race({r}:{r:RoomView}) {
  const t = useT();
  return <div className="race" aria-label={t('race.label')}>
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
  const t = useT();
  const sorted=[...r.players].sort((a,b)=>Number(b.id===r.winnerId)-Number(a.id===r.winnerId) ||
    (r.final?r.tiers[b.id]-r.tiers[a.id]:0) || b.score-a.score);
  return <ol className="score-list">{sorted.map(p=>{
    const a=r.results.find(v=>v.playerId===p.id);
    return <li key={p.id} className={p.id===r.winnerId?'champion':''}>
      <Avatar cid={p.characterId}/><div><strong>{p.id===me?t('player.self',{name:p.name}):p.name}</strong>
      <small>{r.final && <>{t('score.total', {score:p.score})} · </>}{a ? (a.option===null?t('score.skip'):a.correct?t('score.correct'):t('score.error'))+' · +'+a.points : r.final?t('score.tier'):t('score.points')}</small></div>
      <b>{r.final?r.tiers[p.id]+'/'+CONFIG.finishTier:p.score}</b>
    </li>;
  })}</ol>;
}

export function GameScreen({c,mobile=false}:{c:Connection;mobile?:boolean}) {
  const t = useT();
  const r=c.room!, q=r.question;
  const [busy,setBusy]=useState(false);
  const phase=r.phase;
  if(r.mini) return <MiniGame key={r.phaseId} room={r} game={r.mini} c={c} mobile={mobile} timer={<Countdown room={r}/>}/>;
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
  return <section className="panel question-screen" data-phase={phase}>
    <div className="question-top"><strong>
      {r.final?t('race.title'):<><RoundLabel room={r}/>{q?t(`category.${q.category}`):'Quiz Riot'}</>}
      {q&&<> · {r.final?t('question.final',{number:r.questionNumber}):t('question.number',{number:r.questionNumber,total:CONFIG.questionsPerRound})}</>}
    </strong><span className="question-timer"><Countdown room={r}/></span></div>
    {phase==='ROUND_RESULT'&&<h2>{t(r.testStage?'host.result':r.roundNumber===r.totalRounds?'round.toFinal':'round.toBreak')}</h2>}
    {phase==='FINAL_SETUP'&&<><h2>{t('race.start')}</h2><p>{t('race.rules', {start:CONFIG.maxStartTier, finish:CONFIG.finishTier})}</p></>}
    {winner&&<><h2 className="victory">{t('race.winner', {name:winner.name})}</h2>
      <p>{r.stalled?t('race.stalled'):t('race.done')} {t('race.return')}</p></>}
    {phase==='SCORE'&&<h2>{r.final?t('race.standings'):t('score.standings')}</h2>}
    {ranking&&<div className={r.final?'race-layout':''}>
      {r.final&&<Race r={r}/>}<Standings r={r} me={c.playerId}/>
    </div>}
    {r.final&&q&&!ranking&&<p className="race-progress">{t(self?'race.mine':'race.leader',{
      tier:self?r.tiers[self.id]:Math.max(...Object.values(r.tiers)), finish:CONFIG.finishTier
    })}<span className="race-bonus"> · {t('race.bonus')}</span></p>}
    {q&&!ranking&&<>
      <h2>{q.text}</h2>
      {phase==='QUESTION_READ'?<p>{t('question.read')}</p>:
        <div className="answer-grid">{q.options.map((option,i)=>{
          const selected=mobile&&c.answer===i;
          const correct=revealed&&q.correctOption===i;
          const style='answer-option'+(correct?' correct':'')+(selected?' chosen':'');
          const content=<><b>{String.fromCharCode(65+i)}</b><span>{option}{correct?t('question.correct'):''}{selected&&<span className="your-answer">{t('question.yours')}</span>}</span></>;
          return mobile&&phase==='QUESTION_ANSWER'?<button key={i} className={style}
            disabled={busy||c.status!=='online'||self?.answered} aria-pressed={selected}
            onClick={()=>void act({type:'answer',phaseId:r.phaseId,questionId:q.id,option:i})}>{content}</button>:
            <div key={i} className={style}>{content}
              <div className="picks">{r.results.filter(a=>a.option===i).map(a=>
                <Avatar key={a.playerId} cid={r.players.find(p=>p.id===a.playerId)!.characterId}/>)}</div>
            </div>;
        })}</div>}
      {phase==='QUESTION_ANSWER'&&<p role="status">{mobile?(self?.answered?t('question.accepted'):t('question.choose')):
        t('question.progress', {count:r.players.filter(p=>p.answered).length, total:r.players.length})}</p>}
      {phase==='CHOICE_REVEAL'&&<p>{t('question.choices')}</p>}
      {revealed&&<><p>{q.explanation}</p>{mobile&&result&&<p className="personal-result" role="status">
        {result.option===null?t('question.timeout'):result.correct?t('question.right'):t('question.wrong')} · {t(r.final?'race.gain':'score.gain',{points:result.points})}</p>}</>}
    </>}
  </section>;
}

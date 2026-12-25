import { useT } from './i18n';
import { useEffect, useRef, useState } from 'react';
import type { Ack, MiniInput, CategoryId, ClientCommand, ClientMessage, RoomView, ServerMessage, Session } from '../shared/protocol';

export function id() {
  const b = crypto.getRandomValues(new Uint8Array(32)); // Works on HTTP LAN, unlike randomUUID.
  return Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
}
type Status = 'connecting' | 'online' | 'offline' | 'replaced';
type View = { miniInput:MiniInput|null; status:Status; room:RoomView|null; playerId:string|null; answer:number|null; vote:CategoryId|null; session:Session|null; error:string };
const storage = {
  read(key:string):Session|null { try {return JSON.parse(localStorage.getItem(key) ?? 'null');} catch{return null;} },
  set(key:string,value:Session|null) { try {if(value)localStorage.setItem(key,JSON.stringify(value));else localStorage.removeItem(key);}catch{} },
};

export function useConnection(role:'display'|'player', initialCode:string) {
  const t = useT();
  const currentT = useRef(t);
  currentT.current = t;
  const key = role === 'display' ? 'quiz.display' : 'quiz.player';
  const stored = storage.read(key);
  const initial = stored && stored.role===role && (!initialCode || stored.code===initialCode) ? stored : null;
  const sessionRef=useRef<Session|null>(initial);
  const wsRef=useRef<WebSocket|null>(null);
  const pending=useRef(new Map<string,{resolve:(v:Ack)=>void;reject:(e:Error)=>void;timeout:number}>());
  const [view,setView]=useState<View>({status:'connecting',room:null,miniInput:null,playerId:null,answer:null,vote:null,session:initial,error:''});
  const stopped=useRef(false);
  const error=(message:string)=>setView(v=>({...v,error:message}));
  function saveSession(session:Session|null) {
    sessionRef.current=session;storage.set(key,session);setView(v=>({...v,session}));
  }
  function command(cmd:ClientCommand):Promise<Ack> {
    return new Promise((resolve,reject)=>{
      const ws=wsRef.current;
      if(ws?.readyState!==WebSocket.OPEN){reject(new Error(t('network.offline')));return;}
      const requestId=id();
      const timeout=window.setTimeout(()=>{pending.current.delete(requestId);reject(new Error(t('network.timeout')));},5000);
      pending.current.set(requestId,{resolve,reject,timeout});
      ws.send(JSON.stringify({...cmd,requestId} satisfies ClientMessage));
    });
  }
  function clearSession() {
    saveSession(null);setView(v=>({...v,room:null,miniInput:null,playerId:null,answer:null,vote:null,error:''}));
  }
  useEffect(()=>{
    let active=true, retry:number|undefined, delay=400;
    function failPending() {
      for(const p of pending.current.values()){clearTimeout(p.timeout);p.reject(new Error(currentT.current('network.closed')));}
      pending.current.clear();
    }
    function open() {
      if(!active||stopped.current)return;
      setView(v=>({...v,status:'connecting'}));
      const ws=new WebSocket((location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/ws');
      wsRef.current=ws;
      ws.onopen=()=>{
        if(!active||wsRef.current!==ws)return;
        delay=400;setView(v=>({...v,status:'online'}));
        const s=sessionRef.current;
        if(s)void command({type:'resume',session:s}).then(ack=>{
          if(!ack.ok){
            if(ack.error?.code==='SESSION_EXPIRED'){clearSession();}
            error(ack.error?.message??currentT.current('network.resumeFailed'));
          }
        }).catch(e=>{if(active)error(e.message);});
      };
      ws.onmessage=e=>{
        if(!active||wsRef.current!==ws)return;
        let msg:ServerMessage;try{msg=JSON.parse(e.data);}catch{return;}
        if(msg.type==='ack'){
          if(msg.ok&&msg.session)saveSession(msg.session);
          const p=pending.current.get(msg.requestId);
          if(p){clearTimeout(p.timeout);pending.current.delete(msg.requestId);p.resolve(msg);}
        }else if(msg.type==='state'){
          setView(v=>({...v, room:msg.room, miniInput:msg.self?.miniInput??null, playerId:msg.self?.playerId??null, answer:msg.self?.answer??null, vote:msg.self?.vote??null}));
        }else if(msg.type==='session.replaced'){
          stopped.current=true;failPending();
          setView(v=>({...v,status:'replaced',error:currentT.current('network.replaced')}));
          ws.close();
        }
      };
      ws.onclose=()=>{
        if(!active||wsRef.current!==ws)return;
        failPending();
        if(stopped.current)return;
        setView(v=>({...v,status:'offline'}));
        retry=window.setTimeout(open,delay);delay=Math.min(delay*2,4000);
      };
      ws.onerror=()=>ws.close();
    }
    open();
    const focus=()=>{if(active&&!stopped.current&&wsRef.current?.readyState===WebSocket.CLOSED){clearTimeout(retry);open();}};
    document.addEventListener('visibilitychange',focus);
    return()=>{active=false;clearTimeout(retry);document.removeEventListener('visibilitychange',focus);wsRef.current?.close();failPending();};
  },[]);
  async function act(cmd:ClientCommand) {
    error('');
    const ack=await command(cmd);
    if(!ack.ok)throw new Error(ack.error?.message??t('network.rejected'));
    return ack;
  }
  function pendingToken(code:string) {
    // Persist before the request; an interrupted join/create can be safely replayed.
    const k='quiz.pending.'+role+'.'+code;
    try{const t=localStorage.getItem(k);if(t&&/^[a-f0-9]{64}$/.test(t))return t;const token=id();localStorage.setItem(k,token);return token;}catch{return id();}
  }
  function forgetToken(code:string) {try{localStorage.removeItem('quiz.pending.'+role+'.'+code);}catch{}}
  return { ...view, act, reportError: error, clearSession, pendingToken, forgetToken };
}

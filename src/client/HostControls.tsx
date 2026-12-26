import React, { useRef, useState } from 'react';
import { useT } from './i18n';
import type { useConnection } from './connection';
import type { HostAction, RoomView } from '../shared/protocol';

type Props = {
  room: RoomView;
  c: Pick<ReturnType<typeof useConnection>, 'act' | 'status' | 'reportError'>;
};

export function HostControls({room,c}:Props) {
  const t = useT();
  const menu = useRef<HTMLDetailsElement>(null);
  const [busy,setBusy] = useState(false);
  const running = room.phase !== 'LOBBY';
  const connected = room.players.some(player=>player.connected);
  const disabled = busy || c.status !== 'online';
  async function run(action:HostAction) {
    if (disabled) return;
    if (running && !room.testStage && !window.confirm(t('host.confirm'))) return;
    setBusy(true);
    try {
      await c.act({type:'host',action,phaseId:room.phaseId});
      if (menu.current) menu.current.open=false;
    } catch (error) {
      c.reportError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="host-controls">
    {room.testStage&&<strong className="test-label">{t('host.testing')}</strong>}
    {running&&<button className="stop-game" disabled={disabled} onClick={()=>void run('stop')}>
      {t('host.stop')}
    </button>}
    <details ref={menu} onKeyDown={event=>{
      if (event.key==='Escape') {
        event.currentTarget.open=false;
        event.currentTarget.querySelector('summary')?.focus();
      }
    }}>
      <summary>{t('host.menu')}</summary>
      <div className="host-menu panel">
        <p>{t(connected?'host.rules':'host.connect')}</p>
        <fieldset disabled={disabled||!connected}>
          <legend>{t('host.start')}</legend>
          <button onClick={()=>void run('round')}>{t('host.round')}</button>
          <button onClick={()=>void run('vote')}>{t('host.vote')}</button>
          <button onClick={()=>void run('final')}>{t('host.final')}</button>
        </fieldset>
        <fieldset disabled={disabled||!connected}>
          <legend>{t('host.mini')}</legend>
          <button onClick={()=>void run('trueFalse')}>{t('game.trueFalse')}</button>
          <button onClick={()=>void run('timeline')}>{t('game.timeline')}</button>
        </fieldset>
      </div>
    </details>
  </div>;
}

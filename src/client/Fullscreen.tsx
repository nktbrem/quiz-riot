import React, { useEffect, useState } from 'react';
import { useT } from './i18n';

type FullscreenDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type Root = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

export function fullscreenControls(doc: FullscreenDocument) {
  const root: Root = doc.documentElement;
  if (doc.fullscreenEnabled && root.requestFullscreen && doc.exitFullscreen) {
    return {
      active: () => !!doc.fullscreenElement,
      enter: () => root.requestFullscreen({navigationUI:'hide'}),
      exit: () => doc.exitFullscreen(),
    };
  }
  if (doc.webkitFullscreenEnabled && root.webkitRequestFullscreen && doc.webkitExitFullscreen) {
    return {
      active: () => !!doc.webkitFullscreenElement,
      enter: root.webkitRequestFullscreen.bind(root),
      exit: doc.webkitExitFullscreen.bind(doc),
    };
  }
  return null;
}

export function Fullscreen({lobby}:{lobby:boolean}) {
  const t = useT();
  const [controls] = useState(()=>fullscreenControls(document));
  const [active,setActive] = useState(()=>controls?.active()??false);
  const [failed,setFailed] = useState(false);
  useEffect(()=>{
    if (!controls) return;
    function sync() {
      setActive(!!controls?.active());
      setFailed(false);
    }
    function fail() { setFailed(true); }
    const events = ['fullscreenchange','webkitfullscreenchange'];
    const errors = ['fullscreenerror','webkitfullscreenerror'];
    events.forEach(event=>document.addEventListener(event,sync));
    errors.forEach(event=>document.addEventListener(event,fail));
    return ()=>{
      events.forEach(event=>document.removeEventListener(event,sync));
      errors.forEach(event=>document.removeEventListener(event,fail));
    };
  },[controls]);
  if (!controls) return null;
  const label=t(active?'fullscreen.exit':'fullscreen.enter');
  async function toggle() {
    if (!controls) return;
    setFailed(false);
    try {
      if (controls.active()) await controls.exit();
      else await controls.enter();
    } catch { setFailed(true); }
  }
  return <>
    <button className="fullscreen" type="button" aria-label={label} title={label} onClick={toggle}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d={active?'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6':'M9 3H3v6m18 0V3h-6M3 15v6h6m6 0h6v-6'}/>
      </svg>
      {lobby&&<span>{label}</span>}
    </button>
    {failed&&<span className="error" role="alert">{t('fullscreen.failed')}</span>}
  </>;
}

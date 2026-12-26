import test from 'node:test';
import assert from 'node:assert/strict';
import { fullscreenControls } from '../src/client/Fullscreen';

test('fullscreen is unavailable when blocked or only partially implemented',()=>{
  assert.equal(fullscreenControls({documentElement:{}} as Document),null);
  const doc={documentElement:{requestFullscreen(){}},fullscreenEnabled:false,exitFullscreen(){}};
  assert.equal(fullscreenControls(doc as unknown as Document),null);
  assert.equal(fullscreenControls({fullscreenEnabled:true,documentElement:{}} as Document),null);
});

test('standard fullscreen targets the whole document and follows external exits',async()=>{
  const doc={
    fullscreenEnabled:true,
    fullscreenElement:null as object|null,
    documentElement:{requestFullscreen(options:FullscreenOptions){
      assert.equal(options.navigationUI,'hide');
      doc.fullscreenElement=this;
    }},
    exitFullscreen(){this.fullscreenElement=null;},
  };
  const controls=fullscreenControls(doc as unknown as Document)!;
  assert.equal(controls.active(),false);
  await controls.enter();
  assert.equal(doc.fullscreenElement,doc.documentElement);
  assert.ok(controls.active());
  doc.fullscreenElement=null;
  assert.ok(!controls.active());
  await controls.enter();
  await controls.exit();
  assert.ok(!controls.active());
});

test('WebKit uses the document and root as method receivers',async()=>{
  const doc={
    webkitFullscreenEnabled:true,
    webkitFullscreenElement:null as object|null,
    documentElement:{webkitRequestFullscreen(){doc.webkitFullscreenElement=this;}},
    webkitExitFullscreen(){this.webkitFullscreenElement=null;},
  };
  const controls=fullscreenControls(doc as unknown as Document)!;
  await controls.enter();
  assert.equal(doc.webkitFullscreenElement,doc.documentElement);
  assert.ok(controls.active());
  await controls.exit();
  assert.ok(!controls.active());
});

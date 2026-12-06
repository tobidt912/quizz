import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

class Target {
  constructor() { this.listeners = new Map(); }
  addEventListener(type, callback, options) {
    const listeners = this.listeners.get(type) || [];
    listeners.push({callback,capture:options===true||options?.capture===true});
    this.listeners.set(type, listeners);
  }
  dispatchEvent(event) {
    event.target = this;
    const listeners=this.listeners.get(event.type)||[];
    for (const {callback} of [...listeners.filter(entry=>entry.capture),...listeners.filter(entry=>!entry.capture)]) {
      callback.call(this,event);
      if (event.immediateStopped) break;
    }
    const handler = this['on' + event.type];
    if (!event.immediateStopped && typeof handler === 'function') handler.call(this, event);
    return !event.defaultPrevented;
  }
}

class FakeEvent {
  constructor(type, detail) { this.type = type; this.detail = detail; this.immediateStopped = false; }
  stopImmediatePropagation() { this.immediateStopped = true; }
}

class Doc extends Target {
  get hidden() { return true; }
  get visibilityState() { return 'hidden'; }
  get webkitHidden() { return true; }
  get webkitVisibilityState() { return 'hidden'; }
  hasFocus() { return false; }
}

function setup(hostname = "practice.example") {
  const document = new Doc();
  const window = new Target();
  window.document = document;
  const timers=new Map();
  let now=0,nextTimer=1;
  const setTimer=(callback,delay)=>{const id=nextTimer++;timers.set(id,{callback,due:now+delay});return id;};
  const clock={advance(milliseconds){now+=milliseconds;for(const [id,timer] of [...timers])if(timer.due<=now){timers.delete(id);timer.callback();}}};
  const context = vm.createContext({document, window, location:{hostname}, setTimeout:setTimer, clearTimeout:id=>timers.delete(id), Symbol});
  return {document, window, clock, run: async () => vm.runInContext(await readFile(new URL('../focus-guard.js', import.meta.url), 'utf8'), context)};
}

test('focus guard remains inactive on Azota, Wayground and UTH practice sites',async()=>{
  for(const hostname of ["azota.vn","school.azota.vn","wayground.com","www.wayground.com","quizizz.com","courses.ut.edu.vn"]) {
    const {document,window,run}=setup(hostname);
    await run();
    configure(document,true,false);
    assert.equal(document.hidden,true,hostname);
    assert.equal(document.visibilityState,"hidden",hostname);
    assert.equal(document.hasFocus(),false,hostname);
    let calls=0;
    document.addEventListener("blur",()=>calls++);
    document.dispatchEvent(new FakeEvent("blur"));
    assert.equal(calls,1,hostname);
  }
});

function configure(document, enabled, interacting) {
  document.dispatchEvent(new FakeEvent('focus-guard-config', {enabled, interacting}));
}

test('enabled guard applies globally without panel interaction and restores originals when disabled', async () => {
  const {document, run} = setup();
  await run();
  configure(document, true, false);
  assert.equal(document.hidden, false);
  assert.equal(document.hidden, false);
  assert.equal(document.visibilityState, 'visible');
  assert.equal(document.webkitHidden, false);
  assert.equal(document.webkitVisibilityState, 'visible');
  assert.equal(document.hasFocus(), true);
  configure(document, false, false);
  assert.equal(document.hidden, true);
  assert.equal(document.webkitHidden, true);
  assert.equal(document.hasFocus(), false);
  for (const property of ['hidden', 'visibilityState', 'webkitHidden', 'webkitVisibilityState']) assert.equal(Object.hasOwn(document, property), false, property);
});

test('enabled guard remains active after interaction ends, time passes, pagehide and freeze',async()=>{
  const {document,window,clock,run}=setup();
  await run();
  configure(document,true,false);
  clock.advance(60000);
  assert.equal(document.hidden,false);
  configure(document,true,true);
  configure(document,true,false);
  for(const target of [window,document])for(const type of ['pagehide','freeze']) {
    const event=new FakeEvent(type);
    target.dispatchEvent(event);
    assert.equal(event.immediateStopped,true,type);
    assert.equal(document.hasFocus(),true,type);
  }
  configure(document,false,false);
  assert.equal(document.hidden,true);
});

test('enabled-only config is accepted and invalid config never changes the current state',async()=>{
  const {document,run}=setup();
  await run();
  document.dispatchEvent(new FakeEvent('focus-guard-config',{enabled:true}));
  assert.equal(document.hidden,false);
  for(const detail of [null,{},true,{enabled:'false'},{interacting:true}]) {
    document.dispatchEvent(new FakeEvent('focus-guard-config',detail));
    assert.equal(document.hidden,false);
  }
  document.dispatchEvent(new FakeEvent('focus-guard-config',{enabled:false}));
  assert.equal(document.hidden,true);
});

test('guard suppresses requested events and assigned handlers at window and document', async () => {
  const {document, window, run} = setup();
  await run();
  configure(document, true, true);
  const names = ['visibilitychange', 'webkitvisibilitychange', 'blur', 'focusout', 'mouseleave', 'pagehide', 'freeze'];
  for (const target of [window, document]) {
    for (const name of names) {
      configure(document, true, true);
      let handlerCalls = 0;
      target['on' + name] = () => { handlerCalls += 1; };
      let listenerCalls = 0;
      target.addEventListener(name, () => { listenerCalls += 1; });
      target.dispatchEvent(new FakeEvent(name));
      assert.equal(handlerCalls, 0, `${name} on* handler`);
      assert.equal(listenerCalls, 0, `${name} listener`);
    }
  }
  configure(document, false, false);
  let restoredCalls = 0;
  document.onblur = () => { restoredCalls += 1; };
  document.dispatchEvent(new FakeEvent('blur'));
  assert.equal(restoredCalls, 1);
});

test('direct onblur and visibility assignments stay inactive and are restored to the latest assigned handler',async()=>{
  const {document,window,run}=setup();
  const initial=()=>{};
  window.onblur=initial;
  const before=Object.getOwnPropertyDescriptor(window,'onblur');
  const latest=()=>{};
  let getterCalls=0;
  let setterCalls=0;
  let documentHandler=initial;
  const accessor={configurable:true,enumerable:true,get(){getterCalls++;return documentHandler;},set(value){setterCalls++;documentHandler=value;}};
  Object.defineProperty(document,'onvisibilitychange',accessor);
  await run();
  configure(document,true,false);
  assert.equal(window.onblur,null);
  assert.equal(document.onvisibilitychange,null);
  window.onblur=latest;
  document.onvisibilitychange=latest;
  document.onwebkitvisibilitychange=latest;
  assert.equal(window.onblur,null);
  assert.equal(document.onvisibilitychange,null);
  assert.equal(document.onwebkitvisibilitychange,null);
  assert.equal(setterCalls,0);
  configure(document,false,false);
  assert.equal(window.onblur,latest);
  assert.equal(document.onvisibilitychange,latest);
  assert.equal(document.onwebkitvisibilitychange,latest);
  assert.equal(setterCalls,1);
  assert.equal(Object.getOwnPropertyDescriptor(window,'onblur').enumerable,before.enumerable);
  assert.equal(Object.getOwnPropertyDescriptor(window,'onblur').writable,before.writable);
  assert.deepEqual(Object.getOwnPropertyDescriptor(document,'onvisibilitychange'),accessor);
  assert.equal(getterCalls,1);
});

test('original own descriptors survive repeated enables and unassigned handler properties are removed',async()=>{
  const {document,window,run}=setup();
  const own={configurable:true,enumerable:true,get:()=>true};
  Object.defineProperty(document,'hidden',own);
  const before=Object.getOwnPropertyDescriptor(document,'hidden');
  await run();
  for(let count=0;count<3;count++) configure(document,true,false);
  assert.equal(document.hidden,false);
  configure(document,false,false);
  assert.deepEqual(Object.getOwnPropertyDescriptor(document,'hidden'),before);
  for(const property of ['onblur','onvisibilitychange','onwebkitvisibilitychange']) {
    assert.equal(Object.hasOwn(window,property),false,property);
    assert.equal(Object.hasOwn(document,property),false,property);
  }
});

test('nonconfigurable page properties do not break the remaining reversible overrides',async()=>{
  const {document,run}=setup();
  Object.defineProperty(document,'hidden',{value:true,configurable:false});
  await run();
  configure(document,true,false);
  assert.equal(document.hidden,true);
  assert.equal(document.visibilityState,'visible');
  configure(document,false,false);
  assert.equal(document.visibilityState,'hidden');
});

test('guard installs no global sentinel on the main-world window', async () => {
  const {window, run} = setup();
  await run();
  assert.deepEqual(Object.getOwnPropertySymbols(window), []);
  assert.deepEqual(Object.keys(window).filter(key => !['document', 'listeners'].includes(key)), []);
});

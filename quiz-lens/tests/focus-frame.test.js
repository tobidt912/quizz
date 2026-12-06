import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

test('iframe only reads focus settings and receives focus state without creating panel UI', async () => {
  const source = await readFile(new URL('../content.js', import.meta.url), 'utf8');
  const messages = [];
  const configs = [];
  let runtimeListener;
  let createdElements = 0;
  const document = {
    dispatchEvent(event) { configs.push(event.detail); },
    createElement() { createdElements += 1; throw new Error('iframe must not create HUD nodes'); }
  };
  const window = {};
  window.self = window;
  window.top = {};
  const chrome = { runtime: {
    sendMessage: async message => {
      messages.push(message);
      return { ok: true, settings: { enabled: true, focusGuard: true, focusExceptions: [] } };
    },
    onMessage: { addListener(listener) { runtimeListener = listener; } }
  } };
  const context = vm.createContext({window, document, chrome, location: {hostname: 'quiz.example.test'}, CustomEvent: class {
    constructor(type, options) { this.type = type; this.detail = options.detail; }
  }});

  vm.runInContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'GET_PUBLIC_SETTINGS');
  assert.equal(configs[0].enabled, true);
  assert.equal(configs[0].interacting, false);
  assert.equal(runtimeListener({type: 'QUIZ_LENS_FOCUS_STATE', enabled: true, interacting: true}), false);
  assert.equal(configs[1].enabled, true);
  assert.equal(configs[1].interacting, true);
  assert.equal(runtimeListener({type: 'OTHER_MESSAGE'}), false);
  assert.equal(messages.length, 1);
  assert.equal(createdElements, 0);
});

async function guardedIframe(settings,hostname='frame.learning-example.test') {
  const [content,guard]=await Promise.all([
    readFile(new URL('../content.js',import.meta.url),'utf8'),
    readFile(new URL('../focus-guard.js',import.meta.url),'utf8')
  ]);
  const document=new EventTarget();
  Object.defineProperties(document,{
    hidden:{configurable:true,get:()=>true},
    visibilityState:{configurable:true,get:()=>'hidden'},
    webkitHidden:{configurable:true,get:()=>true},
    webkitVisibilityState:{configurable:true,get:()=>'hidden'},
    hasFocus:{configurable:true,writable:true,value:()=>false}
  });
  let createdElements=0;
  document.createElement=()=>{createdElements++;throw new Error('iframe must not create HUD');};
  const window=new EventTarget();
  window.self=window;
  window.top={};
  window.document=document;
  let runtimeListener;
  const chrome={runtime:{
    async sendMessage(message){
      assert.equal(message.type,'GET_PUBLIC_SETTINGS');
      return {ok:true,settings};
    },
    onMessage:{addListener(listener){runtimeListener=listener;}}
  }};
  class ConfigEvent extends Event {
    constructor(type,options){super(type);this.detail=options.detail;}
  }
  vm.runInContext(guard,vm.createContext({window,document,location:{hostname}}));
  vm.runInContext(content,vm.createContext({window,document,chrome,location:{hostname},CustomEvent:ConfigEvent}));
  await new Promise(resolve=>setImmediate(resolve));
  return {document,window,message:message=>runtimeListener(message),createdElements:()=>createdElements};
}

test('global guard applies inside an arbitrary iframe without any HUD interaction',async()=>{
  const frame=await guardedIframe({enabled:true,focusGuard:true,focusExceptions:[]});
  assert.equal(frame.document.hidden,false);
  assert.equal(frame.document.visibilityState,'visible');
  assert.equal(frame.document.webkitHidden,false);
  assert.equal(frame.document.webkitVisibilityState,'visible');
  assert.equal(frame.document.hasFocus(),true);
  let calls=0;
  frame.document.addEventListener('visibilitychange',()=>{calls++;});
  frame.window.addEventListener('blur',()=>{calls++;});
  frame.document.dispatchEvent(new Event('visibilitychange'));
  frame.window.dispatchEvent(new Event('blur'));
  assert.equal(calls,0);
  assert.equal(frame.createdElements(),0);
});

test('iframe exceptions leave native visibility and focus behavior intact',async()=>{
  for(const focusExceptions of [['frame.learning-example.test'],['*.learning-example.test']]) {
    const frame=await guardedIframe({enabled:true,focusGuard:true,focusExceptions});
    assert.equal(frame.document.hidden,true);
    assert.equal(frame.document.visibilityState,'hidden');
    assert.equal(frame.document.hasFocus(),false);
    let calls=0;
    frame.window.addEventListener('blur',()=>{calls++;});
    frame.window.dispatchEvent(new Event('blur'));
    assert.equal(calls,1);
  }
});

test('iframe guard follows live enable and exception setting broadcasts without reloading',async()=>{
  const frame=await guardedIframe({enabled:true,focusGuard:false,focusExceptions:[]});
  assert.equal(frame.document.hidden,true);
  frame.message({type:'QUIZ_LENS_SETTINGS',settings:{enabled:true,focusGuard:true,focusExceptions:[]}});
  assert.equal(frame.document.hidden,false);
  frame.message({type:'QUIZ_LENS_SETTINGS',settings:{enabled:true,focusGuard:true,focusExceptions:['frame.learning-example.test']}});
  assert.equal(frame.document.hidden,true);
  frame.message({type:'QUIZ_LENS_SETTINGS',settings:{enabled:true,focusGuard:true,focusExceptions:[]}});
  assert.equal(frame.document.hidden,false);
  frame.message({type:'QUIZ_LENS_SETTINGS',settings:{enabled:false,focusGuard:true,focusExceptions:[]}});
  assert.equal(frame.document.hidden,true);
  assert.equal(frame.document.hasFocus(),false);
  assert.equal(frame.createdElements(),0);
});

test('late iframe initialization cannot overwrite a newer settings broadcast',async()=>{
  const source=await readFile(new URL('../content.js',import.meta.url),'utf8');
  let resolveInitial,listener;
  const configs=[];
  const window={};window.self=window;window.top={};
  vm.runInContext(source,vm.createContext({window,location:{hostname:'frame.test'},document:{dispatchEvent:event=>configs.push(event.detail)},
    chrome:{runtime:{onMessage:{addListener:value=>{listener=value;}},sendMessage:()=>new Promise(resolve=>{resolveInitial=resolve;})}},
    CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail;}}}));
  listener({type:'QUIZ_LENS_SETTINGS',settings:{enabled:true,focusGuard:true,focusExceptions:[]}});
  resolveInitial({ok:true,settings:{enabled:true,focusGuard:false}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(configs.at(-1).enabled,true);
});

test('old interaction messages cannot disable a globally enabled iframe guard',async()=>{
  const frame=await guardedIframe({enabled:true,focusGuard:true,focusExceptions:[]});
  frame.message({type:'QUIZ_LENS_FOCUS_STATE',enabled:false,interacting:false});
  assert.equal(frame.document.hidden,false);
  frame.message({type:'QUIZ_LENS_SETTINGS',settings:{enabled:false,focusGuard:true,focusExceptions:[]}});
  frame.message({type:'QUIZ_LENS_FOCUS_STATE',enabled:true,interacting:true});
  assert.equal(frame.document.hidden,true);
});


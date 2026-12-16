import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// Chrome is a boundary dependency; the actual router, settings and lifecycle run here.
const noopEvent = {addListener(){}};
const data = {};
globalThis.chrome = {
  runtime:{id:'fixture',getURL:path=>'chrome-extension://fixture/'+path,onMessage:noopEvent},
  commands:{onCommand:noopEvent},
  tabs:{onRemoved:noopEvent,onUpdated:noopEvent,query:async()=>[],sendMessage:async()=>({ok:true})},
  storage:{onChanged:noopEvent,local:{
    setAccessLevel:async()=>{},get:async keys=>Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(k=>[k,data[k]])),set:async value=>Object.assign(data,value)
  },session:{setAccessLevel:async()=>{}}}
};
const worker = await import('../service-worker.js');
const extension = {id:'fixture',url:'chrome-extension://fixture/popup.html'};
const content = {id:'fixture',url:'https://quiz.example.com/q',frameId:0,tab:{id:7,windowId:2,url:'https://quiz.example.com/q'}};
const request = {type:'SOLVE_QUESTION',requestId:'req-1',question:'2 + 2?',includeImage:false};

test('public settings report actual Chrome shortcut assignments without saving them',async()=>{
  data.quizLensSettings={enabled:true};
  const browser={...chrome,commands:{...chrome.commands,getAll:async()=>[
    {name:'capture-question',shortcut:'Alt+S'},{name:'ask-question',shortcut:''},{name:'unknown',shortcut:'Alt+X'}
  ]}};
  const response=await worker.createRouter({chromeApi:browser})({type:'GET_PUBLIC_SETTINGS'},content);
  assert.equal(response.shortcuts['capture-question'],'Alt+S');
  assert.equal(response.shortcuts['ask-question'],'');
  assert.equal(response.shortcuts.unknown,undefined);
  assert.equal(data.quizLensSettings.shortcuts,undefined);
});

test('native capture entry targets the invoking tab and rejects a page request',async()=>{
  data.quizLensSettings={enabled:true};
  const sent=[];
  let queried=0;
  const browser={...chrome,tabs:{...chrome.tabs,query:async()=>{queried++;return [{id:99,url:content.url}];},
    sendMessage:async(id,message)=>{sent.push({id,message});return {ok:true};}}};
  const router=worker.createRouter({chromeApi:browser});
  assert.equal((await router({type:'START_CAPTURE'},content)).ok,false);
  await router({type:'START_CAPTURE'},extension);
  assert.equal(sent[0].message.type,'QUIZ_LENS_CAPTURE');
  await router.command('capture-question',123,{id:7,url:content.url});
  assert.equal(sent[1].id,7);
  assert.equal(queried,1);
});

test('reader injection is fixed, isolated, authorized and returns a serializable question snapshot',async()=>{
  data.quizLensSettings={enabled:true};
  let injection;
  const browser={...chrome,scripting:{async executeScript(input){injection=input;return [{frameId:0,result:{text:'Câu 15: Test?',questionNumber:'15',signature:'ab12cd34',needsImage:false,truncated:false,kind:'auto'}}];}}};
  const router=worker.createRouter({chromeApi:browser});
  const response=await router({type:'READ_QUESTION',mode:'auto',point:{x:150,y:100}},content);
  assert.equal(response.ok,true);
  assert.equal(response.question.questionNumber,'15');
  assert.equal(response.question.signature,'ab12cd34');
  assert.equal(typeof injection.func,'function');
  assert.equal(injection.world,'ISOLATED');
  assert.deepEqual(injection.target,{tabId:7,frameIds:[0]});
  assert.equal((await router({type:'READ_QUESTION',mode:'arbitrary'},content)).ok,false);
  data.quizLensSettings={enabled:false};
  assert.equal((await router({type:'READ_QUESTION',mode:'auto'},content)).ok,false);
});

test('Wayground snapshot rejects other domains and distinguishes an empty lobby from loss of access', async () => {
  data.quizLensSettings = { enabled: true };
  const sender = { ...content, url: 'https://wayground.com/join', tab: { ...content.tab, url: 'https://wayground.com/join' } };
  const message = { type: 'READ_QUESTION', mode: 'wayground' };
  let injected = 0;
  const browser = { ...chrome, scripting: { async executeScript(input) {
    injected++;
    assert.deepEqual(input.args, [{ mode: 'wayground' }]);
    return [{ frameId: 0, result: { text: '' } }];
  } } };
  const router = worker.createRouter({ chromeApi: browser });
  assert.equal((await router(message, content)).ok, false);
  assert.equal(injected, 0);
  assert.deepEqual(await router(message, sender), { ok: true, question: null });
  assert.equal(injected, 1);
  const withoutPermission = worker.createRouter({ chromeApi: { ...browser, scripting: { async executeScript() { throw new Error('Missing activeTab'); } } } });
  assert.match((await withoutPermission(message, sender)).error, /biểu tượng tiện ích/);
});

test('local PDF reader failure directs the user to capture the visible question',async()=>{
  data.quizLensSettings={enabled:true};
  const pdfSender={...content,url:'file:///D:/Downloads/TutuongHCM.pdf',tab:{...content.tab,url:'file:///D:/Downloads/TutuongHCM.pdf'}};
  const browser={...chrome,scripting:{async executeScript(){return [{frameId:0,result:{text:'',questionNumber:'',needsImage:false,truncated:false}}];}}};
  const response=await worker.createRouter({chromeApi:browser})({type:'READ_QUESTION',mode:'auto'},pdfSender);
  assert.equal(response.ok,false);
  assert.match(response.error,/PDF.*Alt\+S|Alt\+S.*PDF/i);
});

test('missing activeTab permission is reported with an actionable user instruction',async()=>{
  data.quizLensSettings={enabled:true};
  const router=worker.createRouter({chromeApi:chrome,capture:async()=>{throw new Error("Either the '<all_urls>' or 'activeTab' permission is required.");}});
  const response=await router({...request,includeImage:true,region:{x:0,y:0,width:100,height:100},viewport:{width:800,height:600}},content);
  assert.equal(response.ok,false);
  assert.match(response.error,/biểu tượng|phím tắt/i);
  assert.doesNotMatch(response.error,/<all_urls>/);
});

test('content never saves settings or receives credentials', async()=>{
  const router = worker.createRouter({chromeApi:chrome});
  data.quizLensApiKey='synthetic-private-value';
  const denied = await router({type:'SAVE_SETTINGS',settings:{enabled:false}},content);
  assert.equal(denied.ok,false);
  const result = await router({type:'GET_PUBLIC_SETTINGS'},content);
  assert.ok(!JSON.stringify(result).includes('synthetic-private-value'));
});

test('disabled and excluded pages cannot reach AI',async()=>{
  let calls=0;
  const router=worker.createRouter({chromeApi:chrome,solve:async()=>{calls++;return {};}});
  data.quizLensSettings={enabled:false};
  assert.equal((await router(request,content)).ok,false);
  data.quizLensSettings={allowedDomains:['allowed.test']};
  assert.equal((await router(request,content)).ok,false);
  assert.equal(calls,0);
});

test('Web text and captured images go to the same solver without a key',async()=>{
  let captures=0;
  const calls=[];
  data.quizLensSettings={provider:'gemini-web'};
  const result={answer:'4',explanation:'',confidence:'high',needsMoreContext:false};
  const router=worker.createRouter({chromeApi:chrome,solve:async input=>{calls.push(input);return {result,provider:'gemini-web',model:null,modelVerified:false,modelSource:null};},capture:async()=>{captures++;return 'data:image/jpeg;base64,/9j/2Q==';}});
  assert.equal((await router(request,content)).result.answer,'4');
  const image=await router({...request,includeImage:true,region:{x:0,y:0,width:100,height:100},viewport:{width:800,height:600}},content);
  assert.equal(image.ok,true);
  assert.equal(captures,1);
  assert.equal(calls[1].imageDataUrl,'data:image/jpeg;base64,/9j/2Q==');
  assert.equal(calls[1].settings.provider,'gemini-web');
  assert.equal(Object.hasOwn(calls[1],'apiKey'),false);
});

test('solve progress is routed only to the originating tab and request',async()=>{
  const sent=[];
  const browser={...chrome,tabs:{...chrome.tabs,sendMessage:async(tabId,message)=>{sent.push({tabId,message});return {ok:true};}}};
  const router=worker.createRouter({chromeApi:browser,solve:async(_input,deps)=>{deps.onProgress({stage:'receiving',bytesReceived:2048});return {result:{answer:'4'}};}});
  data.quizLensSettings={enabled:true};
  const result=await router(request,content);
  assert.equal(result.ok,true);
  assert.equal(sent.length,1);
  assert.equal(sent[0].tabId,7);
  assert.deepEqual(sent[0].message,{type:'QUIZ_LENS_PROGRESS',requestId:'req-1',stage:'receiving',bytesReceived:2048});
});

test('quick Wayground text requests use answer-only and route previews to the requesting document', async () => {
  data.quizLensSettings = { enabled: true, answerMode: 'short' };
  const calls = [];
  const sent = [];
  const browser = { ...chrome, tabs: { ...chrome.tabs, sendMessage: async (tabId, message, target) => { sent.push({ tabId, message, target }); } } };
  const router = worker.createRouter({ chromeApi: browser, solve: async (input, deps) => {
    calls.push({ mode: input.settings.answerMode, preview: deps.previewAnswer });
    deps.onProgress({ stage: 'answer-preview', answer: 'B. 4' });
    return { result: { answer: 'B. 4' } };
  } });
  const sender = { ...content, documentId: 'wayground-fixture', url: 'https://wayground.com/join/game' };
  assert.equal((await router({ ...request, quick: true }, sender)).ok, true);
  assert.deepEqual(calls[0], { mode: 'answer-only', preview: true });
  assert.deepEqual(sent, [{ tabId: 7, message: { type: 'QUIZ_LENS_PROGRESS', requestId: 'req-1', stage: 'answer-preview', answer: 'B. 4' }, target: { documentId: 'wayground-fixture' } }]);
  await router({ ...request, quick: true }, content);
  assert.equal(calls[1].mode, 'short');
  assert.equal(sent.length, 1);
});

test('cancelled request cannot deliver a late answer',async()=>{
  data.quizLensSettings={};
  let started;
  const ready=new Promise(resolve=>started=resolve);
  let finish;
  const delayed=new Promise(resolve=>finish=resolve);
  const router=worker.createRouter({chromeApi:chrome,solve:async()=>{started();await delayed;return {result:{answer:'old'}};}});
  const pending=router(request,content);
  await ready;
  assert.equal((await router({type:'CANCEL_SOLVE',requestId:'req-1'},content)).ok,true);
  finish();
  assert.equal((await pending).ok,false);
});

test('external sender and malformed content request rejected',async()=>{
  const router=worker.createRouter({chromeApi:chrome});
  assert.equal((await router({type:'GET_SETTINGS'},{...extension,id:'attacker'})).ok,false);
  assert.equal((await router({...request,question:42},content)).ok,false);
});

test('cancel during initial settings read prevents any later network request',async()=>{
  data.quizLensSettings={};
  let release;
  const originalGet=chrome.storage.local.get;
  let first=true;
  chrome.storage.local.get=async keys=>{
    const value=await originalGet(keys);
    if(first){first=false;await new Promise(resolve=>release=resolve);}
    return value;
  };
  let calls=0;
  const router=worker.createRouter({chromeApi:chrome,solve:async()=>{calls++;return {result:{answer:'late'}};}});
  const pending=router(request,content);
  while(!release) await new Promise(resolve=>setImmediate(resolve));
  await router({type:'CANCEL_SOLVE',requestId:'req-1'},content);
  release();
  assert.equal((await pending).ok,false);
  assert.equal(calls,0);
  chrome.storage.local.get=originalGet;
});

test('account switch while initial authorization waits invalidates the old request',async()=>{
  data.quizLensSettings={provider:'gemini-web'};
  let release;
  const originalGet=chrome.storage.local.get;
  let first=true;
  chrome.storage.local.get=async keys=>{
    const value=await originalGet(keys);
    if(first){first=false;await new Promise(resolve=>release=resolve);}
    return value;
  };
  let calls=0;
  const router=worker.createRouter({chromeApi:chrome,solve:async()=>{calls++;return {result:{answer:'late'}};}});
  const pending=router(request,content);
  while(!release) await new Promise(resolve=>setImmediate(resolve));
  await router({type:'SAVE_SETTINGS',settings:{accountIndex:1}},extension);
  release();
  assert.equal((await pending).ok,false);
  assert.equal(calls,0);
  chrome.storage.local.get=originalGet;
});

test('failed or rejected screenshot restores the panel and never calls AI',async()=>{
  data.quizLensSettings={};
  const originalSend=chrome.tabs.sendMessage;
  let released=0,calls=0;
  chrome.tabs.sendMessage=async()=>{released++;return {ok:false};};
  try{
    for(const capture of [async()=>{throw new Error('capture failed');},async()=> 'data:image/jpeg;base64,/9j/2Q==']){
      const router=worker.createRouter({chromeApi:chrome,capture,solve:async()=>{calls++;return {};}});
      const result=await router({...request,includeImage:true,region:{x:0,y:0,width:100,height:100},viewport:{width:800,height:600}},content);
      assert.equal(result.ok,false);
    }
    assert.equal(released,2);
    assert.equal(calls,0);
  }finally{chrome.tabs.sendMessage=originalSend;}
});

test('connection check uses only Web settings and never reads a stored key',async()=>{
  data.quizLensSettings={provider:'gemini-api',accountIndex:0};
  const originalGet=chrome.storage.local.get;
  const reads=[];
  chrome.storage.local.get=async key=>{reads.push(key);return originalGet(key);};
  let checked;
  const router=worker.createRouter({chromeApi:chrome,check:async input=>{checked=input;return {provider:'gemini-web',message:'checked'};}});
  try{
    const result=await router({type:'CHECK_CONNECTION',settings:{accountIndex:2}},extension);
    assert.equal(result.ok,true);
    assert.equal(checked.settings.provider,'gemini-web');
    assert.equal(checked.settings.accountIndex,2);
    assert.equal(Object.hasOwn(checked,'apiKey'),false);
    assert.ok(reads.every(key=>key==='quizLensSettings'||/^quizLensGeminiModelSync:\d$/.test(key)));
  }finally{chrome.storage.local.get=originalGet;}
});

test('model list requests use the chosen provider and unsaved provider config',async()=>{
  data.quizLensSettings={activeProvider:'gemini-web',providerConfigs:{'gemini-web':{accountIndex:1,modelId:'auto'}}};
  let request;
  const router=worker.createRouter({chromeApi:chrome,listModels:async(provider,config)=>{request={provider,config};return [{id:'neon-id',label:'Neon High',available:true}];}});
  const result=await router({type:'LIST_MODELS',provider:'gemini-web',config:{accountIndex:4,modelId:'selected-id'}},extension);
  assert.equal(result.ok,true);
  assert.deepEqual(request,{provider:'gemini-web',config:{accountIndex:4,modelId:'selected-id'}});
  assert.equal(result.models[0].label,'Neon High');
});

test('DNR provider headers are constrained to extension initiated requests and known hosts',async()=>{
  const calls=[];
  const api={declarativeNetRequest:{async updateDynamicRules(rules){calls.push(rules);}}};
  const id='abcdefghijklmnopabcdefghijklmnop';
  const installed=await worker.installProviderHeaderRules({...chrome,...api,runtime:{...chrome.runtime,id}});
  assert.equal(installed,true);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].removeRuleIds,[3101,3102,3103]);
  assert.deepEqual(calls[0].addRules.map(rule=>rule.condition.requestDomains),[['gemini.google.com'],['claude.ai']]);
  assert.ok(calls[0].addRules.every(rule=>rule.condition.initiatorDomains[0]===id && rule.condition.resourceTypes.includes('xmlhttprequest')));
  assert.deepEqual(calls[0].addRules[0].action.requestHeaders.map(header=>header.value),['https://gemini.google.com','https://gemini.google.com/']);
});

test('public settings reach iframe scripts but iframe requests cannot call the solver',async()=>{
  data.quizLensSettings={focusGuard:true};
  const router=worker.createRouter({chromeApi:chrome,solve:async()=>{throw new Error('iframe must not solve');}});
  const frame={...content,frameId:2,url:'https://quiz.example.com/embed'};
  const settings=await router({type:'GET_PUBLIC_SETTINGS'},frame);
  assert.equal(settings.ok,true);
  assert.equal(settings.settings.focusGuard,true);
  const denied=await router({...request},frame);
  assert.equal(denied.ok,false);
});

test('focus interaction state is forwarded to every frame in the same tab',async()=>{
  data.quizLensSettings={focusGuard:true,enabled:true};
  const sent=[];
  const browser={...chrome,
    webNavigation:{getAllFrames:async()=>[{frameId:0},{frameId:3}]},
    tabs:{...chrome.tabs,sendMessage:async(tabId,message,options)=>{sent.push({tabId,message,options});return {ok:true};}}
  };
  const router=worker.createRouter({chromeApi:browser});
  const result=await router({type:'SET_FOCUS_GUARD_STATE',enabled:true,interacting:true},content);
  assert.equal(result.ok,true);
  assert.deepEqual(sent.map(item=>item.options.frameId),[0,3]);
  assert.ok(sent.every(item=>item.message.type==='QUIZ_LENS_FOCUS_STATE' && item.message.enabled && item.message.interacting));
});

test('Gemini sync stores only the catalog-verified selection from the matching account',async()=>{
  data.quizLensSettings={enabled:true,accountIndex:1};
  const router=worker.createRouter({chromeApi:chrome,listModels:async()=>[{id:'neon-model',label:'Neon High',available:true}]});
  const geminiPage={...content,url:'https://gemini.google.com/u/1/app'};
  assert.equal((await router({type:'LIST_MODELS',provider:'gemini-web'},geminiPage)).ok,true);
  const message={type:'SYNC_GEMINI_MODEL_LABEL',accountIndex:1,modelId:'neon-model',modelLabel:'Neon High'};
  for(const bad of [{...message,modelId:'unknown'},{...message,modelLabel:'Changed label'},{...message,accountIndex:0}]) {
    assert.equal((await router(bad,geminiPage)).ok,false);
  }
  assert.equal((await router(message,content)).ok,false);
  assert.equal((await router({...message,modelHeaderValue:'synthetic-untrusted-data'},geminiPage)).ok,true);
  assert.deepEqual((await router({type:'GET_SETTINGS'},extension)).settings.passiveGeminiModel,{
    accountIndex:1,modelId:'neon-model',modelLabel:'Neon High'
  });
  assert.deepEqual(Object.keys(data['quizLensGeminiModelSync:1']).sort(),['accountIndex','modelId','modelLabel','updatedAt']);
  const saved=await router({type:'SAVE_SETTINGS',settings:{opacity:75}},extension);
  assert.deepEqual(saved.settings.passiveGeminiModel,{accountIndex:1,modelId:'neon-model',modelLabel:'Neon High'});
  assert.equal(data.quizLensSettings.passiveGeminiModel,undefined);
});

test('passive request observation retains only a known model id and never session header data',async()=>{
  data.quizLensSettings={enabled:true};
  data['quizLensGeminiModelCatalog:3']=[{id:'known-model',label:'Known Model'}];
  delete data['quizLensGeminiModelSync:3'];
  let listener;
  const browser={...chrome,webRequest:{onBeforeSendHeaders:{addListener(callback){listener=callback;}}}};
  assert.equal(worker.installGeminiModelHeaderListener(browser),true);
  const observed={tabId:123,initiator:'https://gemini.google.com',url:'https://gemini.google.com/u/3/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate',
    requestHeaders:[{name:'Cookie',get value(){throw new Error('must not inspect cookies');}},
      {name:'x-goog-ext-525001261-jspb',value:JSON.stringify([1,null,null,null,'known-model',null,'synthetic-private-session-context'])}]};
  listener({...observed,tabId:-1});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(data['quizLensGeminiModelSync:3'],undefined);
  listener(observed);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(data['quizLensGeminiModelSync:3'].modelId,'known-model');
  assert.deepEqual(Object.keys(data['quizLensGeminiModelSync:3']).sort(),['accountIndex','modelId','modelLabel','updatedAt']);
  assert.doesNotMatch(JSON.stringify(data['quizLensGeminiModelSync:3']),/synthetic-private-session-context/);
});

test('synced Gemini model applies only to auto mode and only the matching account',async()=>{
  data['quizLensGeminiModelCatalog:1']=[{id:'neon-model',label:'Neon High'}];
  data['quizLensGeminiModelSync:1']={accountIndex:1,modelId:'neon-model',modelLabel:'Neon High',updatedAt:Date.now()};
  const active=await worker.applyPassiveGeminiModel({providerConfigs:{'gemini-web':{accountIndex:1,modelId:'auto'}}},chrome);
  assert.equal(active.providerConfigs['gemini-web'].modelId,'auto');
  assert.equal(active.providerConfigs['gemini-web'].observedModelId,'neon-model');
  const selected=await worker.applyPassiveGeminiModel({providerConfigs:{'gemini-web':{accountIndex:1,modelId:'gemini-pro'}}},chrome);
  assert.equal(selected.providerConfigs['gemini-web'].modelId,'gemini-pro');
  const otherAccount=await worker.applyPassiveGeminiModel({providerConfigs:{'gemini-web':{accountIndex:2,modelId:'auto'}}},chrome);
  assert.equal(otherAccount.providerConfigs['gemini-web'].modelId,'auto');
  assert.equal(otherAccount.providerConfigs['gemini-web'].observedModelId,undefined);
});

test('legacy raw model headers are removed without replaying or exposing their contents',async()=>{
  data.quizLensSettings={accountIndex:1};
  data['quizLensGeminiModelCatalog:1']=[{id:'known',label:'Known'}];
  data['quizLensGeminiModelSync:1']={accountIndex:1,modelId:'known',modelLabel:'Known',updatedAt:Date.now(),modelHeaderValue:'synthetic-private-context'};
  const response=await worker.createRouter({chromeApi:chrome})({type:'GET_SETTINGS'},extension);
  assert.equal(Object.hasOwn(data['quizLensGeminiModelSync:1'],'modelHeaderValue'),false);
  assert.doesNotMatch(JSON.stringify(response),/synthetic-private-context/);
});

test('all four native commands are registered and routed without opening a tab',async()=>{
  const manifest=JSON.parse((await readFile(new URL('../manifest.json',import.meta.url),'utf8')).replace(/^\uFEFF/,''));
  assert.deepEqual(Object.keys(manifest.commands).sort(),['ask-question','capture-question','solve-selection','toggle-panel']);
  assert.equal(manifest.commands['capture-question'].suggested_key.default,'Alt+S');
  assert.equal(manifest.commands['toggle-panel'].suggested_key.default,'Alt+H');
  data.quizLensSettings={};
  const messages=[];
  let queries=0;
  const browser={...chrome,tabs:{...chrome.tabs,query:async()=>{queries++;return [{id:7,url:content.url}];},sendMessage:async(id,message)=>{messages.push(message);return {ok:true};}}};
  const router=worker.createRouter({chromeApi:browser});
  assert.equal((await router.command('unknown-command')).ok,false);
  assert.equal(queries,0);
  await router.command('capture-question',123);
  await router.command('toggle-panel',456);
  await router.command('ask-question',789);
  await router.command('solve-selection',999);
  assert.deepEqual(messages,[{type:'QUIZ_LENS_CAPTURE',timestamp:123},{type:'QUIZ_LENS_TOGGLE',timestamp:456},{type:'QUIZ_LENS_ASK',timestamp:789},{type:'QUIZ_LENS_SELECTION',timestamp:999}]);
});

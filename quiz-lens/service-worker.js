import { solveWithAI, checkProviderConnection, listModelsForProvider } from './ai.js';
import { readSettings, saveSettings, normalizeSettings, isAllowedUrl } from './settings.js';
import { captureQuestionImage, normalizeRegion } from './capture-question.js';
import { readPageQuestion } from './question-reader.js';
import { normalizeQuestionNumber } from './question-number.js';

const fail = error => ({ok:false,error});
const GEMINI_SYNC_TTL=24*60*60*1000;
const geminiSyncKey=accountIndex=>`quizLensGeminiModelSync:${accountIndex}`;
const geminiCatalogKey=accountIndex=>`quizLensGeminiModelCatalog:${accountIndex}`;
const headerRuleIds = Object.freeze([3101,3102,3103]);
const providerOrigins = Object.freeze([
  {domain:'gemini.google.com',origin:'https://gemini.google.com',referer:'https://gemini.google.com/'},
  {domain:'claude.ai',origin:'https://claude.ai',referer:'https://claude.ai/'}
]);
const commandMessages = Object.freeze({
  'toggle-panel':'QUIZ_LENS_TOGGLE','capture-question':'QUIZ_LENS_CAPTURE',
  'ask-question':'QUIZ_LENS_ASK','solve-selection':'QUIZ_LENS_SELECTION'
});

export async function installProviderHeaderRules(chromeApi = chrome) {
  const api=chromeApi.declarativeNetRequest;
  const extensionId=chromeApi.runtime?.id;
  if (!api?.updateDynamicRules || typeof extensionId!=='string' || !/^[a-p]{32}$/i.test(extensionId)) return false;
  const addRules=providerOrigins.map((provider,index)=>({
    id:headerRuleIds[index],
    priority:1,
    action:{type:'modifyHeaders',requestHeaders:[
      {header:'origin',operation:'set',value:provider.origin},
      {header:'referer',operation:'set',value:provider.referer}
    ]},
    condition:{requestDomains:[provider.domain],initiatorDomains:[extensionId],resourceTypes:['xmlhttprequest']}
  }));
  await api.updateDynamicRules({removeRuleIds:[...headerRuleIds],addRules});
  return true;
}

function geminiPageAccount(value) {
  const url=new URL(value);
  if(url.origin!=='https://gemini.google.com') return null;
  const match=/^\/(?:u\/([0-9])\/)?app(?:\/|$)/.exec(url.pathname);
  return match ? Number(match[1] ?? 0) : null;
}

const isModelId=value=>typeof value==='string'&&value!=='auto'&&/^[A-Za-z0-9_-]{1,120}$/.test(value);
const isModelLabel=value=>typeof value==='string'&&!!value.trim()&&value.length<=120&&!/[\u0000-\u001f\u007f\u2028\u2029]/u.test(value);

async function catalogModel(accountIndex,modelId,chromeApi) {
  if(!isModelId(modelId)) return null;
  const key=geminiCatalogKey(accountIndex);
  const catalog=(await chromeApi.storage.local.get(key))?.[key];
  return Array.isArray(catalog) ? catalog.find(row=>row?.id===modelId&&isModelLabel(row.label)) : null;
}

export function installGeminiModelHeaderListener(chromeApi=chrome) {
  const event=chromeApi.webRequest?.onBeforeSendHeaders;
  if(!event?.addListener) return false;
  const observe=async details=>{
    if(!Number.isInteger(details.tabId)||details.tabId<0||details.initiator!=='https://gemini.google.com') return;
    let url;
    try {url=new URL(details.url);} catch {return;}
    const path=/^\/u\/([0-9])\/_\/BardChatUi\/data\/assistant\.lamda\.BardFrontendService\/StreamGenerate$/.exec(url.pathname);
    if(url.origin!=='https://gemini.google.com'||!path) return;
    const header=details.requestHeaders?.find(row=>row?.name?.toLowerCase()==='x-goog-ext-525001261-jspb');
    if(typeof header?.value!=='string'||header.value.length>4096) return;
    let modelId;
    try {const value=JSON.parse(header.value);if(Array.isArray(value)&&value[0]===1) modelId=value[4];} catch {return;}
    if(!isModelId(modelId)) return;
    const settings=await readSettings(chromeApi);
    if(!settings.settings.enabled) return;
    const accountIndex=Number(path[1]);
    const model=await catalogModel(accountIndex,modelId,chromeApi);
    if(!model) return;
    await chromeApi.storage.local.set({[geminiSyncKey(accountIndex)]:{accountIndex,modelId:model.id,modelLabel:model.label,updatedAt:Date.now()}});
  };
  event.addListener(details=>{observe(details).catch(()=>{});},
    {urls:['https://gemini.google.com/*'],types:['xmlhttprequest']},['requestHeaders']);
  return true;
}

async function readPassiveGeminiModel(accountIndex,chromeApi) {
  const key=geminiSyncKey(accountIndex);
  try {
    const sync=(await chromeApi.storage.local.get(key))?.[key];
    const now=Date.now();
    const legacy=!!sync&&Object.hasOwn(sync,'modelHeaderValue');
    if(sync?.accountIndex!==accountIndex||!Number.isFinite(sync.updatedAt)||sync.updatedAt>now||now-sync.updatedAt>GEMINI_SYNC_TTL) {
      if(legacy) await chromeApi.storage.local.set({[key]:null});
      return null;
    }
    const model=await catalogModel(accountIndex,sync.modelId,chromeApi);
    const safe=model && model.label===sync.modelLabel ? {accountIndex,modelId:model.id,modelLabel:model.label} : null;
    if(legacy) await chromeApi.storage.local.set({[key]:safe?{...safe,updatedAt:sync.updatedAt}:null});
    return safe;
  } catch { return null; }
}

export async function applyPassiveGeminiModel(settings,chromeApi=chrome) {
  const next={...settings,providerConfigs:{...(settings?.providerConfigs||{})}};
  const config={...(next.providerConfigs['gemini-web']||{accountIndex:next.accountIndex??0,modelId:'auto'})};
  const accountIndex=config.accountIndex??next.accountIndex??0;
  if(config.modelId&&config.modelId!=='auto') {next.providerConfigs['gemini-web']=config;return next;}
  const sync=await readPassiveGeminiModel(accountIndex,chromeApi);
  if(sync) config.observedModelId=sync.modelId;
  next.providerConfigs['gemini-web']=config;
  return next;
}

async function saveGeminiCatalog(accountIndex,models,chromeApi) {
  if(!Number.isInteger(accountIndex)||accountIndex<0||accountIndex>9||!Array.isArray(models)) return;
  const catalog=models.filter(model=>model?.available!==false&&isModelId(model?.id)&&isModelLabel(model?.label))
    .map(({id,label})=>({id,label}));
  try {await chromeApi.storage.local.set({[geminiCatalogKey(accountIndex)]:catalog});} catch { /* Catalogue cache is only used to label observed model IDs. */ }
}

export function createRouter({chromeApi = chrome, solve = solveWithAI, check = checkProviderConnection, listModels = listModelsForProvider, capture = captureQuestionImage} = {}) {
  const jobs = new Map();
  let mutation = Promise.resolve();
  function trusted(sender) {
    return sender.id === chromeApi.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(chromeApi.runtime.getURL(''));
  }
  function contentFrame(sender) {
    return sender.id === chromeApi.runtime.id && Number.isInteger(sender.tab?.id) && Number.isInteger(sender.frameId) && !trusted(sender) && typeof sender.url === 'string' && /^(https?:|file:)/.test(sender.url);
  }
  function content(sender) {
    return contentFrame(sender) && sender.frameId === 0;
  }
  async function tabFrames(tabId) {
    try {
      const frames=await chromeApi.webNavigation.getAllFrames({tabId});
      const ids=frames?.map(frame=>frame.frameId).filter(Number.isInteger);
      return ids?.length ? [...new Set(ids)] : [0];
    } catch { return [0]; }
  }
  async function sendToAllFrames(tabId,message) {
    const frameIds=await tabFrames(tabId);
    await Promise.allSettled(frameIds.map(frameId=>chromeApi.tabs.sendMessage(tabId,message,{frameId})));
  }
  function abortTab(tabId) { jobs.get(tabId)?.controller.abort(); jobs.delete(tabId); }
  async function withShortcuts(response) {
    let shortcuts=null;
    try {
      if(typeof chromeApi.commands?.getAll==='function') {
        const commands=await chromeApi.commands.getAll();
        shortcuts=Object.fromEntries(Object.keys(commandMessages).map(name=>{
          const shortcut=commands.find(command=>command.name===name)?.shortcut;
          return [name,typeof shortcut==='string'&&shortcut.length<=64&&!/[\u0000-\u001f\u007f]/u.test(shortcut)?shortcut:''];
        }));
      }
    } catch { /* Keep native shortcuts untouched when their registration cannot be read. */ }
    return {...response,shortcuts};
  }
  async function broadcast() {
    const config = await withShortcuts(await readSettings(chromeApi));
    const tabs = await chromeApi.tabs.query({});
    await Promise.allSettled(tabs.filter(tab => Number.isInteger(tab.id)).map(tab => sendToAllFrames(tab.id,{type:'QUIZ_LENS_SETTINGS',...config})));
  }
  function serialize(operation) {
    const pending=mutation.then(operation);
    mutation=pending.catch(()=>{});
    return pending;
  }
  async function update(message) {
    return serialize(async()=>{
      const old=await readSettings(chromeApi);
      const saved=await saveSettings(message,chromeApi);
      const networkFields=['enabled','accountIndex','answerMode','allowedDomains','activeProvider','fallbackProvider','providerConfigs'];
      if (networkFields.some(key=>JSON.stringify(old.settings[key])!==JSON.stringify(saved.settings[key]))) {
        for (const tabId of jobs.keys()) abortTab(tabId);
      }
      await broadcast();
      return saved;
    });
  }
  async function authorize(sender) {
    const config=await readSettings(chromeApi);
    if (!config.settings.enabled) throw new Error('Quiz Lens đang tắt. Bật lại trong Popup.');
    if (!isAllowedUrl(sender.url,config.settings)) throw new Error('Tên miền này chưa nằm trong danh sách hoạt động.');
    return config.settings;
  }
  async function withModelMetadata(response) {
    const accountIndex=response.settings.providerConfigs['gemini-web'].accountIndex;
    const passiveGeminiModel=response.settings.enabled ? await readPassiveGeminiModel(accountIndex,chromeApi) : null;
    return withShortcuts({...response,settings:{...response.settings,passiveGeminiModel}});
  }
  async function readQuestionSnapshot(message,sender) {
    if(!['auto','selection'].includes(message.mode)) return fail('Cách đọc câu hỏi không hợp lệ.');
    const point=message.point;
    if(point!==undefined&&(!point||![point.x,point.y].every(value=>Number.isFinite(value)&&value>=0&&value<=100000))) return fail('Vị trí đọc câu hỏi không hợp lệ.');
    await authorize(sender);
    const target=sender.documentId?{tabId:sender.tab.id,documentIds:[sender.documentId]}:{tabId:sender.tab.id,frameIds:[sender.frameId]};
    let entries;
    try {
      entries=await chromeApi.scripting.executeScript({target,world:'ISOLATED',func:readPageQuestion,args:[{mode:message.mode,...(point?{point:{x:point.x,y:point.y}}:{})}]});
    } catch {return fail('Không đọc được trang này. Bấm biểu tượng tiện ích hoặc dùng phím tắt đã đăng ký để cấp quyền trang, rồi thử lại.');}
    await authorize(sender);
    const result=entries?.find(entry=>entry.frameId===sender.frameId&&(!sender.documentId||entry.documentId===sender.documentId))?.result;
    if(!result||typeof result.text!=='string'||!result.text.trim()||result.text.length>12000) {
      if(/^file:/i.test(sender.url||'')&&/\.pdf(?:$|[?#])/i.test(sender.url||'')) return fail('Chrome không cho Quiz Lens đọc trực tiếp chữ trong PDF. Dùng Alt+S hoặc nút Chụp vùng để chọn câu hỏi trên trang PDF.');
      return fail('Chưa đọc được câu hỏi. Đưa chuột vào câu hỏi hoặc bôi đen nội dung rồi thử lại; dùng Alt+S cho ảnh/công thức.');
    }
    return {ok:true,question:{text:result.text,questionNumber:normalizeQuestionNumber(result.questionNumber),
      ...(typeof result.signature==='string'&&result.signature.length<=200?{signature:result.signature}:{}),
      needsImage:result.needsImage===true,truncated:result.truncated===true,kind:message.mode}};
  }
  async function solveQuestion(message,sender) {
    if (typeof message.requestId!=='string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(message.requestId) || typeof message.question!=='string' || !message.question.trim() || message.question.length>12000 || typeof message.includeImage!=='boolean') return fail('Câu hỏi hoặc mã yêu cầu không hợp lệ (tối đa 12.000 ký tự).');
    if(message.questionNumber!==undefined&&message.questionNumber!==null&&!normalizeQuestionNumber(message.questionNumber)) return fail('Số câu hỏi không hợp lệ.');
    abortTab(sender.tab.id);
    const controller=new AbortController();
    const job={controller,requestId:message.requestId};
    jobs.set(sender.tab.id,job);
    const deadline=setTimeout(()=>controller.abort(),110000);
    const current=()=>jobs.get(sender.tab.id)===job && !controller.signal.aborted;
    let captureReleased=!message.includeImage;
    const release=async()=>{
      captureReleased=true;
      return chromeApi.tabs.sendMessage(sender.tab.id,{type:'QUIZ_LENS_CAPTURE_DONE',requestId:message.requestId});
    };
    try {
      // Register before the first await so Cancel and setting changes see this request.
      const settings=await authorize(sender);
      if (!current()) return fail('Yêu cầu đã hủy hoặc được thay thế.');
      if (message.includeImage) {
        normalizeRegion(message.region,message.viewport);
      }
      let imageDataUrl;
      if (message.includeImage) {
        imageDataUrl=await capture({sourceTabId:sender.tab.id,windowId:sender.tab.windowId,region:message.region,viewport:message.viewport},chromeApi);
        const accepted=await release();
        if (!accepted?.ok || !current()) return fail('Vùng chụp hoặc câu hỏi đã thay đổi. Hãy chụp lại.');
      }
      if (!current()) return fail('Yêu cầu đã hủy hoặc được thay thế.');
      const currentSettings=await authorize(sender);
      if (!current()) return fail('Yêu cầu đã hủy hoặc được thay thế.');
      const solveSettings=await applyPassiveGeminiModel(currentSettings,chromeApi);
      if (!current()) return fail('Yêu cầu đã hủy hoặc được thay thế.');
      let lastProgressAt=0;
      let lastProgressBytes=0;
      const onProgress=event=>{
        if(!current()||!event||!['preparing','uploading','generating','receiving','retry-format'].includes(event.stage)) return;
        const bytesReceived=Number.isSafeInteger(event.bytesReceived)?Math.max(0,Math.min(2000000,event.bytesReceived)):undefined;
        const now=Date.now();
        if(event.stage==='receiving'&&lastProgressAt>0&&now-lastProgressAt<700) return;
        lastProgressAt=now;
        if(bytesReceived!==undefined) lastProgressBytes=bytesReceived;
        chromeApi.tabs.sendMessage(sender.tab.id,{type:'QUIZ_LENS_PROGRESS',requestId:message.requestId,stage:event.stage,...(bytesReceived===undefined?{}:{bytesReceived})},{frameId:0}).catch(()=>{});
      };
      const result=await solve({question:message.question.trim(),questionNumber:normalizeQuestionNumber(message.questionNumber),imageDataUrl,settings:solveSettings,signal:controller.signal},{onProgress});
      if (!current()) return fail('Yêu cầu đã hủy hoặc được thay thế.');
      return {ok:true,...result};
    } catch(error) {
      const message=error instanceof Error?error.message:'Chưa kết nối được AI.';
      return fail(controller.signal.aborted ? 'Yêu cầu đã hủy hoặc hết thời gian chờ.' :
        /activeTab|<all_urls>/iu.test(message)?'Chrome chưa cấp quyền đọc/chụp tab này. Bấm biểu tượng Quiz Lens trên thanh Chrome → Chụp vùng, hoặc dùng phím tắt Chrome đã đăng ký rồi thử lại.':message);
    } finally {
      clearTimeout(deadline);
      if (!captureReleased) { try {await release();} catch {} }
      if (jobs.get(sender.tab.id)===job) jobs.delete(sender.tab.id);
    }
  }
  async function openPanel(type='QUIZ_LENS_OPEN',timestamp=Date.now(),invokingTab=null) {
    const tab=invokingTab||(await chromeApi.tabs.query({active:true,currentWindow:true}))[0];
    if (!Number.isInteger(tab?.id) || !tab.url || !/^(https?:|file:)/.test(tab.url)) return fail('Mở trang câu hỏi trước; trang hệ thống không hỗ trợ tiện ích.');
    await authorize({url:tab.url});
    const message={type,timestamp};
    try {return await chromeApi.tabs.sendMessage(tab.id,message);}
    catch {return fail('Chưa kết nối được bảng nổi. Tải lại trang; với HTML cục bộ, bật quyền truy cập URL tệp.');}
  }
  async function route(message,sender) {
    if (!message || typeof message.type!=='string' || sender?.id!==chromeApi.runtime.id) return fail('Nguồn yêu cầu không hợp lệ.');
    try {
      const page=trusted(sender), script=content(sender);
      if (message.type==='GET_PUBLIC_SETTINGS' && contentFrame(sender)) return withShortcuts(await readSettings(chromeApi));
      if (script) {
        if (message.type==='READ_QUESTION') return await readQuestionSnapshot(message,sender);
        if (message.type==='SOLVE_QUESTION') return await solveQuestion(message,sender);
        if (message.type==='CANCEL_SOLVE') {
          if (jobs.get(sender.tab.id)?.requestId===message.requestId) abortTab(sender.tab.id);
          return {ok:true};
        }
        if (message.type==='SET_PANEL_POSITION') {
          await authorize(sender);
          return await update({settings:{panelPosition:message.position}});
        }
        if (message.type==='SET_OPACITY') {
          await authorize(sender);
          return await update({settings:{opacity:message.opacity}});
        }
      }
      if (message.type==='SYNC_GEMINI_MODEL_LABEL'&&contentFrame(sender)&&sender.frameId===0) {
        const accountIndex=geminiPageAccount(sender.url);
        if(accountIndex===null||accountIndex!==message.accountIndex||!isModelId(message.modelId)||!isModelLabel(message.modelLabel)) return fail('Tên model hoặc tài khoản đồng bộ không hợp lệ.');
        const settings=await readSettings(chromeApi);
        if(!settings.settings.enabled) return fail('Bật Quiz Lens để đồng bộ model Gemini.');
        const model=await catalogModel(accountIndex,message.modelId,chromeApi);
        if(!model||model.label!==message.modelLabel) return fail('Model không có trong danh sách của tài khoản Gemini này.');
        await chromeApi.storage.local.set({[geminiSyncKey(accountIndex)]:{accountIndex,modelId:model.id,modelLabel:model.label,updatedAt:Date.now()}});
        return {ok:true};
      }
      if (message.type==='SET_FOCUS_GUARD_STATE' && script && typeof message.enabled==='boolean' && typeof message.interacting==='boolean') {
        const config=await readSettings(chromeApi);
        const enabled=config.settings.enabled && config.settings.focusGuard && isAllowedUrl(sender.url,config.settings) && message.enabled;
        await sendToAllFrames(sender.tab.id,{type:'QUIZ_LENS_FOCUS_STATE',enabled,interacting:enabled && message.interacting});
        return {ok:true};
      }
      if (message.type==='LIST_MODELS'&&contentFrame(sender)&&sender.frameId===0) {
        const accountIndex=geminiPageAccount(sender.url);
        if(accountIndex===null||message.provider!=='gemini-web') return fail('Chỉ Gemini Web được phép tải model từ trang đang mở.');
        const stored=await readSettings(chromeApi);
        if(!stored.settings.enabled) return fail('Bật Quiz Lens để đồng bộ model Gemini.');
        const config={accountIndex,modelId:'auto'};
        const models=await listModels('gemini-web',config);
        await saveGeminiCatalog(config.accountIndex,models,chromeApi);
        return {ok:true,provider:'gemini-web',models};
      }
      if (!page) return fail('Thao tác này chỉ có trong giao diện tiện ích.');
      if (message.type==='GET_SETTINGS') {
        return await withModelMetadata(await readSettings(chromeApi));
      }
      if (message.type==='SAVE_SETTINGS') return await withModelMetadata(await update(message));
      if (message.type==='OPEN_PANEL') return await openPanel();
      if (message.type==='START_CAPTURE') return await openPanel('QUIZ_LENS_CAPTURE');
      if (message.type==='LIST_MODELS') {
        const stored=await readSettings(chromeApi);
        const providerId=typeof message.provider==='string' ? message.provider : stored.settings.activeProvider;
        const providerConfig=stored.settings.providerConfigs?.[providerId];
        if (!providerConfig) return fail('Nhà cung cấp không hợp lệ.');
        if (message.config!==undefined && (!message.config || typeof message.config!=='object' || Array.isArray(message.config))) return fail('Cấu hình model không hợp lệ.');
        const config={...providerConfig,...message.config};
        if (providerId==='gemini-web' && config.accountIndex===undefined) config.accountIndex=stored.settings.accountIndex;
        const models=await listModels(providerId,config);
        if(providerId==='gemini-web') await saveGeminiCatalog(config.accountIndex??stored.settings.accountIndex,models,chromeApi);
        return {ok:true,provider:providerId,models};
      }
      if (message.type==='CHECK_CONNECTION') {
        if (Object.hasOwn(message,'apiKey')) return fail('Không nhận API key; hãy dùng phiên Web đã đăng nhập.');
        const config=await readSettings(chromeApi);
        const incoming=message.settings && typeof message.settings==='object' ? message.settings : {};
        const providerConfigs=incoming.providerConfigs ?? (incoming.accountIndex===undefined ? config.settings.providerConfigs : {
          ...config.settings.providerConfigs,
          'gemini-web':{...config.settings.providerConfigs['gemini-web'],accountIndex:incoming.accountIndex}
        });
        const settings=normalizeSettings({...config.settings,...incoming,providerConfigs});
        const checkSettings=await applyPassiveGeminiModel(settings,chromeApi);
        return {ok:true,...await check({settings:checkSettings})};
      }
      return fail('Thao tác chưa được hỗ trợ.');
    } catch(error) {return fail(error instanceof Error ? error.message : 'Không thực hiện được thao tác.');}
  }
  route.abortTab=abortTab;
  route.broadcast=broadcast;
  route.command=(command,timestamp,invokingTab)=>Object.hasOwn(commandMessages,command) ? openPanel(commandMessages[command],timestamp,invokingTab) : Promise.resolve(fail('Phím tắt không được hỗ trợ.'));
  return route;
}

// Keep credentials inaccessible to isolated content scripts, including at first install.
const storageReady=Promise.all([
  chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'}),
  chrome.storage.session.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'}),
  installProviderHeaderRules().catch(()=>false),
  Promise.resolve(installGeminiModelHeaderListener()).catch(()=>false)
]);
const route=createRouter();
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
  storageReady.then(()=>route(message,sender)).then(sendResponse).catch(()=>sendResponse(fail('Chưa khởi tạo được bộ nhớ tiện ích.')));
  return true;
});
chrome.commands.onCommand.addListener((command,tab)=>{
  if (!Object.hasOwn(commandMessages,command)) return;
  const timestamp=Date.now();
  const target=tab?Promise.resolve(tab):chrome.tabs.query({active:true,currentWindow:true}).then(tabs=>tabs[0]);
  Promise.all([storageReady,target]).then(([_ready,invokingTab])=>{
    if(invokingTab) return route.command(command,timestamp,invokingTab);
  }).catch(()=>{});
});
chrome.tabs.onRemoved.addListener(tabId=>route.abortTab(tabId));
chrome.tabs.onUpdated.addListener((tabId,info)=>{if (info.status==='loading') route.abortTab(tabId);});

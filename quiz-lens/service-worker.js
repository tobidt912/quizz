import { solveWithAI, checkProviderConnection, listModelsForProvider } from './ai.js';
import { warmGeminiSession } from './providers/gemini-core.js';
import { readSettings, saveSettings, normalizeSettings, isAllowedUrl } from './settings.js';
import { captureQuestionImage, normalizeRegion } from './capture-question.js';
import { readPageQuestion } from './question-reader.js';
import { normalizeQuestionNumber } from './question-number.js';
import { detectPlatform, isWaygroundUrl, isQuickPlatformUrl } from './platforms.js';
import { matchAnswerToOptions } from './option-matcher.js';
import { readHistory, recordHistoryEntry, clearHistory, formatHistoryExport } from './history.js';
import { applyPageAnswer } from './page-actions.js';

const fail = error => ({ok:false,error});

function sanitizeRect(rect) {
  if (!rect || typeof rect !== 'object') return null;
  const { left, top, width, height } = rect;
  if (![left, top, width, height].every(n => typeof n === 'number' && Number.isFinite(n))) return null;
  if (width < 2 || height < 2 || width > 25000 || height > 25000 || left < -5000 || top < -5000 || left > 100000 || top > 100000) return null;
  return { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) };
}

function sanitizeOptions(list) {
  if (!Array.isArray(list)) return [];
  const valid = [];
  for (let i = 0; i < Math.min(list.length, 8); i += 1) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    const index = Number.isInteger(item.index) && item.index >= 0 && item.index < 8 ? item.index : i;
    const label = typeof item.label === 'string' && /^[A-H]$/u.test(item.label.trim().toUpperCase())
      ? item.label.trim().toUpperCase()
      : String.fromCharCode(65 + index);
    const text = typeof item.text === 'string' ? item.text.trim().slice(0, 600) : '';
    const rect = sanitizeRect(item.rect);
    const clickRect = sanitizeRect(item.clickRect);
    const inputType = ['radio', 'checkbox', 'button'].includes(item.inputType) ? item.inputType : 'button';
    valid.push({ index, label, text, rect, ...(clickRect ? { clickRect } : {}), inputType, selected: item.selected === true });
  }
  return valid;
}

function sanitizeQuestionType(value) {
  return ['single', 'multi', 'open'].includes(value) ? value : 'single';
}

function matchBatchAnswers(answers, batchQuestions) {
  if (!Array.isArray(batchQuestions) || !batchQuestions.length || !Array.isArray(answers) || !answers.length) return [];
  const matches = [];
  for (let i = 0; i < batchQuestions.length; i += 1) {
    const q = batchQuestions[i];
    if (!q || typeof q !== 'object') continue;
    const qLabel = typeof q.questionLabel === 'string' ? q.questionLabel.trim() : `Câu ${i + 1}`;
    const qNum = normalizeQuestionNumber(q.questionNumber);
    const found = answers.find(item =>
      (qNum && normalizeQuestionNumber(item?.questionNumber) === qNum) ||
      (typeof item?.questionLabel === 'string' && item.questionLabel.trim().toLowerCase() === qLabel.toLowerCase())
    ) || (answers.length === batchQuestions.length ? answers[i] : null);
    if (!found) continue;
    const options = sanitizeOptions(q.options);
    const questionType = sanitizeQuestionType(q.questionType);
    const inputRect = sanitizeRect(q.inputRect);
    const matched = matchAnswerToOptions(found, options, questionType);
    matches.push({
      questionLabel: qLabel,
      questionNumber: qNum,
      answer: typeof found.answer === 'string' ? found.answer : '',
      matchedIndices: matched.matchedIndices,
      matchedOptions: matched.matchedOptions,
      isMulti: matched.isMulti,
      openAnswer: matched.openAnswer,
      inputRect
    });
  }
  return matches;
}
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
    if(!['auto','selection','wayground','platform','batch'].includes(message.mode)) return fail('Cách đọc câu hỏi không hợp lệ.');
    if (message.mode === 'wayground' && !isWaygroundUrl(sender.url)) return fail('Tự giải chỉ dùng trên Wayground.');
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
    if (message.mode === 'batch') {
      const rawList = Array.isArray(result?.questions) ? result.questions : [];
      const questions = rawList.slice(0, 10).map((item, idx) => {
        if (!item || typeof item.text !== 'string' || !item.text.trim()) return null;
        return {
          text: item.text.slice(0, 4000),
          questionNumber: normalizeQuestionNumber(item.questionNumber),
          questionLabel: typeof item.questionLabel === 'string' && item.questionLabel.trim() ? item.questionLabel.trim().slice(0, 80) : `Câu ${idx + 1}`,
          ...(typeof item.signature === 'string' && item.signature.length <= 200 ? { signature: item.signature } : {}),
          options: sanitizeOptions(item.options),
          questionType: sanitizeQuestionType(item.questionType),
          inputRect: sanitizeRect(item.inputRect),
          cardRect: sanitizeRect(item.cardRect),
          needsImage: item.needsImage === true,
          truncated: item.truncated === true
        };
      }).filter(Boolean);
      if (!questions.length || typeof result?.combinedText !== 'string' || !result.combinedText.trim()) {
        return fail('Không tìm thấy danh sách câu hỏi đang hiển thị trên trang này.');
      }
      return {
        ok: true,
        platform: typeof result.platform === 'string' ? result.platform : detectPlatform(sender.url).id,
        combinedText: result.combinedText.slice(0, 12000),
        questions,
        needsImage: result.needsImage === true,
        truncated: result.truncated === true
      };
    }
    if(!result||typeof result.text!=='string'||!result.text.trim()||result.text.length>12000) {
      if (message.mode === 'wayground' || message.mode === 'platform') return { ok: true, question: null };
      if(/^file:/i.test(sender.url||'')&&/\.pdf(?:$|[?#])/i.test(sender.url||'')) return fail('Chrome không cho Quiz Lens đọc trực tiếp chữ trong PDF. Dùng Alt+S hoặc nút Chụp vùng để chọn câu hỏi trên trang PDF.');
      return fail('Chưa đọc được câu hỏi. Đưa chuột vào câu hỏi hoặc bôi đen nội dung rồi thử lại; dùng Alt+S cho ảnh/công thức.');
    }
    const options = sanitizeOptions(result.options);
    const inputRect = sanitizeRect(result.inputRect);
    const cardRect = sanitizeRect(result.cardRect);
    const questionType = typeof result.questionType === 'string' ? sanitizeQuestionType(result.questionType) : undefined;
    const platform = typeof result.platform === 'string' && result.platform.length <= 40 ? result.platform : undefined;
    return {ok:true,question:{text:result.text,questionNumber:normalizeQuestionNumber(result.questionNumber),
      ...(typeof result.signature==='string'&&result.signature.length<=200?{signature:result.signature}:{}),
      ...(platform?{platform}:{}),
      ...(options.length?{options}:{}),
      ...(questionType?{questionType}:{}),
      ...(inputRect?{inputRect}:{}),
      ...(cardRect?{cardRect}:{}),
      needsImage:result.needsImage===true,truncated:result.truncated===true,kind:message.mode}};
  }
  async function applyAnswerToPage(message, sender) {
    const settings = await authorize(sender);
    if (!settings.autoClick) return fail('Tính năng tự bấm đáp án đang tắt trong Thiết lập.');
    const rects = Array.isArray(message.rects) ? message.rects.map(sanitizeRect).filter(Boolean).slice(0, 8) : [];
    const openAnswer = typeof message.openAnswer === 'string' ? message.openAnswer.trim().slice(0, 5000) : '';
    const inputRect = sanitizeRect(message.inputRect);
    if (!rects.length && (!openAnswer || !inputRect)) return fail('Không có mục tiêu đáp án hợp lệ trên trang.');
    const target = sender.documentId ? { tabId: sender.tab.id, documentIds: [sender.documentId] } : { tabId: sender.tab.id, frameIds: [sender.frameId] };
    const safePoint = message.point && typeof message.point === 'object' &&
      [message.point.x, message.point.y].every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100000)
      ? { x: message.point.x, y: message.point.y }
      : null;
    if (typeof message.expectedSignature === 'string' && message.expectedSignature && ['auto', 'wayground', 'platform'].includes(message.mode)) {
      let entries;
      try {
        entries = await chromeApi.scripting.executeScript({
          target, world: 'ISOLATED', func: readPageQuestion,
          args: [{ mode: message.mode, ...(safePoint ? { point: safePoint } : {}) }]
        });
      } catch {
        return fail('Không xác minh được câu hỏi trước khi tự bấm.');
      }
      const live = entries?.find(entry => entry.frameId === sender.frameId && (!sender.documentId || entry.documentId === sender.documentId))?.result;
      if (!live || live.signature !== message.expectedSignature) {
        return { ok: false, stale: true, error: 'Câu hỏi đã thay đổi trước khi tự chọn.' };
      }
    }
    let appliedEntries;
    try {
      appliedEntries = await chromeApi.scripting.executeScript({
        target, world: 'ISOLATED', func: applyPageAnswer,
        args: [{ rects, openAnswer, inputRect }]
      });
    } catch {
      return fail('Không thể thao tác trực tiếp trên trang này.');
    }
    const applied = appliedEntries?.find(entry => entry.frameId === sender.frameId && (!sender.documentId || entry.documentId === sender.documentId))?.result;
    if (!applied?.ok) return fail('Không tìm thấy ô đáp án khả dụng trên trang.');
    return { ok: true, clicked: applied.clicked || 0, skippedSelected: applied.skippedSelected || 0, filled: applied.filled === true };
  }
  async function solveQuestion(message,sender) {
    if (typeof message.requestId!=='string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(message.requestId) || typeof message.question!=='string' || !message.question.trim() || message.question.length>12000 || typeof message.includeImage!=='boolean') return fail('Câu hỏi hoặc mã yêu cầu không hợp lệ (tối đa 12.000 ký tự).');
    if(message.questionNumber!==undefined&&message.questionNumber!==null&&!normalizeQuestionNumber(message.questionNumber)) return fail('Số câu hỏi không hợp lệ.');
    const startedAt = Date.now();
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
        imageDataUrl=await capture({sourceTabId:sender.tab.id,windowId:sender.tab.windowId,region:message.region,viewport:message.viewport,fast:settings.fastMode!==false},chromeApi);
        const accepted=await release();
        if (!accepted?.ok || !current()) return fail('Vùng chụp hoặc câu hỏi đã thay đổi. Hãy chụp lại.');
      }
      if (!current()) return fail('Yêu cầu đã hủy hoặc được thay thế.');
      const currentSettings=await authorize(sender);
      if (!current()) return fail('Yêu cầu đã hủy hoặc được thay thế.');
      const quick = message.quick === true && isQuickPlatformUrl(sender.url);
      const fastAnswerOnly = quick || (currentSettings.fastMode === true && (message.includeImage === true || Array.isArray(message.batchQuestions)));
      const solveSettings=await applyPassiveGeminiModel(fastAnswerOnly ? { ...currentSettings, answerMode: 'answer-only' } : currentSettings,chromeApi);
      if (!current()) return fail('Yêu cầu đã hủy hoặc được thay thế.');
      let lastProgressAt=0;
      const onProgress=event=>{
        if (!current() || !event) return;
        if (event.stage === 'answer-preview') {
          if (!quick || message.includeImage || typeof event.answer !== 'string' || !event.answer.trim() || event.answer.length > 500) return;
          const target = sender.documentId ? { documentId: sender.documentId } : { frameId: 0 };
          chromeApi.tabs.sendMessage(sender.tab.id, {
            type: 'QUIZ_LENS_PROGRESS', requestId: message.requestId, stage: event.stage, answer: event.answer
          }, target).catch(()=>{});
          return;
        }
        if(!['preparing','uploading','generating','receiving','retry-format'].includes(event.stage)) return;
        const bytesReceived=Number.isSafeInteger(event.bytesReceived)?Math.max(0,Math.min(2000000,event.bytesReceived)):undefined;
        const now=Date.now();
        if(event.stage==='receiving'&&lastProgressAt>0&&now-lastProgressAt<700) return;
        lastProgressAt=now;
        chromeApi.tabs.sendMessage(sender.tab.id,{type:'QUIZ_LENS_PROGRESS',requestId:message.requestId,stage:event.stage,...(bytesReceived===undefined?{}:{bytesReceived})},{frameId:0}).catch(()=>{});
      };
      const result=await solve({question:message.question.trim(),questionNumber:normalizeQuestionNumber(message.questionNumber),imageDataUrl,settings:solveSettings,signal:controller.signal},{onProgress,previewAnswer:quick && !message.includeImage});
      if (!current()) return fail('Yêu cầu đã hủy hoặc được thay thế.');
      const sanitizedOptions = sanitizeOptions(message.options);
      const questionType = sanitizeQuestionType(message.questionType);
      const inputRect = sanitizeRect(message.inputRect);
      const match = (sanitizedOptions.length || inputRect) && result?.result
        ? { ...matchAnswerToOptions(result.result, sanitizedOptions, questionType), inputRect }
        : null;
      const batchMatches = Array.isArray(message.batchQuestions) && message.batchQuestions.length && result?.result
        ? matchBatchAnswers(
          Array.isArray(result.result.answers) && result.result.answers.length
            ? result.result.answers
            : [{ questionLabel: message.batchQuestions[0]?.questionLabel || 'Câu 1', ...result.result }],
          message.batchQuestions
        )
        : null;
      const platformId = detectPlatform(sender.url).id;
      if (result?.result && !result.result.needsMoreContext) {
        const provider = result.provider || solveSettings.activeProvider || 'gemini-web';
        const providerLabel = result.providerLabel || (provider === 'claude-web' ? 'Claude Web' : 'Gemini Web');
        const modelLabel = result.modelLabel || (result.modelId && result.modelId !== 'auto' ? result.modelId : 'Mặc định tài khoản');
        const subAnswers = Array.isArray(result.result.answers) && result.result.answers.length > 1 ? result.result.answers : null;
        if (subAnswers) {
          for (const item of subAnswers) {
            if (!item || item.needsMoreContext || !item.answer?.trim()) continue;
            await recordHistoryEntry({
              url: sender.url || '',
              platform: platformId,
              questionNumber: item.questionNumber || '',
              questionLabel: item.questionLabel || '',
              question: message.question.trim().slice(0, 400),
              answer: item.answer,
              explanation: item.explanation || '',
              confidence: item.confidence || 'low',
              provider, providerLabel, modelLabel
            }, chromeApi);
          }
        } else if (typeof result.result.answer === 'string' && result.result.answer.trim()) {
          const qNum = result.questionNumber || normalizeQuestionNumber(message.questionNumber) || '';
          await recordHistoryEntry({
            url: sender.url || '',
            platform: platformId,
            questionNumber: qNum,
            questionLabel: qNum ? `Câu ${qNum}` : '',
            question: message.includeImage ? '[Ảnh chụp vùng câu hỏi]' : message.question.trim().slice(0, 1000),
            answer: result.result.answer,
            explanation: result.result.explanation || '',
            confidence: result.result.confidence || 'low',
            provider, providerLabel, modelLabel
          }, chromeApi);
        }
      }
      const elapsedMs = Math.max(0, Date.now() - startedAt);
      return {ok:true,...result,elapsedMs,...(match?{match}:{}),...(batchMatches?.length?{batchMatches}:{})};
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
        if (message.type==='SET_DISCREET_MODE') {
          await authorize(sender);
          return await update({settings:{discreetMode:message.discreetMode}});
        }
        if (message.type==='SET_HIGHLIGHT_ANSWERS') {
          await authorize(sender);
          return await update({settings:{highlightAnswers:message.highlightAnswers}});
        }
        if (message.type==='SET_AUTO_CLICK') {
          await authorize(sender);
          return await update({settings:{autoClick:message.autoClick}});
        }
        if (message.type==='WARM_SESSION') {
          const settings = await authorize(sender);
          if ((settings.activeProvider || settings.provider || 'gemini-web') === 'gemini-web') {
            const geminiCfg = settings.providerConfigs?.['gemini-web'] || { accountIndex: settings.accountIndex ?? 0 };
            warmGeminiSession({ settings: { accountIndex: geminiCfg.accountIndex ?? settings.accountIndex ?? 0 } }).catch(() => {});
          }
          return { ok: true };
        }
        if (message.type==='APPLY_ANSWER') {
          return await applyAnswerToPage(message, sender);
        }
        if (message.type==='GET_HISTORY') {
          await authorize(sender);
          return await readHistory(chromeApi, { query: message.query || '', limit: message.limit });
        }
        if (message.type==='CLEAR_HISTORY') {
          await authorize(sender);
          return await clearHistory(chromeApi);
        }
        if (message.type==='EXPORT_HISTORY') {
          await authorize(sender);
          const listed = await readHistory(chromeApi, { query: message.query || '' });
          return { ok: true, ...formatHistoryExport(listed.items, message.format === 'json' ? 'json' : 'markdown') };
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
      if (message.type==='GET_HISTORY') return await readHistory(chromeApi, { query: message.query || '', limit: message.limit });
      if (message.type==='CLEAR_HISTORY') return await clearHistory(chromeApi);
      if (message.type==='EXPORT_HISTORY') {
        const listed = await readHistory(chromeApi, { query: message.query || '' });
        return { ok: true, ...formatHistoryExport(listed.items, message.format === 'json' ? 'json' : 'markdown') };
      }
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

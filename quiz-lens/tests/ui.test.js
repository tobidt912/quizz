import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { DEFAULT_SETTINGS } from '../settings.js';

async function uiFixture(page, options = {}) {
  const html = await readFile(new URL('../' + page + '.html', import.meta.url), 'utf8');
  const source = await readFile(new URL('../' + page + '.js', import.meta.url), 'utf8');
  const elements = new Map();
  let focused = '';
  for (const match of html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g)) {
    const attributes = new Map();
    const listeners = new Map();
    const id = match[1];
    elements.set(id, {
      value: match[0].match(/\bvalue="([^"]*)"/)?.[1] || '',
      options: [],
      checked: false, hidden: /\bhidden\b/.test(match[0]), disabled: /\bdisabled\b/.test(match[0]),
      textContent: '', dataset: {}, placeholder: '',
      addEventListener(type, callback) { listeners.set(type, callback); },
      setAttribute(name, value) { attributes.set(name, value); },
      removeAttribute(name) { attributes.delete(name); },
      getAttribute(name) { return attributes.get(name); },
      replaceChildren(...children) { this.options = children; },
      appendChild(child) { this.options.push(child); return child; },
      focus() { focused = id; },
      reportValidity() { return options.valid ?? true; },
      async fire(type) { await listeners.get(type)?.({ preventDefault() {} }); }
    });
  }
  for (const match of html.matchAll(/<select\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    const select = elements.get(match[1]);
    select.options = [...match[2].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/g)].map(option => ({
      value: option[1].match(/\bvalue="([^"]*)"/)?.[1] || '',
      textContent: option[2].replace(/<[^>]*>/g, ''),
      title: '', disabled: /\bdisabled\b/.test(option[1])
    }));
    select.value = select.options.find(option => /\bselected\b/.test(option[0] || ''))?.value || select.options[0]?.value || '';
  }
  const requests = [];
  let stored = { ...DEFAULT_SETTINGS, ...options.settings, providerConfigs: {
    ...DEFAULT_SETTINGS.providerConfigs,
    ...options.settings?.providerConfigs,
    'gemini-web': {
      ...DEFAULT_SETTINGS.providerConfigs['gemini-web'],
      ...options.settings?.providerConfigs?.['gemini-web'],
      ...(options.settings?.accountIndex === undefined ? {} : { accountIndex: options.settings.accountIndex })
    }
  } };
  const runtime = { async sendMessage(message) {
    requests.push(structuredClone(message));
    const override = await options.respond?.(message);
    if (override !== undefined) return override;
    if (message.type === 'GET_SETTINGS') return { ok: true, settings: { ...stored } };
    if (message.type === 'SAVE_SETTINGS') {
      stored = { ...stored, ...message.settings };
      return { ok: true, settings: { ...stored } };
    }
    return { ok: true, message: 'Kết nối mô phỏng thành công.' };
  } };
  const document = { body: { dataset: {}, classList: { add() {} } }, getElementById(id) {
    assert.ok(elements.has(id), 'Known element: ' + id);
    return elements.get(id);
  }, createElement(tag) { return { tagName: tag.toUpperCase(), value: '', textContent: '', disabled: false, title: '' }; } };
  const window = { close() { window.closed = true; } };
  window.self = window;
  window.top = window;
  new vm.Script(source).runInNewContext({ document, window, chrome: { runtime }, URL });
  await new Promise(resolve => setImmediate(resolve));
  return { html, source, get: id => elements.get(id), requests, document, window, focused: () => focused };
}

test('Popup labels a session-only check without claiming generation succeeded', async () => {
  const ui = await uiFixture('popup', { settings: { activeProvider: 'claude-web' },
    respond: message => message.type === 'CHECK_CONNECTION' ? { ok:true,sessionOnly:true,message:'Chỉ nhận diện được phiên; chưa thử tạo câu trả lời.' } : undefined });
  await ui.get('check-connection').fire('click');
  assert.equal(ui.get('connection-state').textContent, 'Đã nhận diện phiên');
  assert.equal(ui.get('connection-state').dataset.kind, 'info');
});

test('Popup starts capture from the extension action and closes only after delivery',async()=>{
  const ui=await uiFixture('popup');
  await ui.get('start-capture').fire('click');
  assert.equal(ui.requests.at(-1).type,'START_CAPTURE');
  assert.equal(ui.window.closed,true);
});

test('Popup leaves a failed capture visible and displays actual shortcut assignments',async()=>{
  const ui=await uiFixture('popup',{respond:message=>message.type==='GET_SETTINGS'?
    {ok:true,settings:{...DEFAULT_SETTINGS},shortcuts:{'toggle-panel':'Alt+H','ask-question':'','capture-question':'Ctrl+Shift+S','solve-selection':''}}:
    message.type==='START_CAPTURE'?{ok:false,error:'Tải lại trang để kết nối bảng nổi.'}:undefined});
  assert.equal(ui.get('shortcut-capture').textContent,'Ctrl+Shift+S');
  assert.equal(ui.get('shortcut-ask').textContent,'Chưa gán');
  assert.match(ui.get('shortcut-status').textContent,/chrome:\/\/extensions\/shortcuts/);
  await ui.get('start-capture').fire('click');
  assert.notEqual(ui.window.closed,true);
  assert.match(ui.get('status').textContent,/Tải lại trang/);
  assert.equal(ui.get('start-capture').disabled,false);
});

test('Popup keeps the synced model selectable and never mutates the model catalog', async () => {
  const models=[{id:'auto',label:'Tự động',available:true},{id:'neon',label:'Neon High',available:true}];
  const ui=await uiFixture('popup',{settings:{passiveGeminiModel:{accountIndex:0,modelId:'neon',modelLabel:'Neon High'}},
    respond:message=>message.type==='LIST_MODELS'?{ok:true,models}:undefined});
  await ui.get('quick-model').fire('focus');
  assert.match(ui.get('quick-model').options[0].textContent,/Neon High/);
  assert.equal(ui.get('quick-model').options.find(option=>option.value==='neon').disabled,false);
  assert.equal(models[0].label,'Tự động');
  assert.equal(ui.get('quick-model').value,'auto');
});

test('Options drops models and observed selection when Gemini account changes', async () => {
  const ui=await uiFixture('options',{settings:{passiveGeminiModel:{accountIndex:0,modelId:'neon',modelLabel:'Neon High'}},
    respond:message=>message.type==='LIST_MODELS'?{ok:true,models:[{id:'auto',label:'Tự động'},{id:'neon',label:'Neon High'}]}:undefined});
  await ui.get('reload-models').fire('click');
  ui.get('model-id').value='neon';
  await ui.get('model-id').fire('change');
  ui.get('account-index').value='1';
  await ui.get('account-index').fire('change');
  assert.equal(ui.get('model-id').value,'auto');
  assert.equal(ui.get('model-id').options.some(option=>option.value==='neon'),false);
  assert.doesNotMatch(ui.get('model-status').textContent,/Neon High/);
});

test('Options displays and saves the global extension switch without dropping provider settings',async()=>{
  const ui=await uiFixture('options',{settings:{enabled:false,activeProvider:'claude-web'}});
  assert.equal(ui.get('enabled').checked,false);
  ui.get('enabled').checked=true;
  await ui.get('settings-form').fire('submit');
  const saved=ui.requests.at(-1);
  assert.equal(saved.type,'SAVE_SETTINGS');
  assert.equal(saved.settings.enabled,true);
  assert.equal(saved.settings.activeProvider,'claude-web');
  assert.deepEqual(Object.keys(saved.settings.providerConfigs).sort(),['claude-web','gemini-web']);
});

test('Options presents provider, fallback, model and Gemini account controls without API keys', async () => {
  const ui = await uiFixture('options');
  assert.match(ui.html, /<form id="settings-form">/);
  assert.match(ui.html, /id="account-index"[^>]*type="number"[^>]*min="0"[^>]*max="9"[^>]*step="1"[^>]*required/);
  assert.deepEqual(ui.get('active-provider').options.map(option=>option.value),['gemini-web','claude-web']);
  assert.deepEqual(ui.get('fallback-provider').options.map(option=>option.value),['none','gemini-web','claude-web']);
  assert.match(ui.html, /id="active-provider"/);
  assert.match(ui.html, /id="fallback-provider"/);
  assert.match(ui.html, /Giữ ổn định tiêu điểm \(Mọi trang web\)/);
  assert.match(ui.html, /Trang ngoại lệ \(tắt tính năng\)/);
  assert.ok(ui.get('focus-guard'));
  assert.match(ui.html, /id="model-id"/);
  assert.match(ui.html, /id="reload-models"/);
  assert.match(ui.html, /kiểm tra.*kết nối/i);
  assert.match(ui.html, /bản 3\.4\.0/);
  assert.doesNotMatch(ui.html + ui.source, /api[-_]?key|hasApiKey|gemini-api|khóa API/i);
  assert.equal(ui.get('settings-fields').disabled, false);
  ui.get('account-index').value = '2';
  ui.get('active-provider').value = 'claude-web';
  ui.get('fallback-provider').value = 'gemini-web';
  ui.get('model-id').value = 'claude-sonnet-4-5';
  ui.get('answer-mode').value = 'answer-only';
  ui.get('allowed-domains').value = 'Example.COM\n*.Example.edu\nexample.com';
  ui.get('focus-exceptions').value = 'Example.NET\n*.Example.gov\nexample.net';
  ui.get('focus-guard').checked = true;
  ui.get('highlight-answers').checked = true;
  ui.get('discreet-mode').checked = true;
  ui.get('auto-click').checked = true;
  ui.get('auto-click-min').value = '900';
  ui.get('auto-click-max').value = '2400';
  await ui.get('settings-form').fire('submit');
  const message = ui.requests.at(-1);
  assert.deepEqual(message, { type: 'SAVE_SETTINGS', settings: {
    enabled: true, fastMode: true, activeProvider: 'claude-web', fallbackProvider: 'gemini-web', accountIndex: 2,
    providerConfigs: {
      'gemini-web': { accountIndex: 2, modelId: 'auto' },
      'claude-web': { modelId: 'claude-sonnet-4-5' }
    },
    answerMode: 'answer-only', allowedDomains: ['example.com', '*.example.edu'], focusGuard: true, focusExceptions: ['example.net', '*.example.gov'],
    highlightAnswers: true, discreetMode: true, autoClick: true, autoClickMinMs: 900, autoClickMaxMs: 2400
  } });
  assert.equal(ui.get('account-index').value, '2');
  assert.match(ui.get('status').textContent, /Đã lưu/);
});

test('Options reloads model labels for the selected provider and checks its unsaved configuration', async () => {
  const ui = await uiFixture('options', { respond(message) {
    if (message.type === 'LIST_MODELS') return { ok: true, models: [{ id: 'claude-sonnet-4-5', label: 'Claude Sonnet', description: 'Model từ phiên web', available: true }] };
  } });
  ui.get('active-provider').value = 'claude-web';
  await ui.get('active-provider').fire('change');
  assert.match(ui.get('provider-help').textContent, /chưa kiểm chứng bằng tài khoản thật/i);
  await ui.get('reload-models').fire('click');
  assert.deepEqual(ui.requests.at(-1), { type: 'LIST_MODELS', provider: 'claude-web', config: { modelId: 'auto' } });
  assert.deepEqual(ui.get('model-id').options.map(({ value, textContent }) => [value, textContent]), [['claude-sonnet-4-5', 'Claude Sonnet'], ['auto', 'Tự động / mặc định']]);
  ui.get('model-id').value = 'claude-sonnet-4-5';
  ui.get('fallback-provider').value = 'gemini-web';
  await ui.get('check').fire('click');
  assert.deepEqual(ui.requests.at(-1), { type: 'CHECK_CONNECTION', settings: {
    enabled: true, fastMode: true, activeProvider: 'claude-web', fallbackProvider: 'gemini-web',
    providerConfigs: {
      'gemini-web': { accountIndex: 0, modelId: 'auto' },
      'claude-web': { modelId: 'claude-sonnet-4-5' }
    },
    accountIndex: 0, answerMode: 'short', allowedDomains: [], focusGuard: false, focusExceptions: [],
    highlightAnswers: true, discreetMode: false, autoClick: false, autoClickMinMs: 800, autoClickMaxMs: 2200
  } });
  assert.equal(ui.requests.some(request => request.type === 'SAVE_SETTINGS'), false);
});

test('Connection test uses unsaved account, answer mode and domains without saving', async () => {
  const ui = await uiFixture('options', { settings: { accountIndex: 0 } });
  ui.get('account-index').value = '9';
  ui.get('answer-mode').value = 'answer-only';
  ui.get('allowed-domains').value = 'Example.COM\n*.Example.edu\nexample.com';
  await ui.get('check').fire('click');
  const message = ui.requests.at(-1);
  assert.deepEqual(message, { type: 'CHECK_CONNECTION', settings: {
    enabled: true, fastMode: true, activeProvider: 'gemini-web', fallbackProvider: 'none', accountIndex: 9,
    providerConfigs: {
      'gemini-web': { accountIndex: 9, modelId: 'auto' },
      'claude-web': { modelId: 'auto' }
    },
    answerMode: 'answer-only', allowedDomains: ['example.com', '*.example.edu'], focusGuard: false, focusExceptions: [],
    highlightAnswers: true, discreetMode: false, autoClick: false, autoClickMinMs: 800, autoClickMaxMs: 2200
  } });
  assert.equal(ui.requests.some(request => request.type === 'SAVE_SETTINGS'), false);
  assert.equal(ui.get('account-index').value, '9');
  assert.equal(ui.get('answer-mode').value, 'answer-only');
  assert.match(ui.get('status').textContent, /chưa được lưu/);
  assert.equal(ui.get('settings-fields').disabled, false);
});

test('Native form validation and account bounds prevent invalid requests', async () => {
  const invalidForm = await uiFixture('options', { valid: false });
  await invalidForm.get('settings-form').fire('submit');
  await invalidForm.get('check').fire('click');
  assert.equal(invalidForm.requests.length, 1);
  assert.equal(invalidForm.get('status').dataset.kind, 'error');
  for (const value of ['', '-1', '10', '1.5']) {
    const ui = await uiFixture('options');
    ui.get('account-index').value = value;
    await ui.get('check').fire('click');
    assert.equal(ui.requests.length, 1, 'Rejected account: ' + value);
    assert.equal(ui.get('settings-fields').disabled, false);
  }
});

test('Malformed allowlist reports its line and prevents background requests', async () => {
  const ui = await uiFixture('options');
  ui.get('allowed-domains').value = 'example.com\nhttps://example.edu/questions';
  await ui.get('settings-form').fire('submit');
  assert.equal(ui.requests.length, 1);
  assert.equal(ui.get('allowed-domains').getAttribute('aria-invalid'), 'true');
  assert.match(ui.get('domains-error').textContent, /Dòng 2/);
  assert.equal(ui.get('domains-error').hidden, false);
  assert.equal(ui.focused(), 'allowed-domains');
  assert.equal(ui.get('status').dataset.kind, 'error');
});

test('Malformed focus exception reports its line and prevents background requests', async () => {
  const ui = await uiFixture('options');
  ui.get('focus-exceptions').value = '*.example.com\nhttps://example.edu/questions';
  await ui.get('settings-form').fire('submit');
  assert.equal(ui.requests.length, 1);
  assert.equal(ui.get('focus-exceptions').getAttribute('aria-invalid'), 'true');
  assert.match(ui.get('focus-exceptions-error').textContent, /Dòng 2/);
  assert.equal(ui.focused(), 'focus-exceptions');
});

test('Failed connection and save preserve user input and show actionable errors', async () => {
  const ui = await uiFixture('options', { respond(message) {
    if (message.type !== 'GET_SETTINGS') return { ok: false, error: 'Lỗi kết nối mô phỏng; hãy thử lại.' };
  } });
  ui.get('account-index').value = '3';
  ui.get('answer-mode').value = 'answer-only';
  ui.get('allowed-domains').value = '*.example.edu';
  await ui.get('check').fire('click');
  assert.equal(ui.get('status').dataset.kind, 'error');
  assert.match(ui.get('status').textContent, /hãy thử lại/);
  assert.equal(ui.get('account-index').value, '3');
  assert.equal(ui.get('answer-mode').value, 'answer-only');
  assert.equal(ui.get('allowed-domains').value, '*.example.edu');
  assert.equal(ui.get('settings-fields').disabled, false);
  await ui.get('settings-form').fire('submit');
  assert.equal(ui.get('account-index').value, '3');
  assert.equal(ui.get('answer-mode').value, 'answer-only');
  assert.equal(ui.get('allowed-domains').value, '*.example.edu');
  assert.equal(ui.get('settings-fields').disabled, false);
});

test('Popup displays and quickly selects the saved provider and model', async () => {
  const ui = await uiFixture('popup', { settings: { accountIndex: 4 } });
  assert.match(ui.html, /Giữ ổn định tiêu điểm \(Mọi trang web\)/);
  assert.match(ui.get('account-state').textContent, /Gemini.*4/);
  assert.ok(ui.html.includes('id="quick-provider"'));
  assert.ok(ui.html.includes('id="quick-model"'));
  assert.match(ui.get('provider-capability').textContent, /kiểm tra ngầm gửi câu hỏi thử thật/i);
  assert.match(ui.html, /ảnh vùng đã chọn/i);
  assert.match(ui.html, /bản 3\.4\.0/);
  assert.doesNotMatch(ui.html + ui.source, /api[-_]?key|hasApiKey|gemini-api|khóa API/i);
  assert.equal(ui.get('quick-provider').value, 'gemini-web');
  assert.equal(ui.get('quick-model').options[0].value, 'auto');
  ui.get('quick-provider').value = 'claude-web';
  await ui.get('quick-provider').fire('change');
  assert.deepEqual(ui.requests.at(-2), { type: 'SAVE_SETTINGS', settings: { activeProvider: 'claude-web', fallbackProvider: 'none' } });
  assert.deepEqual(ui.requests.at(-1), { type: 'LIST_MODELS', provider: 'claude-web', config: { modelId: 'auto' } });
  assert.match(ui.get('provider-capability').textContent, /chưa kiểm chứng với tài khoản thật/i);
  assert.match(ui.get('quick-model').options[0].textContent, /Tự động/);
  const modelUi = await uiFixture('popup', { respond(message) {
    if (message.type === 'LIST_MODELS') return { ok: true, models: [
      { id: 'auto', label: 'Auto', available: true },
      { id: 'gemini-pro', label: 'Gemini Pro', available: false }
    ] };
  } });
  await modelUi.get('quick-model').fire('focus');
  assert.deepEqual(modelUi.get('quick-model').options.map(({ value, textContent, disabled }) => [value, textContent, disabled]), [
    ['auto', 'Auto', false], ['gemini-pro', 'Gemini Pro', true]
  ]);
  modelUi.get('quick-model').value = 'gemini-pro';
  await modelUi.get('quick-model').fire('change');
  assert.deepEqual(modelUi.requests.at(-1), { type: 'SAVE_SETTINGS', settings: {
    providerConfigs: { 'gemini-web': { accountIndex: 0, modelId: 'gemini-pro' } }
  } });
  await ui.get('check-connection').fire('click');
  assert.deepEqual(ui.requests.at(-1), { type: 'CHECK_CONNECTION' });
  assert.equal(ui.get('connection-state').dataset.kind, 'success');
});

test('Popup and Options advertise all four requested shortcuts', async () => {
  for (const page of ['popup', 'options']) {
    const ui = await uiFixture(page);
    assert.deepEqual([...ui.html.matchAll(/<kbd\b[^>]*>([^<]+)<\/kbd>/g)].map(match => match[1]), ['Alt + H', 'Alt + A', 'Alt + S', 'Alt + Q']);
    assert.doesNotMatch(ui.html + ui.source, /Ctrl\s*\+\s*Enter/i);
  }
});

test('Popup explicitly reloads the current provider model list',async()=>{
  const ui=await uiFixture('popup',{settings:{activeProvider:'claude-web'},respond(message){
    if(message.type==='LIST_MODELS') return {ok:true,models:[{id:'auto',label:'Tự động',available:true},{id:'claude-known',label:'Known Claude',available:true}]};
  }});
  assert.deepEqual(ui.get('quick-provider').options.map(option=>option.value),['gemini-web','claude-web']);
  await ui.get('reload-models').fire('click');
  assert.deepEqual(ui.requests.at(-1),{type:'LIST_MODELS',provider:'claude-web',config:{modelId:'auto'}});
  assert.equal(ui.get('quick-model').options[1].textContent,'Known Claude');
  assert.equal(ui.get('quick-controls').disabled,false);
});

test('Popup opens the compact screenshot panel without starting a question', async () => {
  const ui = await uiFixture('popup');
  assert.match(ui.html, /id="open-panel"[^>]*>Mở bảng nhỏ<\/button>/);
  assert.equal(ui.get('open-panel').disabled, false);
  await ui.get('open-panel').fire('click');
  assert.deepEqual(ui.requests, [{ type: 'GET_SETTINGS' }, { type: 'OPEN_PANEL' }]);
  assert.equal(ui.window.closed, true);

  const disabled = await uiFixture('popup', { settings: { enabled: false } });
  assert.equal(disabled.get('open-panel').disabled, true);
  await disabled.get('open-panel').fire('click');
  assert.equal(disabled.requests.length, 1);
  assert.equal(disabled.window.closed, undefined);
});

test('Popup restores failed setting changes and opens Options in its iframe', async () => {
  const ui = await uiFixture('popup', { respond(message) {
    if (message.type === 'SAVE_SETTINGS') return { ok: false, error: 'Không lưu được thiết lập.' };
  } });
  ui.get('enabled').checked = false;
  await ui.get('enabled').fire('change');
  assert.equal(ui.get('enabled').checked, true);
  assert.equal(ui.get('quick-controls').disabled, false);
  assert.equal(ui.get('status').dataset.kind, 'error');
  ui.get('focus-guard').checked = !DEFAULT_SETTINGS.focusGuard;
  await ui.get('focus-guard').fire('change');
  assert.equal(ui.get('focus-guard').checked, DEFAULT_SETTINGS.focusGuard);
  ui.get('opacity').value = '25';
  await ui.get('opacity').fire('input');
  assert.equal(ui.get('opacity-value').value, '25%');
  await ui.get('opacity').fire('change');
  assert.equal(ui.get('opacity').value, String(DEFAULT_SETTINGS.opacity));
  assert.equal(ui.get('opacity-value').value, DEFAULT_SETTINGS.opacity + '%');
  const before = ui.requests.length;
  await ui.get('open-options').fire('click');
  assert.equal(ui.get('popup-view').hidden, true);
  assert.equal(ui.get('options-view').hidden, false);
  assert.equal(ui.get('options-frame').src, 'options.html?embedded=1');
  assert.equal(ui.document.body.dataset.view, 'options');
  assert.equal(ui.requests.length, before);
  assert.equal(ui.focused(), 'close-options');
  await ui.get('close-options').fire('click');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ui.get('popup-view').hidden, false);
  assert.equal(ui.get('options-view').hidden, true);
  assert.equal(ui.document.body.dataset.view, undefined);
  assert.equal(ui.requests.at(-1).type, 'GET_SETTINGS');
  assert.match(ui.get('connection-state').textContent, /Chưa kiểm tra/);
  assert.doesNotMatch(ui.source, /tabs\.(?:create|update)|windows\.create|openOptionsPage|window\.open/);
});

test('Failed initial settings load disables actions and preserves the error', async () => {
  for (const page of ['popup', 'options']) {
    const ui = await uiFixture(page, { respond() { return undefined; } });
    assert.equal(ui.get('status').hidden, true);
    const failed = await uiFixture(page, { respond() { return { ok: false, error: 'Chưa đọc được cài đặt.' }; } });
    assert.equal(failed.get(page === 'popup' ? 'quick-controls' : 'settings-fields').disabled, true);
    assert.equal(failed.get('status').dataset.kind, 'error');
    assert.equal(failed.get('status').hidden, false);
  }
});

test('Popup saves highlight, discreet and auto-click toggles and opens History drawer', async () => {
  const ui = await uiFixture('popup', {
    respond(message) {
      if (message.type === 'GET_HISTORY') {
        return { ok: true, total: 1, items: [{ questionLabel: 'Câu 1', host: 'wayground.com', question: '2 + 2?', answer: 'B. 4' }] };
      }
      if (message.type === 'EXPORT_HISTORY') {
        return { ok: true, format: message.format, filename: 'quiz-lens-history.md', mimeType: 'text/markdown', content: '# Export' };
      }
      if (message.type === 'CLEAR_HISTORY') return { ok: true, items: [], total: 0 };
    }
  });
  assert.equal(ui.get('fast-mode').checked, true);
  ui.get('fast-mode').checked = false;
  await ui.get('fast-mode').fire('change');
  assert.deepEqual(ui.requests.at(-1), { type: 'SAVE_SETTINGS', settings: { fastMode: false } });
  ui.get('discreet-mode').checked = true;
  await ui.get('discreet-mode').fire('change');
  assert.deepEqual(ui.requests.at(-1), { type: 'SAVE_SETTINGS', settings: { discreetMode: true } });
  ui.get('auto-click').checked = true;
  await ui.get('auto-click').fire('change');
  assert.deepEqual(ui.requests.at(-1), { type: 'SAVE_SETTINGS', settings: { autoClick: true } });
  await ui.get('open-history').fire('click');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ui.get('history-view').hidden, false);
  assert.equal(ui.get('popup-view').hidden, true);
  assert.match(ui.get('history-status').textContent, /1 \/ 1/);
  await ui.get('history-export-md').fire('click');
  assert.equal(ui.requests.at(-1).type, 'EXPORT_HISTORY');
  await ui.get('history-clear').fire('click');
  assert.ok(ui.requests.some(req => req.type === 'CLEAR_HISTORY'));
  await ui.get('close-history').fire('click');
  assert.equal(ui.get('history-view').hidden, true);
  assert.equal(ui.get('popup-view').hidden, false);
});

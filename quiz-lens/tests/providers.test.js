import test from 'node:test';
import assert from 'node:assert/strict';
import { getProvider, listProviderModels } from '../providers/index.js';

const response = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  async json() { return body; },
  async text() { return JSON.stringify(body); }
});
const textResponse = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, async text() { return body; } });

const settings = { provider: 'gemini-web', accountIndex: 2, answerMode: 'short' };

test('registry exposes only the two active provider ids and rejects unknown ids', () => {
  for (const id of ['gemini-web', 'claude-web']) {
    assert.equal(typeof getProvider(id).checkSession, 'function');
    assert.equal(typeof getProvider(id).listModels, 'function');
    assert.equal(typeof getProvider(id).ask, 'function');
  }
  assert.throws(() => getProvider('unknown'), /provider/i);
});

test('Gemini facade maps check and ask to the existing Gemini Web exports', async () => {
  const signal = new AbortController().signal;
  const calls = [];
  const rawCheck = { provider: 'gemini-web', message: 'Đã kiểm tra phiên Gemini Web.', model: 'unverified', accessToken: 'synthetic-secret' };
  const rawAnswer = { result: { answer: 'B' }, provider: 'other-provider', model: null };
  const deps = {
    checkGeminiConnection: async (input, passedDeps) => { calls.push(['check', input, passedDeps]); return rawCheck; },
    solveWithGemini: async (input, passedDeps) => { calls.push(['ask', input, passedDeps]); return rawAnswer; }
  };
  const provider = getProvider('gemini-web');
  const checked = await provider.checkSession({ ...settings, signal }, deps);
  assert.deepEqual(checked, { ok: true, message: 'Đã kiểm tra phiên Gemini Web.' });
  assert.equal(JSON.stringify(checked).includes('synthetic-secret'), false);
  const asked = await provider.ask({ prompt: 'Solve this', imageBase64: 'YWJj', model: 'gemini-2.5-pro', config: settings, signal }, deps);
  assert.deepEqual(asked, { ...rawAnswer, provider: 'gemini-web' });
  assert.deepEqual(calls.map(([name]) => name), ['check', 'ask']);
  assert.deepEqual(calls[0][1], { settings, signal });
  assert.deepEqual(calls[1][1], {
    question: 'Solve this', imageDataUrl: 'data:image/jpeg;base64,YWJj',
    settings: { ...settings, modelId: 'gemini-2.5-pro' }, signal
  });
  assert.equal(calls[0][2], deps);
  assert.equal(calls[1][2], deps);
});

test('Gemini accepts a JPEG data URL without wrapping it twice', async () => {
  let passed;
  await getProvider('gemini-web').ask({
    prompt: 'Solve this', imageBase64: 'data:image/jpeg;base64,YWJj', config: settings
  }, { solveWithGemini: async input => { passed = input; return {}; } });
  assert.equal(passed.imageDataUrl, 'data:image/jpeg;base64,YWJj');
});

test('Gemini model list uses the core catalog and returns no synthetic models on fetch failure', async () => {
  const provider = getProvider('gemini-web');
  const models = [{ id: 'gemini-flash', label: 'Gemini Flash', description: 'Fast', available: true }];
  const calls = [];
  assert.deepEqual(await listProviderModels('gemini-web', settings, {
    listGeminiModels: async (input, passedDeps) => {
      calls.push([input, passedDeps]);
      return models;
    }
  }), models);
  assert.deepEqual(calls[0][0], { settings, signal: undefined });
  assert.equal(calls[0][1].listGeminiModels instanceof Function, true);
  await assert.rejects(provider.listModels(settings, {
    listGeminiModels: async () => { throw new Error('synthetic network failure'); }
  }), /synthetic network failure/);
});

test('Gemini session failure returns a false status and safe message', async () => {
  const checked = await getProvider('gemini-web').checkSession(settings, {
    checkGeminiConnection: async () => { throw new Error('synthetic-secret'); }
  });
  assert.deepEqual(checked, { ok: false, message: 'Không thể xác nhận phiên Gemini Web. Kiểm tra kết nối rồi thử lại.' });
  assert.equal(JSON.stringify(checked).includes('synthetic-secret'), false);
});

test('Claude checks the organizations endpoint with browser credentials and returns no auth token', async () => {
  const provider = getProvider('claude-web');
  let request;
  const result = await provider.checkSession({}, { fetchImpl: async (url, options) => {
    request = { url, options };
    return response([{ uuid: 'org-synthetic', name: 'Personal' }]);
  } });
  assert.equal(request.url, 'https://claude.ai/api/organizations');
  assert.equal(request.options.method, 'GET');
  assert.equal(request.options.credentials, 'include');
  assert.equal(request.options.redirect, 'manual');
  assert.equal(result.ok, true);
  assert.doesNotMatch(result.message, /org-synthetic/);
  assert.equal(JSON.stringify(result).includes('accessToken'), false);
});

test('Claude rejects unknown organization shapes and reports auth HTTP status safely', async () => {
  const provider = getProvider('claude-web');
  const checked = await provider.checkSession({}, { fetchImpl: async () => response({ user: { uuid: 'not-org-shape' } }) });
  assert.equal(checked.ok, false);
  assert.match(checked.message, /organizations.*organization_id/i);
  const forbidden = await provider.checkSession({}, { fetchImpl: async () => response({ private: 'detail' }, 403) });
  assert.equal(forbidden.ok, false);
  assert.match(forbidden.message, /Claude session: HTTP 403.*tải lại claude\.ai/i);
  assert.doesNotMatch(forbidden.message, /detail/);
});

test('Claude lists models from organization data and includes the auto model option', async () => {
  const models = await getProvider('claude-web').listModels({}, { fetchImpl: async () => response([{ uuid: 'org-synthetic', models: [
    { id: 'claude-sonnet-current', display_name: 'Claude Sonnet Current' },
    { slug: 'claude-haiku-current', name: 'Claude Haiku Current' }
  ] }]) });
  assert.deepEqual(models.map(model => [model.id, model.label]), [
    ['auto', 'Tự động (model mặc định Claude)'],
    ['claude-sonnet-current', 'Claude Sonnet Current'],
    ['claude-haiku-current', 'Claude Haiku Current']
  ]);
});

test('Claude creates a private conversation, parses completion SSE and reuses cached identifiers', async () => {
  const calls = [];
  const stored = {};
  const deps = {
    storage: { async get(key) { return { [key]: stored[key] }; }, async set(values) { Object.assign(stored, values); } },
    async fetchImpl(url, options) {
      calls.push({ url: String(url), options });
      if (String(url).endsWith('/api/organizations')) return response([{ uuid: 'org-synthetic', models: [{ id: 'claude-sonnet-current', display_name: 'Claude Sonnet Current' }] }]);
      if (String(url).endsWith('/chat_conversations')) return response({ uuid: 'conversation-synthetic' }, 201);
      if (String(url).endsWith('/completion')) return textResponse('event: completion\ndata: {"completion":"OK"}\n\nevent: completion\ndata: {"completion":"!"}\n\n');
      throw new Error('Unexpected URL');
    }
  };
  const provider = getProvider('claude-web');
  const answer = await provider.ask({ prompt: 'test', model: 'claude-sonnet-current', config: {} }, deps);
  assert.equal(answer.answer, 'OK!');
  assert.equal(answer.modelId, 'claude-sonnet-current');
  assert.equal(answer.modelLabel, 'Claude Sonnet Current');
  const create = calls.find(call => call.url.endsWith('/chat_conversations'));
  assert.equal(create.options.credentials, 'include');
  assert.equal(JSON.parse(create.options.body).include_in_recent_chats, false);
  const completion = calls.find(call => call.url.endsWith('/completion'));
  assert.equal(completion.options.credentials, 'include');
  assert.equal(completion.options.headers.Accept, 'text/event-stream');
  assert.equal(JSON.parse(completion.options.body).model, 'claude-sonnet-current');
  assert.equal(JSON.stringify(stored).includes('Cookie'), false);
  await provider.ask({ prompt: 'again', model: 'claude-sonnet-current', config: {} }, deps);
  assert.equal(calls.filter(call => call.url.endsWith('/api/organizations')).length, 1);
  assert.equal(calls.filter(call => call.url.endsWith('/chat_conversations')).length, 1);
});

test('Claude rejects malformed image data and surfaces completion 403', async () => {
  const provider = getProvider('claude-web');
  await assert.rejects(provider.ask({ prompt: 'question', imageBase64: 'YWJj', config: {} }), error=>error.code==='request');
  const storage = { async get(key) { return { [key]: { organizationId: 'org-synthetic', conversationId: 'conversation-synthetic', modelId: 'auto', createdAt: Date.now() } }; } };
  await assert.rejects(provider.ask({ prompt: 'question', config: {} }, {
    storage,
    fetchImpl: async url => String(url).endsWith('/completion') ? textResponse('{}', 403) :
      String(url).endsWith('/api/organizations') ? response([{ uuid: 'org-synthetic' }]) : response({ uuid: 'conversation-synthetic' }, 201)
  }), /Claude completion: HTTP 403.*xác minh trình duyệt/i);
});

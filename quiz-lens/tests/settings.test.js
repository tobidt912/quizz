import test from 'node:test';
import assert from 'node:assert/strict';
import * as settings from '../settings.js';

function chromeFixture(initial = {}) {
  const data = structuredClone(initial);
  const reads = [];
  return { data, reads, storage: { local: {
    async get(keys) { reads.push(keys); return Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(k => [k, data[k]])); },
    async set(value) { Object.assign(data, value); }
  } } };
}

test('legacy providers migrate to Web without reading or returning any saved key', async () => {
  for (const [provider, activeProvider] of [['retired-provider','gemini-web'],['gemini-web','gemini-web'],['claude-web','claude-web']]) {
    const api=chromeFixture({quizLensSettings:{provider,accountIndex:2,model:'old-model'},quizLensApiKey:'synthetic-private-value'});
    const result=await settings.readSettings(api);
    assert.equal(result.settings.activeProvider,activeProvider);
    assert.equal(result.settings.provider,activeProvider);
    assert.equal(result.settings.fallbackProvider,'none');
    assert.equal(result.settings.accountIndex,2);
    assert.equal(result.settings.providerConfigs['gemini-web'].accountIndex,2);
    assert.equal(result.settings.enabled,true);
    assert.equal(Object.hasOwn(result.settings,'model'),false);
    assert.equal(Object.hasOwn(result,'hasApiKey'),false);
    assert.ok(!JSON.stringify(result).includes('synthetic-private-value'));
    assert.deepEqual(api.reads,['quizLensSettings']);
  }
});

test('provider settings default to Gemini Web with independent per-provider model selections', () => {
  const normalized = settings.normalizeSettings();
  assert.equal(normalized.activeProvider, 'gemini-web');
  assert.equal(normalized.fallbackProvider, 'none');
  assert.deepEqual(normalized.providerConfigs, {
    'gemini-web': { accountIndex: 0, modelId: 'auto' },
    'claude-web': { modelId: 'auto' }
  });
});

test('focus exceptions migrate missing values to an empty list and normalize domains', async () => {
  assert.deepEqual(settings.normalizeSettings().focusExceptions, []);
  const migrated = await settings.readSettings(chromeFixture({ quizLensSettings: { focusGuard: true } }));
  assert.deepEqual(migrated.settings.focusExceptions, []);
  assert.deepEqual(settings.normalizeSettings({ focusExceptions: ['Example.COM', '*.Example.edu', 'example.com'] }).focusExceptions, ['example.com', '*.example.edu']);
});

test('focus exceptions reject invalid or oversized domain lists', () => {
  for (const value of ['example.com', ['https://example.com/page'], ['valid.example', ...Array(100).fill('another.example')]]) {
    assert.throws(() => settings.normalizeSettings({ focusExceptions: value }));
  }
});

test('legacy provider, account and model fields migrate into the provider configuration', () => {
  const normalized = settings.normalizeSettings({ provider: 'claude-web', accountIndex: 3, modelId: 'claude-sonnet' });
  assert.equal(normalized.activeProvider, 'claude-web');
  assert.equal(normalized.accountIndex, 3);
  assert.deepEqual(normalized.providerConfigs['gemini-web'], { accountIndex: 3, modelId: 'auto' });
  assert.deepEqual(normalized.providerConfigs['claude-web'], { modelId: 'claude-sonnet' });
});

test('fallback must be none or a different supported provider', async () => {
  const api = chromeFixture();
  const saved = await settings.saveSettings({ settings: { activeProvider: 'gemini-web', fallbackProvider: 'claude-web' } }, api);
  assert.equal(saved.settings.activeProvider, 'gemini-web');
  assert.equal(saved.settings.fallbackProvider, 'claude-web');
  await assert.rejects(settings.saveSettings({ settings: { activeProvider: 'claude-web', fallbackProvider: 'claude-web' } }, api));
  await assert.rejects(settings.saveSettings({ settings: { fallbackProvider: 'retired-provider' } }, api));
});

test('provider model selections survive partial saves and Gemini account selection stays in its config', async () => {
  const api = chromeFixture();
  const saved = await settings.saveSettings({ settings: {
    activeProvider: 'claude-web',
    providerConfigs: {
      'gemini-web': { accountIndex: 4, modelId: 'auto' },
      'claude-web': { modelId: 'claude-sonnet' }
    }
  } }, api);
  assert.equal(saved.settings.accountIndex, 4);
  assert.equal(saved.settings.providerConfigs['gemini-web'].accountIndex, 4);
  assert.equal(saved.settings.providerConfigs['claude-web'].modelId, 'claude-sonnet');
  const partial = await settings.saveSettings({ settings: { opacity: 70 } }, api);
  assert.equal(partial.settings.providerConfigs['gemini-web'].modelId, 'auto');
  assert.equal(partial.settings.providerConfigs['claude-web'].modelId, 'claude-sonnet');
});

test('removed stored providers migrate without losing valid user preferences or retained models', async () => {
  const api=chromeFixture({quizLensSettings:{
    enabled:false,activeProvider:'retired-provider',provider:'retired-provider',fallbackProvider:'retired-fallback',
    modelId:'retired-model',opacity:43,focusGuard:true,focusExceptions:['except.example'],allowedDomains:['*.example.edu'],
    answerMode:'answer-only',panelPosition:{x:35,y:120},providerConfigs:{
      'gemini-web':{accountIndex:6,modelId:'known-gemini'},
      'claude-web':{modelId:'known-claude'},
      'retired-provider':{modelId:'retired'}
    }
  }});
  const actual=(await settings.readSettings(api)).settings;
  assert.equal(actual.activeProvider,'gemini-web');
  assert.equal(actual.provider,'gemini-web');
  assert.equal(actual.fallbackProvider,'none');
  assert.equal(actual.enabled,false);
  assert.equal(actual.opacity,43);
  assert.equal(actual.focusGuard,true);
  assert.deepEqual(actual.focusExceptions,['except.example']);
  assert.deepEqual(actual.allowedDomains,['*.example.edu']);
  assert.deepEqual(actual.panelPosition,{x:35,y:120});
  assert.equal(actual.answerMode,'answer-only');
  assert.deepEqual(actual.providerConfigs,{
    'gemini-web':{accountIndex:6,modelId:'known-gemini'},'claude-web':{modelId:'known-claude'}
  });
  const saved=await settings.saveSettings({settings:{opacity:44}},api);
  assert.deepEqual(Object.keys(api.data.quizLensSettings.providerConfigs).sort(),['claude-web','gemini-web']);
  assert.equal(saved.settings.accountIndex,6);
});

test('retiring a primary provider clears even a still-supported fallback before the user chooses again',async()=>{
  const api=chromeFixture({quizLensSettings:{activeProvider:'retired-provider',fallbackProvider:'claude-web',opacity:74}});
  const actual=(await settings.readSettings(api)).settings;
  assert.equal(actual.activeProvider,'gemini-web');
  assert.equal(actual.fallbackProvider,'none');
  assert.equal(actual.opacity,74);
});

test('partial Web settings save preserves account and clamps opacity without using key storage',async()=>{
  const api=chromeFixture({quizLensApiKey:'synthetic-old-value'});
  await settings.saveSettings({settings:{accountIndex:3}},api);
  const saved=await settings.saveSettings({settings:{opacity:2}},api);
  assert.equal(saved.settings.accountIndex,3);
  assert.equal(saved.settings.opacity,20);
  assert.equal(saved.settings.provider,'gemini-web');
  assert.equal(api.data.quizLensApiKey,'synthetic-old-value');
  assert.ok(api.reads.every(key=>key==='quizLensSettings'));
});

test('obsolete key-write messages are rejected without touching stored data',async()=>{
  const api=chromeFixture();
  await assert.rejects(settings.saveSettings({settings:{},apiKey:'synthetic-key'},api));
  assert.deepEqual(api.data,{});
});

test('domain policy uses exact hosts and explicit subdomain wildcards',()=>{
  assert.equal(settings.isAllowedUrl('https://quiz.example.com/q',{allowedDomains:['*.example.com']}),true);
  assert.equal(settings.isAllowedUrl('https://example.com/q',{allowedDomains:['*.example.com']}),false);
  assert.equal(settings.isAllowedUrl('https://example.com.evil.test',{allowedDomains:['example.com']}),false);
  assert.equal(settings.isAllowedUrl('chrome://settings',{allowedDomains:[]}),false);
  assert.equal(settings.isAllowedUrl('file:///demo.html',{allowedDomains:[]}),true);
});

test('invalid domains, provider and account rejected without saving',async()=>{
  const api=chromeFixture();
  for(const value of [{allowedDomains:['https://example.com/q']},{provider:'other'},{accountIndex:1.5}])await assert.rejects(settings.saveSettings({settings:value},api));
  assert.deepEqual(api.data,{});
});

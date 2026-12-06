import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {readPageQuestion} from '../question-reader.js';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('focus guard starts early in every frame in MAIN world', async () => {
  const manifest = JSON.parse(await read('manifest.json'));
  const guard = manifest.content_scripts.find((script) => script.js.includes('focus-guard.js'));
  assert.ok(guard, 'focus guard content script is registered');
  assert.deepEqual(guard.matches, ['<all_urls>']);
  assert.equal(guard.all_frames, true);
  assert.equal(guard.world, 'MAIN');
  assert.equal(guard.run_at, 'document_start');
  const content = manifest.content_scripts.find((script) => script.js.includes('content.js'));
  assert.deepEqual(content.matches, ['<all_urls>']);
  assert.equal(content.all_frames, true);
  const modelSync=manifest.content_scripts.find(script=>script.js.includes('gemini-model-sync.js'));
  assert.deepEqual(modelSync.matches,['https://gemini.google.com/*']);
  assert.equal(modelSync.all_frames,undefined);
  assert.equal(manifest.permissions.includes('webRequest'),true);
});

test('page integration has no web-accessible resources, reader API or marked host', async () => {
  const [manifest, content, reader] = await Promise.all([
    read('manifest.json').then(JSON.parse), read('content.js'), read('question-reader.js')
  ]);
  assert.equal(Object.hasOwn(manifest, 'web_accessible_resources'), false);
  assert.equal(content.includes('quiz-lens.reader.v21'), false);
  assert.equal(content.includes('readQuestion'), false);
  assert.equal(content.includes('createElement("quiz-lens-panel")'), false);
  assert.equal(content.includes('data-version'), false);
  assert.equal(content.includes('quiz-lens-focus-config'), false);
  const context = vm.createContext({Symbol});
  vm.runInContext('('+readPageQuestion.toString()+')', context);
  assert.equal(Object.hasOwn(context, Symbol.for('quiz-lens.reader.v21')), false);
});

test('capture code uses no tab/window creation or popup API', async () => {
  const [manifest, capture] = await Promise.all([read('manifest.json').then(JSON.parse), read('capture-question.js')]);
  assert.equal(manifest.permissions.includes('tabs'), false);
  assert.doesNotMatch(capture, /(?:chrome|browser)\.(?:tabs|windows)\.create\s*\(/);
  assert.doesNotMatch(capture, /window\.open\s*\(/);
});

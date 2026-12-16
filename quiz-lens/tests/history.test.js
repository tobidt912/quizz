import test from "node:test";
import assert from "node:assert/strict";
import { recordHistoryEntry, readHistory, clearHistory, formatHistoryExport, HISTORY_KEY } from "../history.js";

function sessionChromeFixture() {
  const store = {};
  let localTouched = false;
  return {
    store,
    wasLocalTouched: () => localTouched,
    storage: {
      local: {
        async get() { localTouched = true; return {}; },
        async set() { localTouched = true; }
      },
      session: {
        async get(key) { return { [key]: structuredClone(store[key]) }; },
        async set(obj) { Object.assign(store, structuredClone(obj)); }
      }
    }
  };
}

test("history records, deduplicates, searches, exports Markdown/JSON, and clears using session storage only", async () => {
  const chromeApi = sessionChromeFixture();
  await recordHistoryEntry({
    url: "https://wayground.com/join",
    platform: "wayground",
    questionNumber: "1",
    questionLabel: "Câu 1",
    question: "2 + 2 bằng mấy?",
    answer: "B. 4",
    explanation: "Cộng cơ bản.",
    providerLabel: "Gemini Web",
    modelLabel: "Flash"
  }, chromeApi);
  // Duplicate exact entry does not create a duplicate row
  await recordHistoryEntry({
    url: "https://wayground.com/join",
    platform: "wayground",
    questionNumber: "1",
    questionLabel: "Câu 1",
    question: "2 + 2 bằng mấy?",
    answer: "B. 4",
    explanation: "Cộng cơ bản.",
    providerLabel: "Gemini Web",
    modelLabel: "Flash"
  }, chromeApi);
  await recordHistoryEntry({
    url: "https://courses.ut.edu.vn/mod/quiz/attempt.php",
    platform: "moodle",
    questionNumber: "5",
    questionLabel: "Câu 5",
    question: "Cổng HTTPS mặc định?",
    answer: "443",
    explanation: "TLS over TCP 443.",
    providerLabel: "Claude Web",
    modelLabel: "Sonnet"
  }, chromeApi);

  assert.equal(chromeApi.wasLocalTouched(), false);
  const all = await readHistory(chromeApi);
  assert.equal(all.total, 2);
  assert.equal(all.items[0].answer, "443");

  const filtered = await readHistory(chromeApi, { query: "https" });
  assert.equal(filtered.total, 2);
  assert.equal(filtered.items.length, 1);
  assert.equal(filtered.items[0].host, "courses.ut.edu.vn");

  const md = formatHistoryExport(all.items, "markdown");
  assert.equal(md.filename, "quiz-lens-history.md");
  assert.match(md.content, /# Quiz Lens/);
  assert.match(md.content, /443/);
  assert.match(md.content, /B\. 4/);

  const json = formatHistoryExport(all.items, "json");
  assert.equal(json.filename, "quiz-lens-history.json");
  const parsed = JSON.parse(json.content);
  assert.equal(parsed.count, 2);

  await clearHistory(chromeApi);
  assert.equal((await readHistory(chromeApi)).total, 0);
  assert.deepEqual(chromeApi.store[HISTORY_KEY], []);
});

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

async function loadIosModule(overrides = {}) {
  const source = await readFile(new URL("./quiz-lens-ios.user.js", import.meta.url), "utf8");
  const exports = {};
  const context = vm.createContext({
    window: { self: null, top: null },
    location: { protocol: "https:" },
    globalThis: null,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    ...overrides
  });
  context.window.self = context.window;
  context.window.top = context.window;
  context.globalThis = context;
  context.__quizLensIosExports = exports;
  new vm.Script(source, { filename: "quiz-lens-ios.user.js" }).runInContext(context);
  return exports;
}

test("iOS Userscript parses labeled QUESTION, bullets, Vietnamese labels and multi-question blocks", async () => {
  const mod = await loadIosModule();
  for (const text of [
    "QUESTION: Câu 1\nANSWER: C\nEXPLANATION: Vì 2 + 2 = 4.",
    "Dưới đây là đáp án:\n\n* **QUESTION:** 1\n* **ANSWER:** C\n* **EXPLANATION:** Vì 2 + 2 = 4.",
    "**Câu 1:**\n**Đáp án đúng:** C\n**Giải thích:** Vì 2 + 2 = 4.",
    "QUESTION: 1, ANSWER: C, EXPLANATION: Vì 2 + 2 = 4."
  ]) {
    const res = mod.parseAnswer(text, "short");
    assert.equal(res.questionNumber, "1", text);
    assert.equal(res.answer, "C", text);
    assert.equal(res.explanation, "Vì 2 + 2 = 4.", text);
  }

  const answerOnly = mod.parseAnswer("QUESTION: Câu 2\nANSWER: B", "answer-only");
  assert.equal(answerOnly.questionNumber, "2");
  assert.equal(answerOnly.answer, "B");
  assert.equal(answerOnly.explanation, "");

  const multi = mod.parseAnswer("**Câu 1:**\nĐáp án: C\nGiải thích: Một.\n\n**Câu 2:**\nĐáp án: NONE\nGiải thích: Thiếu ảnh.");
  assert.equal(multi.answers.length, 2);
  assert.equal(multi.answer, "Câu 1: C\nCâu 2: Chưa đủ dữ kiện");
});

test("iOS Userscript rejects refusals without showing them as answers", async () => {
  const mod = await loadIosModule();
  for (const text of [
    "Tôi không thể giúp yêu cầu này.",
    "QUESTION: 1\nANSWER: Tôi không thể trả lời câu hỏi này.\nEXPLANATION: Không có."
  ]) {
    assert.throws(() => mod.parseAnswer(text, "short"), err => err.code === "refusal");
  }
});

test("iOS Userscript sends Gemini API key only in header via GM_xmlhttpRequest and never leaks key in URL or errors", async () => {
  const calls = [];
  const fakeKey = "AIzaSySyntheticTestKey123456789";
  const mod = await loadIosModule({
    GM_xmlhttpRequest(req) {
      calls.push(req);
      req.onload({
        status: 200,
        responseText: JSON.stringify({
          candidates: [{ content: { parts: [{ text: "QUESTION: Câu 5\nANSWER: D\nEXPLANATION: Đúng theo định luật." }] } }]
        })
      });
    }
  });
  const actual = await mod.askGeminiApi({
    question: "Câu 5: Chọn đáp án đúng",
    imageBase64: "AAAA",
    mimeType: "image/jpeg",
    modelId: "gemini-2.5-flash",
    answerMode: "short",
    apiKey: fakeKey
  });
  assert.equal(actual.result.questionNumber, "5");
  assert.equal(actual.result.answer, "D");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent");
  assert.equal(calls[0].url.includes(fakeKey), false);
  assert.equal(calls[0].headers["x-goog-api-key"], fakeKey);
  const body = JSON.parse(calls[0].data);
  assert.equal(body.contents[0].parts[1].inline_data.data, "AAAA");

  // Error handling never exposes API key
  const failing = await loadIosModule({
    GM_xmlhttpRequest(req) {
      req.onload({ status: 403, responseText: "forbidden " + fakeKey });
    }
  });
  await assert.rejects(
    failing.askGeminiApi({ question: "test", apiKey: fakeKey }),
    err => /HTTP 403/.test(err.message) && !err.message.includes(fakeKey)
  );
});

test("iOS Userscript falls back to fetch when GM_xmlhttpRequest is unavailable and handles safety blocks", async () => {
  const fakeKey = "AIzaSySyntheticFetchKey9876543";
  let fetched;
  const mod = await loadIosModule({
    async fetch(url, options) {
      fetched = { url, options };
      return {
        status: 200,
        async text() { return JSON.stringify({ promptFeedback: { blockReason: "SAFETY" } }); }
      };
    }
  });
  await assert.rejects(
    mod.askGeminiApi({ question: "test", apiKey: fakeKey }),
    err => err.code === "refusal" && /QL-ANSWER-REFUSED/.test(err.message)
  );
  assert.equal(fetched.options.headers["x-goog-api-key"], fakeKey);
  assert.equal(fetched.url.includes(fakeKey), false);
});

import test from "node:test";
import assert from "node:assert/strict";
import * as ai from "../ai.js";

test("real Gemini transport sends a short probe without nesting the quiz prompt and accepts plain OK", async () => {
  const frames = frame([["wrb.fr", null, JSON.stringify([null, null, null, null, [["fixture", ["OK"]]]])]]);
  const net = network([reply(bootstrap()), reply(statusBody()), reply(frames)]);
  const actual = await ai.checkProviderConnection({ settings: webSettings }, { ...net, sessionStorage: storage() });
  assert.equal(actual.response, "OK");
  assert.equal(actual.accountIndex, 2);
  const request = net.calls[2];
  const payload = JSON.parse(JSON.parse(new URLSearchParams(request.options.body).get("f.req"))[1]);
  assert.equal(payload[0][0], "Chỉ trả lời đúng 2 ký tự: OK");
});

test("observed models no longer available to the Gemini account fall back to automatic routing", async () => {
  const net = network([reply(bootstrap()), reply(statusBody()), reply(webAnswer())]);
  const actual = await solve({ settings: { ...webSettings, modelId: "auto", observedModelId: "no-longer-offered" } }, { ...net, sessionStorage: storage() });
  assert.equal(actual.result.answer, "B");
  assert.equal(net.calls[2].options.headers["x-goog-ext-525001261-jspb"], undefined);
});

const webSettings = { provider: "gemini-web", accountIndex: 2, answerMode: "short" };
const result = { answer: "B", explanation: "Vì 2 + 2 = 4.", confidence: "high", needsMoreContext: false };
const token = "synthetic-session-not-a-real-token";
const bootstrap = (value = token, pushId = "feeds/synthetic-upload-channel") => `<html><script>window.WIZ_global_data={"SNlM0e":${JSON.stringify(value)},"cfb2h":"boq_assistant-bard-web-server_20261120.00_p0","FdrFJe":"123456789","TuX5cc":"vi"${pushId === null ? "" : ',"qKIAYe":' + JSON.stringify(pushId)}};</script></html>`;
function frame(entries) {
  const body = "\n" + JSON.stringify(entries);
  return ")]}'\n" + body.length + body;
}
function statusBody(code = 1000, length = 18, models = null, tierFlags = [], capabilityFlags = []) {
  const payload = Array(length).fill(null);
  payload[14] = code;
  if (models !== null) payload[15] = models;
  payload[16] = tierFlags;
  payload[17] = capabilityFlags;
  return frame([["wrb.fr", "otAQ7b", JSON.stringify(payload), null, null, null, "generic"]]);
}
function webAnswer(value = result, modelLabel) {
  const payload = [null, ["c_fixture", "r_fixture"], null, null, [["rc_fixture", [JSON.stringify(value)]]]];
  if (modelLabel !== undefined) payload[42] = modelLabel;
  return frame([["wrb.fr", null, JSON.stringify(payload), null, null, null, "generic"], ["di", 1]]);
}
function reply(body, status = 200, url = "") {
  return { ok: status >= 200 && status < 300, status, url, text: async () => typeof body === "string" ? body : JSON.stringify(body) };
}
function storage(initial = {}) {
  const data = structuredClone(initial);
  return {
    data,
    async get(name) { return { [name]: structuredClone(data[name]) }; },
    async set(values) { Object.assign(data, structuredClone(values)); },
    async remove(name) { delete data[name]; }
  };
}
function network(sequence) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    assert.ok(sequence.length, "Unexpected network request");
    const next = sequence.shift();
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(url, options) : next;
  };
  return { calls, fetchImpl };
}
const solve = (input, deps) => ai.solveWithGemini({ question: "2 + 2 = ? A. 3 B. 4", settings: webSettings, ...input }, deps);
const check = (input, deps) => ai.checkGeminiConnection({ settings: webSettings, ...input }, deps);

test("Gemini generation accepts the numbered tagged answer format and applies answer-only",async()=>{
  const value="QUESTION: 15\nANSWER: C\nEXPLANATION: Giải thích thử.";
  const framed=frame([["wrb.fr",null,JSON.stringify([null,null,null,null,[["fixture",[value]]]])]]);
  const actual=await solve({settings:{...webSettings,answerMode:"answer-only"}},{...network([reply(bootstrap()),reply(statusBody()),reply(framed)]),sessionStorage:storage()});
  assert.equal(actual.result.questionNumber,"15");
  assert.equal(actual.result.answer,"C");
  assert.equal(actual.result.explanation,"");
});

test("Gemini accepts spaced and Markdown tagged answers without loosening structured validation",async()=>{
  for(const value of [
    "QUESTION: 1\n\n  ANSWER: C\n\n  EXPLANATION: Một.",
    "```text\n**QUESTION:** 1\n**ANSWER:** C\n**EXPLANATION:** Một.\n```"
  ]) {
    const response=frame([["wrb.fr",null,JSON.stringify([null,null,null,null,[["fixture",[value]]]])]]);
    const actual=await solve({},{...network([reply(bootstrap()),reply(statusBody()),reply(response)]),sessionStorage:storage()});
    assert.equal(actual.result.answer,"C");
    assert.equal(actual.result.questionNumber,"1");
  }
});

test("Gemini accepts concise untagged text and JSON with omitted optional metadata",async()=>{
  const plain=await solve({}, {...network([reply(bootstrap()),reply(statusBody()),reply(webAnswer(undefined,"B"))]),sessionStorage:storage()});
  assert.equal(plain.result.answer,"B");
  const minimal={answer:"Tính được x = 5.",needsMoreContext:false};
  const json=await solve({}, {...network([reply(bootstrap()),reply(statusBody()),reply(webAnswer(minimal))]),sessionStorage:storage()});
  assert.equal(json.result.answer,"Tính được x = 5.");
  assert.equal(json.result.explanation,"");
  assert.equal(json.result.confidence,"low");
});

test("tagged parser normalizes wrapped Vietnamese field labels without losing content",()=>{
  const actual=ai.parseWebResult("- **Câu hỏi 1:** Bài tập\n- **Đáp án:** A\n- **Giải thích:** Do định nghĩa.",{structuredOnly:true});
  assert.equal(actual.answer,"A");
  assert.equal(actual.questionNumber,"1");
  assert.equal(actual.explanation,"Do định nghĩa.");
});

test("Gemini parser unwraps one JSON-quoted tagged response",()=>{
  const actual=ai.parseWebResult(JSON.stringify("QUESTION: NONE\nANSWER: Pháp quyền nhân nghĩa.\nEXPLANATION: Câu tự luận."),{structuredOnly:true});
  assert.equal(actual.answer,"Pháp quyền nhân nghĩa.");
  assert.equal(actual.explanation,"Câu tự luận.");
});

test("legacy tagged parser preserves essay answers up to the shared 5,000-character limit",()=>{
  const answer="Lập luận và phân tích. ".repeat(100);
  const actual=ai.parseWebResult(`QUESTION: NONE\nANSWER: ${answer}\nEXPLANATION:`,{structuredOnly:true});
  assert.equal(actual.answer,answer.trim());
  assert.throws(()=>ai.parseWebResult(`QUESTION: NONE\nANSWER: ${"x".repeat(5001)}\nEXPLANATION:`,{structuredOnly:true}),/5.000|5000/);
});

test("Gemini normalizes common wrapped Vietnamese field labels before parsing",async()=>{
  const wrapped="- **Câu hỏi 1:** Bài tập\n- **Đáp án:** A\n- **Giải thích:** Do định nghĩa.";
  const response=reply(webAnswer(wrapped));
  const actual=await solve({}, {...network([reply(bootstrap()),reply(statusBody()),response]),sessionStorage:storage()});
  assert.equal(actual.result.answer,"A");
  assert.equal(actual.result.questionNumber,"1");
});

test("Gemini distinguishes refusals from formatting errors and never displays them as answers",async()=>{
  for(const value of ["Tôi không thể giúp yêu cầu này.","Tôi không thể trợ giúp về điều đó, vì tôi chỉ là một mô hình ngôn ngữ.","QUESTION: 1\nANSWER: Tôi không thể trợ giúp về điều đó.\nEXPLANATION: Không có đáp án.",JSON.stringify({...result,answer:"Tôi không thể trợ giúp về điều đó."}),"QUESTION: 1\nANSWER: Tôi không thể giúp yêu cầu này.\nEXPLANATION: Không có đáp án.",JSON.stringify({...result,answer:"Tôi không thể giúp yêu cầu này."}),
    "**Tôi không thể giúp** yêu cầu này.","**QUESTION:** 1\n**ANSWER:** **Tôi không thể giúp** yêu cầu này.\n**EXPLANATION:** Không có đáp án.",JSON.stringify({...result,answer:"**Tôi không thể giúp** yêu cầu này."})]) {
    const response=frame([["wrb.fr",null,JSON.stringify([null,null,null,null,[["fixture",[value]]]])]]);
    const net=network([reply(bootstrap()),reply(statusBody()),reply(response)]);
    await assert.rejects(solve({},{...net,sessionStorage:storage()}),error=>
      error.code==="refusal"&&error.message.includes("QL-ANSWER-REFUSED"));
    assert.equal(net.calls.length,3,"refusals must not trigger a retry");
  }
  for(const value of ["QUESTION: 1\nANSWER: C","{\"answer\":"]) {
    const response=frame([["wrb.fr",null,JSON.stringify([null,null,null,null,[["fixture",[value]]]])]]);
    const net=network([reply(bootstrap()),reply(statusBody()),reply(response),reply(response)]);
    await assert.rejects(solve({},{...net,sessionStorage:storage()}),error=>
      error.code==="format"&&error.message.includes("QL-ANSWER-FORMAT")&&!error.message.includes("từ chối"));
    assert.equal(net.calls.length,4,"format errors get one bounded retry");
  }
});

test("Gemini retries one formatting failure without uploading a captured image twice",async()=>{
  const malformed=reply(frame([["wrb.fr",null,JSON.stringify([null,null,null,null,[["fixture",["{invalid json"]]]])]]));
  const formatted=reply(webAnswer({ ...result, answer:"B. 4" }));
  const net={calls:[],responses:[reply(bootstrap()),reply(statusBody()),reply(handle),malformed,formatted]};
  net.fetchImpl=async(url,options={})=>{
    net.calls.push({url:String(url),options});
    const next=net.responses.shift();
    assert.ok(next,"Unexpected network request");
    return next;
  };
  const actual=await solve({imageDataUrl},{...net,sessionStorage:storage()});
  assert.equal(actual.result.answer,"B. 4");
  assert.equal(net.calls.length,5);
  assert.equal(net.calls.filter(call=>call.url==="https://content-push.googleapis.com/upload").length,1);
  assert.deepEqual(generationPayload(net.calls[3])[0][3],[[[handle],"question.jpg"]]);
  assert.deepEqual(generationPayload(net.calls[4])[0][3],[[[handle],"question.jpg"]]);
});

test("Gemini accepts long essay answers within the safe response limit",async()=>{
  const answer="Giải thích từng bước. ".repeat(90);
  const response=reply(webAnswer({...result,answer}));
  const actual=await solve({}, {...network([reply(bootstrap()),reply(statusBody()),response]),sessionStorage:storage()});
  assert.equal(actual.result.answer,answer.trim());
});

test("Gemini reports response streaming progress without exposing partial answer text",async()=>{
  const raw=webAnswer();
  const bytes=new TextEncoder().encode(raw);
  let finish;
  const body=new ReadableStream({start(controller){controller.enqueue(bytes.slice(0,Math.ceil(bytes.length/2)));finish=()=>{controller.enqueue(bytes.slice(Math.ceil(bytes.length/2)));controller.close();};}});
  const response={ok:true,status:200,body,url:"",text:async()=>raw};
  const progress=[];
  const pending=solve({}, {...network([reply(bootstrap()),reply(statusBody()),response]),sessionStorage:storage(),onProgress:event=>progress.push(event)});
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(progress.some(event=>event.stage==="receiving"),"progress is delivered before the stream completes");
  finish();
  const actual=await pending;
  assert.equal(actual.result.answer,"B");
  assert.ok(progress.every(event=>!Object.hasOwn(event,"text")));
});

test("Gemini quick requests expose a complete structured answer before the stream closes", async () => {
  let finish;
  let deliverAnswer;
  const body = new ReadableStream({ start(controller) {
    const bytes = new TextEncoder().encode(webAnswer());
    const split = Math.floor(bytes.length / 2);
    controller.enqueue(bytes.slice(0, split));
    deliverAnswer = () => controller.enqueue(bytes.slice(split));
    finish = () => controller.close();
  } });
  const progress = [];
  const net = network([reply(bootstrap()), reply(statusBody()), new Response(body, { status: 200 })]);
  const pending = solve({ settings: { ...webSettings, answerMode: "answer-only" } },
    { ...net, sessionStorage: storage(), previewAnswer: true, onProgress: event => progress.push(event) });
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(progress.some(event => event.stage === "answer-preview"), false);
    deliverAnswer();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(progress.filter(event => event.stage === "answer-preview"), [{ stage: "answer-preview", answer: "B" }]);
  } finally {
    finish();
    await pending;
  }
});

test("web session verifies authenticated RPC status, uses account path and browser cookies", async () => {
  const store = storage();
  const net = network([reply(bootstrap()), reply(statusBody()), reply(webAnswer())]);
  const actual = await solve({ settings: webSettings }, { ...net, sessionStorage: store, now: () => 1000 });
  assert.deepEqual(actual, { result, provider: "gemini-web", model: null, modelVerified: false, modelSource: null });
  assert.equal(net.calls[0].url, "https://gemini.google.com/u/2/app");
  for (const call of net.calls) {
    assert.equal(call.options.credentials, "include");
    assert.equal(call.options.redirect, "manual");
    assert.equal(call.options.headers["X-Goog-AuthUser"], "2");
    assert.equal(call.url.includes(token), false);
    assert.equal(call.options.headers?.Cookie, undefined);
  }
  const statusCall = net.calls[1];
  assert.match(statusCall.url, /\/u\/2\/_\/BardChatUi\/data\/batchexecute\?/);
  const batch = new URLSearchParams(statusCall.options.body);
  assert.equal(batch.get("at"), token);
  assert.deepEqual(JSON.parse(batch.get("f.req")), [[["otAQ7b", "[]", null, "generic"]]]);
  const send = net.calls[2];
  assert.match(send.url, /\/u\/2\/_\/BardChatUi\/data\/assistant\.lamda\.BardFrontendService\/StreamGenerate\?/);
  const payload = JSON.parse(JSON.parse(new URLSearchParams(send.options.body).get("f.req"))[1]);
  assert.match(payload[0][0], /2 \+ 2/);
  assert.equal(payload[45], 1);
  assert.match(payload[59], /^[A-F0-9-]{36}$/);
  assert.deepEqual(JSON.parse(send.options.headers["x-goog-ext-525005358-jspb"]), [payload[59], 1]);
  assert.equal(JSON.stringify(actual).includes(token), false);
  assert.equal(Object.keys(store.data).length, 1);
});

test("web answer-only strips explanation", async () => {
  const actual = await solve({ settings: { ...webSettings, answerMode: "answer-only" } }, { ...network([reply(bootstrap()), reply(statusBody()), reply(webAnswer())]), sessionStorage: storage() });
  assert.equal(actual.result.explanation, "");
});

test("a raw response model label does not verify which account model handled the request", async () => {
  const claimed = { ...result, model: "gemini-self-claim", explanation: "Tôi là Gemini Pro." };
  const actual = await solve({}, { ...network([reply(bootstrap()), reply(statusBody()), reply(webAnswer(claimed, "3.5 Flash-Lite"))]), sessionStorage: storage() });
  assert.equal(actual.model, null);
  assert.equal(actual.modelVerified, false);
  assert.equal(actual.modelSource, null);
  assert.equal(actual.result.answer, "B");
});

test("missing or invalid model metadata stays unknown even when the generated answer claims a model", async () => {
  const claimed = { ...result, model: "gemini-pro", modelVersion: "gemini-pro", explanation: "Tôi là Gemini Pro." };
  for (const label of [undefined, null, 3, ["Gemini Pro"], { model: "Gemini Pro" }, "", "   ", "x".repeat(121), "Gemini\nPro", "Gemini\rPro", "Gemini\tPro", "Gemini\u0000Pro", "Gemini\u007fPro", "Gemini\u2028Pro"]) {
    const actual = await solve({}, { ...network([reply(bootstrap()), reply(statusBody()), reply(webAnswer(claimed, label))]), sessionStorage: storage() });
    assert.equal(actual.model, null, JSON.stringify(label));
    assert.equal(actual.modelVerified, false);
    assert.equal(actual.modelSource, null);
  }
});

test("connection checks do not identify a model from the account's available-model list", async () => {
  const account = Array(18).fill(null);
  account[14] = 1000;
  account[15] = [["synthetic-model-id", "Pro", null, null, null, null, null, null, null, 3, null, "Gemini Pro"]];
  const actual = await check({}, { ...network([reply(bootstrap()), reply(frame([["wrb.fr", "otAQ7b", JSON.stringify(account)]]))]), sessionStorage: storage() });
  assert.equal(actual.model, null);
  assert.equal(actual.modelVerified, false);
  assert.equal(actual.modelSource, null);
  assert.equal(actual.sessionOnly,true);
});

test("Gemini session returns account models dynamically from the status RPC", async () => {
  const models = [
    ["internal-neon-id", "neon-high", null, null, null, null, null, null, null, 7, null, "Neon High", "Reasoning", null, null, null, null, 42],
    ["internal-lite-id", "flash-lite", null, null, null, null, null, null, null, 3, null, "Flash Lite", "Fast", null, null, null, null, 6]
  ];
  const net = network([reply(bootstrap()), reply(statusBody(1000, 25, models, [16], [106]))]);
  const actual = await check({}, { ...net, sessionStorage: storage() });
  assert.deepEqual(actual.models, [
    { id: "auto", label: "Tự động (Mặc định tài khoản)", description: "Gemini tự chọn model mặc định cho tài khoản này.", available: true },
    { id: "internal-neon-id", label: "Neon High", description: "Reasoning", available: true },
    { id: "internal-lite-id", label: "Flash Lite", description: "Fast", available: true }
  ]);
  assert.equal(actual.modelId, "auto");
});

test("selected Gemini model is resolved from the live account list and sent with dynamic selector headers", async () => {
  const models = [["internal-neon-id", "neon-high", null, null, null, null, null, null, null, 7, null, "Neon High", "Reasoning", null, null, null, null, 42]];
  const net = network([reply(bootstrap()), reply(statusBody(1000, 25, models, [16], [106])), reply(webAnswer())]);
  const actual = await solve({ settings: { ...webSettings, modelId: "internal-neon-id" } }, { ...net, sessionStorage: storage() });
  assert.equal(actual.result.answer, "B");
  assert.equal(actual.modelId, "internal-neon-id");
  assert.equal(actual.modelLabel, "Neon High");
  const send = net.calls[2];
  const selector = JSON.parse(send.options.headers["x-goog-ext-525001261-jspb"]);
  assert.equal(selector[4], "internal-neon-id");
  assert.equal(selector[11], 3);
  assert.equal(selector[14], 42);
  assert.equal(selector[15], 1);
  assert.equal(typeof selector[16], "string");
  assert.equal(JSON.parse(send.options.headers["x-goog-ext-73010989-jspb"])[0], 0);
  assert.equal(JSON.parse(send.options.headers["x-goog-ext-73010990-jspb"]).length, 3);
  const payload = JSON.parse(JSON.parse(new URLSearchParams(send.options.body).get("f.req"))[1]);
  assert.equal(payload[79], 42);
});

test("auto Gemini model omits selector; unavailable selected model fails before generation", async () => {
  const models = [["first-model", "first", null, null, null, null, null, null, null, 1, null, "Default", "Default", null, null, null, null, 1]];
  const autoNet = network([reply(bootstrap()), reply(statusBody(1000, 25, models)), reply(webAnswer())]);
  const auto = await solve({ settings: { ...webSettings, modelId: "auto" } }, { ...autoNet, sessionStorage: storage() });
  assert.equal(auto.result.answer, "B");
  assert.equal(autoNet.calls[2].options.headers["x-goog-ext-525001261-jspb"], undefined);

  const unavailable = network([reply(bootstrap()), reply(statusBody(1016, 25, models))]);
  await assert.rejects(solve({ settings: { ...webSettings, modelId: "first-model" } }, { ...unavailable, sessionStorage: storage() }), /đăng nhập/i);
  assert.equal(unavailable.calls.filter(call => call.url.includes("StreamGenerate")).length, 0);
});

test("Gemini selector uses capacity fields reported by the account entitlement", async () => {
  const cases = [
    { tier: [21], capability: [], field: 12, capacity: 1 },
    { tier: [22], capability: [], field: 12, capacity: 2 },
    { tier: [16], capability: [], field: 11, capacity: 3 },
    { tier: [], capability: [115], field: 11, capacity: 4 }
  ];
  for (const [index, item] of cases.entries()) {
    const model = [`model-${index}`, "model", null, null, null, null, null, null, null, 1, null, "Model", "Model", null, null, null, null, 9];
    const net = network([reply(bootstrap()), reply(statusBody(1000, 25, [model], item.tier, item.capability)), reply(webAnswer())]);
    await solve({ settings: { ...webSettings, modelId: model[0] } }, { ...net, sessionStorage: storage() });
    const selector = JSON.parse(net.calls[2].options.headers["x-goog-ext-525001261-jspb"]);
    assert.equal(selector[item.field], item.capacity, `capacity for ${JSON.stringify(item)}`);
  }
});

test("provider connection test validates Gemini and sends the selected model", async () => {
  const models = [["live-neon-id", "neon", null, null, null, null, null, null, null, 7, null, "Neon High", "Reasoning", null, null, null, null, 42]];
  const okFrame = frame([["wrb.fr", null, JSON.stringify([null, null, null, null, [["fixture", ["OK"]]]])]]);
  const net = network([reply(bootstrap()), reply(statusBody(1000, 25, models, [16], [106])), reply(okFrame)]);
  const actual = await ai.checkProviderConnection({ settings: {
    activeProvider: "gemini-web",
    providerConfigs: { "gemini-web": { accountIndex: 2, modelId: "live-neon-id" } },
    answerMode: "short"
  } }, { ...net, sessionStorage: storage(), now: () => 1000 });
  assert.equal(actual.ok, true);
  assert.equal(actual.provider, "gemini-web");
  assert.equal(actual.accountIndex, 2);
  assert.equal(actual.model, "Neon High");
  assert.equal(actual.response, "OK");
  assert.match(actual.message, /\/u\/2.*Neon High.*"OK"/);
  assert.equal(net.calls.length, 3);
  assert.equal(JSON.parse(net.calls[2].options.headers["x-goog-ext-525001261-jspb"])[4], "live-neon-id");
});

test("raw model labels in any response frame remain unverified", async () => {
  const makeModelFrame = label => {
    const payload = Array(43).fill(null);
    payload[42] = label;
    return ["wrb.fr", null, JSON.stringify(payload)];
  };
  const answerFrame = ["wrb.fr", null, JSON.stringify([null, null, null, null, [["rc_fixture", [JSON.stringify(result)]]]])];
  for (const labels of [["Gemini Pro"], ["Gemini Pro", "Gemini Pro"], ["Gemini Pro", "Gemini Flash"]]) {
    const actual = await solve({}, { ...network([reply(bootstrap()), reply(statusBody()), reply(frame([...labels.map(makeModelFrame), answerFrame]))]), sessionStorage: storage() });
    assert.equal(actual.model, null);
    assert.equal(actual.modelVerified, false);
    assert.equal(actual.modelSource, null);
  }
});

test("a model-only frame cannot be mistaken for an answer", async () => {
  const payload = Array(43).fill(null);
  payload[42] = "Gemini Pro";
  const net = network([reply(bootstrap()), reply(statusBody()), reply(frame([["wrb.fr", null, JSON.stringify(payload)]]))]);
  await assert.rejects(solve({}, net), /giao thức/i);
});

const multiResult = { answers: [
  { questionLabel: "Câu 1", answer: "C", explanation: "Giải thích câu 1.", confidence: "high", needsMoreContext: false },
  { questionLabel: "Câu 2", answer: "A", explanation: "Giải thích câu 2.", confidence: "medium", needsMoreContext: false }
] };

test("one screenshot can return several labeled answers with normalized aggregate fields", async () => {
  const actual = await solve({}, { ...network([reply(bootstrap()), reply(statusBody()), reply(webAnswer(multiResult))]), sessionStorage: storage() });
  assert.deepEqual(actual.result, {
    answer: "Câu 1: C\nCâu 2: A", explanation: "Câu 1: Giải thích câu 1.\nCâu 2: Giải thích câu 2.",
    confidence: "medium", needsMoreContext: false, answers: multiResult.answers
  });
});

test("answer-only strips aggregate and every per-question explanation", async () => {
  const actual = await solve({ settings: { ...webSettings, answerMode: "answer-only" } }, { ...network([reply(bootstrap()), reply(statusBody()), reply(webAnswer(multiResult))]), sessionStorage: storage() });
  assert.equal(actual.result.explanation, "");
  assert.deepEqual(actual.result.answers.map(item => item.explanation), ["", ""]);
  assert.equal(actual.result.answer, "Câu 1: C\nCâu 2: A");
});

test("a single-item answers envelope preserves the single-answer aggregate and its item label", () => {
  const item = multiResult.answers[0];
  assert.deepEqual(ai.parseWebResult(JSON.stringify({ answers: [item] })), {
    answer: "C", explanation: "Giải thích câu 1.", confidence: "high", needsMoreContext: false, answers: [item]
  });
});

test("partial missing context keeps readable answers and marks only missing questions", () => {
  const missing = { questionLabel: "Câu 3", answer: "guessed", explanation: "Ảnh bị cắt.", confidence: "high", needsMoreContext: true };
  const actual = ai.parseWebResult(JSON.stringify({ answers: [multiResult.answers[0], missing] }));
  assert.equal(actual.answer, "Câu 1: C\nCâu 3: Chưa đủ dữ kiện");
  assert.equal(actual.confidence, "low");
  assert.equal(actual.needsMoreContext, false);
  assert.deepEqual(actual.answers[1], { ...missing, answer: "", confidence: "low" });
  const allMissing = ai.parseWebResult(JSON.stringify({ answers: [missing, { ...missing, questionLabel: "Câu 4" }] }));
  assert.equal(allMissing.answer, "");
  assert.equal(allMissing.needsMoreContext, true);
});

test("multi-question validation enforces 1 to 10 typed, labeled items and existing answer bounds/refusals", () => {
  const item = multiResult.answers[0];
  const invalid = [
    [], Array(11).fill(item), "not-an-array", null,
    [null], [[item]], [{ ...item, questionLabel: 1 }], [{ ...item, questionLabel: " " }],
    [{ ...item, questionLabel: "x".repeat(81) }], [{ ...item, questionLabel: "Câu\n1" }],
    [{ ...item, answer: "" }], [{ ...item, answer: 1 }], [{ ...item, answer: "x".repeat(5001) }],
    [{ ...item, explanation: 1 }], [{ ...item, explanation: "x".repeat(3201) }],
    [{ ...item, confidence: "certain" }], [{ ...item, needsMoreContext: "false" }],
    [{ ...item, answer: "Tôi không thể giúp yêu cầu này." }]
  ];
  for (const answers of invalid) assert.throws(() => ai.parseWebResult(JSON.stringify({ answers })), /cấu trúc|không cung cấp/i);
  assert.equal(ai.parseWebResult(JSON.stringify({ answers: Array.from({ length: 10 }, (_, i) => ({ ...item, questionLabel: "Câu " + (i + 1) })) })).answers.length, 10);
});

test("multi-question labels must be unique after trimming", () => {
  const first = multiResult.answers[0];
  assert.throws(() => ai.parseWebResult(JSON.stringify({ answers: [first, { ...multiResult.answers[1], questionLabel: " Câu 1 " }] })), /cấu trúc/i);
});

test("prompt requests one strict JSON schema for up to ten questions without inventing numbers", () => {
  const prompt = ai.buildWebPrompt("Giải ảnh", "multi", "short").prompt;
  assert.match(prompt, /tối đa 10 câu/);
  assert.match(prompt, /Trả lời duy nhất bằng JSON hợp lệ/);
  assert.match(prompt, /questionLabel/);
  assert.match(prompt, /tự luận/);
  assert.match(prompt, /không tự đánh số/i);
});

test("web account index cannot alter request origin or path", async () => {
  const net = network([]);
  for (const accountIndex of [-1, 10, "2/path", 1.5]) await assert.rejects(solve({ settings: { ...webSettings, accountIndex } }, net), /tài khoản/i);
  assert.equal(net.calls.length, 0);
});

test("web session cache is reused only before TTL and for the same account", async () => {
  const store = storage();
  let now = 1000;
  const net = network([reply(bootstrap()), reply(statusBody()), reply(webAnswer()), reply(webAnswer()), reply(bootstrap("refreshed-synthetic")), reply(statusBody()), reply(webAnswer()), reply(bootstrap("other-account-synthetic")), reply(statusBody()), reply(webAnswer())]);
  const deps = { ...net, sessionStorage: store, now: () => now };
  await solve({ settings: webSettings }, deps);
  now = 2000;
  await solve({ settings: webSettings }, deps);
  assert.equal(net.calls.length, 4);
  now = 1_000_000;
  await solve({ settings: webSettings }, deps);
  assert.equal(net.calls.length, 7);
  await solve({ settings: { ...webSettings, accountIndex: 3 } }, deps);
  assert.equal(net.calls[7].url, "https://gemini.google.com/u/3/app");
});

test("web refreshes expired auth once and never loops on a second auth failure", async () => {
  const store = storage();
  const net = network([reply(bootstrap()), reply(statusBody()), reply("hidden session details", 403), reply(bootstrap("new-synthetic")), reply(statusBody()), reply(webAnswer())]);
  assert.equal((await solve({ settings: webSettings }, { ...net, sessionStorage: store })).result.answer, "B");
  assert.equal(net.calls.length, 6);
  const repeated = network([reply(bootstrap()), reply(statusBody()), reply("secret", 401), reply(bootstrap("new-synthetic")), reply(statusBody()), reply("secret", 401)]);
  await assert.rejects(solve({ settings: webSettings }, { ...repeated, sessionStorage: storage() }), /đăng nhập/i);
  assert.equal(repeated.calls.length, 6);
});

test("web auth failure clears cached session before the next attempt", async () => {
  const store = storage();
  const net = network([reply(bootstrap()), reply(statusBody()), reply("secret", 401), reply(bootstrap()), reply(statusBody()), reply("secret", 401)]);
  await assert.rejects(solve({ settings: webSettings }, { ...net, sessionStorage: store }), /đăng nhập/i);
  assert.equal(Object.keys(store.data).length, 0);
});

test("guest bootstrap tokens cannot produce a successful connection", async () => {
  const net = network([reply(bootstrap()), reply(statusBody(1016))]);
  await assert.rejects(check({ settings: webSettings }, { ...net, sessionStorage: storage() }), /đăng nhập/i);
  assert.equal(net.calls.length, 2);
});

test("an explicit null account status uses the default available state seen in Gemini Web", async () => {
  const cache = storage();
  const net = network([reply(bootstrap()), reply(statusBody(null, 25))]);
  const actual = await check({ settings: webSettings }, { ...net, sessionStorage: cache });
  assert.equal(actual.provider, "gemini-web");
  assert.equal(actual.sessionOnly,true);
  assert.equal(Object.keys(cache.data).length, 1);
  assert.equal(Object.values(cache.data)[0].verified, true);
  assert.equal(net.calls.length, 2);
});

test("a null-status session can generate an answer and reuse the verified account cache", async () => {
  const cache = storage();
  const net = network([reply(bootstrap()), reply(statusBody(null, 25)), reply(webAnswer()), reply(webAnswer())]);
  const deps = { ...net, sessionStorage: cache };
  assert.deepEqual((await solve({ settings: webSettings }, deps)).result, result);
  assert.deepEqual((await solve({ settings: webSettings }, deps)).result, result);
  assert.equal(net.calls.length, 4);
});

test("null compatibility does not accept missing, string, boolean, unknown or blocked account states", async () => {
  const absent = frame([["wrb.fr", "otAQ7b", JSON.stringify(Array(14).fill(null))]]);
  for (const response of [reply(absent), ...["1000", "null", false, 0, 999999, 1014, 1016, 1021, 1033, 1040, 1042, 1054, 1057, 1060].map(value => reply(statusBody(value)))]) {
    const cache = storage();
    await assert.rejects(check({ settings: webSettings }, { ...network([reply(bootstrap()), response]), sessionStorage: cache }));
    assert.deepEqual(cache.data, {});
  }
});

test("web login redirect and unknown bootstrap fail with instructions, without exposing response", async () => {
  for (const response of [reply("raw secret " + token, 302), reply("<html>New unsupported bootstrap " + token + "</html>"), reply(bootstrap(), 200, "https://accounts.google.com/signin")]) {
    await assert.rejects(check({ settings: webSettings }, { ...network([response]), sessionStorage: storage() }), error => {
      assert.match(error.message, /đăng nhập|giao thức/i);
      assert.equal(String(error).includes(token), false);
      return true;
    });
  }
});

test("web refuses a response silently routed to a different account", async () => {
  const net = network([reply(bootstrap(), 200, "https://gemini.google.com/u/0/app"), reply(statusBody())]);
  await assert.rejects(check({ settings: webSettings }, { ...net, sessionStorage: storage() }), /tài khoản|đăng nhập/i);
  assert.equal(net.calls.length, 1);
});

test("corrupt and future-dated web cache cannot bypass authenticated bootstrap", async () => {
  const store = storage();
  const net = network([reply(bootstrap()), reply(statusBody()), reply(webAnswer()), reply(bootstrap("fresh-synthetic")), reply(statusBody()), reply(webAnswer())]);
  const deps = { ...net, sessionStorage: store, now: () => 1000 };
  await solve({ settings: webSettings }, deps);
  const name = Object.keys(store.data)[0];
  store.data[name].createdAt = 2000;
  await solve({ settings: webSettings }, deps);
  assert.equal(net.calls.length, 6);
  store.data[name] = { token: "corrupt-synthetic", verified: true };
  const refused = network([reply(bootstrap()), reply(statusBody(1016))]);
  await assert.rejects(solve({ settings: webSettings }, { ...refused, sessionStorage: store, now: () => 1000 }), /đăng nhập/i);
  assert.equal(Object.keys(store.data).length, 0);
});

test("response stream over the limit is cancelled before it can fill memory", async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(2000001)); },
    cancel() { cancelled = true; }
  });
  await assert.rejects(solve({}, network([new Response(stream, { status: 200 })])), /quá lớn/i);
  assert.equal(cancelled, true);
});

test("web connection check fetches actual account status on every explicit test", async () => {
  const net = network([reply(bootstrap()), reply(statusBody()), reply(bootstrap()), reply(statusBody())]);
  const deps = { ...net, sessionStorage: storage() };
  const actual = await check({ settings: webSettings }, deps);
  await check({ settings: webSettings }, deps);
  assert.equal(actual.provider, "gemini-web");
  assert.match(actual.message, /chưa gửi câu hỏi thử/i);
  assert.equal(net.calls.length, 4);
});

test("web accepts a final length-prefixed frame whose payload includes trailing whitespace", async () => {
  const payload = Array(18).fill(null);
  payload[14] = 1000;
  const body = "\n" + JSON.stringify([["wrb.fr", "otAQ7b", JSON.stringify(payload)]]) + "\n";
  const framed = ")]}'\n" + body.length + body;
  const actual = await check({ settings: webSettings }, { ...network([reply(bootstrap()), reply(framed)]), sessionStorage: storage() });
  assert.equal(actual.provider, "gemini-web");
});

test("web accepts a complete unframed JSON envelope formatted across lines", async () => {
  const payload = Array(18).fill(null);
  payload[14] = 1000;
  const pretty = ")]}'\n" + JSON.stringify([["wrb.fr", "otAQ7b", JSON.stringify(payload)]], null, 2);
  const actual = await check({ settings: webSettings }, { ...network([reply(bootstrap()), reply(pretty)]), sessionStorage: storage() });
  assert.equal(actual.provider, "gemini-web");
});

test("web RPC permission rejection is an authentication error rather than a protocol error", async () => {
  const rejected = frame([["wrb.fr", "otAQ7b", null, null, null, [7]]]);
  await assert.rejects(check({ settings: webSettings }, { ...network([reply(bootstrap()), reply(rejected)]), sessionStorage: storage() }), error => {
    assert.equal(error.code, "auth");
    assert.match(error.message, /đăng nhập/i);
    assert.equal(error.message.includes(token), false);
    return true;
  });
});

test("a non-array account-status payload cannot verify or cache a session", async () => {
  const cache = storage();
  const malformed = frame([["wrb.fr", "otAQ7b", JSON.stringify({ 14: 1000 })]]);
  await assert.rejects(check({ settings: webSettings }, { ...network([reply(bootstrap()), reply(malformed)]), sessionStorage: cache }), /QL-WEB-STATUS-RPC/);
  assert.deepEqual(cache.data, {});
});

test("web diagnostics identify bootstrap, frame, missing RPC and account-status steps without raw response", async () => {
  const cases = [
    [[reply('<html>synthetic-private-page-without-session</html>')], 'QL-WEB-BOOTSTRAP'],
    [[reply(bootstrap()), reply('synthetic-private-response-not-json')], 'QL-WEB-STATUS-FRAME'],
    [[reply(bootstrap()), reply(frame([["di", 1]]))], 'QL-WEB-STATUS-RPC'],
    [[reply(bootstrap()), reply(statusBody(999999))], 'QL-WEB-STATUS']
  ];
  for (const [responses, stage] of cases) {
    await assert.rejects(check({ settings: webSettings }, { ...network(responses), sessionStorage: storage() }), error => {
      assert.ok(error.message.includes('[' + stage + ']'), error.message);
      assert.equal(error.message.includes(token), false);
      assert.equal(error.message.includes('synthetic-private'), false);
      assert.equal(error.message.includes('999999'), false);
      return true;
    });
  }
});

test("web unsupported status and generation protocols fail rather than inventing an answer", async () => {
  for (const responses of [
    [reply(bootstrap()), reply(frame([["wrb.fr", "otAQ7b", "[]", null]]))],
    [reply(bootstrap()), reply(statusBody(1040))],
    [reply(bootstrap()), reply(statusBody()), reply(frame([["wrb.fr", null, "[null,null,null,null,[]]", null]]))],
    [reply(bootstrap()), reply(statusBody()), reply(webAnswer().slice(0, -8))]
  ]) await assert.rejects(solve({ settings: webSettings }, { ...network(responses), sessionStorage: storage() }), /giao thức|điều khoản|QL-WEB-STATUS/i);
});

test("web quota errors do not retry or leak the session", async () => {
  const net = network([reply(bootstrap()), reply(statusBody()), reply(token, 429)]);
  await assert.rejects(solve({ settings: webSettings }, { ...net, sessionStorage: storage() }), error => {
    assert.match(error.message, /hạn mức/i);
    assert.equal(error.message.includes(token), false);
    return true;
  });
  assert.equal(net.calls.length, 3);
});

test("network exceptions are sanitized", async () => {
  await assert.rejects(solve({}, network([new Error("secret=" + token)])), error => {
    assert.match(error.message, /mạng|kết nối/i);
    assert.equal(String(error).includes(token), false);
    return true;
  });
});

test("cancellation aborts active transport and pre-aborted requests do not fetch", async () => {
  const pre = new AbortController();
  pre.abort();
  const net = network([]);
  await assert.rejects(solve({ signal: pre.signal }, net), /hủy/i);
  const active = new AbortController();
  let usedSignal;
  const pending = solve({ signal: active.signal }, { fetchImpl: async (_url, options) => {
    usedSignal = options.signal;
    active.abort();
    return new Promise(() => {});
  } });
  await assert.rejects(pending, /hủy/i);
  assert.equal(usedSignal.aborted, true);
  assert.equal(net.calls.length, 0);
});

test("timeout ends a hanging fetch and response body read", async () => {
  for (const fetchImpl of [async () => new Promise(() => {}), async () => ({ ok: true, status: 200, text: async () => new Promise(() => {}) })]) {
    await assert.rejects(solve({}, { fetchImpl, timeoutMs: 12 }), /quá thời gian/i);
  }
});

test("an image flow may take longer than 25 seconds in total while each fetch is timely", async () => {
  const net = network(uploadSequence());
  const fetchImpl = async (url, options) => {
    await new Promise(resolve => setTimeout(resolve, 8));
    return net.fetchImpl(url, options);
  };
  const actual = await solve({ imageDataUrl }, { fetchImpl, sessionStorage: storage(), timeoutMs: 1, totalTimeoutMs: 300, fetchTimeoutMs: 100 });
  assert.equal(actual.result.answer, "B");
  assert.equal(net.calls.length, 4);
});

test("each network fetch aborts before Chrome's 30-second response limit", async () => {
  let signal;
  await assert.rejects(solve({}, { timeoutMs: 200, totalTimeoutMs: 100, fetchTimeoutMs: 12, fetchImpl: async (_url, options) => {
    signal = options.signal;
    return new Promise(() => {});
  } }), error => {
    assert.equal(error.code, "timeout");
    assert.equal(error.signal, undefined);
    return /không phản hồi/i.test(error.message);
  });
  assert.equal(signal.aborted, true);
});

test("web stream idle timeout cancels a response body that stops sending bytes",async()=>{
  let cancelled=false;
  const body=new ReadableStream({start(){},cancel(){cancelled=true;}});
  const response={ok:true,status:200,body,url:"",text:async()=>""};
  const net=network([reply(bootstrap()),reply(statusBody()),response]);
  await assert.rejects(solve({}, {...net,sessionStorage:storage(),totalTimeoutMs:100,streamIdleTimeoutMs:12}),error=>
    error.code==="timeout"&&/ngừng gửi/i.test(error.message));
  assert.equal(net.calls.length,3);
  assert.equal(cancelled,true);
});

test("the total request deadline still bounds all serial fetches", async () => {
  const net = network(uploadSequence());
  let finalSignal;
  const fetchImpl = async (url, options) => {
    finalSignal = options.signal;
    await new Promise(resolve => setTimeout(resolve, 14));
    return net.fetchImpl(url, options);
  };
  await assert.rejects(solve({ imageDataUrl }, { fetchImpl, sessionStorage: storage(), timeoutMs: 25, totalTimeoutMs: 25, fetchTimeoutMs: 18 }), error => {
    assert.equal(error.code, "timeout");
    return /quá thời gian/i.test(error.message);
  });
  assert.equal(finalSignal.aborted, true);
});

test("legacy result validation remains available for manual plain text and fenced JSON", () => {
  assert.deepEqual(ai.parseWebResult("```json\n" + JSON.stringify(result) + "\n```"), result);
  assert.deepEqual(ai.parseWebResult("B\nGiải thích"), { answer: "B", explanation: "Giải thích", confidence: "low", needsMoreContext: false });
  assert.throws(() => ai.parseWebResult(JSON.stringify({ ...result, confidence: "certain" })), /cấu trúc/);
});

const imageDataUrl = "data:image/jpeg;base64,/9j/2Q==";
const handle = "/contrib_service/ttl_1d/1709764705syntheticimage";
const defaultPushId = "feeds/mcudyrk2a4khkz";
function generationPayload(call) {
  return JSON.parse(JSON.parse(new URLSearchParams(call.options.body).get("f.req"))[1]);
}
function uploadSequence(upload = reply(handle), answer = reply(webAnswer()), pushId = "feeds/synthetic-upload-channel") {
  return [reply(bootstrap(token, pushId)), reply(statusBody()), upload, answer];
}

test("web uploads a JPEG with browser multipart and references its handle in generation", async () => {
  const cache = storage();
  const net = network(uploadSequence());
  const actual = await solve({ imageDataUrl }, { ...net, sessionStorage: cache });
  assert.deepEqual(actual, { result, provider: "gemini-web", model: null, modelVerified: false, modelSource: null });
  assert.equal(net.calls.length, 4);
  const upload = net.calls[2];
  assert.equal(upload.url, "https://content-push.googleapis.com/upload");
  assert.equal(upload.options.method, "POST");
  assert.equal(upload.options.credentials, "include");
  assert.equal(upload.options.redirect, "manual");
  assert.equal(upload.options.cache, "no-store");
  assert.equal(upload.options.headers["Push-ID"], "feeds/synthetic-upload-channel");
  assert.equal(upload.options.headers["X-Tenant-Id"], "bard-storage");
  assert.equal(upload.options.headers["X-Goog-AuthUser"], "2");
  assert.ok(upload.options.body instanceof FormData);
  assert.deepEqual([...upload.options.body.keys()], ["file"]);
  const file = upload.options.body.get("file");
  assert.equal(file.type, "image/jpeg");
  assert.equal(file.name, "question.jpg");
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [255, 216, 255, 217]);
  const request = new Request(upload.url, upload.options);
  assert.match(request.headers.get("Content-Type"), /^multipart\/form-data; boundary=/);
  const multipart = await request.text();
  assert.match(multipart, /name="file"; filename="question.jpg"/);
  assert.match(multipart, /Content-Type: image\/jpeg/);
  for (const forbidden of ["Content-Type", "Cookie", "Origin", "Referer"]) {
    assert.equal(upload.options.headers[forbidden], undefined);
  }
  const generation = net.calls[3];
  const payload = generationPayload(generation);
  assert.deepEqual(payload[0][3], [[[handle], "question.jpg"]]);
  assert.match(payload[0][0], /2 \+ 2/);
  assert.equal(generation.options.body.includes("/9j/2Q=="), false);
  assert.equal(JSON.stringify(actual).includes(handle), false);
  assert.equal(JSON.stringify(actual).includes("synthetic-upload-channel"), false);
  assert.equal(Object.values(cache.data)[0].pushId, "feeds/synthetic-upload-channel");
});

test("plain text uses only Gemini Web and leaves the attachment field null", async () => {
  const net = network([reply(bootstrap()), reply(statusBody()), reply(webAnswer())]);
  await solve({ settings: { accountIndex: 2, answerMode: "short" } }, net);
  assert.equal(net.calls.length, 3);
  assert.ok(net.calls.every(call => new URL(call.url).origin === "https://gemini.google.com"));
  assert.equal(generationPayload(net.calls[2])[0][3], null);
});

test("missing upload metadata uses the documented fallback for fresh and older cached sessions", async () => {
  const cache = storage();
  const net = network(uploadSequence(reply(handle), reply(webAnswer()), null));
  await solve({ imageDataUrl }, { ...net, sessionStorage: cache });
  assert.equal(net.calls[2].options.headers["Push-ID"], defaultPushId);
  delete Object.values(cache.data)[0].pushId;
  const reused = network([reply(handle), reply(webAnswer())]);
  await solve({ imageDataUrl }, { ...reused, sessionStorage: cache });
  assert.equal(reused.calls.length, 2);
  assert.equal(reused.calls[0].options.headers["Push-ID"], defaultPushId);
});

test("invalid question, account and image fail before network", async () => {
  const net = network([]);
  for (const input of [
    { question: " " }, { question: "a".repeat(12001) },
    { settings: { ...webSettings, accountIndex: "2/path" } },
    { imageDataUrl: 42 }, { imageDataUrl: "data:text/html;base64,AAAA" },
    { imageDataUrl: "data:image/png;base64,/9j/2Q==" },
    { imageDataUrl: "data:image/jpeg;base64," },
    { imageDataUrl: "data:image/jpeg;base64,%%%=" },
    { imageDataUrl: "data:image/jpeg;base64,/9j/2Q" },
    { imageDataUrl: "data:image/jpeg;base64,/9j/2R==" },
    { imageDataUrl: "data:image/jpeg;base64,AAAA" },
    { imageDataUrl: "data:image/jpeg;base64," + "A".repeat(4 * 1024 * 1024) },
    { imageDataUrl: "data:image/jpeg;base64," + Buffer.alloc(3 * 1024 * 1024 + 1).toString("base64") }
  ]) await assert.rejects(solve(input, net), Error);
  assert.equal(net.calls.length, 0);
});

test("image close to the shared encoded limit uploads successfully", async () => {
  const bytes = Buffer.alloc(3 * 1024 * 1024 - 20);
  bytes.set([255, 216, 255]);
  bytes.set([255, 217], bytes.length - 2);
  const net = network(uploadSequence());
  await solve({ imageDataUrl: "data:image/jpeg;base64," + bytes.toString("base64") }, net);
  assert.equal(net.calls[2].options.body.get("file").size, bytes.length);
});

test("upload handle validation blocks response injection and never sends generation", async () => {
  for (const invalid of ["", "private-details", "https://attacker.example/secret", "//attacker.example/secret",
    handle + "\n", handle + "\r", handle + "\u2028", handle + "\u2029",
    "/contrib_service/ttl_1d/../private-details", "/contrib_service/ttl_1d/%2e%2e",
    "/contrib_service/ttl_1d/safe?secret=private-details", "/contrib_service/ttl_1d/safe#private-details",
    "/contrib_service/ttl_1d/safe\nprivate-details", JSON.stringify(handle),
    "/contrib_service/ttl_1d/" + "a".repeat(4096)]) {
    const net = network(uploadSequence(reply(invalid)));
    await assert.rejects(solve({ imageDataUrl }, net), error => {
      assert.match(error.message, /ảnh|tải|giao thức|quá lớn/i);
      assert.equal(error.message.includes("private-details"), false);
      assert.equal(error.message.includes("attacker.example"), false);
      return true;
    });
    assert.equal(net.calls.length, 3);
  }
});

test("bootstrap cannot put malformed upload metadata into request headers or the session cache", async () => {
  for (const pushId of ["feeds/unsafe\n", "feeds/unsafe\r", "feeds/unsafe\u2028", "feeds/unsafe\u2029", "feeds/../private-details"]) {
    const cache = storage();
    const net = network([reply(bootstrap(token, pushId)), reply(statusBody()), reply(handle), reply(webAnswer())]);
    await assert.rejects(solve({ imageDataUrl }, { ...net, sessionStorage: cache }), error => {
      assert.match(error.message, /QL-WEB-BOOTSTRAP/);
      assert.equal(error.message.includes(pushId), false);
      return true;
    });
    assert.equal(net.calls.length, 1);
    assert.deepEqual(cache.data, {});
  }
});

test("upload response stream is bounded and cancelled without generating", async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(4097)); },
    cancel() { cancelled = true; }
  });
  const net = network(uploadSequence(new Response(stream, { status: 200 })));
  await assert.rejects(solve({ imageDataUrl }, net), /quá lớn/i);
  assert.equal(cancelled, true);
  assert.equal(net.calls.length, 3);
});

test("upload failures are sanitized and do not generate or retry unrelated errors", async () => {
  for (const [upload, expected] of [
    [reply("private-upload-secret" + token, 400), /ảnh|giao thức/i],
    [reply("private-upload-secret" + token, 429), /hạn mức/i],
    [reply("private-upload-secret" + token, 503), /dịch vụ|bận/i],
    [new Error("private-upload-secret" + token), /mạng|kết nối/i],
    [reply(handle, 200, "https://attacker.example/upload"), /ảnh|giao thức/i],
    [reply(handle, 200, "https://content-push.googleapis.com/other"), /ảnh|giao thức/i]
  ]) {
    const net = network(uploadSequence(upload));
    await assert.rejects(solve({ imageDataUrl }, net), error => {
      assert.match(error.message, expected);
      assert.equal(error.message.includes(token), false);
      assert.equal(error.message.includes("private-upload-secret"), false);
      return true;
    });
    assert.equal(net.calls.length, 3);
  }
});

test("authentication refresh reuploads once under the fresh session before generation", async () => {
  for (const failureAt of ["upload", "generate"]) {
    const cache = storage();
    const before = failureAt === "upload" ? [reply("private", 401)] : [reply(handle), reply("private", 403)];
    const newHandle = "/contrib_service/ttl_1d/newsyntheticimage";
    const net = network([
      reply(bootstrap(token, "feeds/old-session")), reply(statusBody()), ...before,
      reply(bootstrap("refreshed-synthetic", "feeds/new-session")), reply(statusBody()), reply(newHandle), reply(webAnswer())
    ]);
    assert.deepEqual((await solve({ imageDataUrl }, { ...net, sessionStorage: cache })).result, result);
    const uploads = net.calls.filter(call => call.url.includes("content-push"));
    assert.equal(uploads.length, 2);
    assert.deepEqual(uploads.map(call => call.options.headers["Push-ID"]), ["feeds/old-session", "feeds/new-session"]);
    const generation = net.calls.at(-1);
    assert.deepEqual(generationPayload(generation)[0][3], [[[newHandle], "question.jpg"]]);
    assert.equal(new URLSearchParams(generation.options.body).get("at"), "refreshed-synthetic");
    assert.ok(net.calls.every(call => call.options.headers["X-Goog-AuthUser"] === "2"));
  }
});

test("second upload authentication failure stops the retry and clears only that account cache", async () => {
  const cache = storage({ "quizLensWebSession:3": { marker: "other-account" } });
  const net = network([
    reply(bootstrap()), reply(statusBody()), reply("private", 403),
    reply(bootstrap("refresh-synthetic")), reply(statusBody()), reply("private", 403)
  ]);
  await assert.rejects(solve({ imageDataUrl }, { ...net, sessionStorage: cache }), /đăng nhập/i);
  assert.equal(net.calls.length, 6);
  assert.deepEqual(cache.data, { "quizLensWebSession:3": { marker: "other-account" } });
});

test("upload redirect never follows a URL or generates before refreshed authentication", async () => {
  const net = network([
    reply(bootstrap()), reply(statusBody()), reply("private", 302, "https://accounts.google.com/signin"),
    reply(bootstrap("refresh-synthetic")), reply(statusBody()), reply("private", 302)
  ]);
  await assert.rejects(solve({ imageDataUrl }, net), /đăng nhập/i);
  assert.equal(net.calls.length, 6);
  assert.ok(net.calls.every(call => call.options.redirect === "manual"));
  assert.equal(net.calls.filter(call => call.url.includes("StreamGenerate")).length, 0);
});

test("upload metadata and browser account stay isolated for account changes", async () => {
  const cache = storage();
  const net = network([
    ...uploadSequence(reply(handle), reply(webAnswer()), "feeds/account-two"),
    ...uploadSequence(reply(handle), reply(webAnswer()), "feeds/account-three")
  ]);
  const deps = { ...net, sessionStorage: cache };
  await solve({ imageDataUrl }, deps);
  await solve({ imageDataUrl, settings: { ...webSettings, accountIndex: 3 } }, deps);
  const uploads = net.calls.filter(call => call.url.includes("content-push"));
  assert.deepEqual(uploads.map(call => [call.options.headers["X-Goog-AuthUser"], call.options.headers["Push-ID"]]),
    [["2", "feeds/account-two"], ["3", "feeds/account-three"]]);
  assert.equal(net.calls[4].url, "https://gemini.google.com/u/3/app");
});

test("cancelling while upload body resolves cannot start generation or authentication refresh", async () => {
  const controller = new AbortController();
  const net = network(uploadSequence({ ...reply(handle), text: async () => { controller.abort(); return handle; } }));
  await assert.rejects(solve({ imageDataUrl, signal: controller.signal }, net), /hủy/i);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(net.calls.length, 3);
  assert.equal(net.calls[2].options.signal.aborted, true);
});

test("cancelling a hanging upload aborts it without later generation", async () => {
  const controller = new AbortController();
  const net = network(uploadSequence(async (_url, options) => {
    assert.equal(options.signal.aborted, false);
    controller.abort();
    return new Promise(() => {});
  }));
  await assert.rejects(solve({ imageDataUrl, signal: controller.signal }, net), /hủy/i);
  assert.equal(net.calls.length, 3);
  assert.equal(net.calls[2].options.signal.aborted, true);
});

test("answer-only and missing context are normalized after validating a Web result", async () => {
  const net = network([reply(bootstrap()), reply(statusBody()), reply(webAnswer({ ...result, answer: "A", needsMoreContext: true }))]);
  const actual = await solve({ settings: { ...webSettings, answerMode: "answer-only" } }, net);
  assert.deepEqual(actual.result, { answer: "", explanation: "", confidence: "low", needsMoreContext: true });
});

test("generation refuses malformed JSON and invalid result fields", async () => {
  for (const value of [{ ...result, answer: "" }, { ...result, confidence: "certain" }, null,
    { ...result, explanation: "x".repeat(3201) },
    ["not-an-object"]]) {
    const net = network([reply(bootstrap()), reply(statusBody()), reply(webAnswer(value)), reply(webAnswer(value))]);
    await assert.rejects(solve({}, net), /cấu trúc/i);
    assert.equal(net.calls.length, 4);
  }
});

test("default browser fetch keeps the WorkerGlobalScope receiver for text and multipart uploads", async () => {
  const originalFetch = globalThis.fetch;
  const sequence = uploadSequence();
  let calls = 0;
  globalThis.fetch = async function () {
    if (this !== globalThis) throw new TypeError("Illegal invocation");
    calls += 1;
    return sequence.shift();
  };
  try {
    assert.equal((await solve({ imageDataUrl })).provider, "gemini-web");
    assert.equal(calls, 4);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

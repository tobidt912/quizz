import test from "node:test";
import assert from "node:assert/strict";
import * as ai from "../ai.js";
import {claudeWebProvider} from "../providers/claude-web.js";

test("Claude upload HTTP 404 falls back to Gemini with the original image and visible error detail",async()=>{
  const image="data:image/jpeg;base64,/9j/2Q==";
  let fallbackImage;
  const deps={imageDimensions:{width:1,height:1},
    getProvider:id=>id==="claude-web"?claudeWebProvider:{checkSession:async()=>({ok:true}),ask:async input=>{fallbackImage=input.imageBase64;return {answer:"B"};}},
    fetchImpl:async url=>{
      if(url==="https://claude.ai/api/organizations") return Response.json([{uuid:"org-upload"}]);
      if(url==="https://claude.ai/api/org-upload/upload") return new Response("",{status:404});
      throw new Error("Unexpected URL");
    }};
  const actual=await ai.solveWithAI({question:"Giải ảnh",imageDataUrl:image,settings:{
    activeProvider:"claude-web",fallbackProvider:"gemini-web",providerConfigs:{"claude-web":{modelId:"auto"},"gemini-web":{accountIndex:0,modelId:"auto"}}
  }},deps);
  assert.equal(actual.provider,"gemini-web");
  assert.equal(actual.fallbackUsed,true);
  assert.match(actual.fallbackReason,/Claude upload: HTTP 404/);
  assert.equal(fallbackImage,image);
});

test("failed fallback keeps the original upload HTTP status in the diagnostic",async()=>{
  const primary={ask:async()=>{throw Object.assign(new Error("Claude upload: HTTP 404"),{code:"upload"});}};
  for(const fallback of [{checkSession:async()=>({ok:false,message:"Phiên Gemini hết hạn."})},{ask:async()=>{throw new Error("Gemini timeout.");}}]) {
    await assert.rejects(ai.solveWithAI({question:"test",settings:{activeProvider:"claude-web",fallbackProvider:"gemini-web"}},
      {getProvider:id=>id==="claude-web"?primary:fallback}),error=>/HTTP 404/.test(error.message)&&/Gemini/.test(error.message));
  }
});

const result = { answer: "OK", explanation: "", confidence: "high", needsMoreContext: false };

function settings(overrides = {}) {
  return {
    activeProvider: "gemini-web",
    fallbackProvider: "none",
    answerMode: "short",
    providerConfigs: {
      "gemini-web": { accountIndex: 2, modelId: "gem-model" },
      "claude-web": { modelId: "claude-model" }
    },
    ...overrides
  };
}

test("provider router sends the selected provider config and returns the actual responder", async () => {
  const calls = [];
  const providers = {
    "gemini-web": { async ask(input) { calls.push(["gemini-web", input]); return { result, model: "web-default" }; } },
    "claude-web": { async ask(input) { calls.push(["claude-web", input]); return { answer: "OK" }; } }
  };
  const actual = await ai.solveWithAI({ question: "test", imageDataUrl: "data:image/jpeg;base64,AA==", settings: settings({ activeProvider: "claude-web" }) }, { getProvider: id => providers[id] });
  assert.equal(actual.provider, "claude-web");
  assert.equal(actual.result.answer, "OK");
  assert.equal(calls[0][1].config.modelId, "claude-model");
  assert.equal(calls[0][1].imageBase64, "data:image/jpeg;base64,AA==");
});

test("provider router falls back only for session and timeout failures and labels fallback", async () => {
  const calls = [];
  const providers = {
    "gemini-web": { async ask() { calls.push("gemini"); throw Object.assign(new Error("expired session"), { code: "auth" }); } },
    "claude-web": { async ask() { calls.push("claude"); return { result, model: "claude-sonnet" }; } }
  };
  const actual = await ai.solveWithAI({ question: "test", settings: settings({ fallbackProvider: "claude-web" }) }, { getProvider: id => providers[id] });
  assert.deepEqual(calls, ["gemini", "claude"]);
  assert.equal(actual.provider, "claude-web");
  assert.equal(actual.fallbackUsed, true);
  assert.equal(actual.result.answer, "OK");
});

test("provider router does not fallback for quota or invalid-response errors", async () => {
  for (const code of ["quota", "protocol"]) {
    let fallbackCalls = 0;
    const providers = {
      "gemini-web": { async ask() { throw Object.assign(new Error("failed"), { code }); } },
      "claude-web": { async ask() { fallbackCalls += 1; return result; } }
    };
    await assert.rejects(ai.solveWithAI({ question: "test", settings: settings({ fallbackProvider: "claude-web" }) }, { getProvider: id => providers[id] }), /failed/);
    assert.equal(fallbackCalls, 0);
  }
});

test("connection check tests the selected session and generation and reports elapsed time", async () => {
  const calls = [];
  const providers = {
    "gemini-web": {
      async checkSession(config) { calls.push(["session", config]); return { ok: true }; },
      async ask(input) { calls.push(["ask", input]); return { result, model: "gem-model" }; }
    }
  };
  const actual = await ai.checkProviderConnection({ settings: settings() }, { getProvider: id => providers[id], now: (() => { let time = 100; return () => time += 7; })() });
  assert.equal(actual.ok, true);
  assert.equal(actual.provider, "gemini-web");
  assert.equal(actual.model, "gem-model");
  assert.equal(actual.response, "OK");
  assert.equal(actual.elapsedMs, 7);
  assert.deepEqual(calls.map(call => call[0]), ["session", "ask"]);
});

test("Connection check sends a single short prompt and requires the OK answer", async () => {
  let sent;
  const providers = {
    "gemini-web": {
      async checkSession() { return { ok: true }; },
      async ask(input) {
        sent = input;
        return { result: { answer: "OK", explanation: "", confidence: "high", needsMoreContext: false } };
      }
    }
  };
  const actual = await ai.checkProviderConnection({ settings: settings() }, { getProvider: id => providers[id] });
  assert.equal(actual.response, "OK");
  assert.equal(sent.prompt, "Chỉ trả lời đúng 2 ký tự: OK");
  assert.equal(sent.model, "gem-model");

  providers["gemini-web"].ask = async () => ({ result: { answer: "Được", explanation: "", confidence: "high", needsMoreContext: false } });
  await assert.rejects(ai.checkProviderConnection({ settings: settings() }, { getProvider: id => providers[id] }), /không đúng “OK”/i);
});

test("model listing uses only the selected provider registry", async () => {
  let requested;
  const actual = await ai.listModelsForProvider("claude-web", settings().providerConfigs["claude-web"], {
    listProviderModels: async (provider, config) => { requested = [provider, config]; return [{ id: "claude-model", label: "Claude Model", available: true }]; }
  });
  assert.deepEqual(requested, ["claude-web", { modelId: "claude-model" }]);
  assert.equal(actual[0].label, "Claude Model");
});

test("connection probes preserve session error classification and cancellation",async()=>{
  const controller=new AbortController();
  let signal;
  const provider={checkSession:async(_config,deps)=>{signal=deps.signal;return {ok:false,code:"protocol",message:"Bước session: JSON không hợp lệ."};}};
  await assert.rejects(ai.checkProviderConnection({settings:settings(),signal:controller.signal},{getProvider:()=>provider}),
    error=>error.code==="protocol"&&error.message.includes("session"));
  assert.equal(signal,controller.signal);
});

test("cancelled primary requests never start the fallback provider",async()=>{
  const controller=new AbortController();
  let fallbackCalls=0;
  const providers={"gemini-web":{async ask(){controller.abort();throw Object.assign(new Error("stopped"),{code:"network"});}},
    "claude-web":{async checkSession(){fallbackCalls++;return {ok:true};},async ask(){fallbackCalls++;return result;}}};
  await assert.rejects(ai.solveWithAI({question:"test",settings:settings({fallbackProvider:"claude-web"}),signal:controller.signal},
    {getProvider:id=>providers[id]}),/stopped/);
  assert.equal(fallbackCalls,0);
});

test("real provider fallback keeps the captured image and labels the Claude responder",async()=>{
  const calls=[];
  const stored={};
  const deps={imageDimensions:{width:1,height:1},storage:{async get(key){return {[key]:stored[key]};},async set(value){Object.assign(stored,value);}},
    fetchImpl:async(url,options)=>{
      calls.push({url,options});
      if(url.startsWith("https://gemini.google.com/")) return new Response("",{status:401});
      if(url.endsWith("/api/organizations")) return Response.json([{uuid:"fallback-org"}]);
      if(url.endsWith("/upload")) return Response.json({file_uuid:"fallback-image"});
      if(url.endsWith("/chat_conversations")) return Response.json({uuid:"fallback-conversation"});
      if(url.endsWith("/completion")) {
        assert.deepEqual(JSON.parse(options.body).files,["fallback-image"]);
        return new Response('event: completion\ndata: {"completion":"B"}\n\n');
      }
      throw new Error("Unexpected destination");
    }};
  const image="data:image/jpeg;base64,/9j/2Q==";
  const actual=await ai.solveWithAI({question:"Giải ảnh",imageDataUrl:image,settings:{
    activeProvider:"gemini-web",fallbackProvider:"claude-web",providerConfigs:{"gemini-web":{accountIndex:0,modelId:"auto"},"claude-web":{modelId:"auto"}}
  }},deps);
  assert.equal(actual.result.answer,"B");
  assert.equal(actual.provider,"claude-web");
  assert.equal(actual.fallbackUsed,true);
  assert.equal(calls.filter(call=>call.url.endsWith("/upload")).length,1);
});

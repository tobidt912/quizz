import test from "node:test";
import assert from "node:assert/strict";
import { claudeWebProvider as provider } from "../providers/claude-web.js";
import { checkProviderConnection } from "../ai.js";

const json=value=>new Response(JSON.stringify(value));
function network() {
  const calls=[];
  const saved={};
  let sessions=0;
  return {calls,storage:{async get(key){return {[key]:saved[key]};},async set(values){Object.assign(saved,values);}},
    async fetchImpl(url,options) {
      calls.push({url,options});
      if(url.endsWith("/api/organizations")) return json([{uuid:"org-"+(++sessions),models:[{id:"known",display_name:"Known model"}]}]);
      if(url.endsWith("/chat_conversations")) return json({uuid:"conversation-"+sessions});
      if(url.endsWith("/completion")) return new Response('event: content_block_delta\ndata: {"delta":\ndata: {"text":"O"}}\n\ndata: {"type":"content_block_delta","delta":{"text":"K"}}\n\n');
      throw new Error("Unexpected destination");
    }};
}

test("Claude probe refreshes the current organization and handles multiline and data-only SSE",async()=>{
  const deps=network();
  for(let i=0;i<2;i++) assert.equal((await provider.probe({config:{}},deps)).answer,"OK");
  assert.equal(deps.calls.filter(call=>call.url.endsWith("/api/organizations")).length,2);
  const completions=deps.calls.filter(call=>call.url.endsWith("/completion"));
  assert.match(completions[1].url,/organizations\/org-2\//);
  for(const call of completions) {
    assert.equal(JSON.parse(call.options.body).prompt,"Chỉ trả lời đúng 2 ký tự: OK");
    assert.equal(JSON.parse(call.options.body).model,undefined);
  }
});

test("Claude automatic probe does not claim a concrete model was sent",async()=>{
  const actual=await checkProviderConnection({settings:{activeProvider:"claude-web",providerConfigs:{"claude-web":{modelId:"auto"}}}},network());
  assert.equal(actual.response,"OK");
  assert.match(actual.message,/Claude Web.*Mặc định tài khoản/);
  assert.doesNotMatch(actual.message,/đã gửi/);
});

test("Claude SSE errors after an initial delta never become a successful answer",async()=>{
  const deps=network();
  const fetch=deps.fetchImpl;
  deps.fetchImpl=(url,options)=>url.endsWith("/completion")?new Response('event: completion\ndata: {"completion":"OK"}\n\nevent: error\ndata: {"error":{"message":"sensitive-body"}}\n\n'):fetch(url,options);
  await assert.rejects(provider.probe({config:{}},deps),error=>error.code==="server"&&!error.message.includes("sensitive-body"));
});

test("Claude timeout releases a hanging request instead of waiting forever",async()=>{
  await assert.rejects(provider.probe({config:{}},{timeoutMs:5,fetchImpl:()=>new Promise(()=>{})}),error=>error.code==="timeout");
});

test("Claude uploads image bytes as a native multipart file and attaches only its file id",async()=>{
  const net=network();
  let upload;
  let uploadUrl;
  let completion;
  const deps={...net,imageDimensions:{width:1,height:1},fetchImpl:(url,options)=>{
    if(url.endsWith("/upload")) {upload=options;uploadUrl=url;return json({file_uuid:"image-synthetic"});}
    if(url.endsWith("/completion")) {
      completion=JSON.parse(options.body);
      return new Response('event: completion\ndata: {"completion":"B"}\n\n');
    }
    return net.fetchImpl(url,options);
  }};
  const image="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==";
  assert.equal((await provider.ask({prompt:"Giải ảnh",imageBase64:image,config:{}},deps)).answer,"B");
  assert.equal(uploadUrl,"https://claude.ai/api/org-1/upload");
  assert.equal(upload.credentials,"include");
  assert.equal(upload.body.get("file").type,"image/png");
  assert.equal(upload.headers["Content-Type"],undefined);
  assert.deepEqual(completion.files,["image-synthetic"]);
});

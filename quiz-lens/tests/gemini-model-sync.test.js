import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

test("Gemini sync reads only a selected model label matched to the live account catalog", async () => {
  const source = await readFile(new URL("../gemini-model-sync.js", import.meta.url), "utf8");
  const messages = [];
  const button = {
    innerText: "Everyday help",
    textContent: "Everyday help",
    getAttribute(name) { return name === "aria-pressed" ? "true" : null; },
    matches() { return true; }
  };
  const document = {
    documentElement: {},
    querySelectorAll() { return [button]; }
  };
  const chrome = { runtime: { async sendMessage(message) {
    messages.push(message);
    if (message.type === "LIST_MODELS") return { ok: true, models: [
      { id: "auto", label: "Tự động", available: true },
      { id: "daily-model-id", label: "Everyday help", available: true }
    ] };
    return { ok: true };
  } } };
  const context = vm.createContext({
    window: { top: null },
    location: { origin: "https://gemini.google.com", pathname: "/u/1/app" },
    document,
    chrome,
    requestAnimationFrame(callback) { callback(); return 1; },
    MutationObserver: class { observe() {} }
  });
  context.window.top = context.window;
  vm.runInContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(JSON.stringify(messages[0]), JSON.stringify({ type: "LIST_MODELS", provider: "gemini-web", config: { accountIndex: 1, modelId: "auto" } }));
  assert.equal(JSON.stringify(messages[1]), JSON.stringify({ type: "SYNC_GEMINI_MODEL_LABEL", accountIndex: 1, modelId: "daily-model-id", modelLabel: "Everyday help" }));
  assert.equal(Object.keys(context).some(key => /quiz|gemini|model/i.test(key)), false);
});

test("Gemini sync ignores unselected controls and labels absent from the account catalog", async () => {
  const source = await readFile(new URL("../gemini-model-sync.js", import.meta.url), "utf8");
  const messages = [];
  const button = {
    innerText: "Unlisted experimental model",
    textContent: "Unlisted experimental model",
    getAttribute(name) { return name === "aria-pressed" ? "false" : null; },
    matches() { return true; }
  };
  const context = vm.createContext({
    window: { top: null },
    location: { origin: "https://gemini.google.com", pathname: "/app" },
    document: { documentElement: {}, querySelectorAll() { return [button]; } },
    chrome: { runtime: { async sendMessage(message) {
      messages.push(message);
      return message.type === "LIST_MODELS" ? { ok: true, models: [{ id: "known", label: "Known model" }] } : { ok: true };
    } } },
    requestAnimationFrame(callback) { callback(); return 1; },
    MutationObserver: class { observe() {} }
  });
  context.window.top = context.window;
  vm.runInContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(messages.some(message => message.type === "SYNC_GEMINI_MODEL_LABEL"), false);
});

test("Gemini sync never treats an ordinary matching button as the selected model", async () => {
  const source=await readFile(new URL("../gemini-model-sync.js",import.meta.url),"utf8");
  const messages=[];
  const context=vm.createContext({window:{top:null},location:{origin:"https://gemini.google.com",pathname:"/app"},
    document:{documentElement:{},querySelectorAll(){return [{innerText:"Known model",getAttribute(){return null;}}];}},
    chrome:{runtime:{async sendMessage(message){messages.push(message);return {ok:true,models:[{id:"known",label:"Known model",available:true}]};}}},
    requestAnimationFrame(callback){callback();return 1;},MutationObserver:class{observe(){}}});
  context.window.top=context.window;
  vm.runInContext(source,context);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(messages.filter(message=>message.type==="SYNC_GEMINI_MODEL_LABEL").length,0);
});

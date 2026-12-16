import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("../content.js", import.meta.url), "utf8");
const flush = async () => { for (let index = 0; index < 12; index += 1) await Promise.resolve(); };

// A deliberately small DOM harness: it exercises the real content script and
// runtime messages. Browser layout/focus and real capture are verified separately.
function harness(overrides = {}) {
  let clock = 10000;
  let messageListener;
  let selection = null;
  const elements = [];
  const sent = [];
  const guards = [];
  const timers = new Map();
  const requests = [];
  const observers = [];
  let timerSequence = 0;
  class Target {
    listeners = new Map();
    addEventListener(type, listener) {
      const list = this.listeners.get(type) || [];
      list.push(listener);
      this.listeners.set(type, list);
    }
    removeEventListener(type, listener) {
      this.listeners.set(type, (this.listeners.get(type) || []).filter((item) => item !== listener));
    }
    dispatchEvent(event) {
      event.target ||= this;
      event.preventDefault ||= function () { this.defaultPrevented = true; };
      event.stopPropagation ||= function () { this.stopped = true; };
      event.stopImmediatePropagation ||= function () { this.immediate = true; this.stopped = true; };
      for (const listener of [...this.listeners.get(event.type) || []]) {
        listener(event);
        if (event.immediate) break;
      }
      if (!event.stopped && this.parentElement) this.parentElement.dispatchEvent(event);
      return !event.defaultPrevented;
    }
  }
  class Element extends Target {
    nodeType = 1;
    attributes = new Map();
    children = [];
    parentElement = null;
    isConnected = true;
    hidden = false;
    open = false;
    value = "";
    disabled = false;
    textContent = "";
    focus() { document.activeElement=this; }
    select() {}
    style = { setProperty(key, value) { this[key] = value; } };
    classList = { toggle: (name, value) => { this[name] = value; } };
    constructor(tag) { super(); this.localName = tag; elements.push(this); }
    setAttribute(key, value) {
      this.attributes.set(key, String(value));
      if (key === "hidden") this.hidden = true;
      if (key === "open") this.open = true;
      if (key === "value") this.value = String(value);
    }
    getAttribute(key) { return this.attributes.get(key) ?? null; }
    append(...children) { for (const child of children) { child.parentElement = this; this.children.push(child); } }
    appendChild(child) { child.remove(); this.append(child); return child; }
    remove() {
      if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
      this.parentElement = null;
    }
    matches(selector) {
      return selector.split(",").some((entry) => {
        if (entry.startsWith(".")) return (this.getAttribute("class") || "").split(" ").includes(entry.slice(1));
        if (entry.startsWith("[role=")) return this.getAttribute("role") === "textbox";
        if (entry.startsWith("[contenteditable=")) return this.getAttribute("contenteditable") === "true";
        return entry === this.localName;
      });
    }
    closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) || null; }
    contains(node) { return node === this || !!node?.parentElement && this.contains(node.parentElement); }
    getRootNode() { return this.parentElement ? this.parentElement.getRootNode() : this; }
    attachShadow(options) { this.shadowMode = options.mode; this._shadow = new Element("#shadow"); return this._shadow; }
    setPointerCapture() {}
    getBoundingClientRect() {
      if (this.rect) return this.rect;
      const width = this.localName === "div" && this.style.width !== undefined ? this.style.width === "52px" ? 52 : Math.min(Number.parseFloat(this.style.width?.replace(/^min\(/, "")) || 390, context.innerWidth - 16) : 160;
      const height = this.style.width === "52px" ? 52 : 160;
      const left = Number.parseFloat(this.style.left) || 0;
      const top = Number.parseFloat(this.style.top) || 0;
      return { left, top, width, height, right: left + width, bottom: top + height };
    }
  }
  const document = new Target();
  document.documentElement = new Element("html");
  document.body = new Element("body");
  document.documentElement.append(document.body);
  document.activeElement = document.body;
  document.createElement = (tag) => new Element(tag);
  document.createTreeWalker = (root) => {
    let current = root;
    return { nextNode: () => {
      if (current.children.length) current = current.children[0];
      else {
        while (current !== root) {
          const siblings = current.parentElement.children;
          const next = siblings[siblings.indexOf(current) + 1];
          if (next) { current = next; return current; }
          current = current.parentElement;
        }
        return null;
      }
      return current;
    } };
  };
  const questionElement = new Element("section");
  questionElement.rect = { left: 50, top: 60, width: 600, height: 300, right: 650, bottom: 360 };
  document.body.append(questionElement);
  const question = { text: "Câu 1: Hai cộng hai bằng mấy? A. 3 B. 4", kind: "auto", signature: "original", element: questionElement, truncated: false, needsImage: false, source: "Câu 1 đang hiển thị" };
  const initial = { enabled: true, allowedDomains: [], provider: "gemini-web", accountIndex: 1, opacity: 90, focusGuard: true, panelPosition: null, ...overrides };
  const window = new Target();
  window.getSelection = () => selection;
  const context = vm.createContext({
    document, window, innerWidth: 1200, innerHeight: 900,
    location: { protocol: "https:", hostname: overrides.hostname || "quiz.example.com", href: overrides.href || "" },
    crypto: { randomUUID: () => "request-" + (requests.length + 1) },
    Date: class extends Date { static now() { return clock; } },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    setTimeout: (callback, delay) => { const id = ++timerSequence; timers.set(id, { callback, delay }); return id; },
    clearTimeout: (id) => timers.delete(id),
    requestAnimationFrame: (callback) => { Promise.resolve().then(callback); },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe() { this.observing = true; }
      disconnect() { this.observing = false; }
    },
    chrome: { runtime: {
      onMessage: { addListener: (listener) => { messageListener = listener; } },
      sendMessage: async (message) => {
        sent.push(message);
        if (message.type === "GET_PUBLIC_SETTINGS") return { ok: true, settings: { ...initial },shortcuts:overrides.nativeShortcuts||{
          'toggle-panel':'Alt+H','capture-question':'Alt+S','ask-question':'Alt+A','solve-selection':'Alt+Q'
        } };
        if(message.type==="READ_QUESTION" && message.mode==="wayground" && !question.text) return {ok:true,question:null};
        if(message.type==="READ_QUESTION") return {ok:true,question:{text:message.mode==="selection"?(selection?.toString()||""):question.text,
          signature:question.signature,questionNumber:question.questionNumber??null,needsImage:question.needsImage,truncated:question.truncated,kind:message.mode}};
        if (message.type === "SET_FOCUS_GUARD_STATE") {
          messageListener({ type: "QUIZ_LENS_FOCUS_STATE", enabled: message.enabled, interacting: message.interacting }, {}, () => {});
          return { ok: true };
        }
        if (message.type === "SOLVE_QUESTION") return new Promise((resolve, reject) => requests.push({ message, resolve, reject }));
        return { ok: true };
      }
    } }
  });
  context[Symbol.for("quiz-lens.reader.v21")] = { readQuestion: () => ({ ...question }) };
  document.addEventListener("focus-guard-config", (event) => guards.push(event.detail));
  vm.runInContext(source, context);
  const find = (id) => elements.find((element) => element.getAttribute("id") === id);
  const message = async (type, extra = {}) => {
    let response;
    messageListener({ type, timestamp: clock, ...extra }, {}, (value) => { response = value; });
    await flush();
    return response;
  };
  return {
    context, document, window, elements, sent, guards, timers, requests, observers, question, questionElement, initial, find, message,
    ready: flush, advance: () => { clock += 1000; },
    host: () => elements.find((element) => element.localName === "div" && element.shadowMode === "closed" && element.style.width !== undefined),
    fire: (target, type, extra = {}) => {
      const event = { type, button: 0, pointerId: 1, clientX: 200, clientY: 100, key: "", ...extra };
      target.dispatchEvent(event);
      return event;
    },
    runTimer: async (delay) => { for (const [id, timer] of [...timers]) if (timer.delay === delay) { timers.delete(id); timer.callback(); } await flush(); },
    choose: (text, rawText = text) => {
      const range = { startContainer: questionElement, endContainer: questionElement, toString: () => typeof rawText === "function" ? rawText() : rawText };
      selection = { isCollapsed: false, rangeCount: 1, anchorNode: questionElement, focusNode: questionElement, toString: () => text, getRangeAt: () => ({ ...range, cloneRange: () => range }) };
    }
  };
}

const success = { ok: true, result: { answer: "B. 4", explanation: "2 + 2 = 4.", confidence: "high", needsMoreContext: false }, provider: "gemini-web", model: null, modelVerified: false, modelSource: null };

test("Wayground auto mode is opt-in, waits for a question, then solves each visible question once", async () => {
  const h = harness({ hostname: "wayground.com" });
  h.question.text = "";
  await h.message("QUIZ_LENS_OPEN");
  assert.equal(h.requests.length, 0);
  const toggle = h.find("ql-wayground-auto");
  assert.ok(toggle);
  assert.equal(toggle.hidden, false);
  h.fire(toggle, "click");
  await flush();
  assert.equal(h.requests.length, 0);
  h.question.text = "Hai cộng hai bằng mấy?\nA. 3\nB. 4";
  await h.runTimer(750);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].message.question, h.question.text);
  assert.equal(h.requests[0].message.includeImage, false);
  h.requests[0].resolve(success);
  await flush();
  await h.runTimer(750);
  assert.equal(h.requests.length, 1);
  assert.equal(h.find("ql-answer").textContent, "B. 4");
});

test("Wayground auto mode discards stale answers and stops when the panel is hidden", async () => {
  const h = harness({ hostname: "play.wayground.com" });
  await h.message("QUIZ_LENS_OPEN");
  h.fire(h.find("ql-wayground-auto"), "click");
  await flush();
  assert.equal(h.requests.length, 1);
  h.question.text = "What is 3 + 3?\nA. 6\nB. 5";
  h.question.signature = "next";
  h.requests[0].resolve(success);
  await flush();
  assert.equal(h.find("ql-answer").hidden, true);
  await h.runTimer(750);
  assert.equal(h.requests.length, 2);
  h.advance();
  await h.message("QUIZ_LENS_TOGGLE");
  assert.ok(h.sent.some(message => message.type === "CANCEL_SOLVE" && message.requestId === h.requests[1].message.requestId));
  h.requests[1].resolve(success);
  await flush();
  await h.runTimer(750);
  assert.equal(h.requests.length, 2);
  assert.equal(h.find("ql-answer").hidden, true);
});

test("Wayground auto mode is only available on Wayground and Quizizz domains", async () => {
  const h = harness({ hostname: "wayground.com.example.com" });
  await h.message("QUIZ_LENS_OPEN");
  assert.equal(h.find("ql-wayground-auto"), undefined);
});

test("Wayground observes question changes and reuses an exact answer in the same session", async () => {
  const h = harness({ hostname: "wayground.com" });
  await h.message("QUIZ_LENS_OPEN");
  h.fire(h.find("ql-wayground-auto"), "click");
  await flush();
  assert.equal(h.requests[0].message.quick, true);
  h.requests[0].resolve(success);
  await flush();
  const first = { ...h.question };
  const observer = h.observers.find(item => item.observing);
  assert.ok(observer);
  const changeQuestion = async (question) => {
    Object.assign(h.question, question);
    observer.callback([{ target: h.questionElement }]);
    await h.runTimer(80);
  };
  await changeQuestion({ text: "Three plus three?\nA. 6\nB. 5", signature: "second" });
  assert.equal(h.requests.length, 2);
  h.requests[1].resolve({ ...success, result: { ...success.result, answer: "A. 6" } });
  await flush();
  await changeQuestion(first);
  assert.equal(h.requests.length, 2);
  assert.equal(h.find("ql-answer").textContent, "B. 4");
  assert.match(h.find("ql-status").textContent, /đã giải/);
});

test("Wayground verifies the current question before showing a streamed answer, then drops it on failure", async () => {
  const h = harness({ hostname: "wayground.com" });
  await h.message("QUIZ_LENS_OPEN");
  h.fire(h.find("ql-wayground-auto"), "click");
  await flush();
  const requestId = h.requests[0].message.requestId;
  await h.message("QUIZ_LENS_PROGRESS", { requestId, stage: "answer-preview", answer: "B. 4" });
  assert.equal(h.find("ql-answer").textContent, "B. 4");
  assert.match(h.find("ql-status").textContent, /tạm thời/);
  h.requests[0].resolve({ ok: false, error: "Thử lại sau" });
  await flush();
  assert.equal(h.find("ql-answer").hidden, true);
  assert.match(h.find("ql-status").textContent, /Thử lại sau/);
});

test("registered Chrome shortcuts are not consumed or run as unprivileged page actions",async()=>{
  const h=harness();
  await h.ready();
  for(const key of ['h','a','s','q']) {
    const event=h.fire(h.document,'keydown',{altKey:true,key});
    assert.equal(!!event.defaultPrevented,false,key);
    assert.equal(!!event.stopped,false,key);
  }
  await flush();
  assert.equal(h.host(),undefined);
  assert.equal(h.requests.length,0);
});

test("an unassigned page shortcut explains native activation without starting a capture",async()=>{
  const h=harness({nativeShortcuts:{'toggle-panel':'','capture-question':'','ask-question':'','solve-selection':''}});
  await h.ready();
  h.fire(h.document,'keydown',{altKey:true,key:'s'});
  await flush();
  assert.equal(h.requests.length,0);
  assert.match(h.find('ql-status').textContent,/Chrome|biểu tượng/);
  assert.equal(h.document.documentElement.children.some(element=>element._shadow?.children.some(child=>child.getAttribute('class')==='surface')),false);
});

async function capture(h, start = { x: 100, y: 120 }, end = { x: 500, y: 420 }) {
  await h.message("QUIZ_LENS_CAPTURE");
  const overlay = h.document.documentElement.children.at(-1);
  const surface = overlay._shadow.children[1];
  h.fire(surface, "pointerdown", { clientX: start.x, clientY: start.y });
  h.fire(surface, "pointermove", { clientX: end.x, clientY: end.y });
  h.fire(surface, "pointerup", { clientX: end.x, clientY: end.y });
  await flush();
  return h.requests.at(-1);
}

function forbidPageReading(h) {
  h.context[Symbol.for("quiz-lens.reader.v21")] = { readQuestion: () => assert.fail("screenshot panel must never call the page reader") };
  h.window.getSelection = () => assert.fail("screenshot panel must never read selection");
}

test("text hotkeys show the detected question number and prefer the AI number in the result",async()=>{
  const h=harness();
  h.question.questionNumber="15";
  h.question.text="Câu 15: Hai cộng hai?";
  await h.ready();
  h.fire(h.document,"keydown",{altKey:true,key:"a"});
  await h.message("QUIZ_LENS_ASK");
  await flush();
  assert.equal(h.requests.length,1);
  assert.equal(h.requests[0].message.includeImage,false);
  assert.equal(h.find("ql-question-label").textContent,"Câu 15");
  assert.match(h.find("ql-status").textContent,/Đang giải Câu 15/);
  h.requests[0].resolve({...success,questionNumber:"17"});
  await flush();
  assert.equal(h.find("ql-question-label").textContent,"Câu 17");
});

test("HUD shows safe progress updates for the active request without altering its answer",async()=>{
  const h=harness();
  await h.ready();
  await h.message("QUIZ_LENS_ASK");
  const request=h.requests[0].message;
  await h.message("QUIZ_LENS_PROGRESS",{requestId:request.requestId,stage:"receiving",bytesReceived:2048});
  assert.match(h.find("ql-status").textContent,/đang nhận phản hồi/i);
  assert.match(h.find("ql-status").textContent,/2 KB/i);
  assert.equal(h.find("ql-answer").textContent,"");
});

test("HUD keeps long essay answers readable in a scrollable area",async()=>{
  const h=harness();
  await h.ready();
  await h.message("QUIZ_LENS_ASK");
  h.requests[0].resolve({...success,result:{...success.result,answer:"Bước giải. ".repeat(220)}});
  await flush();
  assert.equal(h.find("ql-answer").textContent.length,"Bước giải. ".repeat(220).length);
  assert.match(h.host()._shadow.children[0].textContent,/max-height:180px/);
});

test("global focus state follows current settings rather than late interaction broadcasts",async()=>{
  const h=harness({focusGuard:true});
  await h.ready();
  await h.message("QUIZ_LENS_FOCUS_STATE",{enabled:false,interacting:false});
  assert.equal(h.guards.at(-1).enabled,true);
  await h.message("QUIZ_LENS_SETTINGS",{settings:{...h.initial,focusGuard:false}});
  await h.message("QUIZ_LENS_FOCUS_STATE",{enabled:true,interacting:true});
  assert.equal(h.guards.at(-1).enabled,false);
});

test("unnumbered questions use a resettable turn label and allow an explicit manual correction",async()=>{
  const h=harness();
  h.question.text="Hai cộng hai?";
  await h.message("QUIZ_LENS_ASK");
  h.requests[0].resolve(success);
  await flush();
  assert.equal(h.find("ql-question-label").textContent,"Lượt #1");
  h.fire(h.find("ql-question-label"),"click");
  h.find("ql-number-input").value="42";
  h.fire(h.find("ql-number-save"),"click");
  assert.equal(h.find("ql-question-label").textContent,"Câu 42");
  h.fire(h.find("ql-counter-reset"),"click");
  h.advance();
  await h.message("QUIZ_LENS_ASK");
  assert.equal(h.find("ql-question-label").textContent,"Lượt #1");
  h.requests[1].resolve(success);
  await flush();
  h.choose("Question 23: chọn B");
  h.advance();
  await h.message("QUIZ_LENS_SELECTION");
  assert.equal(h.requests[2].message.question,"Question 23: chọn B");
});

test("the compact panel is 240px, defaults to the bottom right and fits narrow viewports", async () => {
  const h = harness();
  assert.equal(Object.hasOwn(h.context, Symbol.for("quiz-lens.content.v3")), false);
  forbidPageReading(h);
  await h.message("QUIZ_LENS_OPEN");
  assert.equal(h.host().localName, "div");
  assert.equal(h.host().getAttribute("id"), null);
  assert.equal(h.host().getAttribute("class"), null);
  assert.equal(h.host().getAttribute("data-version"), null);
  assert.equal(h.host().shadowMode, "closed");
  assert.equal(h.host().style.width, "min(240px, calc(100vw - 16px))");
  assert.equal(h.host().getBoundingClientRect().width, 240);
  assert.equal(h.host().getBoundingClientRect().right, 1184);
  assert.equal(h.host().getBoundingClientRect().bottom, 884);
  for (const id of ["ql-editor", "ql-question", "ql-read", "ql-submit", "ql-source"]) assert.equal(h.find(id), undefined, id);
  assert.equal(h.find("ql-number-editor").hidden,true);
  assert.equal(h.find("ql-opacity").value,"90");
  assert.equal(h.find("ql-capture").textContent, "Chụp vùng");
  assert.match(h.find("ql-capture").getAttribute("title"), /Alt\+S.*AI đã chọn/);
  const style = h.host()._shadow.children[0].textContent;
  assert.match(style, /\.answer\{[^}]*font-size:20px/);
  assert.match(style, /\.answer\{[^}]*max-height:180px;overflow:auto/);
  assert.match(style, /\.panel\{[^}]*max-height:min\(320px,/);
  assert.match(style, /\.explanation\{[^}]*max-height:/);
  assert.equal(h.requests.length, 0);
  h.context.innerWidth = 200;
  h.fire(h.window, "resize");
  assert.equal(h.host().getBoundingClientRect().width, 184);
  assert.equal(h.host().style.left, "8px");
  h.context.innerWidth = 1200;
  h.fire(h.window, "resize");
  assert.equal(h.host().style.left, "944px");
});

test("Alt+A and Alt+Q delegate to Chrome while Ctrl+Enter stays native", async () => {
  const h = harness();
  forbidPageReading(h);
  await h.ready();
  for (const key of ["a", "A", "q", "Q"]) {
    const event = h.fire(h.document, "keydown", { altKey: true, key });
    assert.equal(!!event.defaultPrevented, false);
    assert.equal(!!event.stopped, false);
  }
  for (const extra of [{ ctrlKey: true }, { metaKey: true }]) {
    const event = h.fire(h.document, "keydown", { key: "Enter", ...extra });
    assert.equal(!!event.defaultPrevented, false);
    assert.equal(!!event.stopped, false);
  }
  await flush();
  assert.equal(h.requests.length,0);
  await h.message("QUIZ_LENS_ASK");
  assert.equal(h.requests.length,1);
  const event = h.fire(h.find("ql-panel"), "keydown", { key: "Enter", ctrlKey: true });
  assert.equal(!!event.defaultPrevented, false);
  assert.equal(!!event.stopped, false);
  assert.equal(h.requests.length, 1);
});

test("native Alt+S captures only the dragged region and duplicate commands do not run twice", async () => {
  const h = harness();
  forbidPageReading(h);
  await h.ready();
  const event = h.fire(h.document, "keydown", { altKey: true, key: "s" });
  await flush();
  assert.equal(!!event.defaultPrevented, false);
  assert.equal((await h.message("QUIZ_LENS_CAPTURE")).ok, true);
  assert.equal((await h.message("QUIZ_LENS_CAPTURE")).duplicate, true);
  assert.equal(h.document.documentElement.children.filter((element) => element.localName === "div" && element.shadowMode === "closed").length, 1);
  const surface = h.document.documentElement.children.at(-1)._shadow.children[1];
  h.fire(surface, "pointerdown", { clientX: 500, clientY: 420 });
  h.fire(surface, "pointerup", { clientX: 100, clientY: 120 });
  await flush();
  assert.equal(h.requests.length, 1);
  const request = h.requests[0].message;
  assert.equal(request.includeImage, true);
  assert.match(request.question, /vùng ảnh đã chọn/);
  assert.deepEqual({ ...request.region }, { x: 100, y: 120, width: 400, height: 300 });
  assert.deepEqual({ ...request.viewport }, { width: 1200, height: 900 });
  assert.equal(h.host().style.visibility, "hidden");
  assert.equal((await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: "wrong-id" })).ok, false);
  assert.equal(h.host().style.visibility, "hidden");
  assert.equal((await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.requestId })).ok, true);
  assert.equal(h.host().style.visibility, "visible");
  assert.equal(h.find("ql-capture").disabled, true);
  h.requests[0].resolve(success);
  await flush();
  assert.equal(h.find("ql-answer").textContent, "B. 4");
  assert.equal(h.find("ql-status").hidden, true);
  assert.equal(h.find("ql-status").textContent, "");
  assert.equal(h.find("ql-explanation-details").open, false);
  assert.equal(h.find("ql-capture").disabled, false);
});

test("Alt+H, hide and the corner bubble preserve the answer without starting another request", async () => {
  const h = harness();
  const request = await capture(h);
  await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.message.requestId });
  request.resolve(success);
  await flush();
  h.fire(h.find("ql-minimize"), "click");
  assert.equal(h.find("ql-panel").hidden, true);
  assert.equal(h.host().style.width, "52px");
  h.fire(h.find("ql-bubble"), "click");
  assert.equal(h.find("ql-answer").textContent, "B. 4");
  assert.equal(h.host().style.width, "min(240px, calc(100vw - 16px))");
  h.fire(h.find("ql-close"), "click");
  assert.equal(h.host().style.display, "none");
  const event = h.fire(h.document, "keydown", { altKey: true, key: "h" });
  await h.message("QUIZ_LENS_TOGGLE");
  await flush();
  assert.equal(!!event.defaultPrevented, false);
  assert.equal(h.host().style.display, "block");
  h.advance();
  h.fire(h.document, "keydown", { altKey: true, key: "h" });
  await h.message("QUIZ_LENS_TOGGLE");
  await flush();
  assert.equal(h.host().style.display, "none");
  h.advance();
  await h.message("QUIZ_LENS_TOGGLE");
  assert.equal(h.find("ql-answer").textContent, "B. 4");
  assert.equal(h.requests.length, 1);
});

test("Alt+H clears an old answer only after the page question changes", async () => {
  const h = harness();
  const request = await capture(h);
  await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.message.requestId });
  request.resolve(success);
  await flush();
  h.fire(h.document, "keydown", { altKey: true, key: "h" });
  await h.message("QUIZ_LENS_TOGGLE");
  h.question.text = "Câu 2: Ba nhân ba bằng mấy? A. 6 B. 9";
  h.question.signature = "question-2";
  h.question.questionNumber = "2";
  h.advance();
  h.fire(h.document, "keydown", { altKey: true, key: "h" });
  await h.message("QUIZ_LENS_TOGGLE");
  await flush();
  assert.equal(h.find("ql-answer").textContent, "");
  assert.match(h.find("ql-status").textContent, /câu hỏi đã thay đổi/i);
  assert.equal(h.requests.length, 1, "reopening the panel does not send another solve request");
});

test("disabling or excluding the domain cancels capture work and ignores its late result", async () => {
  for (const stage of ["capture", "generation"]) {
    for (const change of [{ enabled: false }, { allowedDomains: ["elsewhere.example.com"] }]) {
      const h = harness();
      const request = await capture(h);
      if (stage === "generation") await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.message.requestId });
      await h.message("QUIZ_LENS_SETTINGS", { settings: { ...h.initial, ...change } });
      assert.equal(h.host().style.display, "none");
      assert.equal(h.sent.filter((item) => item.type === "CANCEL_SOLVE").length, 1);
      request.resolve(success);
      await flush();
      assert.equal(h.find("ql-answer").textContent, "");
      h.advance();
      assert.equal((await h.message("QUIZ_LENS_CAPTURE")).ok, false);
      assert.equal((await h.message("QUIZ_LENS_TOGGLE")).ok, false);
      assert.equal(h.requests.length, 1);
      await h.message("QUIZ_LENS_SETTINGS", { settings: { ...h.initial, allowedDomains: ["*.example.com"] } });
      assert.equal((await h.message("QUIZ_LENS_OPEN")).ok, true);
    }
  }
});

test("capture handshake rejects scroll, viewport changes and mutations inside the selected region", async () => {
  const changes = [
    (h) => h.fire(h.document, "scroll", { target: h.document.body }),
    (h) => { h.context.innerWidth = 1100; },
    (h) => h.observers.at(-1).callback([{ target: h.questionElement }])
  ];
  for (const change of changes) {
    const h = harness();
    const request = await capture(h);
    change(h);
    assert.equal((await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.message.requestId })).ok, false);
    assert.equal(h.host().style.visibility, "visible");
    assert.equal(h.find("ql-capture").disabled, false);
    assert.equal(h.observers.at(-1).observing, false);
    request.resolve(success);
    await flush();
    assert.equal(h.find("ql-answer").textContent, "");
  }
});

test("captured image results survive scroll, resize, fullscreen and mutations while AI is pending", async () => {
  const changes = [
    (h) => h.fire(h.document, "scroll", { target: h.document.body }),
    (h) => { h.context.innerHeight = 800; h.fire(h.window, "resize"); },
    (h) => h.observers.at(-1).callback([{ target: h.questionElement }]),
    (h) => h.fire(h.document, "fullscreenchange")
  ];
  for (const change of changes) {
    const h = harness();
    const request = await capture(h);
    assert.equal((await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.message.requestId })).ok, true);
    assert.equal(h.observers.at(-1).observing, false);
    change(h);
    request.resolve(success);
    await flush();
    assert.equal(h.find("ql-result").hidden, false);
    assert.equal(h.find("ql-answer").textContent, "B. 4");
    assert.equal(h.find("ql-status").hidden, true);
    assert.equal(h.find("ql-capture").disabled, false);
    assert.equal(h.observers.at(-1).observing, false);
  }
});

test("panel changes and mutations outside the crop do not invalidate its result", async () => {
  const h = harness();
  const request = await capture(h);
  const outside = h.document.createElement("aside");
  outside.rect = { left: 900, top: 500, width: 100, height: 100, right: 1000, bottom: 600 };
  h.document.body.append(outside);
  h.observers.at(-1).callback([{ target: h.find("ql-status") }, { target: outside }]);
  h.fire(h.document, "scroll", { target: h.find("ql-explanation") });
  assert.equal((await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.message.requestId })).ok, true);
  request.resolve(success);
  await flush();
  assert.equal(h.find("ql-answer").textContent, "B. 4");
});

test("selected content changes invalidate only the capture phase, not its frozen image", async () => {
  for (const stage of ["handshake", "response"]) {
    for (const change of ["hidden", "moved", "removed", "ancestor-hidden"]) {
      const h = harness();
      const request = await capture(h);
      if (stage === "response") await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.message.requestId });
      let record = { type: "attributes", attributeName: "hidden", target: h.questionElement };
      if (change === "moved") h.questionElement.rect = { left: 900, top: 500, width: 600, height: 300, right: 1500, bottom: 800 };
      else {
        h.questionElement.rect = { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
        if (change === "removed") {
          h.questionElement.remove();
          record = { type: "childList", target: h.document.body, addedNodes: [], removedNodes: [h.questionElement] };
        } else if (change === "ancestor-hidden") record.target = h.document.body;
      }
      h.observers.at(-1).callback([record]);
      if (stage === "handshake") assert.equal((await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.message.requestId })).ok, false, change);
      request.resolve(success);
      await flush();
      assert.equal(h.find("ql-result").hidden, stage === "handshake", change + " at " + stage);
      assert.equal(h.find("ql-capture").disabled, false);
    }
  }
});

test("removing selected text invalidates capture only before its image is frozen", async () => {
  for (const stage of ["handshake", "response"]) {
    const h = harness();
    const request = await capture(h);
    if (stage === "response") await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.message.requestId });
    h.observers.at(-1).callback([{ type: "childList", target: h.questionElement, addedNodes: [], removedNodes: [{ nodeType: 3, parentElement: null }] }]);
    if (stage === "handshake") assert.equal((await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.message.requestId })).ok, false);
    request.resolve(success);
    await flush();
    assert.equal(h.find("ql-result").hidden, stage === "handshake", stage);
    assert.equal(h.find("ql-capture").disabled, false);
  }
});

test("body childList changes outside the crop remain valid unless they move selected content", async () => {
  for (const change of ["added", "removed", "shifted"]) {
    const h = harness();
    h.document.body.rect = { left: 0, top: 0, width: 1200, height: 900, right: 1200, bottom: 900 };
    const outside = h.document.createElement("aside");
    outside.rect = { left: 900, top: 500, width: 100, height: 100, right: 1000, bottom: 600 };
    if (change === "removed") h.document.body.append(outside);
    const request = await capture(h);
    if (change === "removed") outside.remove();
    else h.document.body.append(outside);
    if (change === "shifted") h.questionElement.rect = { left: 50, top: 80, width: 600, height: 300, right: 650, bottom: 380 };
    h.observers.at(-1).callback([{ type: "childList", target: h.document.body, addedNodes: change === "removed" ? [] : [outside], removedNodes: change === "removed" ? [outside] : [] }]);
    assert.equal((await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.message.requestId })).ok, change !== "shifted", change);
    request.resolve(success);
    await flush();
    assert.equal(h.find("ql-result").hidden, change === "shifted", change);
  }
});

test("capture errors, invalid responses and disconnected runtime restore the panel", async () => {
  for (const outcome of ["failure", "invalid", "rejected"]) {
    const h = harness();
    const request = await capture(h);
    if (outcome === "rejected") request.reject(new Error("runtime closed"));
    else request.resolve(outcome === "failure" ? { ok: false, error: "Không chụp được ảnh." } : { ok: true });
    await flush();
    assert.equal(h.host().style.visibility, "visible");
    assert.equal(h.find("ql-capture").disabled, false);
    assert.equal(h.find("ql-result").hidden, true);
    assert.equal(h.find("ql-cancel").hidden, true);
    assert.equal(h.observers.at(-1).observing, false);
  }
});

test("buttons and drag preserve the page caret and HUD opacity saves its changed value", async () => {
  const h = harness();
  await h.message("QUIZ_LENS_OPEN");
  const input = h.document.createElement("textarea");
  h.document.body.append(input);
  h.document.activeElement = input;
  for (const target of [h.find("ql-capture"), h.find("ql-close"), h.find("ql-panel").children[0], h.find("ql-explanation-details").children[0], h.find("ql-bubble")]) {
    assert.equal(h.fire(target, "mousedown").defaultPrevented, true);
  }
  assert.equal(h.document.activeElement, input);
  await h.message("QUIZ_LENS_SETTINGS", { settings: { ...h.initial, opacity: 63 } });
  assert.equal(h.host().style.opacity, "0.63");
  assert.equal(h.find("ql-opacity").value,"63");
  assert.equal(h.sent.some((message) => message.type === "SET_OPACITY"), false);
  h.find("ql-opacity").value="45";
  h.fire(h.find("ql-opacity"),"input");
  h.fire(h.find("ql-opacity"),"change");
  await flush();
  assert.equal(h.host().style.opacity,"0.45");
  assert.equal(h.sent.at(-1).type,"SET_OPACITY");
  assert.equal(h.document.activeElement,input);
});

test("header drag clamps and saves position; setting pushes apply position and focus guard", async () => {
  const h = harness();
  await h.message("QUIZ_LENS_OPEN");
  assert.equal(h.guards.at(-1).interacting, false);
  const header = h.find("ql-panel").children[0];
  h.fire(header, "pointerdown");
  h.fire(h.document, "pointermove", { clientX: -10000, clientY: 10000 });
  assert.equal(h.guards.at(-1).interacting, true);
  h.fire(h.document, "pointerup");
  await flush();
  const saved = h.sent.find((item) => item.type === "SET_PANEL_POSITION").position;
  assert.equal(saved.x, 8);
  assert.equal(saved.y, 732);
  await h.runTimer(180);
  assert.equal(h.guards.at(-1).interacting, false);
  await h.message("QUIZ_LENS_SETTINGS", { settings: { ...h.initial, panelPosition: { x: 100, y: 150 }, focusGuard: false } });
  assert.equal(h.host().style.left, "100px");
  assert.equal(h.host().style.top, "150px");
  assert.equal(h.guards.at(-1).enabled, false);
});

test("focus exceptions disable guard per exact or wildcard host without disabling the panel", async () => {
  for (const [exceptions, hostname, expected] of [
    [["quiz.example.com"], "quiz.example.com", false],
    [["*.example.com"], "quiz.example.com", false],
    [["*.example.com"], "example.com", true]
  ]) {
    const h = harness({ focusExceptions: exceptions });
    h.context.location.hostname = hostname;
    await h.ready();
    assert.equal(h.guards.at(-1).enabled, expected, hostname);
    assert.equal((await h.message("QUIZ_LENS_OPEN")).ok, true, "exception host still supports the panel");
  }
});

test("top frame applies broadcast focus state locally without relaying it", async () => {
  const h = harness();
  await h.ready();
  const sentCount = h.sent.filter(message => message.type === "SET_FOCUS_GUARD_STATE").length;
  assert.equal((await h.message("QUIZ_LENS_FOCUS_STATE", { enabled: true, interacting: true })).ok, true);
  assert.equal(h.guards.at(-1).enabled, true);
  assert.equal(h.guards.at(-1).interacting, true);
  assert.equal(h.sent.filter(message => message.type === "SET_FOCUS_GUARD_STATE").length, sentCount);
});

test("Escape cancels only the crop and preserves the previous panel visibility", async () => {
  for (const wasVisible of [false, true]) {
    const h = harness();
    if (wasVisible) await h.message("QUIZ_LENS_OPEN");
    await h.message("QUIZ_LENS_CAPTURE");
    assert.equal(h.host().style.visibility, "hidden");
    const event = h.fire(h.document, "keydown", { key: "Escape" });
    assert.equal(event.defaultPrevented, true);
    assert.equal(h.host().style.visibility, "visible");
    assert.equal(h.host().style.display, wasVisible ? "block" : "none");
    assert.equal(h.requests.length, 0);
    assert.equal(h.document.documentElement.children.some((element) => element._shadow?.children[1]?.getAttribute("class") === "surface"), false);
    const normalEscape = h.fire(h.document, "keydown", { key: "Escape" });
    assert.equal(!!normalEscape.defaultPrevented, false);
  }
});

test("tiny crops never send and page geometry changes cancel the overlay", async () => {
  const h = harness();
  await capture(h, { x: 100, y: 100 }, { x: 102, y: 102 });
  assert.equal(h.requests.length, 0);
  assert.match(h.find("ql-status").textContent, /quá nhỏ/);
  h.advance();
  await h.message("QUIZ_LENS_CAPTURE");
  h.fire(h.document, "scroll", { target: h.document.body });
  assert.equal(h.host().style.visibility, "visible");
  assert.equal(h.requests.length, 0);
  assert.equal(h.document.documentElement.children.filter((item) => item.localName === "div" && item.shadowMode === "closed").length, 1);
});

test("hiding in-flight capture keeps it running and never reopens on handshake or result", async () => {
  const h = harness();
  const request = await capture(h);
  await h.message("QUIZ_LENS_TOGGLE");
  assert.equal(h.host().style.display, "none");
  assert.equal(h.sent.some((item) => item.type === "CANCEL_SOLVE"), false);
  await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.message.requestId });
  assert.equal(h.host().style.display, "none");
  request.resolve(success);
  await flush();
  assert.equal(h.host().style.display, "none");
  h.advance();
  await h.message("QUIZ_LENS_TOGGLE");
  assert.equal(h.find("ql-answer").textContent, "B. 4");
});

test("timeout and explicit cancel release busy state and ignore late results", async () => {
  for (const timeout of [false, true]) {
    const h = harness();
    const request = await capture(h);
    if (timeout) await h.runTimer(180000);
    else h.fire(h.find("ql-cancel"), "click");
    assert.equal(h.host().style.visibility, "visible");
    assert.equal(h.find("ql-capture").disabled, false);
    assert.equal(h.sent.some((item) => item.type === "CANCEL_SOLVE"), true);
    request.resolve(success);
    await flush();
    assert.equal(h.find("ql-answer").textContent, "");
  }
});

test("disabled state cannot capture; file demos require an empty allowlist", async () => {
  const off = harness({ enabled: false });
  assert.equal((await off.message("QUIZ_LENS_CAPTURE")).ok, false);
  assert.equal((await off.message("QUIZ_LENS_OPEN")).ok, false);
  assert.equal(off.host(), undefined);
  assert.equal(off.requests.length, 0);
  const h = harness();
  h.context.location.protocol = "file:";
  h.context.location.hostname = "";
  assert.equal((await h.message("QUIZ_LENS_OPEN")).ok, true);
  await h.message("QUIZ_LENS_SETTINGS", { settings: { ...h.initial, allowedDomains: ["quiz.example.com"] } });
  assert.equal((await h.message("QUIZ_LENS_CAPTURE")).ok, false);
});

test("result identifies the configured Gemini account and keeps its selected model unverified", async () => {
  const cases = [
    { settings: { accountIndex: 1 }, response: {}, expected: "Gemini Web · /u/1 · Mặc định tài khoản" },
    { settings: { accountIndex: 2 }, response: { model: "3.5 Flash-Lite", modelVerified: true, modelSource: "response-metadata" }, expected: "Gemini Web · /u/2 · Mặc định tài khoản" },
    { settings: { accountIndex: 0 }, response: { modelId: "neon-high", modelLabel: "Neon High" }, expected: "Gemini Web · /u/0 · Neon High" }
  ];
  for (const { settings, response, expected } of cases) {
    const h = harness(settings);
    const request = await capture(h);
    await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.message.requestId });
    request.resolve({ ...success, ...response });
    await flush();
    assert.equal(h.find("ql-model").textContent, expected);
    assert.equal(h.find("ql-model").hidden, false);
    assert.match(h.find("ql-model").getAttribute("title"), /Nguồn phản hồi: Gemini Web.*model thực tế/i);
    assert.equal(h.find("ql-answer").textContent, "B. 4");
  }
});

test("multiple question answers stay separate in the compact panel, including missing context", async () => {
  const h = harness();
  const request = await capture(h);
  const answers = [
    { questionLabel: "Câu 1", answer: "C", explanation: "Xác suất bằng 1/2.", confidence: "high", needsMoreContext: false },
    { questionLabel: "Câu 2", answer: "", explanation: "Chưa thấy lựa chọn.", confidence: "low", needsMoreContext: true }
  ];
  assert.match(request.message.question, /tất cả.*câu/i);
  await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.message.requestId });
  request.resolve({ ...success, result: { ...success.result, answers } });
  await flush();
  assert.equal(h.find("ql-answer").textContent, "Câu 1: C\nCâu 2: Chưa đủ dữ kiện");
  assert.equal(h.find("ql-answer").getAttribute("data-multiple"), "true");
  assert.equal(h.find("ql-explanation").textContent, "Câu 1: Xác suất bằng 1/2.\nCâu 2: Chưa thấy lựa chọn.");
  assert.equal(h.find("ql-explanation-details").open, false);
  assert.equal(h.host().getBoundingClientRect().width, 240);
});

test("a second capture works after scrolling and starts with fresh model metadata", async () => {
  const h = harness();
  const first = await capture(h);
  await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: first.message.requestId });
  h.fire(h.document, "scroll", { target: h.document.body });
  first.resolve({ ...success, model: "3.5 Flash-Lite", modelVerified: true, modelSource: "response-metadata" });
  await flush();
  assert.equal(h.find("ql-capture").disabled, false);
  h.advance();
  const second = await capture(h);
  assert.notEqual(second.message.requestId, first.message.requestId);
  assert.equal(h.requests.length, 2);
  assert.equal(h.find("ql-model").hidden, true);
  await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: second.message.requestId });
  second.resolve({ ...success, result: { ...success.result, answer: "A. 10" } });
  await flush();
  assert.equal(h.find("ql-answer").textContent, "A. 10");
  assert.equal(h.find("ql-model").textContent, "Gemini Web · /u/1 · Mặc định tài khoản");
});

test("HUD labels the selected AI provider and explicit fallback source", async () => {
  const h = harness();
  const request = await capture(h);
  await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: request.message.requestId });
  request.resolve({ ...success, provider: "claude-web", providerLabel: "Claude Web", fallbackUsed: true, modelId: "claude-sonnet", modelLabel: "Claude Sonnet" });
  await flush();
  assert.equal(h.find("ql-model").textContent, "Claude Web · Claude Sonnet · dự phòng");
});

test("cancel after capture ignores an old response even when a new capture is in progress", async () => {
  const h = harness();
  const first = await capture(h);
  await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: first.message.requestId });
  h.fire(h.find("ql-cancel"), "click");
  h.advance();
  const second = await capture(h);
  first.resolve(success);
  await flush();
  assert.equal(h.find("ql-result").hidden, true);
  assert.equal(h.find("ql-capture").disabled, true);
  assert.equal((await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: first.message.requestId })).ok, false);
  await h.message("QUIZ_LENS_CAPTURE_DONE", { requestId: second.message.requestId });
  second.resolve({ ...success, result: { ...success.result, answer: "D" } });
  await flush();
  assert.equal(h.find("ql-answer").textContent, "D");
});

test("a successful response without the capture acknowledgement cannot show a result", async () => {
  const h = harness();
  const request = await capture(h);
  request.resolve(success);
  await flush();
  assert.equal(h.find("ql-result").hidden, true);
  assert.match(h.find("ql-status").textContent, /chụp/);
  assert.equal(h.find("ql-capture").disabled, false);
});

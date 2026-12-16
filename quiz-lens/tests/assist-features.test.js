import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { normalizeSettings } from "../settings.js";
import { buildWebPrompt, parseWebResult } from "../providers/gemini-core.js";
import { applyPageAnswer } from "../page-actions.js";

const contentSource = await readFile(new URL("../content.js", import.meta.url), "utf8");
const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };

test("settings normalize highlight, discreetMode, autoClick and clamp delay bounds", () => {
  const defaults = normalizeSettings();
  assert.equal(defaults.highlightAnswers, true);
  assert.equal(defaults.discreetMode, false);
  assert.equal(defaults.autoClick, false);
  assert.equal(defaults.autoClickMinMs, 800);
  assert.equal(defaults.autoClickMaxMs, 2200);

  const clamped = normalizeSettings({ autoClick: true, autoClickMinMs: 5000, autoClickMaxMs: 1000, discreetMode: true, highlightAnswers: false });
  assert.equal(clamped.autoClick, true);
  assert.equal(clamped.autoClickMinMs, 5000);
  assert.equal(clamped.autoClickMaxMs, 5000);
  assert.equal(clamped.discreetMode, true);
  assert.equal(clamped.highlightAnswers, false);

  assert.throws(() => normalizeSettings({ autoClick: "yes" }));
  assert.throws(() => normalizeSettings({ autoClickMinMs: NaN }));
});

test("parseWebResult preserves optional selectedOptions and questionType when provided", () => {
  const parsed = parseWebResult(JSON.stringify({
    questionNumber: "4",
    answer: "A, C",
    explanation: "Hai số nguyên tố.",
    confidence: "high",
    needsMoreContext: false,
    selectedOptions: ["A", "C"],
    questionType: "multi"
  }));
  assert.deepEqual(parsed.selectedOptions, ["A", "C"]);
  assert.equal(parsed.questionType, "multi");
});

test("applyPageAnswer clicks unselected options, skips selected ones, fills open text and blocks password fields", () => {
  const clickedIds = [];
  const makeTarget = (id, props = {}) => ({
    nodeType: 1,
    localName: props.tag || "button",
    type: props.type || "",
    checked: props.checked || false,
    value: "",
    isContentEditable: false,
    parentElement: null,
    attributes: new Map(Object.entries(props.attrs || {})),
    getAttribute(k) { return this.attributes.get(k) ?? null; },
    matches(sel) { return sel.includes(this.localName); },
    closest(sel) { return sel.includes(this.localName) ? this : null; },
    querySelector() { return null; },
    click() { clickedIds.push(id); },
    dispatchEvent(ev) { this.events = (this.events || []).concat(ev.type); }
  });

  const optA = makeTarget("A", { attrs: { role: "checkbox", "aria-checked": "false" } });
  const optB = makeTarget("B", { attrs: { role: "checkbox", "aria-checked": "true" } });
  const optAzotaSelected = makeTarget("AzotaSelected", { attrs: { class: "btn border-slate-400 mr-3 selected-answer border-selected-answer" } });
  const textField = makeTarget("txt", { tag: "textarea" });
  const passField = makeTarget("pwd", { tag: "input", type: "password" });

  const points = new Map([
    ["110,120", optA],
    ["110,170", optB],
    ["42,220", optAzotaSelected],
    ["200,315", textField],
    ["200,415", passField]
  ]);
  const env = vm.createContext({
    window: { innerWidth: 1200, innerHeight: 900 },
    document: {
      body: { localName: "body" },
      documentElement: { localName: "html" },
      elementFromPoint: (x, y) => points.get(`${Math.round(x)},${Math.round(y)}`) || null
    },
    HTMLTextAreaElement: { prototype: {} },
    HTMLInputElement: { prototype: {} },
    Event: class { constructor(type) { this.type = type; } }
  });
  const run = (payload) => vm.runInContext(`(${applyPageAnswer.toString()})(${JSON.stringify(payload)})`, env);

  const res = run({
    rects: [
      { left: 10, top: 100, width: 200, height: 40 },
      { left: 10, top: 150, width: 200, height: 40 },
      { left: 22, top: 200, width: 40, height: 40 }
    ]
  });
  assert.equal(res.ok, true);
  assert.equal(res.clicked, 1);
  assert.equal(res.skippedSelected, 2);
  assert.deepEqual(clickedIds, ["A"]);

  const filled = run({ openAnswer: "Hà Nội", inputRect: { left: 100, top: 300, width: 200, height: 30 } });
  assert.equal(filled.ok, true);
  assert.equal(filled.filled, true);
  assert.equal(textField.value, "Hà Nội");

  const blocked = run({ openAnswer: "secret", inputRect: { left: 100, top: 400, width: 200, height: 30 } });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, "password-field");
  assert.equal(passField.value, "");
});

test("HUD renders Closed Shadow DOM highlight overlay, discreet dot, batch scan and opt-in auto-click without mutating page DOM", async () => {
  const sent = [];
  const timers = new Map();
  let timerSeq = 0;
  let messageListener;
  const elements = [];
  class Target {
    listeners = new Map();
    addEventListener(type, cb) { const list = this.listeners.get(type) || []; list.push(cb); this.listeners.set(type, list); }
    removeEventListener(type, cb) { this.listeners.set(type, (this.listeners.get(type) || []).filter(i => i !== cb)); }
    dispatchEvent(ev) {
      ev.target ||= this;
      ev.preventDefault ||= () => { ev.defaultPrevented = true; };
      ev.stopPropagation ||= () => { ev.stopped = true; };
      ev.stopImmediatePropagation ||= () => { ev.immediate = true; };
      for (const cb of [...(this.listeners.get(ev.type) || [])]) cb(ev);
      return !ev.defaultPrevented;
    }
  }
  class El extends Target {
    nodeType = 1; attributes = new Map(); children = []; parentElement = null; isConnected = true;
    hidden = false; open = false; value = ""; disabled = false; textContent = "";
    style = { setProperty(k, v) { this[k] = v; } };
    classList = { toggle: (n, v) => { this[n] = v; } };
    constructor(tag) { super(); this.localName = tag; elements.push(this); }
    setAttribute(k, v) { this.attributes.set(k, String(v)); if (k === "hidden") this.hidden = true; }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    append(...kids) { for (const k of kids) { k.parentElement = this; this.children.push(k); } }
    appendChild(k) { k.remove(); this.append(k); return k; }
    remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(c => c !== this); this.parentElement = null; }
    matches(s) { return s.split(",").some(e => e.startsWith(".") ? (this.getAttribute("class") || "").split(" ").includes(e.slice(1)) : e === this.localName); }
    closest(s) { return this.matches(s) ? this : this.parentElement?.closest(s) || null; }
    contains(n) { return n === this || (!!n?.parentElement && this.contains(n.parentElement)); }
    getRootNode() { return this.parentElement ? this.parentElement.getRootNode() : this; }
    attachShadow(o) { this.shadowMode = o.mode; this._shadow = new El("#shadow"); return this._shadow; }
    getBoundingClientRect() { return { left: 100, top: 100, width: 240, height: 160, right: 340, bottom: 260 }; }
    focus() {} select() {}
  }
  const document = new Target();
  document.documentElement = new El("html");
  document.body = new El("body");
  document.documentElement.append(document.body);
  document.createElement = (t) => new El(t);
  const window = new Target();

  const ctx = vm.createContext({
    document, window, innerWidth: 1200, innerHeight: 900,
    location: { protocol: "https:", hostname: "courses.ut.edu.vn", pathname: "/mod/quiz/attempt.php", href: "https://courses.ut.edu.vn/mod/quiz/attempt.php" },
    crypto: { randomUUID: () => "req-assist-1" },
    Date,
    Math,
    CustomEvent: class { constructor(type, opt) { this.type = type; this.detail = opt.detail; } },
    setTimeout: (cb, delay) => { const id = ++timerSeq; timers.set(id, { cb, delay }); return id; },
    clearTimeout: (id) => timers.delete(id),
    requestAnimationFrame: (cb) => Promise.resolve().then(cb),
    MutationObserver: class { observe() {} disconnect() {} },
    chrome: {
      runtime: {
        onMessage: { addListener: (fn) => { messageListener = fn; } },
        sendMessage: async (msg) => {
          sent.push(msg);
          if (msg.type === "GET_PUBLIC_SETTINGS") {
            return { ok: true, settings: { enabled: true, allowedDomains: [], opacity: 90, highlightAnswers: true, discreetMode: false, autoClick: true, autoClickMinMs: 500, autoClickMaxMs: 500 }, shortcuts: {} };
          }
          if (msg.type === "READ_QUESTION" && msg.mode === "batch") {
            return {
              ok: true,
              platform: "moodle",
              combinedText: "[Câu 1]\n2+2?\nA. 3\nB. 4",
              questions: [{
                questionLabel: "Câu 1", questionNumber: "1", text: "2+2?", signature: "sig-b1",
                options: [{ index: 1, label: "B", text: "4", rect: { left: 100, top: 200, width: 300, height: 40 }, inputType: "radio", selected: false }]
              }]
            };
          }
          if (msg.type === "SOLVE_QUESTION") {
            return {
              ok: true,
              provider: "gemini-web",
              result: { answer: "B. 4", explanation: "2+2=4", confidence: "high", needsMoreContext: false },
              batchMatches: [{
                questionLabel: "Câu 1",
                matchedIndices: [1],
                matchedOptions: [{ index: 1, label: "B", text: "4", rect: { left: 100, top: 200, width: 300, height: 40 }, selected: false }]
              }]
            };
          }
          if (msg.type === "APPLY_ANSWER") return { ok: true, clicked: 1, skippedSelected: 0, filled: false };
          return { ok: true };
        }
      }
    }
  });
  vm.runInContext(contentSource, ctx);
  await flush();
  messageListener({ type: "QUIZ_LENS_OPEN", timestamp: Date.now() }, {}, () => {});
  await flush();

  const find = (id) => elements.find(el => el.getAttribute("id") === id);
  assert.ok(find("ql-platform-auto"), "Moodle shows platform auto button");
  assert.ok(find("ql-batch-scan"), "Moodle shows batch scan button");

  // Trigger batch scan -> renders closed shadow highlight overlay AND schedules auto-click
  find("ql-batch-scan").dispatchEvent({ type: "click" });
  await flush();
  const closedOverlays = document.documentElement.children.filter(el => el.localName === "div" && el.shadowMode === "closed");
  assert.equal(closedOverlays.length, 2, "panel host + highlight overlay host");
  const hlOverlay = closedOverlays[1];
  assert.equal(hlOverlay.getAttribute("id"), null);
  assert.equal(hlOverlay.getAttribute("class"), null);
  assert.ok(hlOverlay._shadow.children.some(c => c.getAttribute("class") === "hl-box"));

  // Run scheduled 500ms auto-click timer
  for (const [id, t] of [...timers]) {
    if (t.delay === 500) { timers.delete(id); await t.cb(); }
  }
  await flush();
  assert.ok(sent.some(m => m.type === "APPLY_ANSWER" && m.rects.length === 1));

  // Toggle discreet mode -> hides panel, shows discreet dot, converts highlight box to subtle dot
  find("ql-discreet-toggle").dispatchEvent({ type: "click" });
  await flush();
  assert.equal(find("ql-panel").hidden, true);
  assert.equal(find("ql-discreet-dot").hidden, false);
  const discreetOverlay = document.documentElement.children.filter(el => el.localName === "div" && el.shadowMode === "closed")[1];
  assert.ok(discreetOverlay._shadow.children.some(c => c.getAttribute("class") === "hl-dot"));
  assert.ok(sent.some(m => m.type === "SET_DISCREET_MODE" && m.discreetMode === true));
});

test("service worker matches options, records session history, and enforces autoClick & signature verification in APPLY_ANSWER", async () => {
  const noopEvent = { addListener() {} };
  const localData = { quizLensSettings: { enabled: true, autoClick: false, highlightAnswers: true } };
  const sessionData = {};
  globalThis.chrome = {
    runtime: { id: "fixture-assist", getURL: p => "chrome-extension://fixture-assist/" + p, onMessage: noopEvent },
    commands: { onCommand: noopEvent },
    tabs: { onRemoved: noopEvent, onUpdated: noopEvent, query: async () => [], sendMessage: async () => ({ ok: true }) },
    storage: {
      onChanged: noopEvent,
      local: {
        setAccessLevel: async () => {},
        get: async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(k => [k, structuredClone(localData[k])])),
        set: async v => Object.assign(localData, structuredClone(v))
      },
      session: {
        setAccessLevel: async () => {},
        get: async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(k => [k, structuredClone(sessionData[k])])),
        set: async v => Object.assign(sessionData, structuredClone(v))
      }
    }
  };
  const { createRouter } = await import("../service-worker.js");
  let liveSignature = "sig-live-1";
  let appliedArgs = null;
  const chromeApi = {
    ...globalThis.chrome,
    scripting: {
      async executeScript(input) {
        if (input.func.name === "readPageQuestion") {
          return [{ frameId: 0, result: { text: "2+2?", signature: liveSignature } }];
        }
        appliedArgs = input.args[0];
        return [{ frameId: 0, result: { ok: true, clicked: 1, skippedSelected: 0, filled: false } }];
      }
    }
  };
  const router = createRouter({
    chromeApi,
    solve: async () => ({
      provider: "gemini-web",
      providerLabel: "Gemini Web",
      result: { answer: "B. 4", selectedOptions: ["B"], explanation: "2 + 2 = 4", confidence: "high", needsMoreContext: false }
    })
  });
  const sender = { id: "fixture-assist", url: "https://courses.ut.edu.vn/mod/quiz/attempt.php", frameId: 0, tab: { id: 9, windowId: 1 } };

  // Solve returns matched option coordinates and records session history
  const solved = await router({
    type: "SOLVE_QUESTION",
    requestId: "r-match-1",
    question: "2 + 2?",
    includeImage: false,
    options: [
      { index: 0, label: "A", text: "3", rect: { left: 10, top: 100, width: 200, height: 30 }, inputType: "radio", selected: false },
      { index: 1, label: "B", text: "4", rect: { left: 10, top: 140, width: 200, height: 30 }, inputType: "radio", selected: false }
    ]
  }, sender);
  assert.equal(solved.ok, true);
  assert.equal(Number.isFinite(solved.elapsedMs), true);
  assert.deepEqual(solved.match.matchedIndices, [1]);

  const warmed = await router({ type: "WARM_SESSION" }, sender);
  assert.equal(warmed.ok, true);

  const hist = await router({ type: "GET_HISTORY", query: "4" }, sender);
  assert.equal(hist.ok, true);
  assert.equal(hist.total, 1);
  assert.equal(hist.items[0].platform, "moodle");

  const exported = await router({ type: "EXPORT_HISTORY", format: "markdown" }, sender);
  assert.equal(exported.ok, true);
  assert.match(exported.content, /B\. 4/);

  // APPLY_ANSWER rejected while autoClick is disabled
  const denied = await router({
    type: "APPLY_ANSWER",
    rects: [{ left: 10, top: 140, width: 200, height: 30 }],
    expectedSignature: "sig-live-1",
    mode: "platform"
  }, sender);
  assert.equal(denied.ok, false);

  // Enable autoClick, test stale signature guard, then matching signature success
  localData.quizLensSettings.autoClick = true;
  liveSignature = "sig-changed";
  const stale = await router({
    type: "APPLY_ANSWER",
    rects: [{ left: 10, top: 140, width: 200, height: 30 }],
    expectedSignature: "sig-live-1",
    mode: "platform"
  }, sender);
  assert.equal(stale.ok, false);
  assert.equal(stale.stale, true);
  assert.equal(appliedArgs, null);

  liveSignature = "sig-live-1";
  const applied = await router({
    type: "APPLY_ANSWER",
    rects: [{ left: 10, top: 140, width: 200, height: 30 }],
    expectedSignature: "sig-live-1",
    mode: "platform"
  }, sender);
  assert.equal(applied.ok, true);
  assert.equal(applied.clicked, 1);
  assert.equal(appliedArgs.rects.length, 1);
});

test("auto-crop solves image/math questions in both platform auto-watch and batch Quét trang, highlighting matched options", async () => {
  const sent = [];
  const pendingSolves = [];
  let messageListener;
  const elements = [];
  class Target {
    listeners = new Map();
    addEventListener(type, cb) { const list = this.listeners.get(type) || []; list.push(cb); this.listeners.set(type, list); }
    removeEventListener(type, cb) { this.listeners.set(type, (this.listeners.get(type) || []).filter(i => i !== cb)); }
    dispatchEvent(ev) {
      ev.target ||= this;
      ev.preventDefault ||= () => { ev.defaultPrevented = true; };
      ev.stopPropagation ||= () => { ev.stopped = true; };
      ev.stopImmediatePropagation ||= () => { ev.immediate = true; };
      for (const cb of [...(this.listeners.get(ev.type) || [])]) cb(ev);
      return !ev.defaultPrevented;
    }
  }
  class El extends Target {
    nodeType = 1; attributes = new Map(); children = []; parentElement = null; isConnected = true;
    hidden = false; open = false; value = ""; disabled = false; textContent = "";
    style = { setProperty(k, v) { this[k] = v; } };
    classList = { toggle: (n, v) => { this[n] = v; } };
    constructor(tag) { super(); this.localName = tag; elements.push(this); }
    setAttribute(k, v) { this.attributes.set(k, String(v)); if (k === "hidden") this.hidden = true; }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    append(...kids) { for (const k of kids) { k.parentElement = this; this.children.push(k); } }
    appendChild(k) { k.remove(); this.append(k); return k; }
    remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(c => c !== this); this.parentElement = null; }
    matches(s) { return s.split(",").some(e => e.startsWith(".") ? (this.getAttribute("class") || "").split(" ").includes(e.slice(1)) : e === this.localName); }
    closest(s) { return this.matches(s) ? this : this.parentElement?.closest(s) || null; }
    contains(n) { return n === this || (!!n?.parentElement && this.contains(n.parentElement)); }
    getRootNode() { return this.parentElement ? this.parentElement.getRootNode() : this; }
    attachShadow(o) { this.shadowMode = o.mode; this._shadow = new El("#shadow"); return this._shadow; }
    getBoundingClientRect() { return { left: 100, top: 100, width: 240, height: 160, right: 340, bottom: 260 }; }
    focus() {} select() {}
  }
  const document = new Target();
  document.documentElement = new El("html");
  document.body = new El("body");
  document.documentElement.append(document.body);
  document.createElement = (t) => new El(t);
  const window = new Target();

  const ctx = vm.createContext({
    document, window, innerWidth: 1200, innerHeight: 900,
    location: { protocol: "https:", hostname: "azota.vn", pathname: "/vi/test/take-test/1", href: "https://azota.vn/vi/test/take-test/1" },
    crypto: { randomUUID: () => "req-autocrop-" + (pendingSolves.length + 1) },
    Date, Math,
    CustomEvent: class { constructor(type, opt) { this.type = type; this.detail = opt.detail; } },
    setTimeout: () => 1,
    clearTimeout: () => {},
    requestAnimationFrame: (cb) => Promise.resolve().then(cb),
    MutationObserver: class { observe() {} disconnect() {} },
    chrome: {
      runtime: {
        onMessage: { addListener: (fn) => { messageListener = fn; } },
        sendMessage: async (msg) => {
          sent.push(msg);
          if (msg.type === "GET_PUBLIC_SETTINGS") {
            return { ok: true, settings: { enabled: true, allowedDomains: [], opacity: 90, highlightAnswers: true, discreetMode: false, autoClick: false }, shortcuts: {} };
          }
          if (msg.type === "READ_QUESTION" && msg.mode === "batch") {
            return {
              ok: true,
              platform: "azota",
              combinedText: "[Câu 1]\nXác suất?\n[Câu 2]\nTổ hợp?\n[Câu 3]\nSố phức?",
              questions: [
                {
                  questionLabel: "Câu 1", questionNumber: "1", text: "Xác suất?", signature: "s1",
                  needsImage: true, truncated: false,
                  cardRect: { left: 20, top: 80, width: 720, height: 340 },
                  options: [{ index: 2, label: "C", text: "[Hình]", rect: { left: 30, top: 260, width: 120, height: 40 }, clickRect: { left: 30, top: 264, width: 32, height: 32 } }]
                },
                {
                  questionLabel: "Câu 2", questionNumber: "2", text: "Tổ hợp?", signature: "s2",
                  needsImage: true, truncated: false,
                  cardRect: { left: 20, top: 440, width: 720, height: 340 },
                  options: [{ index: 0, label: "A", text: "[Hình]", rect: { left: 30, top: 560, width: 120, height: 40 }, clickRect: { left: 30, top: 564, width: 32, height: 32 } }]
                },
                {
                  // Cut off at bottom (>50% outside viewport 900px) -> must be excluded from batch union crop
                  questionLabel: "Câu 3", questionNumber: "3", text: "Số phức?", signature: "s3",
                  needsImage: true, truncated: false,
                  cardRect: { left: 20, top: 820, width: 720, height: 340 },
                  options: []
                }
              ]
            };
          }
          if (msg.type === "SOLVE_QUESTION") {
            return new Promise((resolve) => pendingSolves.push({ msg, resolve }));
          }
          return { ok: true };
        }
      }
    }
  });
  vm.runInContext(contentSource, ctx);
  await flush();
  messageListener({ type: "QUIZ_LENS_OPEN", timestamp: Date.now() }, {}, () => {});
  await flush();

  const find = (id) => elements.find(el => el.getAttribute("id") === id);
  find("ql-batch-scan").dispatchEvent({ type: "click" });
  await flush();

  assert.equal(pendingSolves.length, 1);
  const req = pendingSolves[0].msg;
  assert.equal(req.includeImage, true);
  assert.deepEqual({ ...req.region }, { x: 20, y: 80, width: 720, height: 700 });
  assert.equal(req.batchQuestions.length, 2);

  // Worker confirms capture done -> HUD unhides -> answer resolves -> highlights both Câu 1 and Câu 2
  let ack;
  messageListener({ type: "QUIZ_LENS_CAPTURE_DONE", requestId: req.requestId }, {}, (r) => { ack = r; });
  assert.equal(ack.ok, true);
  pendingSolves[0].resolve({
    ok: true,
    provider: "gemini-web",
    result: {
      answer: "Câu 1: C\nCâu 2: A",
      explanation: "",
      confidence: "high",
      needsMoreContext: false,
      answers: [
        { questionLabel: "Câu 1", questionNumber: "1", answer: "C", explanation: "", confidence: "high", needsMoreContext: false },
        { questionLabel: "Câu 2", questionNumber: "2", answer: "A", explanation: "", confidence: "high", needsMoreContext: false }
      ]
    },
    batchMatches: [
      { questionLabel: "Câu 1", matchedIndices: [2], matchedOptions: [{ index: 2, label: "C", rect: { left: 30, top: 260, width: 120, height: 40 }, clickRect: { left: 30, top: 264, width: 32, height: 32 } }] },
      { questionLabel: "Câu 2", matchedIndices: [0], matchedOptions: [{ index: 0, label: "A", rect: { left: 30, top: 560, width: 120, height: 40 }, clickRect: { left: 30, top: 564, width: 32, height: 32 } }] }
    ]
  });
  await flush();
  const overlays = document.documentElement.children.filter(el => el.localName === "div" && el.shadowMode === "closed");
  assert.equal(overlays.length, 2);
  const boxes = overlays[1]._shadow.children.filter(c => c.getAttribute("class") === "hl-box");
  assert.equal(boxes.length, 2);

  // Scrolling down moves document-anchored highlights out of viewport (display: none) instead of floating over new questions
  window.scrollY = 600;
  document.dispatchEvent({ type: "scroll", target: document.body });
  assert.equal(boxes[0].style.display, "none");
  assert.equal(boxes[1].style.display, "none");
  window.scrollY = 100;
  document.dispatchEvent({ type: "scroll", target: document.body });
  assert.equal(boxes[0].style.display, "block");
  assert.equal(boxes[0].style.top, "159px");
});

test("Azota continuous auto-solve stays active across scrolling without needing to re-click or aim mouse cursor", async () => {
  const timers = new Map();
  let timerSeq = 0;
  let nowMs = 10000;
  let messageListener;
  const elements = [];
  const solveCalls = [];
  let pageBatch = [
    {
      questionLabel: "Câu 1", questionNumber: "1", text: "Q1?", signature: "sig-1",
      needsImage: false, truncated: false,
      cardRect: { left: 20, top: 80, width: 700, height: 300 },
      options: [{ index: 0, label: "A", text: "1", rect: { left: 30, top: 200, width: 100, height: 40 }, selected: true }]
    },
    {
      questionLabel: "Câu 2", questionNumber: "2", text: "Q2?", signature: "sig-2",
      needsImage: false, truncated: false,
      cardRect: { left: 20, top: 400, width: 700, height: 300 },
      options: [{ index: 1, label: "B", text: "2", rect: { left: 30, top: 520, width: 100, height: 40 }, selected: false }]
    }
  ];
  class Target {
    listeners = new Map();
    addEventListener(type, cb) { const list = this.listeners.get(type) || []; list.push(cb); this.listeners.set(type, list); }
    removeEventListener(type, cb) { this.listeners.set(type, (this.listeners.get(type) || []).filter(i => i !== cb)); }
    dispatchEvent(ev) {
      ev.target ||= this;
      ev.preventDefault ||= () => {};
      ev.stopPropagation ||= () => {};
      ev.stopImmediatePropagation ||= () => {};
      for (const cb of [...(this.listeners.get(ev.type) || [])]) cb(ev);
      return true;
    }
  }
  class El extends Target {
    nodeType = 1; attributes = new Map(); children = []; parentElement = null; isConnected = true;
    hidden = false; open = false; value = ""; disabled = false; textContent = "";
    style = { setProperty(k, v) { this[k] = v; } };
    classList = { toggle: (n, v) => { this[n] = v; } };
    constructor(tag) { super(); this.localName = tag; elements.push(this); }
    setAttribute(k, v) { this.attributes.set(k, String(v)); if (k === "hidden") this.hidden = true; }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    append(...kids) { for (const k of kids) { k.parentElement = this; this.children.push(k); } }
    appendChild(k) { k.remove(); this.append(k); return k; }
    remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(c => c !== this); this.parentElement = null; }
    matches(s) { return s.split(",").some(e => e.startsWith(".") ? (this.getAttribute("class") || "").split(" ").includes(e.slice(1)) : e === this.localName); }
    closest(s) { return this.matches(s) ? this : this.parentElement?.closest(s) || null; }
    contains(n) { return n === this || (!!n?.parentElement && this.contains(n.parentElement)); }
    getRootNode() { return this.parentElement ? this.parentElement.getRootNode() : this; }
    attachShadow(o) { this.shadowMode = o.mode; this._shadow = new El("#shadow"); return this._shadow; }
    getBoundingClientRect() { return { left: 100, top: 100, width: 240, height: 160, right: 340, bottom: 260 }; }
    focus() {} select() {}
  }
  const document = new Target();
  document.documentElement = new El("html");
  document.body = new El("body");
  document.documentElement.append(document.body);
  document.createElement = (t) => new El(t);
  const window = new Target();
  window.scrollX = 0; window.scrollY = 0;

  const ctx = vm.createContext({
    document, window, innerWidth: 1200, innerHeight: 900,
    location: { protocol: "https:", hostname: "azota.vn", pathname: "/vi/test/take-test/1", href: "https://azota.vn/vi/test/take-test/1" },
    crypto: { randomUUID: () => "req-cont-" + (solveCalls.length + 1) },
    Date: class extends Date { static now() { return nowMs; } },
    Math,
    CustomEvent: class { constructor(type, opt) { this.type = type; this.detail = opt.detail; } },
    setTimeout: (cb, delay) => { const id = ++timerSeq; timers.set(id, { cb, delay }); return id; },
    clearTimeout: (id) => timers.delete(id),
    requestAnimationFrame: (cb) => Promise.resolve().then(cb),
    MutationObserver: class { observe() {} disconnect() {} },
    chrome: {
      runtime: {
        onMessage: { addListener: (fn) => { messageListener = fn; } },
        sendMessage: async (msg) => {
          if (msg.type === "GET_PUBLIC_SETTINGS") {
            return { ok: true, settings: { enabled: true, allowedDomains: [], opacity: 90, highlightAnswers: true, discreetMode: false, autoClick: true, autoClickMinMs: 200, autoClickMaxMs: 200 }, shortcuts: {} };
          }
          if (msg.type === "READ_QUESTION" && msg.mode === "batch") {
            return { ok: true, platform: "azota", combinedText: "batch", questions: pageBatch };
          }
          if (msg.type === "SOLVE_QUESTION") {
            solveCalls.push(msg);
            const firstLabel = msg.batchQuestions[0].questionLabel;
            return {
              ok: true,
              provider: "gemini-web",
              result: { answer: firstLabel + ": B", explanation: "", confidence: "high", needsMoreContext: false },
              batchMatches: [{
                questionLabel: firstLabel,
                matchedIndices: [1],
                matchedOptions: [{ index: 1, label: "B", rect: { left: 30, top: 520, width: 100, height: 40 }, selected: false }]
              }]
            };
          }
          return { ok: true };
        }
      }
    }
  });
  vm.runInContext(contentSource, ctx);
  await flush();
  messageListener({ type: "QUIZ_LENS_OPEN", timestamp: nowMs }, {}, () => {});
  await flush();

  const find = (id) => elements.find(el => el.getAttribute("id") === id);
  const autoBtn = find("ql-platform-auto");
  autoBtn.dispatchEvent({ type: "click" });
  await flush();

  // Skipped Câu 1 (already selected when autoClick is ON) and solved Câu 2 automatically
  assert.equal(solveCalls.length, 1);
  assert.deepEqual(solveCalls[0].batchQuestions.map(q => q.questionLabel), ["Câu 2"]);
  assert.equal(autoBtn.getAttribute("aria-pressed"), "true");

  // User scrolls down to Câu 5 -> debounce settles after 220ms -> automatically solves Câu 5 WITHOUT re-clicking toggle!
  pageBatch = [{
    questionLabel: "Câu 5", questionNumber: "5", text: "Q5?", signature: "sig-5",
    needsImage: false, truncated: false,
    cardRect: { left: 20, top: 120, width: 700, height: 300 },
    options: [{ index: 1, label: "B", text: "5", rect: { left: 30, top: 240, width: 100, height: 40 }, selected: false }]
  }];
  window.scrollY = 1200;
  document.dispatchEvent({ type: "scroll", target: document.body });
  nowMs += 300;
  for (const [id, t] of [...timers]) {
    if (t.delay === 220) { timers.delete(id); await t.cb(); }
  }
  await flush();

  assert.equal(solveCalls.length, 2);
  assert.deepEqual(solveCalls[1].batchQuestions.map(q => q.questionLabel), ["Câu 5"]);
  assert.equal(autoBtn.getAttribute("aria-pressed"), "true");

  // Extra keyboard shortcuts: Alt+G (discreet), Alt+C (autoClick), Alt+V (highlight), Alt+W (stop auto), Alt+X (batch)
  const fireKey = (key, extra = {}) => {
    const ev = { type: "keydown", altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false, key, target: document.body, ...extra };
    document.dispatchEvent(ev);
    return ev;
  };

  fireKey("g");
  await flush();
  assert.equal(find("ql-panel").hidden, true);
  assert.equal(find("ql-discreet-dot").hidden, false);

  fireKey("c");
  await flush();
  assert.match(find("ql-status").textContent, /tắt tự bấm/i);

  fireKey("v");
  await flush();
  assert.match(find("ql-status").textContent, /tắt highlight/i);

  // Typing inside an input field does not trigger Alt+C/Alt+W, while Alt+G still toggles discreet mode
  const textInput = document.createElement("input");
  fireKey("c", { target: textInput });
  await flush();
  assert.match(find("ql-status").textContent, /tắt highlight/i);

  fireKey("w");
  await flush();
  assert.equal(autoBtn.getAttribute("aria-pressed"), "false");

  fireKey("x");
  await flush();
  assert.equal(solveCalls.length, 3);
});

test("Fast Mode optimizes prompt length, settings defaults, session pre-warm, elapsed time display and auto-click delay", async () => {
  const defaults = normalizeSettings();
  assert.equal(defaults.fastMode, true);
  assert.equal(normalizeSettings({ fastMode: false, autoClickMinMs: 0, autoClickMaxMs: 0 }).autoClickMinMs, 0);
  assert.throws(() => normalizeSettings({ fastMode: "fast" }));

  const compact = buildWebPrompt("2 + 2 = ?\nA. 3\nB. 4", "req-fast", "answer-only").prompt;
  const standard = buildWebPrompt("2 + 2 = ?\nA. 3\nB. 4", "req-std", "short").prompt;
  assert.ok(compact.length < standard.length, "answer-only prompt should be shorter than short prompt");
  assert.match(compact, /KHÔNG giải thích/i);

  const sent = [];
  const timers = new Map();
  let timerSeq = 0;
  let messageListener;
  const elements = [];
  class Target {
    listeners = new Map();
    addEventListener(type, cb) { const list = this.listeners.get(type) || []; list.push(cb); this.listeners.set(type, list); }
    removeEventListener(type, cb) { this.listeners.set(type, (this.listeners.get(type) || []).filter(i => i !== cb)); }
    dispatchEvent(ev) {
      ev.target ||= this; ev.preventDefault ||= () => {}; ev.stopPropagation ||= () => {}; ev.stopImmediatePropagation ||= () => {};
      for (const cb of [...(this.listeners.get(ev.type) || [])]) cb(ev);
      return true;
    }
  }
  class El extends Target {
    nodeType = 1; attributes = new Map(); children = []; parentElement = null; isConnected = true;
    hidden = false; open = false; value = ""; disabled = false; textContent = "";
    style = { setProperty(k, v) { this[k] = v; } };
    classList = { toggle: (n, v) => { this[n] = v; } };
    constructor(tag) { super(); this.localName = tag; elements.push(this); }
    setAttribute(k, v) { this.attributes.set(k, String(v)); if (k === "hidden") this.hidden = true; }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    append(...kids) { for (const k of kids) { k.parentElement = this; this.children.push(k); } }
    appendChild(k) { k.remove(); this.append(k); return k; }
    remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(c => c !== this); this.parentElement = null; }
    matches(s) { return s.split(",").some(e => e.startsWith(".") ? (this.getAttribute("class") || "").split(" ").includes(e.slice(1)) : e === this.localName); }
    closest(s) { return this.matches(s) ? this : this.parentElement?.closest(s) || null; }
    contains(n) { return n === this || (!!n?.parentElement && this.contains(n.parentElement)); }
    getRootNode() { return this.parentElement ? this.parentElement.getRootNode() : this; }
    attachShadow(o) { this.shadowMode = o.mode; this._shadow = new El("#shadow"); return this._shadow; }
    getBoundingClientRect() { return { left: 100, top: 100, width: 240, height: 160, right: 340, bottom: 260 }; }
    focus() {} select() {}
  }
  const document = new Target();
  document.documentElement = new El("html");
  document.body = new El("body");
  document.documentElement.append(document.body);
  document.createElement = (t) => new El(t);
  const window = new Target();

  const ctx = vm.createContext({
    document, window, innerWidth: 1200, innerHeight: 900,
    location: { protocol: "https:", hostname: "azota.vn", pathname: "/vi/test/take-test/1", href: "https://azota.vn/vi/test/take-test/1" },
    crypto: { randomUUID: () => "req-fast-1" },
    Date, Math,
    CustomEvent: class { constructor(type, opt) { this.type = type; this.detail = opt.detail; } },
    setTimeout: (cb, delay) => { const id = ++timerSeq; timers.set(id, { cb, delay }); return id; },
    clearTimeout: (id) => timers.delete(id),
    requestAnimationFrame: (cb) => Promise.resolve().then(cb),
    MutationObserver: class { observe() {} disconnect() {} },
    chrome: {
      runtime: {
        onMessage: { addListener: (fn) => { messageListener = fn; } },
        sendMessage: async (msg) => {
          sent.push(msg);
          if (msg.type === "GET_PUBLIC_SETTINGS") {
            return { ok: true, settings: { enabled: true, fastMode: true, allowedDomains: [], opacity: 90, highlightAnswers: true, discreetMode: false, autoClick: true, autoClickMinMs: 800, autoClickMaxMs: 2200 }, shortcuts: {} };
          }
          if (msg.type === "READ_QUESTION" && msg.mode === "batch") {
            return {
              ok: true, platform: "azota", combinedText: "[Câu 1]\n2+2?",
              questions: [{
                questionLabel: "Câu 1", questionNumber: "1", text: "2+2?", signature: "sig-f1",
                options: [{ index: 1, label: "B", text: "4", rect: { left: 30, top: 200, width: 100, height: 40 }, selected: false }]
              }]
            };
          }
          if (msg.type === "SOLVE_QUESTION") {
            return {
              ok: true, provider: "gemini-web", elapsedMs: 1520,
              result: { answer: "B. 4", explanation: "", confidence: "high", needsMoreContext: false },
              batchMatches: [{ questionLabel: "Câu 1", matchedIndices: [1], matchedOptions: [{ index: 1, label: "B", rect: { left: 30, top: 200, width: 100, height: 40 }, selected: false }] }]
            };
          }
          return { ok: true };
        }
      }
    }
  });
  vm.runInContext(contentSource, ctx);
  await flush();
  messageListener({ type: "QUIZ_LENS_OPEN", timestamp: Date.now() }, {}, () => {});
  await flush();
  assert.ok(sent.some(m => m.type === "WARM_SESSION"), "Opening panel pre-warms Gemini session");

  const find = (id) => elements.find(el => el.getAttribute("id") === id);
  find("ql-batch-scan").dispatchEvent({ type: "click" });
  await flush();
  const solveMsg = sent.find(m => m.type === "SOLVE_QUESTION");
  assert.equal(solveMsg.quick, true, "Fast mode enables quick solve on Azota");
  assert.match(find("ql-model").textContent, /1\.5s$/, "HUD shows elapsed solve duration");
  const autoClickTimer = [...timers.values()].find(t => t.delay >= 120 && t.delay <= 280);
  assert.ok(autoClickTimer, "Fast mode clamps auto-click delay to 120-280ms");
});

test("Scrolling while AI solves preserves exact document-anchored highlights and adjusts or skips auto-click coordinates", async () => {
  const sent = [];
  const timers = new Map();
  let timerSeq = 0;
  let messageListener;
  const elements = [];
  let pendingResolve = null;
  class Target {
    listeners = new Map();
    addEventListener(type, cb) { const list = this.listeners.get(type) || []; list.push(cb); this.listeners.set(type, list); }
    removeEventListener(type, cb) { this.listeners.set(type, (this.listeners.get(type) || []).filter(i => i !== cb)); }
    dispatchEvent(ev) {
      ev.target ||= this; ev.preventDefault ||= () => {}; ev.stopPropagation ||= () => {}; ev.stopImmediatePropagation ||= () => {};
      for (const cb of [...(this.listeners.get(ev.type) || [])]) cb(ev);
      return true;
    }
  }
  class El extends Target {
    nodeType = 1; attributes = new Map(); children = []; parentElement = null; isConnected = true;
    hidden = false; open = false; value = ""; disabled = false; textContent = "";
    style = { setProperty(k, v) { this[k] = v; } };
    classList = { toggle: (n, v) => { this[n] = v; } };
    constructor(tag) { super(); this.localName = tag; elements.push(this); }
    setAttribute(k, v) { this.attributes.set(k, String(v)); if (k === "hidden") this.hidden = true; }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    append(...kids) { for (const k of kids) { k.parentElement = this; this.children.push(k); } }
    appendChild(k) { k.remove(); this.append(k); return k; }
    remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(c => c !== this); this.parentElement = null; }
    matches(s) { return s.split(",").some(e => e.startsWith(".") ? (this.getAttribute("class") || "").split(" ").includes(e.slice(1)) : e === this.localName); }
    closest(s) { return this.matches(s) ? this : this.parentElement?.closest(s) || null; }
    contains(n) { return n === this || (!!n?.parentElement && this.contains(n.parentElement)); }
    getRootNode() { return this.parentElement ? this.parentElement.getRootNode() : this; }
    attachShadow(o) { this.shadowMode = o.mode; this._shadow = new El("#shadow"); return this._shadow; }
    getBoundingClientRect() { return { left: 100, top: 100, width: 240, height: 160, right: 340, bottom: 260 }; }
    focus() {} select() {}
  }
  const document = new Target();
  document.documentElement = new El("html");
  document.body = new El("body");
  document.documentElement.append(document.body);
  document.createElement = (t) => new El(t);
  const window = new Target();
  window.scrollX = 0;
  window.scrollY = 0;

  const ctx = vm.createContext({
    document, window, innerWidth: 1200, innerHeight: 900,
    location: { protocol: "https:", hostname: "azota.vn", pathname: "/vi/test/take-test/1", href: "https://azota.vn/vi/test/take-test/1" },
    crypto: { randomUUID: () => "req-scroll-1" },
    Date, Math,
    CustomEvent: class { constructor(type, opt) { this.type = type; this.detail = opt.detail; } },
    setTimeout: (cb, delay) => { const id = ++timerSeq; timers.set(id, { cb, delay }); return id; },
    clearTimeout: (id) => timers.delete(id),
    requestAnimationFrame: (cb) => Promise.resolve().then(cb),
    MutationObserver: class { observe() {} disconnect() {} },
    chrome: {
      runtime: {
        onMessage: { addListener: (fn) => { messageListener = fn; } },
        sendMessage: async (msg) => {
          sent.push(msg);
          if (msg.type === "GET_PUBLIC_SETTINGS") {
            return { ok: true, settings: { enabled: true, fastMode: false, allowedDomains: [], opacity: 90, highlightAnswers: true, discreetMode: false, autoClick: true, autoClickMinMs: 400, autoClickMaxMs: 400 }, shortcuts: {} };
          }
          if (msg.type === "READ_QUESTION" && msg.mode === "batch") {
            return {
              ok: true, platform: "azota", combinedText: "[Câu 1]\n2+2?",
              questions: [{
                questionLabel: "Câu 1", questionNumber: "1", text: "2+2?", signature: "sig-sc1",
                options: [{ index: 1, label: "B", text: "4", rect: { left: 40, top: 200, width: 120, height: 40 }, selected: false }]
              }]
            };
          }
          if (msg.type === "SOLVE_QUESTION") {
            return new Promise((resolve) => { pendingResolve = resolve; });
          }
          if (msg.type === "APPLY_ANSWER") return { ok: true, clicked: 1, skippedSelected: 0, filled: false };
          return { ok: true };
        }
      }
    }
  });
  vm.runInContext(contentSource, ctx);
  await flush();
  messageListener({ type: "QUIZ_LENS_OPEN", timestamp: Date.now() }, {}, () => {});
  await flush();

  const find = (id) => elements.find(el => el.getAttribute("id") === id);
  find("ql-batch-scan").dispatchEvent({ type: "click" });
  await flush();
  assert.ok(pendingResolve, "Solve request is in flight");

  // User scrolls down 120px while waiting for Gemini
  window.scrollY = 120;
  document.dispatchEvent({ type: "scroll", target: document.body });

  pendingResolve({
    ok: true, provider: "gemini-web", elapsedMs: 900,
    result: { answer: "B. 4", explanation: "", confidence: "high", needsMoreContext: false },
    batchMatches: [{ questionLabel: "Câu 1", matchedIndices: [1], matchedOptions: [{ index: 1, label: "B", rect: { left: 40, top: 200, width: 120, height: 40 }, selected: false }] }]
  });
  await flush();

  // Highlight should render at 200 - 120 - 1 = 79px, NOT 199px
  const overlays = document.documentElement.children.filter(el => el.localName === "div" && el.shadowMode === "closed");
  const box = overlays[1]._shadow.children.find(c => c.getAttribute("class") === "hl-box");
  assert.equal(box.style.top, "79px");

  // Auto-click fires after scrolling another 20px (total scrollY = 140) -> sends top = 60, NOT stale 200
  window.scrollY = 140;
  for (const [id, t] of [...timers]) {
    if (t.delay === 400) { timers.delete(id); await t.cb(); }
  }
  await flush();
  const applied = sent.find(m => m.type === "APPLY_ANSWER");
  assert.ok(applied, "APPLY_ANSWER sent");
  assert.equal(applied.rects[0].top, 60);
});

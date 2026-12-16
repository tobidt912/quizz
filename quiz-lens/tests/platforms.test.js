import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { detectPlatform, isWaygroundUrl, isQuickPlatformUrl, isAutoWatchUrl } from "../platforms.js";
import { readPageQuestion } from "../question-reader.js";

test("detectPlatform accurately classifies supported quiz platforms and ignores lookalikes", () => {
  assert.equal(detectPlatform("https://wayground.com/join/game").id, "wayground");
  assert.equal(detectPlatform("https://quizizz.com/join/game").id, "wayground");
  assert.equal(detectPlatform("https://docs.google.com/forms/d/e/1FAIpQL/viewform").id, "google-forms");
  assert.equal(detectPlatform("https://docs.google.com/document/d/123/edit").id, "generic");
  assert.equal(detectPlatform("https://kahoot.it/gameblock").id, "kahoot");
  assert.equal(detectPlatform("https://quizlet.com/12345/learn").id, "quizlet");
  assert.equal(detectPlatform("https://play.blooket.com/play").id, "blooket");
  assert.equal(detectPlatform("https://www.gimkit.com/join").id, "gimkit");
  assert.equal(detectPlatform("https://courses.ut.edu.vn/mod/quiz/attempt.php?attempt=1").id, "moodle");
  assert.equal(detectPlatform("https://lms.example.edu/mod/quiz/attempt.php").id, "moodle");
  assert.equal(detectPlatform("https://azota.vn/de-thi/abc").id, "azota");
  assert.equal(detectPlatform("https://wayground.com.evil.test/join").id, "generic");
  assert.equal(isWaygroundUrl("https://play.wayground.com/game"), true);
  assert.equal(isWaygroundUrl("https://quiz.example.com"), false);
  assert.equal(isQuickPlatformUrl("https://kahoot.it/gameblock"), true);
  assert.equal(isQuickPlatformUrl("https://quiz.example.com"), false);
  assert.equal(isAutoWatchUrl("https://courses.ut.edu.vn/mod/quiz/attempt.php"), true);
  assert.equal(isAutoWatchUrl("https://example.com"), false);
});

function createDomEnv({ protocol = "https:", hostname = "example.com", pathname = "/" } = {}) {
  const Node = { ELEMENT_NODE: 1, TEXT_NODE: 3 };
  const NodeFilter = { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_REJECT: 2 };
  class TextNode {
    nodeType = 3;
    constructor(value) { this.nodeValue = value; }
  }
  class El {
    nodeType = 1;
    children = [];
    childNodes = [];
    attributes = new Map();
    parentElement = null;
    isConnected = true;
    hidden = false;
    disabled = false;
    readOnly = false;
    checked = false;
    type = "";
    style = { display: "block", visibility: "visible", opacity: "1", overflowX: "visible", overflowY: "visible" };
    classList = {
      _set: new Set(),
      contains: (c) => this.classList._set.has(c)
    };
    constructor(tag, attrs = {}, rect = { left: 10, top: 10, width: 400, height: 60 }) {
      this.localName = tag.toLowerCase();
      this._rect = rect;
      for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v);
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === "class") this.classList._set = new Set(String(v).split(/\s+/).filter(Boolean));
      if (k === "type") this.type = String(v);
      if (k === "id") this.id = String(v);
    }
    addEventListener() {}
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === "string") {
          const t = new TextNode(n);
          t.parentElement = this;
          this.childNodes.push(t);
        } else {
          n.parentElement = this;
          this.children.push(n);
          this.childNodes.push(n);
        }
      }
      return this;
    }
    get textContent() {
      return this.childNodes.map(c => c.nodeType === 3 ? c.nodeValue : c.textContent).join("");
    }
    get previousElementSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx > 0 ? this.parentElement.children[idx - 1] : null;
    }
    contains(other) {
      return other === this || (!!other?.parentElement && this.contains(other.parentElement));
    }
    getBoundingClientRect() {
      return { ...this._rect, right: this._rect.left + this._rect.width, bottom: this._rect.top + this._rect.height };
    }
    matches(selector) {
      return selector.split(",").some(raw => {
        const s = raw.trim();
        if (!s) return false;
        if (s.includes(":has(")) return false;
        const notMatch = /:not\(([^)]+)\)/.exec(s);
        const core = s.replace(/:not\([^)]+\)/g, "");
        if (notMatch && this.matches(notMatch[1])) return false;
        if (core.includes(">")) {
          const [p, c] = core.split(">").map(x => x.trim());
          return this.matches(c) && !!this.parentElement?.matches(p);
        }
        if (core.includes(" ")) {
          const parts = core.split(/\s+/);
          const last = parts.pop();
          if (!this.matches(last)) return false;
          let cur = this.parentElement;
          while (cur) {
            if (cur.matches(parts.join(" "))) return true;
            cur = cur.parentElement;
          }
          return false;
        }
        const tagMatch = /^[a-z0-9-]+/i.exec(core);
        if (tagMatch && this.localName !== tagMatch[0].toLowerCase()) return false;
        for (const cls of core.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
          if (!this.classList.contains(cls[1])) return false;
        }
        for (const attr of core.matchAll(/\[([^=\]*^]+)(?:(\*|\^)?=["']([^"']*)["'])?\]/g)) {
          const val = this.getAttribute(attr[1]);
          if (attr[3] === undefined) {
            if (val === null) return false;
          } else if (attr[2] === "*") {
            if (!val || !val.includes(attr[3])) return false;
          } else if (attr[2] === "^") {
            if (!val || !val.startsWith(attr[3])) return false;
          } else {
            if (val !== attr[3]) return false;
          }
        }
        return true;
      });
    }
    closest(selector) {
      for (let node = this; node; node = node.parentElement) {
        if (node.matches(selector)) return node;
      }
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (el) => {
        for (const child of el.children) {
          if (child.matches(selector)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  }

  const html = new El("html", {}, { left: 0, top: 0, width: 1200, height: 900 });
  html.clientWidth = 1200;
  const body = new El("body", {}, { left: 0, top: 0, width: 1200, height: 900 });
  html.append(body);
  const document = {
    documentElement: html,
    body,
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    getElementById: (id) => html.querySelector(`[id="${id}"]`),
    elementFromPoint: () => body,
    createTreeWalker: (root) => {
      const list = [];
      const walk = (n) => { for (const c of n.children) { list.push(c); walk(c); } };
      walk(root);
      let i = 0;
      return { nextNode: () => list[i++] || null };
    }
  };
  const context = vm.createContext({
    document,
    window: { innerWidth: 1200, innerHeight: 900, getSelection: () => null },
    innerWidth: 1200,
    innerHeight: 900,
    location: { protocol, hostname, pathname },
    Node,
    NodeFilter,
    getComputedStyle: (el) => el.style,
    MutationObserver: class { observe() {} takeRecords() { return []; } }
  });
  const runReader = (opts) => structuredClone(vm.runInContext(`(${readPageQuestion.toString()})(${JSON.stringify(opts)})`, context));
  return { El, body, runReader };
}

test("Google Forms adapter reads single checkbox question and batch questions with option rects", () => {
  const { El, body, runReader } = createDomEnv({ hostname: "docs.google.com", pathname: "/forms/d/e/test/viewform" });
  const card1 = new El("div", { role: "listitem" }, { left: 100, top: 80, width: 600, height: 220 });
  card1.append(
    new El("div", { role: "heading" }, { left: 110, top: 90, width: 500, height: 30 }).append("Câu 1: Chọn các số nguyên tố"),
    new El("div", { role: "checkbox", "aria-label": "2" }, { left: 110, top: 130, width: 200, height: 30 }).append("2"),
    new El("div", { role: "checkbox", "aria-label": "4" }, { left: 110, top: 170, width: 200, height: 30 }).append("4"),
    new El("div", { role: "checkbox", "aria-label": "5" }, { left: 110, top: 210, width: 200, height: 30 }).append("5")
  );
  const card2 = new El("div", { role: "listitem" }, { left: 100, top: 340, width: 600, height: 180 });
  card2.append(
    new El("div", { role: "heading" }, { left: 110, top: 350, width: 500, height: 30 }).append("Câu 2: Thủ đô Việt Nam là gì?"),
    new El("input", { type: "text" }, { left: 110, top: 400, width: 300, height: 32 })
  );
  body.append(card1, card2);

  const single = runReader({ mode: "platform" });
  assert.equal(single.platform, "google-forms");
  assert.equal(single.questionType, "multi");
  assert.equal(single.options.length, 3);
  assert.equal(single.options[0].label, "A");
  assert.equal(single.options[0].text, "2");
  assert.deepEqual(single.options[2].rect, { left: 110, top: 210, width: 200, height: 30 });

  const batch = runReader({ mode: "batch" });
  assert.equal(batch.platform, "google-forms");
  assert.equal(batch.questions.length, 2);
  assert.equal(batch.questions[0].questionLabel, "Câu 1");
  assert.equal(batch.questions[1].questionType, "open");
  assert.deepEqual(batch.questions[1].inputRect, { left: 110, top: 400, width: 300, height: 32 });
});

test("Moodle / UTH adapter reads question number (.qno), stem (.qtext), and radio options", () => {
  const { El, body, runReader } = createDomEnv({ hostname: "courses.ut.edu.vn", pathname: "/mod/quiz/attempt.php" });
  const que = new El("div", { class: "que multichoice" }, { left: 40, top: 100, width: 700, height: 260 });
  const info = new El("div", { class: "info" }, { left: 40, top: 100, width: 100, height: 40 });
  info.append(new El("span", { class: "qno" }, { left: 45, top: 105, width: 30, height: 20 }).append("7"));
  const qtext = new El("div", { class: "qtext" }, { left: 150, top: 110, width: 550, height: 40 }).append("Giao thức HTTPS dùng cổng mặc định nào?");
  const answer = new El("div", { class: "answer" }, { left: 150, top: 160, width: 550, height: 150 });
  const r0 = new El("div", { class: "r0" }, { left: 150, top: 165, width: 400, height: 32 });
  r0.append(new El("input", { type: "radio" }, { left: 155, top: 170, width: 14, height: 14 }), "A. 80");
  const r1 = new El("div", { class: "r1" }, { left: 150, top: 205, width: 400, height: 32 });
  r1.append(new El("input", { type: "radio" }, { left: 155, top: 210, width: 14, height: 14 }), "B. 443");
  answer.append(r0, r1);
  que.append(info, qtext, answer);
  body.append(que);

  const res = runReader({ mode: "platform" });
  assert.equal(res.platform, "moodle");
  assert.equal(res.questionNumber, "7");
  assert.equal(res.options.length, 2);
  assert.equal(res.options[1].text, "443");
  assert.deepEqual(res.options[1].rect, { left: 150, top: 205, width: 400, height: 32 });
});

test("Kahoot adapter extracts block-title and answer-* choices with coordinates", () => {
  const { El, body, runReader } = createDomEnv({ hostname: "kahoot.it", pathname: "/gameblock" });
  body.append(
    new El("div", { "data-functional-selector": "block-title" }, { left: 100, top: 50, width: 800, height: 70 }).append("2^10 bằng bao nhiêu?"),
    new El("button", { "data-functional-selector": "answer-0" }, { left: 100, top: 200, width: 350, height: 100 }).append("512"),
    new El("button", { "data-functional-selector": "answer-1" }, { left: 500, top: 200, width: 350, height: 100 }).append("1024")
  );
  const res = runReader({ mode: "platform" });
  assert.equal(res.platform, "kahoot");
  assert.equal(res.options.length, 2);
  assert.equal(res.options[1].label, "B");
  assert.equal(res.options[1].text, "1024");
  assert.deepEqual(res.options[1].rect, { left: 500, top: 200, width: 350, height: 100 });
});

test("Quizlet adapter extracts QuestionText and option cards", () => {
  const { El, body, runReader } = createDomEnv({ hostname: "quizlet.com", pathname: "/999/learn" });
  body.append(
    new El("div", { "data-testid": "QuestionText" }, { left: 80, top: 60, width: 500, height: 50 }).append("CPU viết tắt của từ gì?"),
    new El("div", { "data-testid": "option-card" }, { left: 80, top: 150, width: 240, height: 60 }).append("Central Processing Unit"),
    new El("div", { "data-testid": "option-card" }, { left: 340, top: 150, width: 240, height: 60 }).append("Core Power Unit")
  );
  const res = runReader({ mode: "platform" });
  assert.equal(res.platform, "quizlet");
  assert.equal(res.options.length, 2);
  assert.equal(res.options[0].text, "Central Processing Unit");
});

test("Azota Tailwind cards with KaTeX math and circular A/B/C/D badges are discovered in single and batch modes", () => {
  const { El, body, runReader } = createDomEnv({ hostname: "azota.vn", pathname: "/de-thi/physics-test" });

  // Group banner header (must NOT be misread as a question card)
  const banner = new El("div", { class: "bg-white rounded p-2" }, { left: 20, top: 10, width: 700, height: 40 });
  banner.append(new El("span", {}, { left: 30, top: 15, width: 350, height: 24 }).append("Câu 75 - 78 PHẦN 3. GIẢI QUYẾT VẤN ĐỀ"));

  // Sidebar question palette (must NOT be misread as question cards)
  const sidebar = new El("aside", { class: "bg-white rounded p-3" }, { left: 860, top: 60, width: 260, height: 300 });
  sidebar.append(
    new El("div", {}, { left: 870, top: 70, width: 200, height: 24 }).append("Danh sách câu hỏi"),
    new El("button", {}, { left: 870, top: 110, width: 40, height: 32 }).append("76"),
    new El("button", {}, { left: 920, top: 110, width: 40, height: 32 }).append("77")
  );

  // Helper to build a KaTeX span
  const makeKatex = (tex, rect) => {
    const katex = new El("span", { class: "katex" }, rect);
    const mathml = new El("span", { class: "katex-mathml" }, rect);
    const math = new El("math", {}, rect);
    const sem = new El("semantics", {}, rect);
    const ann = new El("annotation", { encoding: "application/x-tex" }, rect).append(tex);
    sem.append(ann);
    math.append(sem);
    mathml.append(math);
    katex.append(mathml);
    return katex;
  };

  // Azota Card 76 with KaTeX options + circular A/B/C/D badges (no .question-item or role="radio"!)
  const card76 = new El("div", { class: "bg-white rounded-xl p-4" }, { left: 20, top: 70, width: 780, height: 280 });
  card76.append(
    new El("div", { class: "font-bold" }, { left: 35, top: 80, width: 100, height: 22 }).append("Câu 76"),
    new El("div", { class: "stem" }, { left: 35, top: 108, width: 740, height: 40 }).append("Hai dây dẫn thẳng song song cách nhau 20 cm..."),
    new El("div", { class: "flex items-center gap-2" }, { left: 35, top: 160, width: 320, height: 36 }).append(
      new El("div", { class: "rounded-full cursor-pointer" }, { left: 35, top: 162, width: 32, height: 32 }).append("A"),
      new El("div", { class: "border rounded px-3" }, { left: 75, top: 162, width: 200, height: 32 }).append(makeKatex("B = 12 \\cdot 10^{-5} T", { left: 80, top: 166, width: 150, height: 22 }))
    ),
    new El("div", { class: "flex items-center gap-2" }, { left: 35, top: 202, width: 320, height: 36 }).append(
      new El("div", { class: "rounded-full cursor-pointer" }, { left: 35, top: 204, width: 32, height: 32 }).append("B"),
      new El("div", { class: "border rounded px-3" }, { left: 75, top: 204, width: 200, height: 32 }).append(makeKatex("B = 12 \\cdot 10^{-6} T", { left: 80, top: 208, width: 150, height: 22 }))
    ),
    new El("div", { class: "flex items-center gap-2" }, { left: 35, top: 244, width: 320, height: 36 }).append(
      new El("div", { class: "rounded-full cursor-pointer" }, { left: 35, top: 246, width: 32, height: 32 }).append("C"),
      new El("div", { class: "border rounded px-3" }, { left: 75, top: 246, width: 200, height: 32 }).append(makeKatex("B = 4 \\cdot 10^{-6} T", { left: 80, top: 250, width: 150, height: 22 }))
    ),
    new El("div", { class: "flex items-center gap-2" }, { left: 35, top: 286, width: 320, height: 36 }).append(
      new El("div", { class: "rounded-full cursor-pointer" }, { left: 35, top: 288, width: 32, height: 32 }).append("D"),
      new El("div", { class: "border rounded px-3" }, { left: 75, top: 288, width: 200, height: 32 }).append(makeKatex("B = 4 \\cdot 10^{-5} T", { left: 80, top: 292, width: 150, height: 22 }))
    )
  );

  // Azota Card 77 with plain text options
  const card77 = new El("div", { class: "bg-white rounded-xl p-4" }, { left: 20, top: 380, width: 780, height: 250 });
  card77.append(
    new El("div", { class: "font-bold" }, { left: 35, top: 390, width: 100, height: 22 }).append("Câu 77"),
    new El("div", { class: "stem" }, { left: 35, top: 418, width: 740, height: 40 }).append("Một học sinh dùng đồng hồ bấm giây... Kết quả của phép đo chu kì là:"),
    new El("div", { class: "flex items-center gap-2" }, { left: 35, top: 470, width: 320, height: 36 }).append(
      new El("div", { class: "rounded-full" }, { left: 35, top: 472, width: 32, height: 32 }).append("A"),
      new El("div", { class: "border rounded px-3" }, { left: 75, top: 472, width: 200, height: 32 }).append("T = 2,00 ± 0,02 s.")
    ),
    new El("div", { class: "flex items-center gap-2" }, { left: 35, top: 512, width: 320, height: 36 }).append(
      new El("div", { class: "rounded-full" }, { left: 35, top: 514, width: 32, height: 32 }).append("B"),
      new El("div", { class: "border rounded px-3" }, { left: 75, top: 514, width: 200, height: 32 }).append("T = 2,00 ± 0,01 s.")
    )
  );

  body.append(banner, card76, card77, sidebar);

  const batch = runReader({ mode: "batch" });
  assert.equal(batch.platform, "azota");
  assert.equal(batch.questions.length, 2);
  assert.equal(batch.questions[0].questionNumber, "76");
  assert.equal(batch.questions[0].needsImage, false);
  assert.equal(batch.questions[0].options.length, 4);
  assert.match(batch.questions[0].options[0].text, /12 \\cdot 10\^\{-5\} T/);
  assert.deepEqual(batch.questions[0].options[0].rect, { left: 35, top: 160, width: 320, height: 36 });
  assert.deepEqual(batch.questions[0].options[0].clickRect, { left: 35, top: 162, width: 32, height: 32 });
  assert.equal(batch.questions[1].questionNumber, "77");
  assert.equal(batch.questions[1].options.length, 2);
  assert.equal(batch.questions[1].options[1].text, "T = 2,00 ± 0,01 s.");

  const single = runReader({ mode: "platform" });
  assert.equal(single.questionNumber, "76");
  assert.equal(single.needsImage, false);
  assert.equal(single.options.length, 4);
});

test("Azota live .azt-question DOM with MathJax v3 assistive MathML, .item-answer, selected-answer, and hook-image", () => {
  const { El, body, runReader } = createDomEnv({ hostname: "azota.vn", pathname: "/vi/test/take-test/83738220/0/mnq2xr" });

  const makeMathJax = (mathBuilder, rect) => {
    const hook = new El("hook-mathjax", {}, rect);
    const wrap = new El("span", { class: "tex2jax_process azt-mathml" }, rect);
    const container = new El("mjx-container", { class: "MathJax" }, rect);
    const mml = new El("mjx-assistive-mml", {}, rect);
    const math = new El("math", {}, rect);
    mathBuilder(math);
    mml.append(math);
    container.append(mml);
    wrap.append(container);
    hook.append(wrap);
    return hook;
  };

  // Card 75 (live Azota structure with MathJax <msub> and <mover>, plus Option A selected)
  const card75 = new El("div", { id: "question_all_620914722", class: "azt-question box mt-1 relative" }, { left: 10, top: 136, width: 672, height: 412 });
  const standalone = new El("div", { class: "question-standalone-box" }, { left: 10, top: 136, width: 672, height: 412 });
  const container75 = new El("div", { class: "question-standalone-container" }, { left: 10, top: 136, width: 672, height: 180 });
  const label75 = new El("div", { class: "question-standalone-label" }, { left: 20, top: 150, width: 100, height: 24 }).append(" Câu\u00a0\u00a0 75\u00a0 ");
  const content75 = new El("div", { class: "question-standalone-content-box" }, { left: 20, top: 180, width: 640, height: 80 }).append(
    "Tìm vectơ cảm ứng từ ",
    makeMathJax((m) => {
      const mover = new El("mover", {}, { left: 180, top: 185, width: 20, height: 20 });
      mover.append(new El("mi", {}, { left: 180, top: 185, width: 12, height: 20 }).append("B"), new El("mo", {}, { left: 180, top: 185, width: 12, height: 8 }).append("→"));
      m.append(mover);
    }, { left: 180, top: 185, width: 24, height: 24 }),
    " của bộ nguồn."
  );
  container75.append(label75, content75);

  const listAns = new El("div", { class: "list-answer" }, { left: 22, top: 330, width: 640, height: 200 });
  const makeOpt = (letter, top, val, selected = false) => {
    const row = new El("div", { class: "item-answer inline-flex items-center cursor-pointer" }, { left: 22, top, width: 185, height: 43 });
    const btn = new El("button", { class: selected ? "btn border-slate-400 mr-3 selected-answer border-selected-answer" : "btn border-slate-400 mr-3" }, { left: 22, top: top + 1, width: 40, height: 40 }).append(` ${letter} `);
    const box = new El("div", { class: selected ? "answer-content rounded-md border-selected-answer" : "answer-content rounded-md" }, { left: 74, top, width: 133, height: 43 }).append(
      makeMathJax((m) => {
        const sub = new El("msub", {}, { left: 80, top: top + 5, width: 20, height: 20 });
        sub.append(new El("mi", {}, { left: 80, top: top + 5, width: 10, height: 20 }).append("ξ"), new El("mi", {}, { left: 90, top: top + 10, width: 10, height: 12 }).append("b"));
        m.append(sub, new El("mo", {}, { left: 100, top: top + 5, width: 10, height: 20 }).append("="), new El("mn", {}, { left: 112, top: top + 5, width: 20, height: 20 }).append(val));
      }, { left: 80, top: top + 5, width: 80, height: 24 })
    );
    row.append(btn, box);
    return row;
  };
  listAns.append(makeOpt("A", 341, "4V", true), makeOpt("B", 390, "8V", false));
  standalone.append(container75, listAns);
  card75.append(standalone);

  // Card 82 with embedded hook-image (alt="error...") -> needsImage: true + cardRect
  const card82 = new El("div", { id: "question_all_620914799", class: "azt-question box mt-1 relative" }, { left: 10, top: 560, width: 672, height: 260 });
  const container82 = new El("div", { class: "question-standalone-container" }, { left: 10, top: 560, width: 672, height: 120 });
  container82.append(
    new El("div", { class: "question-standalone-label" }, { left: 20, top: 570, width: 100, height: 24 }).append(" Câu 82 "),
    new El("div", { class: "question-standalone-content-box" }, { left: 20, top: 600, width: 640, height: 70 }).append(
      "Dựa vào hình vẽ:",
      new El("img", { class: "img-docx", alt: "error...", src: "data:image/png;base64,iVBOR" }, { left: 30, top: 620, width: 200, height: 60 })
    )
  );
  const list82 = new El("div", { class: "list-answer" }, { left: 22, top: 690, width: 640, height: 110 });
  const row82a = new El("div", { class: "item-answer" }, { left: 22, top: 695, width: 300, height: 40 });
  row82a.append(new El("button", { class: "btn" }, { left: 22, top: 695, width: 40, height: 40 }).append("A"), new El("div", { class: "answer-content" }, { left: 74, top: 695, width: 240, height: 40 }).append("hiện tượng cảm ứng điện từ."));
  const row82b = new El("div", { class: "item-answer" }, { left: 22, top: 745, width: 300, height: 40 });
  row82b.append(new El("button", { class: "btn" }, { left: 22, top: 745, width: 40, height: 40 }).append("B"), new El("div", { class: "answer-content" }, { left: 74, top: 745, width: 240, height: 40 }).append("hiện tượng tự cảm."));
  list82.append(row82a, row82b);
  card82.append(container82, list82);

  body.append(card75, card82);

  const batch = runReader({ mode: "batch" });
  assert.equal(batch.platform, "azota");
  assert.equal(batch.questions.length, 2);
  assert.equal(batch.questions[0].questionNumber, "75");
  assert.equal(batch.questions[0].needsImage, false);
  assert.match(batch.questions[0].text, /vec\(B\)/);
  assert.equal(batch.questions[0].options.length, 2);
  assert.equal(batch.questions[0].options[0].selected, true);
  assert.equal(batch.questions[0].options[1].selected, false);
  assert.match(batch.questions[0].options[1].text, /\(ξ\)_\(b\)=8V/);
  assert.deepEqual(batch.questions[0].options[1].clickRect, { left: 22, top: 391, width: 40, height: 40 });

  assert.equal(batch.questions[1].questionNumber, "82");
  assert.equal(batch.questions[1].needsImage, true);
  assert.deepEqual(batch.questions[1].cardRect, { left: 10, top: 560, width: 672, height: 260 });
});

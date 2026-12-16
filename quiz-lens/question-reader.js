export function readPageQuestion(options) {
  "use strict";
  options = options || {};
  const MAX_SCAN = 3000;
  const MAX_READ = 3000;
  const MAX_TEXT = 12000;
  const MAX_BATCH = 10;
  const ROOTS = [
    '[data-testid="question-container"]', '[data-test="question-container"]',
    '[data-testid="question"]', '[data-test="question"]',
    ".question-container", ".question-wrapper", ".question-card", ".question-box",
    ".question-item", ".question-block", ".quiz-question", ".question", ".que"
  ].join(",");
  const STEMS = [
    '[data-testid="question-text"]', '[data-test="question-text"]',
    ".question-text", ".question_text", ".q-text", ".qtext", ".question-content",
    '[class*="QuestionText"]', '[class*="question-text"]'
  ].join(",");
  const OPTIONS = '[role="radio"],[role="checkbox"],[role="radiogroup"],.option,.answer-option,.choice,[data-testid*="option"],[data-test*="option"]';
  const EXCLUDED = new Set(["script", "style", "noscript", "template", "input", "textarea", "select", "option", "iframe", "object", "embed", "nav", "header", "footer", "quiz-lens-web"]);
  const LABEL = /^(?:(?:Câu(?:\s+hỏi)?|Bài|Question|Q)\s*|(?=\d{1,5}[.)]$))(\d{1,5})\s*[.:)]?$/i;
  const LETTER = /^[A-H]\s*[.)]?$/;
  const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];
  const mediaVersions = new WeakMap();
  let mediaSequence = 0;

  function detectCurrentPlatform() {
    const protocol = String(location?.protocol || "").toLowerCase();
    const host = String(location?.hostname || "").toLowerCase().replace(/\.$/, "");
    const path = String(location?.pathname || "").toLowerCase();
    if (protocol === "https:" && /(?:^|\.)(?:wayground|quizizz)\.com$/i.test(host)) return "wayground";
    if (host === "docs.google.com" && /^\/forms\//i.test(path)) return "google-forms";
    if (/(?:^|\.)kahoot\.it$/i.test(host)) return "kahoot";
    if (/(?:^|\.)quizlet\.com$/i.test(host)) return "quizlet";
    if (/(?:^|\.)blooket\.com$/i.test(host)) return "blooket";
    if (/(?:^|\.)gimkit\.com$/i.test(host)) return "gimkit";
    if (/(?:^|\.)azota\.vn$/i.test(host)) return "azota";
    if (host === "courses.ut.edu.vn" || /\/mod\/quiz\//i.test(path)) return "moodle";
    if (document.querySelector?.(".que .qtext")) return "moodle";
    return "generic";
  }

  function numberIn(value) {
    const text = String(value || "").slice(0, 12000);
    const named = /(?:^|[\s(])(?:Câu(?:\s+hỏi)?|Bài|Question|Q)\s*[:#]?\s*(\d{1,5})(?=$|[\s:.)\-–])/iu.exec(text);
    const numbered = /(?:^|\n)\s*(\d{1,5})[.)](?=\s|$)/u.exec(text);
    const valueNumber = Number(named?.[1] ?? numbered?.[1]);
    return Number.isInteger(valueNumber) && valueNumber >= 1 && valueNumber <= 99999 ? String(valueNumber) : "";
  }
  function nearbyNumber(element) {
    for (let node = element, level = 0; node && level < 6 && node !== document.body; node = node.parentElement, level++) {
      const own = numberIn(shallowText(node));
      if (own) return own;
      const previous = node.previousElementSibling;
      if (previous && !hiddenByAncestor(previous)) {
        const detected = numberIn(shallowText(previous));
        if (detected) return detected;
      }
      if (node.matches?.(ROOTS)) {
        const labels = [...new Set(scanElements(node, 100).map(item => numberIn(shallowText(item))).filter(Boolean))];
        if (labels.length === 1) return labels[0];
        break;
      }
    }
    return "";
  }

  function normalize(value) {
    return String(value).replace(/\u00a0/g, " ").replace(/[\t\f\v ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  function tag(element) { return (element.localName || "").toLowerCase(); }
  function excluded(element) {
    return !element || EXCLUDED.has(tag(element)) || element.isContentEditable || element.getAttribute("role") === "textbox";
  }
  function hiddenHere(element) {
    if (excluded(element) || element.hidden || element.getAttribute("aria-hidden") === "true") return true;
    const style = getComputedStyle(element);
    return style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || Number(style.opacity) === 0 ||
      style.clipPath === "inset(50%)" || style.clip === "rect(0px, 0px, 0px, 0px)" || style.contentVisibility === "hidden";
  }
  function hiddenInputAware(element) {
    if (!element || element.hidden || element.getAttribute("aria-hidden") === "true") return true;
    const style = getComputedStyle(element);
    return style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || Number(style.opacity) === 0 ||
      style.clipPath === "inset(50%)" || style.clip === "rect(0px, 0px, 0px, 0px)" || style.contentVisibility === "hidden";
  }
  function hiddenByAncestor(element) {
    let count = 0;
    for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
      count += 1;
      if (count > 80) return true;
      if (hiddenHere(node)) return true;
    }
    return false;
  }
  function visible(element) {
    if (!element?.isConnected || hiddenByAncestor(element)) return false;
    const style = getComputedStyle(element);
    if (style.display === "contents") return true;
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    const bounds = { left: 0, top: 0, right: document.documentElement.clientWidth || innerWidth, bottom: innerHeight };
    let parentCount = 0;
    for (let parent = element.parentElement; parent && parent !== document.documentElement; parent = parent.parentElement) {
      parentCount += 1;
      if (parentCount > 80) return false;
      const parentStyle = getComputedStyle(parent);
      const parentRect = parent.getBoundingClientRect();
      if (/^(hidden|clip|auto|scroll)$/.test(parentStyle.overflowX)) {
        bounds.left = Math.max(bounds.left, parentRect.left + parent.clientLeft);
        bounds.right = Math.min(bounds.right, parentRect.left + parent.clientLeft + parent.clientWidth);
      }
      if (/^(hidden|clip|auto|scroll)$/.test(parentStyle.overflowY)) {
        bounds.top = Math.max(bounds.top, parentRect.top + parent.clientTop);
        bounds.bottom = Math.min(bounds.bottom, parentRect.top + parent.clientTop + parent.clientHeight);
      }
    }
    return bounds.right > bounds.left && bounds.bottom > bounds.top && rect.left < bounds.right && rect.right > bounds.left && rect.top < bounds.bottom && rect.bottom > bounds.top;
  }
  function visibleInput(element) {
    if (!element?.isConnected) return false;
    for (let node = element, count = 0; node && node !== document.documentElement; node = node.parentElement, count++) {
      if (count > 80) return false;
      if (hiddenInputAware(node)) return false;
    }
    const rect = element.getBoundingClientRect();
    return rect.width >= 20 && rect.height >= 14 && rect.right > 0 && rect.bottom > 0 &&
      rect.left < (document.documentElement.clientWidth || innerWidth) && rect.top < innerHeight;
  }
  function toRect(element) {
    if (!element?.getBoundingClientRect) return null;
    const rect = element.getBoundingClientRect();
    if (!Number.isFinite(rect.left) || !Number.isFinite(rect.top) || rect.width < 2 || rect.height < 2) return null;
    return {
      left: Math.round(rect.left),
      top: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    };
  }
  function optionInputType(element) {
    const role = (element.getAttribute?.("role") || "").toLowerCase();
    if (role === "checkbox") return "checkbox";
    if (role === "radio") return "radio";
    const input = tag(element) === "input" ? element : element.querySelector?.("input[type='checkbox'],input[type='radio']");
    if (input) return (input.type || "").toLowerCase() === "checkbox" ? "checkbox" : "radio";
    return "button";
  }
  function optionSelected(element) {
    const role = (element.getAttribute?.("role") || "").toLowerCase();
    if ((role === "radio" || role === "checkbox") && element.getAttribute("aria-checked") === "true") return true;
    if (element.getAttribute?.("aria-pressed") === "true" || element.getAttribute?.("aria-selected") === "true") return true;
    const input = tag(element) === "input" ? element : element.querySelector?.("input[type='checkbox'],input[type='radio']");
    if (input?.checked) return true;
    const cls = String(element.getAttribute?.("class") || "");
    if (/\b(?:selected|is-selected|selected-answer|border-selected-answer|active-answer|answer-selected|checked)\b/i.test(cls)) return true;
    const inner = element.querySelector?.(".selected-answer,.border-selected-answer");
    return !!inner;
  }
  function extractOptionText(element) {
    const read = readText(element);
    const accessible = normalize(element.getAttribute?.("aria-label") || "")
      .replace(/^(?:Option|Lựa chọn|Phương án)\s+\d+\s*[,.:]\s*/iu, "");
    const raw = read.text || accessible;
    const cleaned = raw.replace(/^[A-H](?:\s*[.):\-–]\s*|\s*\n\s*)/u, "").trim() || raw;
    return { ...read, text: cleaned };
  }
  function findOpenInputRect(container) {
    if (!container?.querySelectorAll) return null;
    const fields = [...container.querySelectorAll('textarea, input[type="text"], input[type="number"], input:not([type]), [contenteditable="true"], [role="textbox"]')];
    for (const field of fields) {
      if (tag(field) === "input" && (field.type || "").toLowerCase() === "password") continue;
      if (field.disabled || field.readOnly) continue;
      if (visibleInput(field)) return toRect(field);
    }
    return null;
  }
  function buildOptionsMeta(optionElements, clickElements = null) {
    return optionElements.slice(0, 8).map((element, index) => {
      const info = extractOptionText(element);
      const clickEl = Array.isArray(clickElements) && clickElements[index] ? clickElements[index] : element;
      return {
        index,
        label: LETTERS[index] || String(index + 1),
        text: info.text.slice(0, 600),
        rect: toRect(element),
        clickRect: toRect(clickEl),
        inputType: optionInputType(clickEl) !== "button" ? optionInputType(clickEl) : optionInputType(element),
        selected: optionSelected(clickEl) || optionSelected(element),
        _read: info
      };
    });
  }
  function serializeOptions(meta) {
    return meta.map(({ index, label, text, rect, clickRect, inputType, selected }) => ({
      index, label, text, rect, ...(clickRect ? { clickRect } : {}), inputType, selected
    }));
  }
  function inferQuestionType(optionsMeta, promptText, inputRect) {
    if (!optionsMeta.length) return inputRect ? "open" : "single";
    if (optionsMeta.some(option => option.inputType === "checkbox")) return "multi";
    if (/(?:chọn\s+(?:tất\s+cả|nhiều|các)\s+đáp\s+án|select\s+all|choose\s+(?:all|multiple)|multiple\s+answers)/iu.test(promptText || "")) {
      return "multi";
    }
    return "single";
  }

  function shallowText(element) {
    let result = "";
    let count = 0;
    const stack = [{ node: element, depth: 0 }];
    while (stack.length && count < 18 && result.length <= 70) {
      const { node, depth } = stack.pop();
      count += 1;
      if (node.nodeType === Node.TEXT_NODE) { result += node.nodeValue || ""; continue; }
      if (node.nodeType !== Node.ELEMENT_NODE || hiddenHere(node) || depth > 2) continue;
      if (node.children.length > 3 || node.childNodes.length > 7) return "";
      for (let index = node.childNodes.length - 1; index >= 0; index -= 1) stack.push({ node: node.childNodes[index], depth: depth + 1 });
    }
    return stack.length || result.length > 70 ? "" : normalize(result);
  }
  function scanElements(root, limit = MAX_SCAN) {
    const elements = [];
    if (!root || hiddenHere(root)) return elements;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode(element) { return hiddenHere(element) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT; }
    });
    elements.push(root);
    let node;
    while (elements.length < limit && (node = walker.nextNode())) elements.push(node);
    return elements;
  }
  function renderFailureLabel(text) {
    return /^(?:error|failed|undefined|null|nan|lỗi)[\s.…:!?-]*$/i.test(text) ||
      /^(?:error\s+(?:loading|rendering|processing|parsing)\b|(?:katex(?:\s+parse)?|mathjax|math\s+(?:processing|rendering))\s+error\b|parseerror\b|lỗi\s+(?:hiển thị|tải|công thức|kết xuất)\b)/i.test(text);
  }
  function meaningfulLabel(value) {
    const text = normalize(value || "");
    return text && text.length <= 1600 && !renderFailureLabel(text) && !/^(?:image|img|photo|picture|hình(?: ảnh)?|ảnh|formula|math|latex|công thức|icon|placeholder)(?:[\s_-]*\d*)?\.?$/i.test(text) ? text : "";
  }
  function accessibleMath(element) {
    return meaningfulLabel(element.getAttribute("aria-label")) || meaningfulLabel(element.getAttribute("alt"));
  }
  function mediaFingerprint(element) {
    let entry = mediaVersions.get(element);
    if (!entry) {
      entry = { id: ++mediaSequence, revision: 0, observer: null };
      entry.observer = new MutationObserver(() => { entry.revision += 1; });
      entry.observer.observe(element, { attributes: true, childList: true, characterData: true, subtree: true });
      if (tag(element) === "img" || tag(element) === "video") {
        element.addEventListener("load", () => { entry.revision += 1; });
        element.addEventListener("error", () => { entry.revision += 1; });
        element.addEventListener("loadeddata", () => { entry.revision += 1; });
      }
      mediaVersions.set(element, entry);
    }
    if (entry.observer.takeRecords().length) entry.revision += 1;
    return entry.id + ":" + entry.revision;
  }
  function mathText(element, budget, ignoreHidden = false) {
    budget.count += 1;
    if (budget.count > 180 || (!ignoreHidden && hiddenHere(element))) return null;
    const name = tag(element);
    if (name === "annotation" || name === "annotation-xml" || name === "mphantom" || name === "none" || name === "mprescripts" || name === "maligngroup" || name === "malignmark") return "";
    if (name === "mglyph") return normalize(element.getAttribute("alt") || "");
    const children = Array.from(element.children).filter((child) => !["annotation", "annotation-xml"].includes(tag(child)));
    if (["mi", "mn", "mo", "mtext", "ms"].includes(name)) {
      let text = "";
      for (const child of element.childNodes) if (child.nodeType === Node.TEXT_NODE) text += child.nodeValue || "";
      return normalize(text);
    }
    if (name === "mspace") return " ";
    if (name === "semantics") return children.length ? mathText(children[0], budget, ignoreHidden) : null;
    const parts = children.map((child) => mathText(child, budget, ignoreHidden));
    if (parts.some((part) => part === null)) return null;
    if (name === "mfrac") return parts.length === 2 ? "(" + parts[0] + ")/(" + parts[1] + ")" : null;
    if (name === "msup") return parts.length === 2 ? "(" + parts[0] + ")^(" + parts[1] + ")" : null;
    if (name === "msub") return parts.length === 2 ? "(" + parts[0] + ")_(" + parts[1] + ")" : null;
    if (name === "msubsup") return parts.length === 3 ? "(" + parts[0] + ")_(" + parts[1] + ")^(" + parts[2] + ")" : null;
    if (name === "mover") {
      if (parts.length !== 2) return parts.join("");
      const accent = parts[1];
      if (/[→⃗⟶⇒]/u.test(accent)) return "vec(" + parts[0] + ")";
      if (/[¯‾−-]/u.test(accent)) return "bar(" + parts[0] + ")";
      return parts[0] + (accent ? "^(" + accent + ")" : "");
    }
    if (name === "munder") return parts.length === 2 ? parts[0] + "_(" + parts[1] + ")" : parts.join("");
    if (name === "munderover") return parts.length === 3 ? parts[0] + "_(" + parts[1] + ")^(" + parts[2] + ")" : parts.join("");
    if (name === "msqrt") return "sqrt(" + parts.join("") + ")";
    if (name === "mroot") return parts.length === 2 ? "root(" + parts[0] + "," + parts[1] + ")" : null;
    if (name === "mfenced") return (element.getAttribute("open") || "(") + parts.join(element.getAttribute("separators") || ",") + (element.getAttribute("close") || ")");
    if (["math", "mrow", "mstyle", "mpadded", "menclose", "maction", "mmultiscripts", "mtable", "mtr", "mlabeledtr", "mtd", "mstack", "msgroup", "msrow", "msline"].includes(name)) {
      return parts.join(name === "mtable" || name === "mtr" || name === "mlabeledtr" ? " ; " : "");
    }
    return parts.join("");
  }
  function extractMathText(node) {
    const acc = accessibleMath(node);
    if (acc) return acc;
    if (typeof node.querySelector === "function") {
      const annotation = node.querySelector('annotation[encoding*="tex"], annotation[encoding*="TeX"], annotation');
      if (annotation) {
        const tex = normalize(annotation.textContent || "");
        if (tex && tex.length <= 2000 && !renderFailureLabel(tex)) return tex;
      }
      const innerMath = tag(node) === "math" ? node : node.querySelector("math");
      if (innerMath) {
        const parsed = mathText(innerMath, { count: 0 }, true);
        if (parsed && parsed.length <= 2000 && !renderFailureLabel(parsed)) return parsed;
      }
      const rendered = node.querySelector(".katex-html, mjx-assistive-mml");
      if (rendered) {
        const plain = normalize(rendered.textContent || "");
        if (plain && plain.length <= 2000 && !renderFailureLabel(plain)) return plain;
      }
    } else if (tag(node) === "math") {
      const parsed = mathText(node, { count: 0 }, false);
      if (parsed && parsed.length <= 2000 && !renderFailureLabel(parsed)) return parsed;
    }
    return "";
  }
  function hasReadableContent(element) {
    const stack = [element];
    let count = 0;
    while (stack.length && count < 60) {
      const node = stack.pop();
      count += 1;
      if (node.nodeType === Node.TEXT_NODE) {
        if ((node.nodeValue || "").trim()) return true;
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || hiddenHere(node)) continue;
      if (["img", "math", "svg", "canvas", "video"].includes(tag(node))) return true;
      for (let index = node.childNodes.length - 1; index >= 0; index -= 1) stack.push(node.childNodes[index]);
    }
    return stack.length > 0;
  }
  function withinCard(element, root) {
    const rect = element.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    const bounds = { left: rootRect.left, right: rootRect.right, top: rootRect.top, bottom: rootRect.bottom };
    for (let parent = element.parentElement; parent && parent !== root && root.contains(parent); parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      const parentRect = parent.getBoundingClientRect();
      if (/^(hidden|clip|auto|scroll)$/.test(style.overflowX)) {
        bounds.left = Math.max(bounds.left, parentRect.left + parent.clientLeft);
        bounds.right = Math.min(bounds.right, parentRect.left + parent.clientLeft + parent.clientWidth);
      }
      if (/^(hidden|clip|auto|scroll)$/.test(style.overflowY)) {
        bounds.top = Math.max(bounds.top, parentRect.top + parent.clientTop);
        bounds.bottom = Math.min(bounds.bottom, parentRect.top + parent.clientTop + parent.clientHeight);
      }
    }
    return bounds.left < bounds.right && bounds.top < bounds.bottom && rect.left < bounds.right && rect.right > bounds.left && rect.top < bounds.bottom && rect.bottom > bounds.top;
  }
  function readText(root) {
    const pieces = [];
    const state = { text: "", truncated: false, needsImage: false, mediaCount: 0, mediaTokens: [], steps: 0, chars: 0 };
    const stack = [{ node: root, end: false }];
    function append(text) {
      const room = MAX_TEXT - state.chars;
      if (text.length > room) state.truncated = true;
      pieces.push(text.slice(0, Math.max(0, room)));
      state.chars += text.length;
    }
    while (stack.length) {
      state.steps += 1;
      if (state.steps > MAX_READ || state.chars >= MAX_TEXT) { state.truncated = true; break; }
      const { node, end } = stack.pop();
      if (end) { append("\n"); continue; }
      if (node.nodeType === Node.TEXT_NODE) { append(node.nodeValue || ""); continue; }
      if (node.nodeType !== Node.ELEMENT_NODE || hiddenHere(node)) continue;
      if (!visible(node)) {
        if (withinCard(node, root) && hasReadableContent(node)) state.truncated = true;
        continue;
      }
      const name = tag(node);
      if (name === "br") { append("\n"); continue; }
      const role = node.getAttribute("role");
      const isMath = name === "math" || role === "math" || name === "mjx-container" || node.classList.contains("katex") || node.classList.contains("MathJax");
      if (isMath) {
        state.mediaTokens.push(mediaFingerprint(node));
        const text = extractMathText(node);
        if (text && text.length <= 2000 && !renderFailureLabel(normalize(text))) append(" " + text + " ");
        else { state.needsImage = true; state.mediaCount += 1; append(" [Công thức chưa đọc được] "); }
        continue;
      }
      if (["img", "svg", "canvas", "video"].includes(name)) {
        state.mediaTokens.push(mediaFingerprint(node));
        const label = name === "img" ? meaningfulLabel(node.getAttribute("alt")) || meaningfulLabel(node.getAttribute("aria-label")) : meaningfulLabel(node.getAttribute("aria-label"));
        if (label) append(" " + label + " ");
        else {
          const rect = node.getBoundingClientRect();
          if (name !== "svg" || rect.width > 20 || rect.height > 20) {
            state.needsImage = true;
            state.mediaCount += 1;
            append(" [Hình/công thức chưa đọc được] ");
          }
        }
        continue;
      }
      const display = getComputedStyle(node).display;
      const block = name === "button" || /^(?:block|flex|grid|list-item|table-row|table-caption|flow-root)$/.test(display);
      if (block) { append("\n"); stack.push({ node, end: true }); }
      for (let index = node.childNodes.length - 1; index >= 0; index -= 1) stack.push({ node: node.childNodes[index], end: false });
    }
    state.text = normalize(pieces.join(""));
    return state;
  }
  function signature(result) {
    const input = result.text + "|" + result.needsImage + "|" + result.truncated + "|" + result.mediaCount + "|" + result.mediaTokens.join(",");
    let hash = 2166136261;
    for (let index = 0; index < input.length; index += 1) hash = Math.imul(hash ^ input.charCodeAt(index), 16777619);
    return (hash >>> 0).toString(16);
  }
  function empty() {
    return { text: "", source: "Chưa nhận diện câu hỏi đang hiển thị. Đưa chuột vào vùng câu hỏi rồi thử lại.", kind: "empty", truncated: false, needsImage: false, questionNumber: "", element: null, signature: "", options: [], questionType: "single", inputRect: null, platform: detectCurrentPlatform() };
  }

  function extractLetterBadgeOptions(container) {
    const scanned = scanElements(container, 600);
    const rawBadges = [];
    for (const el of scanned) {
      if (el === container || !visible(el)) continue;
      const text = shallowText(el);
      const match = /^([A-H])[.)]?$/u.exec(text);
      if (!match) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10 || rect.width > 90 || rect.height > 72) continue;
      rawBadges.push({ element: el, letter: match[1], rect });
    }
    if (rawBadges.length < 2) return [];
    // Prefer outermost small badge when e.g. <button><span>A</span></button> both match.
    const badges = rawBadges.filter(item => !rawBadges.some(other => other !== item && other.letter === item.letter && other.element.contains(item.element)));
    // Find a sequential A, B, [C, D...] option list.
    const startIdx = badges.findIndex(item => item.letter === "A");
    if (startIdx === -1) return [];
    const sequence = [];
    for (let i = startIdx; i < badges.length && sequence.length < 8; i += 1) {
      const expected = LETTERS[sequence.length];
      if (badges[i].letter === expected) sequence.push(badges[i]);
    }
    if (sequence.length < 2) return [];

    const rowElements = [];
    const clickElements = [];
    for (const badge of sequence) {
      let row = badge.element;
      for (let parent = badge.element.parentElement, depth = 0; parent && parent !== container && depth < 4; parent = parent.parentElement, depth += 1) {
        if (sequence.some(other => other !== badge && parent.contains(other.element))) break;
        const r = parent.getBoundingClientRect();
        if (r.width >= badge.rect.width && r.height <= 320) {
          row = parent;
          const rowText = readText(parent).text.replace(/^[A-H](?:\s*[.):\-–]\s*|\s*\n\s*|\s+)/u, "").trim();
          if (rowText.length >= 1) break;
        }
      }
      rowElements.push(row);
      clickElements.push(badge.element);
    }
    return buildOptionsMeta(rowElements, clickElements);
  }

  function extractContainerOptions(container) {
    if (!container?.querySelectorAll) return [];
    const selector = [
      '.list-answer .item-answer',
      '[role="radio"]', '[role="checkbox"]',
      'label:has(input[type="radio"])', 'label:has(input[type="checkbox"])',
      '.option', '.answer-option', '.choice', '.answer-item', '.option-item',
      '[data-testid="option"]', '[data-testid="option-container"]', '[data-testid="answer-option"]',
      '[data-testid^="option-container-"]', '[data-testid^="answer-option-"]',
      '.answer > div', '.answer > label'
    ];
    let nodes = [];
    for (const part of selector) {
      try {
        const found = [...container.querySelectorAll(part)].filter(node => visible(node));
        if (found.length >= 2 && found.length <= 8) {
          const outer = found.filter(item => !found.some(other => other !== item && other.contains(item)));
          if (outer.length >= 2 && outer.length <= 8) {
            nodes = outer;
            break;
          }
        }
      } catch { /* Ignore unsupported selectors like :has in older engines. */ }
    }
    if (!nodes.length) {
      const radios = [...container.querySelectorAll("input[type='radio'],input[type='checkbox']")];
      const labels = radios.map(input => input.closest("label") || input.parentElement).filter(el => el && el !== container && visible(el));
      const unique = [...new Set(labels)];
      if (unique.length >= 2 && unique.length <= 8) nodes = unique;
    }
    if (nodes.length) {
      const built = buildOptionsMeta(nodes).filter(opt => opt.text);
      if (built.length >= 2) return built;
    }
    const byLetters = extractLetterBadgeOptions(container);
    if (byLetters.length >= 2 && byLetters.some(opt => opt.text)) return byLetters;
    return [];
  }

  function resultFor(element, number = "", platform = detectCurrentPlatform()) {
    if (!element?.isConnected || excluded(element) || !visible(element)) return empty();
    const result = readText(element);
    if (result.text.length < 5) return empty();
    const detectedNumber = numberIn(result.text) || number || nearbyNumber(element);
    const optionsMeta = extractContainerOptions(element);
    const inputRect = findOpenInputRect(element);
    const questionType = inferQuestionType(optionsMeta, result.text, inputRect);
    return {
      text: result.text,
      source: detectedNumber ? "Câu " + detectedNumber + " đang hiển thị" : "Câu hỏi đang hiển thị",
      kind: "auto",
      truncated: result.truncated,
      needsImage: result.needsImage,
      questionNumber: detectedNumber,
      element,
      signature: signature(result),
      options: serializeOptions(optionsMeta),
      questionType,
      inputRect,
      cardRect: toRect(element),
      platform
    };
  }
  function safeContainer(element) {
    return element && ![document.body, document.documentElement].includes(element) && !["main", "aside", "nav", "header", "footer"].includes(tag(element)) && !excluded(element);
  }
  function discoveryElements(point) {
    const width = document.documentElement.clientWidth || innerWidth;
    const spots = [];
    if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) spots.push(point);
    spots.push({ x: width * 0.3, y: innerHeight * 0.22 }, { x: width * 0.5, y: innerHeight * 0.42 }, { x: width * 0.3, y: innerHeight * 0.68 });
    const regions = new Set();
    for (const spot of spots) {
      let target = document.elementFromPoint(spot.x, spot.y);
      let region = null;
      for (let level = 0; target && level < 8; level += 1, target = target.parentElement) {
        if (!safeContainer(target)) break;
        const rect = target.getBoundingClientRect();
        if (rect.height > Math.max(innerHeight * 1.8, 1400)) break;
        if (visible(target) && rect.width >= 140 && rect.height >= 60) region = target;
      }
      if (region) regions.add(region);
    }
    const collected = [];
    const seen = new Set();
    let remaining = MAX_SCAN;
    for (const region of [...regions, document.body]) {
      const allowance = region === document.body ? remaining : Math.min(700, remaining);
      const local = scanElements(region, allowance);
      remaining -= local.length;
      for (const element of local) {
        if (!seen.has(element)) { seen.add(element); collected.push(element); }
      }
      if (remaining <= 0) break;
    }
    return collected;
  }
  function readQuestion(options = {}) {
    if (Object.hasOwn(options, "element")) {
      const target = options.element;
      if (!target || !target.isConnected || !safeContainer(target)) return empty();
      const labels = scanElements(target, 300).map((element) => shallowText(element).match(LABEL)).filter(Boolean);
      return resultFor(target, labels[0]?.[1] || "");
    }
    if (!document.body) return empty();
    const scanned = discoveryElements(options.point);
    const labels = [];
    const optionNodes = [];
    for (const element of scanned) {
      const text = shallowText(element);
      const match = text.match(LABEL);
      if (match && labels.length < 100 && !labels.some((item) => item.element.contains(element))) labels.push({ element, number: match[1] });
      if (optionNodes.length < 400 && (element.matches(OPTIONS) || LETTER.test(text) || /^[A-H][.)]\s+\S/.test(text))) optionNodes.push(element);
    }
    const candidates = new Map();
    function add(element, number, priority = 0) {
      if (!safeContainer(element) || !visible(element)) return;
      if (labels.filter((item) => element.contains(item.element)).length > 1) return;
      const rect = element.getBoundingClientRect();
      if (rect.height > Math.max(innerHeight * 1.8, 1400) || rect.width < 100) return;
      const previous = candidates.get(element);
      if (!previous || priority > previous.priority) candidates.set(element, { element, number, priority });
    }
    for (const label of labels) {
      if (!visible(label.element)) continue;
      let current = label.element.parentElement;
      let fallback = null;
      for (let level = 0; current && level < 8; level += 1, current = current.parentElement) {
        if (!safeContainer(current)) break;
        if (labels.filter((item) => current.contains(item.element)).length > 1) break;
        if (!visible(current)) continue;
        const rect = current.getBoundingClientRect();
        if (rect.height > Math.max(innerHeight * 1.8, 1400)) break;
        const optionsInside = optionNodes.filter((option) => current.contains(option) && visible(option));
        if (optionsInside.length >= 2) { add(current, label.number, 10); fallback = null; break; }
        if (rect.width >= 140 && rect.height >= 60) fallback = current;
      }
      if (fallback) add(fallback, label.number, 0);
    }
    for (const element of scanned) {
      if (!visible(element)) continue;
      if (element.matches(ROOTS)) {
        const label = labels.find((item) => element.contains(item.element));
        add(element, label?.number || "", 8);
      } else if (element.matches(STEMS)) {
        let root = element;
        for (let level = 0, parent = element.parentElement; level < 4 && safeContainer(parent); level += 1, parent = parent.parentElement) {
          if (labels.filter((item) => parent.contains(item.element)).length > 1) break;
          if (optionNodes.filter((option) => parent.contains(option) && visible(option)).length >= 2) { root = parent; break; }
        }
        const label = labels.find((item) => root.contains(item.element));
        add(root, label?.number || "", 7);
      }
    }
    const point = options.point;
    const hovered = point && Number.isFinite(point.x) && Number.isFinite(point.y) ? document.elementFromPoint(point.x, point.y) : null;
    let best = null;
    for (const candidate of candidates.values()) {
      const result = resultFor(candidate.element, candidate.number);
      if (!result.text) continue;
      const rect = candidate.element.getBoundingClientRect();
      const visibleHeight = Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(0, rect.top));
      const ratio = visibleHeight / Math.max(1, Math.min(rect.height, innerHeight));
      const hoveredBonus = hovered && candidate.element.contains(hovered) ? 10000 : 0;
      const score = hoveredBonus + candidate.priority * 10 + ratio * 50 - Math.max(0, rect.top) / 5;
      if (!best || score > best.score) best = { result, score };
    }
    return best?.result || empty();
  }

  function structuredSnapshot(prompt, optionsMeta, source, kind, platform, inputRect = null, explicitNumber = "", cardElement = null) {
    if (!prompt?.text) return empty();
    if (optionsMeta.length && optionsMeta.some(choice => !choice.text)) return empty();
    if (!optionsMeta.length && !inputRect) return empty();
    const parts = [prompt, ...optionsMeta.map(item => item._read).filter(Boolean)];
    const lines = [prompt.text, ...optionsMeta.map(choice => choice.label + ". " + choice.text)];
    const text = lines.join("\n");
    const result = {
      text: text.slice(0, MAX_TEXT),
      needsImage: parts.some(part => part.needsImage),
      truncated: text.length > MAX_TEXT || parts.some(part => part.truncated),
      mediaCount: parts.reduce((count, part) => count + part.mediaCount, 0),
      mediaTokens: parts.flatMap(part => part.mediaTokens)
    };
    const questionType = inferQuestionType(optionsMeta, prompt.text, inputRect);
    return {
      text: result.text,
      kind,
      platform,
      questionNumber: explicitNumber || numberIn(prompt.text) || nearbyNumber(source),
      needsImage: result.needsImage,
      truncated: result.truncated,
      signature: signature(result),
      options: serializeOptions(optionsMeta),
      questionType,
      inputRect,
      cardRect: toRect(cardElement || source)
    };
  }

  function readWaygroundQuestionByStem() {
    const stemSelector = '[data-testid="question-container-text"],' + STEMS;
    const optionSelector = [
      '[role="radio"]', '[role="checkbox"]', '.option', '.answer-option',
      '[data-testid="option"]', '[data-testid="option-container"]', '[data-testid="answer-option"]',
      '[data-testid^="option-container-"]', '[data-testid^="answer-option-"]'
    ].join(",");
    const stems = [...document.querySelectorAll(stemSelector)].filter(visible);
    const outerStems = stems.filter(stem => !stems.some(other => other !== stem && other.contains(stem)));
    if (outerStems.length !== 1) return empty();
    const [stem] = outerStems;
    for (let root = stem.parentElement, depth = 0; safeContainer(root) && depth < 8; root = root.parentElement, depth++) {
      const optionsFound = [...root.querySelectorAll(optionSelector)].filter(option =>
        !stem.contains(option) && !option.contains(stem) && !hiddenByAncestor(option));
      const outerOptions = optionsFound.filter(option => !optionsFound.some(other => other !== option && other.contains(option)));
      if (outerOptions.length >= 2) {
        if (outerOptions.length > 8 || !outerOptions.every(visible)) return empty();
        return structuredSnapshot(readText(stem), buildOptionsMeta(outerOptions), stem, "wayground", "wayground", null, "", root);
      }
      const inputRect = findOpenInputRect(root);
      if (inputRect) {
        return structuredSnapshot(readText(stem), [], stem, "wayground", "wayground", inputRect, "", root);
      }
    }
    return empty();
  }
  function readWaygroundQuestion() {
    const result = readWaygroundQuestionByStem();
    if (result.text) return result;
    const groups = [...document.querySelectorAll('[role="radiogroup"]')].filter(visible);
    if (groups.length !== 1) return empty();
    const [group] = groups;
    const radioOptions = [...group.querySelectorAll('[role="radio"]')].filter(option =>
      option.closest('[role="radiogroup"]') === group && !hiddenByAncestor(option));
    if (radioOptions.length < 2 || radioOptions.length > 8 || !radioOptions.every(visible)) return empty();

    const labelIds = (group.getAttribute("aria-labelledby") || "").trim().split(/\s+/);
    const label = labelIds.map(id => id && document.getElementById(id)).find(element => visible(element) && !group.contains(element));
    const prompt = label ? readText(label) : {
      text: normalize(group.getAttribute("aria-label") || ""), needsImage: false, truncated: false, mediaCount: 0, mediaTokens: []
    };
    return structuredSnapshot(prompt, buildOptionsMeta(radioOptions), label || group, "wayground", "wayground");
  }

  function readKahootQuestion() {
    const stemSel = '[data-functional-selector="block-title"],[data-functional-selector="question-title"],[data-functional-selector*="question-text"],h1,h2';
    const choiceSel = '[data-functional-selector^="answer-"],button[data-functional-selector*="choice"],[data-functional-selector="question-choice-text"]';
    const stems = [...document.querySelectorAll(stemSel)].filter(visible);
    const stem = stems.find(el => readText(el).text.length >= 3);
    const choices = [...document.querySelectorAll(choiceSel)].filter(visible);
    const outerChoices = choices.filter(el => !choices.some(other => other !== el && other.contains(el)));
    if (stem && outerChoices.length >= 2 && outerChoices.length <= 8) {
      return structuredSnapshot(readText(stem), buildOptionsMeta(outerChoices), stem, "platform", "kahoot");
    }
    return empty();
  }

  function readQuizletQuestion() {
    const stemSel = '[data-testid="QuestionText"],[data-testid="PromptText"],.PromptTextWithShadow,.TermText,.FormattedText';
    const choiceSel = '[data-testid="option-card"],[data-testid^="option-"],.MultipleChoiceQuestionPrompt-termOption,[role="radio"],[role="checkbox"]';
    const stems = [...document.querySelectorAll(stemSel)].filter(visible);
    const stem = stems.find(el => !el.closest(choiceSel) && readText(el).text.length >= 2);
    const choices = [...document.querySelectorAll(choiceSel)].filter(el => visible(el) && (!stem || !stem.contains(el)));
    const outerChoices = choices.filter(el => !choices.some(other => other !== el && other.contains(el)));
    if (stem && outerChoices.length >= 2 && outerChoices.length <= 8) {
      return structuredSnapshot(readText(stem), buildOptionsMeta(outerChoices), stem, "platform", "quizlet");
    }
    if (stem) {
      const inputRect = findOpenInputRect(stem.parentElement?.parentElement || document.body);
      if (inputRect) return structuredSnapshot(readText(stem), [], stem, "platform", "quizlet", inputRect);
    }
    return empty();
  }

  function readBlooketOrGimkitQuestion(platform) {
    const stemSel = platform === "blooket"
      ? '[class*="questionText"],[id*="qText"],[class*="questionContainer"]'
      : '[class*="question"],[data-testid*="question"],h1,h2';
    const choiceSel = platform === "blooket"
      ? '[id^="answer"],[class*="answerContainer"],[class*="answerText"]'
      : '[role="button"],button,[class*="answer"],[class*="choice"]';
    const stems = [...document.querySelectorAll(stemSel)].filter(visible);
    const stem = stems.find(el => readText(el).text.length >= 3);
    if (!stem) return empty();
    const rawChoices = [...document.querySelectorAll(choiceSel)].filter(el =>
      visible(el) && !stem.contains(el) && !el.contains(stem) && readText(el).text.length >= 1
    );
    const outerChoices = rawChoices.filter(el => !rawChoices.some(other => other !== el && other.contains(el)));
    if (outerChoices.length >= 2 && outerChoices.length <= 6) {
      return structuredSnapshot(readText(stem), buildOptionsMeta(outerChoices), stem, "platform", platform);
    }
    return empty();
  }

  function readGoogleFormsItems() {
    const cards = [...document.querySelectorAll('[role="listitem"], .Qr7Oae')].filter(visible);
    const outerCards = cards.filter(card => !cards.some(other => other !== card && other.contains(card)));
    const items = [];
    for (const card of outerCards) {
      const heading = card.querySelector('[role="heading"], .M7eMe');
      if (!heading || !visible(heading)) continue;
      const prompt = readText(heading);
      if (prompt.text.length < 2) continue;
      const optEls = [...card.querySelectorAll('[role="radio"], [role="checkbox"]')].filter(visible);
      const outerOpts = optEls.filter(el => !optEls.some(other => other !== el && other.contains(el)));
      const optionLabels = outerOpts.map(el => el.closest("label") || el.parentElement?.closest("label") || el);
      const meta = buildOptionsMeta(optionLabels).filter(opt => opt.text);
      const inputRect = meta.length ? null : findOpenInputRect(card);
      const snap = structuredSnapshot(prompt, meta, heading, "platform", "google-forms", inputRect, "", card);
      if (snap.text) items.push({ element: card, snapshot: snap });
    }
    return items;
  }

  function readMoodleItems() {
    const cards = [...document.querySelectorAll(".que")].filter(visible);
    const items = [];
    for (const card of cards) {
      const stemEl = card.querySelector(".qtext") || card.querySelector(".formulation");
      if (!stemEl || !visible(stemEl)) continue;
      const qnoText = card.querySelector(".info .qno")?.textContent || "";
      const explicitNum = /^\d{1,5}$/.test(qnoText.trim()) ? qnoText.trim() : "";
      const prompt = readText(stemEl);
      if (prompt.text.length < 2) continue;
      const answerRoot = card.querySelector(".answer") || card;
      const rows = [...answerRoot.querySelectorAll("div.r0, div.r1, .answer > div, label")].filter(el =>
        visible(el) && !stemEl.contains(el) && (el.querySelector("input[type='radio'],input[type='checkbox']") || el.matches(".r0,.r1"))
      );
      const outerRows = rows.filter(el => !rows.some(other => other !== el && other.contains(el)));
      const meta = buildOptionsMeta(outerRows).filter(opt => opt.text);
      const inputRect = meta.length ? null : findOpenInputRect(answerRoot);
      const snap = structuredSnapshot(prompt, meta, stemEl, "platform", "moodle", inputRect, explicitNum, card);
      if (snap.text) items.push({ element: card, snapshot: snap });
    }
    return items;
  }

  const CARD_HEADING = /^(?:Câu(?:\s+(?:hỏi|số))?|Bài(?:\s+tập)?|Question|Q)\s*[:#.]?\s*(\d{1,5})(?!\s*[-–—]\s*\d)(?:\s*[.:)]|\s*\([^)]{1,30}\)|\s*$)/iu;

  function viewportScanElements() {
    const width = document.documentElement.clientWidth || innerWidth;
    const regions = new Set();
    for (const yRatio of [0.12, 0.25, 0.38, 0.5, 0.62, 0.75, 0.88]) {
      for (const xRatio of [0.15, 0.35, 0.52]) {
        let target = document.elementFromPoint(width * xRatio, innerHeight * yRatio);
        let region = null;
        for (let level = 0; target && level < 10; level += 1, target = target.parentElement) {
          if (!safeContainer(target)) break;
          const rect = target.getBoundingClientRect();
          if (rect.height > Math.max(innerHeight * 2.5, 2200)) break;
          if (visible(target) && rect.width >= 180 && rect.height >= 60) region = target;
        }
        if (region) regions.add(region);
      }
    }
    const collected = [];
    const seen = new Set();
    let remaining = MAX_SCAN;
    for (const region of [...regions, document.body]) {
      const allowance = region === document.body ? remaining : Math.min(800, remaining);
      const local = scanElements(region, allowance);
      remaining -= local.length;
      for (const el of local) {
        if (!seen.has(el)) { seen.add(el); collected.push(el); }
      }
      if (remaining <= 0) break;
    }
    return collected;
  }

  function discoverQuestionCards(platform) {
    if (!document.body) return [];
    const scanned = viewportScanElements();
    const headings = [];
    for (const el of scanned) {
      if (!visible(el)) continue;
      let text = shallowText(el);
      if (!text && el.childNodes?.length) {
        for (const child of el.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) {
            const first = normalize(child.nodeValue || "").split("\n")[0];
            if (first && first.length <= 60) { text = first; break; }
          }
        }
      }
      if (!text || text.length > 60) continue;
      const match = CARD_HEADING.exec(text);
      if (!match) continue;
      if (headings.some(item => item.element.contains(el) || el.contains(item.element))) continue;
      headings.push({ element: el, number: match[1] });
      if (headings.length >= 40) break;
    }
    const items = [];
    const used = new Set();
    for (const heading of headings) {
      let chosen = null;
      let fallback = null;
      for (let current = heading.element.parentElement, depth = 0; current && depth < 8; current = current.parentElement, depth += 1) {
        if (!safeContainer(current)) break;
        if (headings.some(other => other !== heading && current.contains(other.element))) break;
        if (!visible(current)) continue;
        const rect = current.getBoundingClientRect();
        if (rect.height > Math.max(innerHeight * 1.8, 1600)) break;
        if (rect.width < 200 || rect.height < 60) continue;
        const opts = extractContainerOptions(current);
        if (opts.length >= 2) { chosen = current; break; }
        if (findOpenInputRect(current)) { chosen = current; break; }
        if (!fallback && rect.width >= 220 && rect.height >= 70) fallback = current;
      }
      const card = chosen || fallback;
      if (!card || used.has(card)) continue;
      used.add(card);
      const snap = resultFor(card, heading.number, platform);
      if (snap.text && (snap.options.length >= 2 || snap.inputRect || snap.text.length >= 25)) {
        const { element, ...serializable } = snap;
        items.push({ element: card, snapshot: { ...serializable, kind: "platform", platform } });
      }
    }
    items.sort((a, b) => a.element.getBoundingClientRect().top - b.element.getBoundingClientRect().top);
    return items;
  }

  function readAzotaItems() {
    const liveCards = [...document.querySelectorAll(".azt-question, .question-standalone-box")].filter(visible);
    const outerLive = liveCards.filter(card => !liveCards.some(other => other !== card && other.contains(card)));
    if (outerLive.length) {
      const items = [];
      for (const card of outerLive) {
        const labelEl = card.querySelector(".question-standalone-label");
        const explicitNum = labelEl ? numberIn(labelEl.textContent) : "";
        const stemEl = card.querySelector(".question-standalone-container") || card.querySelector(".question-standalone-content-side");
        const optionRows = [...card.querySelectorAll(".list-answer .item-answer")].filter(visible);
        if (stemEl && optionRows.length >= 2) {
          const prompt = readText(stemEl);
          const meta = optionRows.slice(0, 8).map((row, index) => {
            const btn = row.querySelector("button.btn, button") || row;
            const contentEl = row.querySelector(".answer-content") || row;
            const info = contentEl !== row ? readText(contentEl) : extractOptionText(row);
            return {
              index,
              label: LETTERS[index] || String(index + 1),
              text: info.text.slice(0, 600),
              rect: toRect(row),
              clickRect: toRect(btn),
              inputType: optionInputType(btn),
              selected: optionSelected(btn) || optionSelected(contentEl) || optionSelected(row),
              _read: info
            };
          });
          const snap = structuredSnapshot(prompt, meta, labelEl || stemEl, "platform", "azota", null, explicitNum, card);
          if (snap.text) { items.push({ element: card, snapshot: snap }); continue; }
        }
        const snap = resultFor(card, explicitNum, "azota");
        if (snap.text) {
          const { element, ...serializable } = snap;
          items.push({ element: card, snapshot: { ...serializable, kind: "platform", platform: "azota" } });
        }
      }
      if (items.length) return items;
    }
    const cards = [...document.querySelectorAll('.question-item,.question-container,[class*="question-card"],[class*="question-box"]')].filter(visible);
    const outerCards = cards.filter(card => !cards.some(other => other !== card && other.contains(card)));
    const items = [];
    for (const card of outerCards) {
      const snap = resultFor(card, "", "azota");
      if (snap.text) {
        const { element, ...serializable } = snap;
        items.push({ element: card, snapshot: { ...serializable, kind: "platform", platform: "azota" } });
      }
    }
    if (items.length) return items;
    return discoverQuestionCards("azota");
  }

  function pickBestCard(items, point) {
    if (!items.length) return empty();
    const hovered = point && Number.isFinite(point.x) && Number.isFinite(point.y) ? document.elementFromPoint(point.x, point.y) : null;
    let best = null;
    for (const item of items) {
      const rect = item.element.getBoundingClientRect();
      const visH = Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(0, rect.top));
      const ratio = visH / Math.max(1, Math.min(rect.height, innerHeight));
      const bonus = hovered && item.element.contains(hovered) ? 10000 : 0;
      const score = bonus + ratio * 100 - Math.max(0, rect.top) / 5;
      if (!best || score > best.score) best = { snapshot: item.snapshot, score };
    }
    return best?.snapshot || empty();
  }

  function readPlatformQuestion(platform, point) {
    if (platform === "wayground") return readWaygroundQuestion();
    if (platform === "kahoot") return readKahootQuestion();
    if (platform === "quizlet") return readQuizletQuestion();
    if (platform === "blooket" || platform === "gimkit") return readBlooketOrGimkitQuestion(platform);
    if (platform === "google-forms") {
      const found = pickBestCard(readGoogleFormsItems(), point);
      if (found.text) return found;
    }
    if (platform === "moodle") {
      const found = pickBestCard(readMoodleItems(), point);
      if (found.text) return found;
    }
    if (platform === "azota") {
      const found = pickBestCard(readAzotaItems(), point);
      if (found.text) return found;
    }
    const discovered = pickBestCard(discoverQuestionCards(platform), point);
    if (discovered.text) return discovered;
    const fallback = readQuestion({ point });
    const { element, ...serializable } = fallback;
    return serializable;
  }

  function readBatchQuestions(platform) {
    let items = [];
    if (platform === "google-forms") items = readGoogleFormsItems();
    else if (platform === "moodle") items = readMoodleItems();
    else if (platform === "azota") items = readAzotaItems();
    if (!items.length) {
      items = discoverQuestionCards(platform);
    }
    if (!items.length) {
      const cards = [...document.querySelectorAll(ROOTS)].filter(visible);
      const outer = cards.filter(card => !cards.some(other => other !== card && other.contains(card)));
      items = outer.map(card => {
        const res = resultFor(card, "", platform);
        if (!res.text) return null;
        const { element, ...serializable } = res;
        return { element: card, snapshot: serializable };
      }).filter(Boolean);
    }
    const capped = items.slice(0, MAX_BATCH).map((entry, idx) => {
      const snap = entry.snapshot;
      const label = snap.questionNumber ? `Câu ${snap.questionNumber}` : `Câu ${idx + 1}`;
      return { ...snap, questionLabel: label };
    });
    if (!capped.length) return { platform, questions: [], combinedText: "", truncated: false, needsImage: false };
    const combinedText = capped.map(item => `[${item.questionLabel}]\n${item.text}`).join("\n\n").slice(0, MAX_TEXT);
    return {
      platform,
      questions: capped,
      combinedText,
      truncated: capped.some(item => item.truncated) || combinedText.length >= MAX_TEXT,
      needsImage: capped.some(item => item.needsImage)
    };
  }

  const platform = detectCurrentPlatform();
  if (options.mode === "wayground") return readWaygroundQuestion();
  if (options.mode === "platform") return readPlatformQuestion(platform, options.point);
  if (options.mode === "batch") return readBatchQuestions(platform);
  if (options.mode === "selection") {
    const selection = window.getSelection();
    const text = normalize(selection?.toString?.() || "");
    if (!text || text.length > MAX_TEXT) return { ...empty(), source: "Hãy bôi đen đoạn câu hỏi có tối đa 12.000 ký tự." };
    const anchor = selection.anchorNode?.nodeType === Node.ELEMENT_NODE ? selection.anchorNode : selection.anchorNode?.parentElement;
    const active = document.activeElement;
    if (active?.localName === "input" && active.type === "password") return empty();
    return {
      text, kind: "selection", platform, source: "Đoạn đang bôi đen", truncated: false, needsImage: false,
      questionNumber: numberIn(text) || nearbyNumber(anchor), signature: text, options: [], questionType: "single", inputRect: null
    };
  }
  // Mode "auto": prefer platform-specific structured reader when on a known platform, else generic heuristic
  if (platform !== "generic") {
    const specialized = readPlatformQuestion(platform, options.point);
    if (specialized?.text) return specialized;
  }
  const result = readQuestion(options);
  const { element, ...serializable } = result;
  return serializable;
}

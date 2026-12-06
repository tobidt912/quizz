export function readPageQuestion(options) {
  "use strict";
  options=options||{};
  const MAX_SCAN = 3000;
  const MAX_READ = 3000;
  const MAX_TEXT = 12000;
  const ROOTS = [
    '[data-testid="question-container"]', '[data-test="question-container"]',
    '[data-testid="question"]', '[data-test="question"]',
    ".question-container", ".question-wrapper", ".question-card", ".question-box",
    ".question-item", ".question-block", ".quiz-question", ".question"
  ].join(",");
  const STEMS = [
    '[data-testid="question-text"]', '[data-test="question-text"]',
    ".question-text", ".question_text", ".q-text", ".question-content",
    '[class*="QuestionText"]', '[class*="question-text"]'
  ].join(",");
  const OPTIONS = '[role="radio"],[role="checkbox"],[role="radiogroup"],.option,.answer-option,.choice,[data-testid*="option"],[data-test*="option"]';
  const EXCLUDED = new Set(["script", "style", "noscript", "template", "input", "textarea", "select", "option", "iframe", "object", "embed", "nav", "header", "footer", "quiz-lens-web"]);
  const LABEL = /^(?:(?:Câu(?:\s+hỏi)?|Bài|Question|Q)\s*|(?=\d{1,5}[.)]$))(\d{1,5})\s*[.:)]?$/i;
  const LETTER = /^[A-F]\s*[.)]?$/;
  const mediaVersions = new WeakMap();
  let mediaSequence = 0;

  function numberIn(value) {
    const text=String(value||"").slice(0,12000);
    const named=/(?:^|[\s(])(?:Câu(?:\s+hỏi)?|Bài|Question|Q)\s*[:#]?\s*(\d{1,5})(?=$|[\s:.)\-–])/iu.exec(text);
    const numbered=/(?:^|\n)\s*(\d{1,5})[.)](?=\s|$)/u.exec(text);
    const valueNumber=Number(named?.[1]??numbered?.[1]);
    return Number.isInteger(valueNumber)&&valueNumber>=1&&valueNumber<=99999?String(valueNumber):"";
  }
  function nearbyNumber(element) {
    for(let node=element,level=0;node&&level<6&&node!==document.body;node=node.parentElement,level++) {
      const own=numberIn(shallowText(node));
      if(own) return own;
      const previous=node.previousElementSibling;
      if(previous&&!hiddenByAncestor(previous)) {
        const detected=numberIn(shallowText(previous));
        if(detected) return detected;
      }
      if(node.matches?.(ROOTS)) {
        const labels=[...new Set(scanElements(node,100).map(item=>numberIn(shallowText(item))).filter(Boolean))];
        if(labels.length===1) return labels[0];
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
  function mathText(element, budget) {
    budget.count += 1;
    if (budget.count > 180 || hiddenHere(element)) return null;
    const name = tag(element);
    if (name === "annotation" || name === "annotation-xml" || name === "mphantom") return "";
    const children = Array.from(element.children).filter((child) => !["annotation", "annotation-xml"].includes(tag(child)));
    if (["mi", "mn", "mo", "mtext", "ms"].includes(name)) {
      let text = "";
      for (const child of element.childNodes) if (child.nodeType === Node.TEXT_NODE) text += child.nodeValue || "";
      return normalize(text);
    }
    if (name === "mspace") return " ";
    if (name === "semantics") return children.length ? mathText(children[0], budget) : null;
    const parts = children.map((child) => mathText(child, budget));
    if (parts.some((part) => part === null)) return null;
    if (name === "mfrac") return parts.length === 2 ? "(" + parts[0] + ")/(" + parts[1] + ")" : null;
    if (name === "msup") return parts.length === 2 ? "(" + parts[0] + ")^(" + parts[1] + ")" : null;
    if (name === "msub") return parts.length === 2 ? "(" + parts[0] + ")_(" + parts[1] + ")" : null;
    if (name === "msubsup") return parts.length === 3 ? "(" + parts[0] + ")_(" + parts[1] + ")^(" + parts[2] + ")" : null;
    if (name === "msqrt") return "sqrt(" + parts.join("") + ")";
    if (name === "mroot") return parts.length === 2 ? "root(" + parts[0] + "," + parts[1] + ")" : null;
    if (name === "mfenced") return (element.getAttribute("open") || "(") + parts.join(element.getAttribute("separators") || ",") + (element.getAttribute("close") || ")");
    if (["math", "mrow", "mstyle", "mpadded", "mtable", "mtr", "mtd"].includes(name)) return parts.join(name === "mtable" || name === "mtr" ? " ; " : "");
    return null;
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
      const isMath = name === "math" || role === "math" || name === "mjx-container" || node.classList.contains("katex");
      if (isMath) {
        state.mediaTokens.push(mediaFingerprint(node));
        const text = accessibleMath(node) || (name === "math" ? mathText(node, { count: 0 }) : "");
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
    return { text: "", source: "Chưa nhận diện câu hỏi đang hiển thị. Đưa chuột vào vùng câu hỏi rồi thử lại.", kind: "empty", truncated: false, needsImage: false, questionNumber: "", element: null, signature: "" };
  }
  function resultFor(element, number = "") {
    if (!element?.isConnected || excluded(element) || !visible(element)) return empty();
    const result = readText(element);
    if (result.text.length < 5) return empty();
    const detectedNumber=numberIn(result.text)||number||nearbyNumber(element);
    return {
      text: result.text, source: detectedNumber ? "Câu " + detectedNumber + " đang hiển thị" : "Câu hỏi đang hiển thị",
      kind: "auto", truncated: result.truncated, needsImage: result.needsImage,
      questionNumber: detectedNumber, element, signature: signature(result)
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
      if (optionNodes.length < 400 && (element.matches(OPTIONS) || LETTER.test(text) || /^[A-F][.)]\s+\S/.test(text))) optionNodes.push(element);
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
  if(options.mode==="selection") {
    const selection=window.getSelection();
    const text=normalize(selection?.toString?.()||"");
    if(!text||text.length>MAX_TEXT) return {...empty(),source:"Hãy bôi đen đoạn câu hỏi có tối đa 12.000 ký tự."};
    const anchor=selection.anchorNode?.nodeType===Node.ELEMENT_NODE?selection.anchorNode:selection.anchorNode?.parentElement;
    const active=document.activeElement;
    if(active?.localName==="input"&&active.type==="password") return empty();
    return {text,kind:"selection",source:"Đoạn đang bôi đen",truncated:false,needsImage:false,
      questionNumber:numberIn(text)||nearbyNumber(anchor),signature:text};
  }
  const result=readQuestion(options);
  const {element,...serializable}=result;
  return serializable;
}

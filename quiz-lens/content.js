(() => {
  "use strict";
  function focusGuardEnabled(settings) {
    if (settings?.enabled !== true || settings.focusGuard !== true) return false;
    const hostname = String(location.hostname || "").toLowerCase();
    const exceptions = Array.isArray(settings.focusExceptions) ? settings.focusExceptions : [];
    return !exceptions.some((value) => {
      const domain = String(value).trim().toLowerCase();
      return domain.startsWith("*.") ? hostname.endsWith(domain.slice(1)) && hostname !== domain.slice(2) : hostname === domain;
    });
  }
  function dispatchFocusConfig(enabled, interacting) {
    document.dispatchEvent(new CustomEvent("focus-guard-config", { detail: { enabled, interacting } }));
  }
  if (window.self !== window.top) {
    let iframeFocusEnabled = false;
    let iframeSettingsRevision = 0;
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === "QUIZ_LENS_SETTINGS") {
        iframeSettingsRevision++;
        iframeFocusEnabled = focusGuardEnabled(message.settings);
        dispatchFocusConfig(iframeFocusEnabled, false);
        return false;
      }
      if (message?.type !== "QUIZ_LENS_FOCUS_STATE" || typeof message.enabled !== "boolean" || typeof message.interacting !== "boolean") return false;
      dispatchFocusConfig(iframeFocusEnabled, iframeFocusEnabled && message.interacting);
      return false;
    });
    const initialRevision = iframeSettingsRevision;
    chrome.runtime.sendMessage({ type: "GET_PUBLIC_SETTINGS" }).then((response) => {
      if (iframeSettingsRevision !== initialRevision) return;
      iframeFocusEnabled = focusGuardEnabled(response?.settings);
      dispatchFocusConfig(iframeFocusEnabled, false);
    }).catch(() => { if (iframeSettingsRevision === initialRevision) { iframeFocusEnabled = false; dispatchFocusConfig(false, false); } });
    return;
  }

  function detectPagePlatform() {
    const protocol = String(location.protocol || "").toLowerCase();
    const host = String(location.hostname || "").toLowerCase().replace(/\.$/, "");
    const path = String(location.pathname || "").toLowerCase();
    if (protocol === "https:" && /(?:^|\.)(?:wayground|quizizz)\.com$/i.test(host)) {
      return { id: "wayground", label: "Wayground", autoWatch: true, quickStream: true, batchCapable: false };
    }
    if (host === "docs.google.com" && /^\/forms\//i.test(path)) {
      return { id: "google-forms", label: "Google Forms", autoWatch: true, quickStream: true, batchCapable: true };
    }
    if (/(?:^|\.)kahoot\.it$/i.test(host)) {
      return { id: "kahoot", label: "Kahoot", autoWatch: true, quickStream: true, batchCapable: false };
    }
    if (/(?:^|\.)quizlet\.com$/i.test(host)) {
      return { id: "quizlet", label: "Quizlet", autoWatch: true, quickStream: true, batchCapable: false };
    }
    if (/(?:^|\.)blooket\.com$/i.test(host)) {
      return { id: "blooket", label: "Blooket", autoWatch: true, quickStream: true, batchCapable: false };
    }
    if (/(?:^|\.)gimkit\.com$/i.test(host)) {
      return { id: "gimkit", label: "Gimkit", autoWatch: true, quickStream: true, batchCapable: false };
    }
    if (/(?:^|\.)azota\.vn$/i.test(host)) {
      return { id: "azota", label: "Azota", autoWatch: true, quickStream: true, batchCapable: true };
    }
    if (host === "courses.ut.edu.vn" || /\/mod\/quiz\//i.test(path)) {
      return { id: "moodle", label: "Moodle / UTH", autoWatch: true, quickStream: true, batchCapable: true };
    }
    return { id: "generic", label: "Trang web", autoWatch: false, quickStream: false, batchCapable: true };
  }

  const IMAGE_QUESTION = "Đọc và giải tất cả các câu hỏi trong vùng ảnh đã chọn, tối đa 10 câu. Giữ nhãn hoặc số thứ tự từng câu; nếu có lựa chọn, nêu đáp án đúng cho từng câu.";
  const BATCH_INSTRUCTION = "Giải toàn bộ các câu hỏi dưới đây (tối đa 10 câu). Trả về JSON với mảng answers, mỗi phần tử giữ đúng questionLabel (ví dụ \"Câu 1\"), đáp án rõ nhãn A/B/C/D và selectedOptions tương ứng.\n\n";
  const shortcuts = { h: "toggle", a: "ask", s: "capture", q: "selection" };
  const pageShortcuts = { w: "auto", x: "batch", g: "discreet", c: "autoclick", v: "highlight" };
  const commandTypes = { QUIZ_LENS_TOGGLE: "toggle", QUIZ_LENS_CAPTURE: "capture", QUIZ_LENS_OPEN: "open", QUIZ_LENS_ASK: "ask", QUIZ_LENS_SELECTION: "selection" };
  let settings = null, settingsRevision = 0, host = null, shadow = null, ui = null;
  let highlightOverlay = null, activeHighlights = [];
  let autoClickTimer = null;
  let nativeShortcuts = null;
  const shortcutCommands = { toggle: "toggle-panel", ask: "ask-question", capture: "capture-question", selection: "solve-selection" };
  let visible = false, collapsed = false;
  let active = null, crop = null, drag = null, guardTimer = null;
  const pagePlatform = detectPagePlatform();
  const waygroundPage = pagePlatform.id === "wayground";
  let platformAuto = null;
  let interacting = false, geometryVersion = 0, lastScrollAt = 0, lastFocusState = null;
  let nextTurn = 1, displayContext = null, lastPoint = null, previousEditorFocus = null;
  let sessionWarmed = false;
  const recentCommands = new Map();
  function warmSessionOnce() {
    if (sessionWarmed || !permitted()) return;
    sessionWarmed = true;
    send({ type: "WARM_SESSION" }).catch(() => {});
  }

  function panelNode(node) {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    return !!element && !!(
      element === host ||
      element === crop?.host ||
      element === highlightOverlay?.host ||
      element.getRootNode?.() === shadow ||
      element.getRootNode?.() === crop?.shadow ||
      element.getRootNode?.() === highlightOverlay?.shadow
    );
  }
  function permitted() {
    if (!settings || settings.enabled !== true || !/^(?:https?|file):$/.test(location.protocol)) return false;
    const domains = Array.isArray(settings.allowedDomains) ? settings.allowedDomains : [];
    if (location.protocol === "file:") return domains.length === 0;
    const hostname = location.hostname.toLowerCase();
    return domains.length === 0 || domains.some((value) => {
      const domain = String(value).trim().toLowerCase();
      return domain.startsWith("*.") ? hostname.endsWith(domain.slice(1)) && hostname !== domain.slice(2) : hostname === domain;
    });
  }
  async function send(message) {
    return await chrome.runtime.sendMessage(message) || { ok: false, error: "Tiện ích chưa phản hồi. Tải lại trang rồi thử lại." };
  }
  function focusConfig(value) {
    clearTimeout(guardTimer);
    const enabled = focusGuardEnabled(settings);
    interacting = !!value && enabled && visible && !crop;
    if (!lastFocusState || lastFocusState.enabled !== enabled || lastFocusState.interacting !== interacting) {
      lastFocusState = { enabled, interacting };
      send({ type: "SET_FOCUS_GUARD_STATE", enabled, interacting }).catch(() => {});
    }
  }
  function endInteraction() {
    clearTimeout(guardTimer);
    guardTimer = setTimeout(() => focusConfig(!!shadow?.activeElement), 180);
  }

  function clearNode(element) {
    if (!element) return;
    if (Array.isArray(element.children)) {
      for (const child of [...element.children]) child.remove?.();
    }
    while (element.firstChild) element.firstChild.remove();
  }

  function clearAutoClick() {
    clearTimeout(autoClickTimer);
    autoClickTimer = null;
  }

  function clearHighlights(keepTargets = false) {
    if (!keepTargets) activeHighlights = [];
    if (highlightOverlay) {
      highlightOverlay.host.remove();
      highlightOverlay = null;
    }
  }

  function pageScroll() {
    const x = Number.isFinite(window.scrollX) ? window.scrollX : 0;
    const y = Number.isFinite(window.scrollY) ? window.scrollY : 0;
    return { x, y };
  }

  function repositionHighlights() {
    if (!highlightOverlay?.nodes?.length) return;
    const { x: sx, y: sy } = pageScroll();
    for (const entry of highlightOverlay.nodes) {
      const { el, item, discreet } = entry;
      const vx = item.docLeft - sx;
      const vy = item.docTop - sy;
      if (vy + item.height < 4 || vy > innerHeight - 4 || vx + item.width < 4 || vx > innerWidth - 4) {
        el.style.setProperty("display", "none", "important");
        continue;
      }
      el.style.setProperty("display", "block", "important");
      if (discreet) {
        el.style.setProperty("left", Math.max(2, Math.min(innerWidth - 8, vx + 2)) + "px", "important");
        el.style.setProperty("top", Math.max(2, Math.min(innerHeight - 8, vy + 2)) + "px", "important");
      } else {
        el.style.setProperty("left", Math.max(0, vx - 1) + "px", "important");
        el.style.setProperty("top", Math.max(0, vy - 1) + "px", "important");
        el.style.setProperty("width", (item.width + 2) + "px", "important");
        el.style.setProperty("height", (item.height + 2) + "px", "important");
      }
    }
  }

  function normalizeHighlightItem(item, scrollOrigin = pageScroll()) {
    if (!item) return null;
    const sx = Number.isFinite(scrollOrigin?.x) ? scrollOrigin.x : 0;
    const sy = Number.isFinite(scrollOrigin?.y) ? scrollOrigin.y : 0;
    if (Number.isFinite(item.docLeft) && Number.isFinite(item.docTop) && item.width >= 2 && item.height >= 2) {
      return { ...item };
    }
    const r = item.rect;
    if (!r || r.width < 2 || r.height < 2) return null;
    return {
      key: (item.questionLabel || "") + "|" + (item.label || "") + "|" + Math.round(r.left + sx) + "," + Math.round(r.top + sy),
      docLeft: r.left + sx,
      docTop: r.top + sy,
      width: r.width,
      height: r.height,
      label: item.label || "",
      questionLabel: item.questionLabel || ""
    };
  }

  function renderHighlights(targets = activeHighlights, { merge = false, scrollOrigin = null } = {}) {
    const origin = scrollOrigin || pageScroll();
    const normalized = Array.isArray(targets) ? targets.map(item => normalizeHighlightItem(item, origin)).filter(Boolean) : [];
    if (merge && activeHighlights.length) {
      const byKey = new Map(activeHighlights.map(item => [item.key, item]));
      for (const item of normalized) byKey.set(item.key, item);
      activeHighlights = [...byKey.values()].slice(-40);
    } else {
      activeHighlights = normalized;
    }
    if (!activeHighlights.length || !visible || !permitted() || crop || active?.hidingForCapture || settings?.highlightAnswers === false) {
      clearHighlights(true);
      return;
    }
    if (highlightOverlay) {
      highlightOverlay.host.remove();
      highlightOverlay = null;
    }
    const overlayHost = document.createElement("div");
    for (const [key, value] of Object.entries({
      all: "initial", position: "fixed", inset: "0", "z-index": "2147483646",
      "pointer-events": "none", display: "block"
    })) {
      overlayHost.style.setProperty(key, value, "important");
    }
    const overlayShadow = overlayHost.attachShadow({ mode: "closed" });
    const discreet = settings?.discreetMode === true;
    const style = make("style", [
      "*{box-sizing:border-box}",
      ":host{position:fixed;inset:0;pointer-events:none}",
      ".hl-box{position:fixed;border:1.5px solid rgba(13,148,136,0.42);background:transparent;border-radius:6px;pointer-events:none}",
      ".hl-corner{position:absolute;top:3px;right:3px;width:5px;height:5px;border-radius:50%;background:rgba(13,148,136,0.55);pointer-events:none}",
      ".hl-dot{position:fixed;width:5px;height:5px;border-radius:50%;background:rgba(13,148,136,0.38);pointer-events:none}"
    ].join("\n"));
    overlayShadow.append(style);
    const nodes = [];
    for (const item of activeHighlights.slice(-30)) {
      if (discreet) {
        const dot = make("div", null, { class: "hl-dot" });
        overlayShadow.append(dot);
        nodes.push({ el: dot, item, discreet: true });
      } else {
        const box = make("div", null, { class: "hl-box" });
        box.append(make("span", null, { class: "hl-corner" }));
        overlayShadow.append(box);
        nodes.push({ el: box, item, discreet: false });
      }
    }
    highlightOverlay = { host: overlayHost, shadow: overlayShadow, nodes };
    repositionHighlights();
    (document.fullscreenElement || document.documentElement).appendChild(overlayHost);
  }

  function updateDiscreetDot(state = "idle", tooltip = "") {
    if (!ui?.discreetDot) return;
    ui.discreetDot.setAttribute("data-state", state);
    if (tooltip) ui.discreetDot.title = tooltip.slice(0, 180);
  }

  function applySettings(next) {
    settingsRevision += 1;
    const previous = settings;
    settings = next && typeof next === "object" ? next : null;
    if (!permitted()) {
      stopPlatformAuto();
      cancelCrop(false);
      cancelSolve("Quiz Lens đã tắt trên trang này.");
      clearHighlights();
      clearAutoClick();
      drag?.cleanup();
      visible = false;
      restorePanel();
      focusConfig(false);
      return;
    }
    if (settings.autoClick !== true) clearAutoClick();
    if (platformAuto && providerStateKey(previous) !== providerStateKey(settings)) {
      platformAuto.results.clear();
      platformAuto.key = null;
      if (active?.automatic) cancelSolve();
      clearResult();
      queuePlatformCheck(platformAuto);
    }
    if (ui) {
      updateOpacity(settings.opacity);
      updateAssistButtons();
      if (!drag) positionPanel();
      if (settings.highlightAnswers === false) clearHighlights(true);
      else if (activeHighlights.length && visible) renderHighlights(activeHighlights);
    }
    focusConfig(interacting);
  }
  const settingsReady = (async () => {
    const revision = settingsRevision;
    try {
      const response = await send({ type: "GET_PUBLIC_SETTINGS" });
      if (revision === settingsRevision) {
        nativeShortcuts = response.shortcuts && typeof response.shortcuts === "object" ? response.shortcuts : null;
        applySettings(response.ok ? response.settings : null);
      }
    } catch { if (revision === settingsRevision) applySettings(null); }
  })();

  function capturePositionMatches(request) {
    if (geometryVersion !== request.geometryVersion || request.regionChanged || innerWidth !== request.viewport.width || innerHeight !== request.viewport.height) return false;
    return (request.regionElements || []).every(({ element, rect }) => {
      if (!element.isConnected) return false;
      const current = element.getBoundingClientRect();
      return ["left", "top", "width", "height"].every((key) => Math.abs(current[key] - rect[key]) <= 1);
    });
  }
  function make(tag, text, attributes = {}) {
    const element = document.createElement(tag);
    if (text !== null && text !== undefined) element.textContent = text;
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  }
  function status(text, error = false) {
    if (!ui) return;
    ui.status.textContent = String(text || "").slice(0, 650);
    ui.status.hidden = !ui.status.textContent;
    requestAnimationFrame(() => positionPanel());
    ui.status.classList.toggle("error", error);
    ui.bubble.title = (error ? "Lỗi: " : "Quiz Lens: ") + String(text || "Mở bảng").slice(0, 180);
    if (error) updateDiscreetDot("error", String(text || "Lỗi"));
  }
  function restorePanel() {
    if (!host) return;
    host.style.setProperty("display", visible && permitted() ? "block" : "none", "important");
    host.style.setProperty("visibility", crop || active?.hidingForCapture ? "hidden" : "visible", "important");
    if (!visible || crop || active?.hidingForCapture) clearHighlights(true);
    else if (activeHighlights.length && settings?.highlightAnswers !== false) renderHighlights(activeHighlights);
  }
  function busy(value) {
    ui.capture.disabled = value;
    if (ui.batchScan) ui.batchScan.disabled = value;
    ui.questionLabel.disabled = value;
    ui.counterReset.disabled = value;
    ui.cancel.hidden = !value;
    ui.panel.setAttribute("aria-busy", String(value));
    ui.bubble.textContent = value ? "···" : "QL";
    updateDiscreetDot(value ? "busy" : (ui.result.hidden ? "idle" : "ready"));
  }
  function number(value) {
    if (typeof value !== "string" && typeof value !== "number") return null;
    const text = String(value).trim();
    return /^\d{1,5}$/u.test(text) && Number(text) > 0 ? String(Number(text)) : null;
  }
  function questionLabel(context = displayContext) {
    const value = number(context?.manualNumber ?? context?.questionNumber);
    return value ? "Câu " + value : "Lượt #" + (context?.turn ?? nextTurn);
  }
  function showQuestionLabel(context) {
    displayContext = context;
    ui.questionLabel.textContent = questionLabel(context);
    ui.labelRow.hidden = false;
    ui.numberEditor.hidden = true;
  }
  function finishNumberEdit(save) {
    if (save) {
      const value = number(ui.numberInput.value);
      if (!value) { status("Nhập số câu từ 1 đến 99999.", true); return; }
      displayContext.manualNumber = value;
      ui.questionLabel.textContent = questionLabel();
    }
    ui.numberEditor.hidden = true;
    const previous = previousEditorFocus;
    previousEditorFocus = null;
    if (previous?.isConnected && typeof previous.focus === "function") previous.focus({ preventScroll: true });
    positionPanel();
  }
  function clearResult() {
    clearAutoClick();
    clearHighlights();
    ui.result.hidden = true;
    ui.answer.textContent = "";
    ui.answer.hidden = true;
    ui.explanation.textContent = "";
    ui.explanationDetails.open = false;
    ui.model.textContent = "";
    ui.model.hidden = true;
    updateDiscreetDot("idle", "Quiz Lens (Chế độ kín · bấm để mở)");
  }
  function pageUrl() { return typeof location.href === "string" ? location.href : ""; }
  async function verifyResultContext() {
    const previous = displayContext;
    if (!previous || !ui || ui.result.hidden || active) return;
    const currentUrl = pageUrl();
    let snapshot = null;
    const urlChanged = !!previous.pageUrl && !!currentUrl && previous.pageUrl !== currentUrl;
    if (!urlChanged && previous.questionSignature) {
      try { snapshot = await send({ type: "READ_QUESTION", mode: previous.questionMode || "auto", ...(previous.questionPoint ? { point: previous.questionPoint } : {}) }); } catch { return; }
      if (active || displayContext !== previous || !visible) return;
      const signature = snapshot?.ok ? snapshot.question?.signature : null;
      if (typeof signature !== "string" || !signature || signature === previous.questionSignature) return;
    } else if (!urlChanged) return;
    clearResult();
    const next = {
      ...previous, pageUrl: currentUrl, questionSignature: snapshot?.question?.signature || null,
      questionNumber: number(snapshot?.question?.questionNumber), turn: nextTurn++
    };
    showQuestionLabel(next);
    status("Nội dung câu hỏi đã thay đổi. Đáp án cũ đã xóa; hãy quét câu hiện tại.");
  }

  function extractHighlightTargets(response) {
    const targets = [];
    if (Array.isArray(response?.batchMatches) && response.batchMatches.length) {
      for (const item of response.batchMatches) {
        for (const opt of item.matchedOptions || []) {
          if (opt?.rect) targets.push({ rect: opt.rect, label: opt.label, questionLabel: item.questionLabel });
        }
      }
      return targets;
    }
    if (Array.isArray(response?.match?.matchedOptions) && response.match.matchedOptions.length) {
      for (const opt of response.match.matchedOptions) {
        if (opt?.rect) targets.push({ rect: opt.rect, label: opt.label });
      }
    }
    return targets;
  }

  function scheduleAutoClick(request, response) {
    clearAutoClick();
    if (settings?.autoClick !== true || !request) return;
    const origin = request.captureScroll || pageScroll();
    const toDocRect = (rect) => rect
      ? { docLeft: rect.left + origin.x, docTop: rect.top + origin.y, width: rect.width, height: rect.height }
      : null;
    const docRects = [];
    let openAnswer = "";
    let docInputRect = null;
    if (Array.isArray(response?.batchMatches) && response.batchMatches.length) {
      for (const item of response.batchMatches) {
        for (const opt of item.matchedOptions || []) {
          const targetRect = opt?.clickRect || opt?.rect;
          if (targetRect && !opt.selected) docRects.push(toDocRect(targetRect));
        }
        if (!openAnswer && item.openAnswer && item.inputRect) {
          openAnswer = item.openAnswer;
          docInputRect = toDocRect(item.inputRect);
        }
      }
    } else if (response?.match) {
      for (const opt of response.match.matchedOptions || []) {
        const targetRect = opt?.clickRect || opt?.rect;
        if (targetRect && !opt.selected) docRects.push(toDocRect(targetRect));
      }
      if (!docRects.length && response.match.openAnswer && response.match.inputRect) {
        openAnswer = response.match.openAnswer;
        docInputRect = toDocRect(response.match.inputRect);
      }
    }
    if (!docRects.length && (!openAnswer || !docInputRect)) return;
    const configuredMin = Number.isFinite(settings.autoClickMinMs) ? settings.autoClickMinMs : 800;
    const configuredMax = Number.isFinite(settings.autoClickMaxMs) ? Math.max(configuredMin, settings.autoClickMaxMs) : 2200;
    const minMs = settings.fastMode === true ? Math.min(configuredMin, 120) : configuredMin;
    const maxMs = settings.fastMode === true ? Math.max(minMs, Math.min(configuredMax, 280)) : configuredMax;
    const delay = minMs + Math.floor(Math.random() * (maxMs - minMs + 1));
    const expectedSignature = request.questionSignature || "";
    const mode = request.questionMode || "auto";
    const point = request.questionPoint || undefined;
    if (settings.discreetMode !== true) {
      status("Tự chọn đáp án sau " + (delay / 1000).toFixed(1) + "s…");
    }
    const toVisibleViewportRect = (docRect, scrollNow) => {
      if (!docRect) return null;
      const left = Math.round(docRect.docLeft - scrollNow.x);
      const top = Math.round(docRect.docTop - scrollNow.y);
      const cx = left + docRect.width / 2;
      const cy = top + docRect.height / 2;
      if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) return null;
      return { left, top, width: docRect.width, height: docRect.height };
    };
    autoClickTimer = setTimeout(async () => {
      autoClickTimer = null;
      if (!visible || !permitted() || settings?.autoClick !== true || active || displayContext !== request) return;
      const scrollNow = pageScroll();
      const liveRects = docRects.map(r => toVisibleViewportRect(r, scrollNow)).filter(Boolean).slice(0, 8);
      const liveInputRect = toVisibleViewportRect(docInputRect, scrollNow);
      if (!liveRects.length && (!openAnswer || !liveInputRect)) {
        if (settings?.discreetMode !== true) status("Phương án đã cuộn khỏi màn hình, đã bỏ qua tự chọn.");
        return;
      }
      try {
        const applied = await send({
          type: "APPLY_ANSWER",
          rects: liveRects,
          openAnswer: liveInputRect ? openAnswer : "",
          inputRect: liveInputRect,
          expectedSignature,
          mode,
          point
        });
        if (displayContext !== request) return;
        if (applied?.ok) {
          const msg = applied.filled
            ? "Đã điền đáp án gợi ý."
            : applied.clicked > 0
              ? "Đã tự chọn " + applied.clicked + " phương án."
              : "Phương án đã được chọn sẵn.";
          if (settings?.discreetMode !== true) status(msg);
        } else if (applied?.stale) {
          if (settings?.discreetMode !== true) status("Câu hỏi đã đổi, đã hủy tự chọn.");
        }
      } catch { /* Ignore if page navigated before click. */ }
    }, delay);
  }

  function showResult(response, request = displayContext) {
    const result = response.result;
    if (request) {
      request.questionNumber = number(response.questionNumber ?? result.questionNumber) || request.questionNumber;
      request.matchedIndices = response?.match?.matchedIndices || [];
      showQuestionLabel(request);
    }
    const confidence = { high: "cao", medium: "vừa", low: "thấp" };
    const answers = Array.isArray(result.answers) && result.answers.length > 1 && result.answers.length <= 10 ? result.answers : null;
    ui.answer.textContent = answers ? answers.map((item) => item.questionLabel + ": " + (item.needsMoreContext ? "Chưa đủ dữ kiện" : item.answer)).join("\n") : result.needsMoreContext ? "Cần thêm thông tin" : String(result.answer || "Chưa có đáp án");
    ui.answer.hidden = false;
    ui.answer.setAttribute("data-multiple", String(!!answers));
    ui.explanation.textContent = (answers ? answers.filter((item) => item.explanation).map((item) => item.questionLabel + ": " + item.explanation).join("\n") : String(result.explanation || "")) || "Chưa có giải thích.";
    const provider = response.provider || settings?.activeProvider || settings?.provider || "gemini-web";
    const labels = { "gemini-web": "Gemini Web", "claude-web": "Claude Web" };
    const providerLabel = response.providerLabel || labels[provider] || provider;
    const accountIndex = provider === "gemini-web" ? (response.accountIndex ?? settings?.providerConfigs?.[provider]?.accountIndex ?? settings?.accountIndex) : null;
    const validAccount = Number.isInteger(accountIndex) && accountIndex >= 0 && accountIndex <= 9;
    const configuredModelId = settings?.providerConfigs?.[provider]?.modelId || "auto";
    const modelLabel = response.modelId && response.modelId !== "auto"
      ? response.modelLabel || response.modelId
      : configuredModelId !== "auto" ? configuredModelId : "Mặc định tài khoản";
    const elapsedLabel = Number.isFinite(response.elapsedMs) && response.elapsedMs > 0
      ? " · " + (response.elapsedMs / 1000).toFixed(1) + "s"
      : "";
    ui.model.textContent = providerLabel + (validAccount ? " · /u/" + accountIndex : "") + " · " + modelLabel + (response.fallbackUsed ? " · dự phòng" : "") + elapsedLabel;
    ui.model.setAttribute("title", "Nguồn phản hồi: " + providerLabel + (validAccount ? " · tài khoản /u/" + accountIndex : "") + ". Model hiển thị là model đã chọn; model thực tế có thể không được dịch vụ xác nhận.");
    ui.model.hidden = false;
    ui.confidence.textContent = "AI tự đánh giá: " + (confidence[result.confidence] || "chưa rõ") + ". Hãy đối chiếu đáp án gốc.";
    ui.explanationDetails.open = false;
    ui.result.hidden = false;
    status(response.fallbackUsed && response.fallbackReason ? response.fallbackReason + " · Đã chuyển sang " + providerLabel + "." : "");
    ui.bubble.title = "Mở đáp án: " + ui.answer.textContent.slice(0, 160);
    updateDiscreetDot("ready", "Đáp án: " + ui.answer.textContent.slice(0, 160));
    const targets = extractHighlightTargets(response);
    if (targets.length && settings?.highlightAnswers !== false) {
      renderHighlights(targets, { merge: Boolean(request?.automatic?.session?.batchMode), scrollOrigin: request?.captureScroll });
    } else if (!request?.automatic?.session?.batchMode) {
      clearHighlights();
    }
    scheduleAutoClick(request, response);
    if (ui.historyDetails?.open) void loadHistoryList();
    requestAnimationFrame(() => positionPanel());
  }

  function stopRequest(request) {
    clearTimeout(request.timer);
    request.observer?.disconnect();
    request.hidingForCapture = false;
    if (active === request) active = null;
    restorePanel();
    if (request.previewShown) clearResult();
    if (ui) busy(false);
  }
  function cancelSolve(message = "Đã hủy yêu cầu.") {
    clearAutoClick();
    const request = active;
    if (request) {
      stopRequest(request);
      send({ type: "CANCEL_SOLVE", requestId: request.id }).catch(() => {});
    }
    restorePanel();
    if (ui && request) status(message);
  }
  function intersectsRegion(rect, region) {
    return rect.width > 0 && rect.height > 0 && rect.right > region.x && rect.bottom > region.y && rect.left < region.x + region.width && rect.top < region.y + region.height;
  }
  function elementsInRegion(root, region) {
    const found = [];
    const walker = document.createTreeWalker(root, 1);
    for (let element = root, count = 0; element && count < 2000; element = walker.nextNode(), count += 1) {
      if (panelNode(element)) continue;
      const rect = element.getBoundingClientRect();
      if (element !== document.body && element !== document.documentElement && intersectsRegion(rect, region)) found.push({ element, rect });
    }
    return found;
  }
  function observeRegion(request) {
    if (!request.region || !document.body) return;
    request.regionElements = elementsInRegion(document.body, request.region);
    const previouslyInside = (element) => request.regionElements.some((entry) => element === entry.element || element.contains(entry.element));
    const changedNode = (node) => {
      const element = node.nodeType === 1 ? node : node.parentElement;
      if (!element || panelNode(element)) return false;
      return previouslyInside(element) || intersectsRegion(element.getBoundingClientRect(), request.region) || elementsInRegion(element, request.region).length > 0;
    };
    request.observer = new MutationObserver((records) => {
      if (request.imageCaptured || active !== request) return;
      for (const record of records) {
        const element = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        if (!element || panelNode(element)) continue;
        const removedRegionText = record.type === "childList" && record.removedNodes.length > 0 && request.regionElements.some((entry) => entry.element === element) && [...record.removedNodes].some((node) => node.nodeType === 3 && !node.parentElement);
        const changed = record.type === "childList" ? removedRegionText || [...record.addedNodes, ...record.removedNodes].some(changedNode) : changedNode(element);
        if (changed) { request.regionChanged = true; break; }
      }
    });
    request.observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["src", "srcset", "class", "style", "hidden", "aria-hidden"] });
  }
  async function solveCapture(region, selectedGeometryVersion) {
    await settingsReady;
    if (!permitted() || active || !ui) return;
    const viewport = { width: innerWidth, height: innerHeight };
    if (region.width < 4 || region.height < 4 || region.x < 0 || region.y < 0 || region.x + region.width > viewport.width + 1 || region.y + region.height > viewport.height + 1) { status("Vùng ảnh phải nằm trọn trong màn hình và rộng ít nhất 4 px.", true); return; }
    const request = { id: crypto.randomUUID(), turn: nextTurn++, questionNumber: null, questionMode: "auto", questionPoint: { x: region.x + region.width / 2, y: region.y + region.height / 2 }, pageUrl: pageUrl(), region, viewport, geometryVersion: selectedGeometryVersion, regionChanged: false, imageCaptured: false, hidingForCapture: true, includeImage: true };
    active = request;
    request.timer = setTimeout(() => { if (active === request) cancelSolve("Yêu cầu đã hết thời gian chờ. Hãy thử lại."); }, 180000);
    observeRegion(request);
    clearResult();
    showQuestionLabel(request);
    busy(true);
    status("Đang chụp " + questionLabel(request) + "…");
    try {
      restorePanel();
      focusConfig(false);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (active !== request) return;
      let detectedOptions = null;
      let detectedType = null;
      let detectedInputRect = null;
      try {
        const snapshot = await send({ type: "READ_QUESTION", mode: "auto", point: request.questionPoint });
        if (active !== request) return;
        request.captureScroll = pageScroll();
        request.questionNumber = number(snapshot.question?.questionNumber);
        request.questionSignature = typeof snapshot.question?.signature === "string" ? snapshot.question.signature : null;
        if (Array.isArray(snapshot.question?.options) && snapshot.question.options.length) {
          detectedOptions = snapshot.question.options;
          detectedType = snapshot.question.questionType || "single";
        }
        if (snapshot.question?.inputRect) detectedInputRect = snapshot.question.inputRect;
        showQuestionLabel(request);
      } catch { /* Image solving works even if the optional DOM label is unavailable. */ }
      if (!permitted() || !capturePositionMatches(request)) { cancelSolve("Vùng ảnh đã thay đổi trước khi gửi. Hãy chọn lại."); return; }
      const response = await send({
        type: "SOLVE_QUESTION", requestId: request.id, question: IMAGE_QUESTION, questionNumber: request.questionNumber,
        includeImage: true, region, viewport,
        ...(settings?.fastMode === true && pagePlatform.quickStream ? { quick: true } : {}),
        ...(detectedOptions ? { options: detectedOptions, questionType: detectedType } : {}),
        ...(detectedInputRect ? { inputRect: detectedInputRect } : {})
      });
      if (active !== request) return;
      const valid = permitted();
      stopRequest(request);
      if (!valid) { clearResult(); status("Quiz Lens đã tắt trên trang này.", true); return; }
      if (!response.ok || !response.result || typeof response.result !== "object") { status(response.error || "Câu trả lời không hợp lệ. Hãy thử lại.", true); return; }
      if (!request.imageCaptured) { status("Chưa xác nhận ảnh đã chụp. Hãy thử chụp lại.", true); return; }
      showResult(response, request);
    } catch {
      if (active === request) { stopRequest(request); status("Mất kết nối với tiện ích. Tải lại trang rồi thử lại.", true); }
    }
  }

  function platformQuestionKey(question, url) {
    return question?.text && question.signature
      ? JSON.stringify([url, question.questionNumber, question.signature, question.text]) : null;
  }
  function providerStateKey(value) {
    return JSON.stringify([value?.activeProvider || value?.provider, value?.fallbackProvider, value?.providerConfigs, value?.accountIndex, value?.passiveGeminiModel]);
  }
  function autoToggleButton() {
    return ui?.waygroundToggle || ui?.platformToggle || null;
  }
  function stopPlatformAuto() {
    const session = platformAuto;
    if (!session) return;
    platformAuto = null;
    clearTimeout(session.timer);
    session.observer.disconnect();
    const toggle = autoToggleButton();
    if (toggle) toggle.setAttribute("aria-pressed", "false");
    if (active?.automatic?.session === session) cancelSolve();
    clearResult();
  }
  function queuePlatformCheck(session, delay = 80) {
    if (session !== platformAuto) return;
    if (session.batchMode) {
      session.queued = true;
      if (session.reading) return;
      clearTimeout(session.timer);
      session.timer = setTimeout(() => void checkPlatformQuestion(session), delay);
      return;
    }
    if (session.queued) return;
    session.queued = true;
    if (session.reading) return;
    clearTimeout(session.timer);
    session.timer = setTimeout(() => void checkPlatformQuestion(session), 80);
  }
  function batchCardKey(card) {
    return card?.signature || (card?.questionLabel || "") + "|" + String(card?.text || "").slice(0, 120);
  }
  async function checkMultiQuestionAuto(session) {
    const canRead = () => platformAuto === session && visible && permitted() && !document.hidden && !crop && !active;
    if (!canRead()) return;
    if (lastScrollAt > 0 && Date.now() - lastScrollAt < 180) {
      clearTimeout(session.timer);
      session.timer = setTimeout(() => void checkPlatformQuestion(session), 240);
      return;
    }
    const url = pageUrl();
    const snapshot = await send({ type: "READ_QUESTION", mode: "batch" });
    const scrollAtRead = pageScroll();
    if (!canRead() || pageUrl() !== url) return;
    if (!snapshot.ok) {
      if (/biểu tượng|phím tắt|cấp quyền/i.test(snapshot.error || "")) {
        stopPlatformAuto();
        status(snapshot.error, true);
      } else {
        status("Đang đợi câu hỏi " + pagePlatform.label + "…");
      }
      return;
    }
    const allCards = Array.isArray(snapshot.questions) ? snapshot.questions : [];
    const pendingCards = allCards.filter(card => {
      if (!visibleCropRegion(card.cardRect)) return false;
      if (session.solvedSignatures.has(batchCardKey(card))) return false;
      if (settings?.autoClick === true && Array.isArray(card.options) && card.options.some(opt => opt.selected)) return false;
      return true;
    });
    if (!pendingCards.length) {
      if (session.solvedSignatures.size > 0 && ui.status.hidden && settings?.discreetMode !== true) {
        status("Đã giải câu trên màn hình · cuộn tiếp để tự giải.");
      }
      return;
    }
    void solveBatch({ session, cards: pendingCards, captureScroll: scrollAtRead });
  }
  async function checkPlatformQuestion(session) {
    if (session !== platformAuto || session.reading) return;
    session.reading = true;
    session.queued = false;
    const canRead = () => platformAuto === session && visible && permitted() && !document.hidden &&
      !crop && (!active || active.automatic?.session === session);
    try {
      if (session.batchMode) {
        await checkMultiQuestionAuto(session);
        return;
      }
      if (!canRead()) return;
      const url = pageUrl();
      const snapshot = await send({ type: "READ_QUESTION", mode: session.mode, ...(lastPoint && session.mode === "platform" ? { point: lastPoint } : {}) });
      const scrollAtRead = pageScroll();
      if (!canRead() || pageUrl() !== url) return;
      if (!snapshot.ok) {
        stopPlatformAuto();
        status(snapshot.error || "Chưa đọc được trang " + pagePlatform.label + ".", true);
        return;
      }
      const key = platformQuestionKey(snapshot.question, url);
      if (key === session.key) return;
      session.key = key;
      if (active?.automatic?.session === session) cancelSolve();
      clearResult();
      if (key === null) status("Đang đợi câu hỏi " + pagePlatform.label + "…");
      else void solveText(session.mode, { session, key, snapshot, captureScroll: scrollAtRead });
    } catch {
      if (platformAuto === session) {
        stopPlatformAuto();
        status("Mất kết nối với tiện ích. Tải lại trang rồi thử lại.", true);
      }
    } finally {
      session.reading = false;
      if (platformAuto === session) {
        const nextDelay = session.batchMode ? (session.queued ? 220 : 600) : (session.queued ? 80 : 750);
        session.timer = setTimeout(() => void checkPlatformQuestion(session), nextDelay);
      }
    }
  }
  function togglePlatformAuto() {
    if (platformAuto) {
      stopPlatformAuto();
      status("Đã tắt tự giải " + pagePlatform.label + ".");
      return;
    }
    if (!pagePlatform.autoWatch || !permitted() || !visible) return;
    const mode = waygroundPage ? "wayground" : "platform";
    const session = {
      mode,
      batchMode: pagePlatform.batchCapable === true,
      key: null, timer: null, queued: false, reading: false,
      results: new Map(), solvedSignatures: new Set(), observer: null
    };
    session.observer = new MutationObserver(records => {
      if (records.some(record => !panelNode(record.target))) queuePlatformCheck(session, session.batchMode ? 220 : 80);
    });
    session.observer.observe(document.documentElement, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ["hidden", "aria-hidden"]
    });
    platformAuto = session;
    const toggle = autoToggleButton();
    if (toggle) toggle.setAttribute("aria-pressed", "true");
    clearResult();
    status(waygroundPage ? "Đang đợi câu hỏi trắc nghiệm Wayground…" : "Tự giải " + pagePlatform.label + " đang bật · tự quét theo màn hình…");
    void checkPlatformQuestion(session);
  }
  async function showPlatformPreview(request, answer) {
    if (!request.automatic || typeof answer !== "string" || !answer.trim() || answer.length > 500) return;
    const current = await send({ type: "READ_QUESTION", mode: request.automatic.session.mode });
    if (active !== request || !current.ok || platformQuestionKey(current.question, pageUrl()) !== request.automatic.key) return;
    request.previewShown = true;
    ui.answer.textContent = answer;
    ui.answer.hidden = false;
    ui.answer.setAttribute("data-multiple", "false");
    status("Gợi ý tạm thời · đang xác nhận…");
    updateDiscreetDot("ready", "Tạm thời: " + answer);
  }
  function visibleCropRegion(rect) {
    if (!rect || rect.width < 20 || rect.height < 20) return null;
    const left = Math.max(0, Math.min(innerWidth, rect.left));
    const top = Math.max(0, Math.min(innerHeight, rect.top));
    const right = Math.max(0, Math.min(innerWidth, rect.left + rect.width));
    const bottom = Math.max(0, Math.min(innerHeight, rect.top + rect.height));
    const width = right - left;
    const height = bottom - top;
    if (width < 40 || height < 40) return null;
    if ((width * height) / Math.max(1, rect.width * rect.height) < 0.7) return null;
    return { x: Math.round(left), y: Math.round(top), width: Math.round(width), height: Math.round(height) };
  }
  function unionCropRegion(cards) {
    const visibleCards = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const card of cards) {
      const region = visibleCropRegion(card.cardRect);
      if (!region) continue;
      visibleCards.push(card);
      minX = Math.min(minX, region.x);
      minY = Math.min(minY, region.y);
      maxX = Math.max(maxX, region.x + region.width);
      maxY = Math.max(maxY, region.y + region.height);
    }
    if (!visibleCards.length) return null;
    return { cards: visibleCards, region: { x: minX, y: minY, width: maxX - minX, height: maxY - minY } };
  }
  async function solveText(mode, automatic = null) {
    await settingsReady;
    if (!permitted() || active) return;
    if (automatic && (automatic.session !== platformAuto || !visible || document.hidden || crop)) {
      if (automatic.session.key === automatic.key) automatic.session.key = null;
      return;
    }
    cancelCrop();
    if (!automatic) {
      if (!openPanel()) return;
      if (settings?.discreetMode !== true) collapsePanel(false);
    }
    const request = {
      id: crypto.randomUUID(), turn: nextTurn++, questionNumber: null, questionSignature: null,
      questionMode: mode, questionPoint: (mode === "auto" || mode === "platform") && lastPoint ? { ...lastPoint } : null,
      pageUrl: pageUrl(), imageCaptured: true, hidingForCapture: false, includeImage: false, automatic
    };
    active = request;
    request.timer = setTimeout(() => { if (active === request) cancelSolve("Yêu cầu đã hết thời gian chờ."); }, 180000);
    clearResult(); showQuestionLabel(request); busy(true); status("Đang đọc " + questionLabel(request) + "…");
    try {
      const snapshot = automatic?.snapshot || await send({ type: "READ_QUESTION", mode, ...(request.questionPoint ? { point: request.questionPoint } : {}) });
      if (active !== request) return;
      request.captureScroll = automatic?.captureScroll || pageScroll();
      if (!snapshot.ok || !snapshot.question?.text) { stopRequest(request); status(snapshot.error || "Chưa đọc được nội dung. Dùng Alt+S để chụp vùng.", true); return; }
      request.questionNumber = number(snapshot.question.questionNumber);
      request.questionSignature = typeof snapshot.question.signature === "string" ? snapshot.question.signature : null;
      showQuestionLabel(request);
      const autoRegion = snapshot.question.needsImage && !snapshot.question.truncated ? visibleCropRegion(snapshot.question.cardRect) : null;
      if ((snapshot.question.needsImage && !autoRegion) || snapshot.question.truncated) {
        stopRequest(request);
        status("Câu hỏi có hình/công thức chưa đọc đủ hoặc bị cắt. Cuộn cho trọn câu hỏi hoặc dùng Alt+S để chụp vùng.", true);
        return;
      }
      const cached = automatic?.session.results.get(automatic.key);
      if (cached) {
        stopRequest(request);
        showResult(cached, request);
        status("Đã hiện gợi ý đã giải trong tab này.");
        return;
      }
      let solvePayload;
      if (autoRegion) {
        const viewport = { width: innerWidth, height: innerHeight };
        request.region = autoRegion;
        request.viewport = viewport;
        request.geometryVersion = geometryVersion;
        request.regionChanged = false;
        request.regionElements = [];
        request.imageCaptured = false;
        request.hidingForCapture = true;
        request.includeImage = true;
        status("Phát hiện công thức ảnh · tự chụp " + questionLabel(request) + "…");
        restorePanel();
        focusConfig(false);
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (active !== request) return;
        if (!permitted() || !capturePositionMatches(request)) {
          if (automatic && automatic.session.key === automatic.key) automatic.session.key = null;
          cancelSolve("Trang vừa cuộn trước khi tự chụp. Sẽ tự thử lại khi dừng cuộn.");
          return;
        }
        const promptWithImage = "Đọc cả văn bản lẫn công thức/hình ảnh trong ảnh câu hỏi đi kèm và chọn đáp án đúng (ghi rõ nhãn A/B/C/D và selectedOptions).\n\n" + snapshot.question.text;
        solvePayload = {
          type: "SOLVE_QUESTION",
          requestId: request.id,
          question: promptWithImage.slice(0, 12000),
          questionNumber: request.questionNumber,
          includeImage: true,
          region: autoRegion,
          viewport,
          ...((automatic || settings?.fastMode === true) && pagePlatform.quickStream ? { quick: true } : {}),
          ...(Array.isArray(snapshot.question.options) && snapshot.question.options.length ? { options: snapshot.question.options } : {}),
          ...(snapshot.question.questionType ? { questionType: snapshot.question.questionType } : {}),
          ...(snapshot.question.inputRect ? { inputRect: snapshot.question.inputRect } : {})
        };
      } else {
        status("Đang giải " + questionLabel(request) + "…");
        solvePayload = {
          type: "SOLVE_QUESTION",
          requestId: request.id,
          question: snapshot.question.text,
          questionNumber: request.questionNumber,
          includeImage: false,
          ...(Array.isArray(snapshot.question.options) && snapshot.question.options.length ? { options: snapshot.question.options } : {}),
          ...(snapshot.question.questionType ? { questionType: snapshot.question.questionType } : {}),
          ...(snapshot.question.inputRect ? { inputRect: snapshot.question.inputRect } : {}),
          ...((automatic || settings?.fastMode === true) && pagePlatform.quickStream ? { quick: true } : {})
        };
      }
      const response = await send(solvePayload);
      if (active !== request) return;
      if (automatic) {
        const current = await send({ type: "READ_QUESTION", mode, ...(request.questionPoint ? { point: request.questionPoint } : {}) });
        if (active !== request) return;
        if (platformQuestionKey(current.question, pageUrl()) !== automatic.key) {
          stopRequest(request);
          if (!current.ok) {
            stopPlatformAuto();
            status(current.error, true);
          } else {
            status("Câu hỏi đã đổi. Đang đợi câu mới…");
          }
          return;
        }
      }
      stopRequest(request);
      if (!permitted()) { clearResult(); return; }
      if (!response.ok || !response.result || typeof response.result.answer !== "string") { status(response.error || "Câu trả lời không hợp lệ.", true); return; }
      if (autoRegion && !request.imageCaptured) { status("Chưa xác nhận ảnh tự chụp. Hãy thử lại.", true); return; }
      if (automatic && response.result.answer.trim() && !response.result.needsMoreContext) {
        const results = automatic.session.results;
        if (results.size >= 40) results.delete(results.keys().next().value);
        results.set(automatic.key, response);
      }
      showResult(response, request);
    } catch { if (active === request) { stopRequest(request); status("Mất kết nối với tiện ích. Tải lại trang rồi thử lại.", true); } }
  }

  async function solveBatch(automatic = null) {
    await settingsReady;
    if (!permitted() || active) return;
    if (automatic && (automatic.session !== platformAuto || !visible || document.hidden || crop)) return;
    cancelCrop();
    if (!automatic) {
      if (!openPanel()) return;
      if (settings?.discreetMode !== true) collapsePanel(false);
    }
    const request = {
      id: crypto.randomUUID(), turn: nextTurn++, questionNumber: null, questionSignature: null,
      questionMode: "batch", questionPoint: null, pageUrl: pageUrl(), imageCaptured: true,
      hidingForCapture: false, includeImage: false, automatic
    };
    active = request;
    request.timer = setTimeout(() => { if (active === request) cancelSolve("Yêu cầu quét trang đã hết thời gian chờ."); }, 180000);
    if (!automatic) clearResult();
    showQuestionLabel(request); busy(true); status("Đang quét các câu hỏi trên trang…");
    try {
      const snapshot = automatic?.cards
        ? { ok: true, questions: automatic.cards }
        : await send({ type: "READ_QUESTION", mode: "batch" });
      if (active !== request) return;
      request.captureScroll = automatic?.captureScroll || pageScroll();
      if (!snapshot.ok || !Array.isArray(snapshot.questions) || !snapshot.questions.length) {
        stopRequest(request);
        status(snapshot.error || "Không tìm thấy danh sách câu hỏi trên trang này.", true);
        return;
      }
      const needsImageAny = snapshot.questions.some(q => q.needsImage);
      const cropBundle = needsImageAny ? unionCropRegion(snapshot.questions) : null;
      const targetCards = needsImageAny && cropBundle ? cropBundle.cards : snapshot.questions.filter(q => !q.needsImage && !q.truncated);
      const chosenCards = targetCards.length ? targetCards : snapshot.questions;
      let response;
      if (needsImageAny && cropBundle) {
        const viewport = { width: innerWidth, height: innerHeight };
        request.region = cropBundle.region;
        request.viewport = viewport;
        request.geometryVersion = geometryVersion;
        request.regionChanged = false;
        request.regionElements = [];
        request.imageCaptured = false;
        request.hidingForCapture = true;
        request.includeImage = true;
        const labelsText = cropBundle.cards.map(c => c.questionLabel).join(", ");
        status("Tự giải " + cropBundle.cards.length + " câu (" + labelsText + ")…");
        restorePanel();
        focusConfig(false);
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (active !== request) return;
        if (!permitted() || !capturePositionMatches(request)) {
          cancelSolve(automatic ? "Đang chờ dừng cuộn để tự giải tiếp…" : "Trang vừa cuộn trước khi chụp. Hãy thử lại.");
          if (automatic) queuePlatformCheck(automatic.session, 240);
          return;
        }
        const batchPrompt = (
          "Ảnh đi kèm chứa các câu hỏi: " + labelsText + ". Đọc cả văn bản lẫn công thức toán/hình ảnh trong ảnh rồi giải TẤT CẢ các câu đó. " +
          "Trả về JSON với mảng answers, mỗi phần tử giữ đúng questionLabel (" + labelsText + "), questionNumber, answer rõ nhãn A/B/C/D và selectedOptions.\n\n" +
          cropBundle.cards.map(item => `[${item.questionLabel}]\n${item.text}`).join("\n\n")
        ).slice(0, 12000);
        response = await send({
          type: "SOLVE_QUESTION",
          requestId: request.id,
          question: batchPrompt,
          includeImage: true,
          region: cropBundle.region,
          viewport,
          ...(pagePlatform.quickStream && (automatic || settings?.fastMode === true) ? { quick: true } : {}),
          batchQuestions: cropBundle.cards
        });
      } else {
        const skippedCount = snapshot.questions.length - chosenCards.length;
        const combined = chosenCards.map(item => `[${item.questionLabel}]\n${item.text}`).join("\n\n").slice(0, 11700);
        status("Đang giải " + chosenCards.length + " câu hỏi trên trang" + (skippedCount ? " (bỏ qua " + skippedCount + " câu ảnh — dùng Alt+S)" : "") + "…");
        response = await send({
          type: "SOLVE_QUESTION",
          requestId: request.id,
          question: (BATCH_INSTRUCTION + combined).slice(0, 12000),
          includeImage: false,
          ...(pagePlatform.quickStream && (automatic || settings?.fastMode === true) ? { quick: true } : {}),
          batchQuestions: chosenCards
        });
      }
      if (active !== request) return;
      stopRequest(request);
      if (!permitted()) { clearResult(); return; }
      if (!response.ok || !response.result || typeof response.result.answer !== "string") {
        status(response.error || "Chưa nhận được kết quả quét trang.", true);
        return;
      }
      if (request.includeImage && !request.imageCaptured) {
        status(automatic ? "Đang chờ dừng cuộn để tự giải tiếp…" : "Chưa xác nhận ảnh tự chụp. Hãy thử lại.", !automatic);
        if (automatic) queuePlatformCheck(automatic.session, 240);
        return;
      }
      if (automatic && automatic.session === platformAuto) {
        for (const card of chosenCards) automatic.session.solvedSignatures.add(batchCardKey(card));
      }
      showResult(response, request);
    } catch {
      if (active === request) { stopRequest(request); status("Mất kết nối khi quét trang.", true); }
    }
  }

  function downloadOrCopy(filename, content, mimeType) {
    try {
      if (typeof Blob === "function" && typeof URL?.createObjectURL === "function") {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const link = make("a", null, { href: url, download: filename });
        link.style.setProperty("display", "none", "important");
        shadow.append(link);
        link.click?.();
        link.remove();
        setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 1000);
        return true;
      }
    } catch { /* Fallback to clipboard below. */ }
    if (typeof navigator?.clipboard?.writeText === "function") {
      navigator.clipboard.writeText(content).catch(() => {});
      return true;
    }
    return false;
  }

  async function loadHistoryList() {
    if (!ui?.historyList) return;
    const query = ui.historySearch?.value || "";
    try {
      const res = await send({ type: "GET_HISTORY", query, limit: 30 });
      clearNode(ui.historyList);
      const items = Array.isArray(res?.items) ? res.items : [];
      if (ui.historySummary) ui.historySummary.textContent = "Lịch sử phiên (" + (res?.total || items.length) + ")";
      if (!items.length) {
        ui.historyList.append(make("p", query ? "Không khớp mục nào." : "Chưa có câu nào trong phiên này.", { class: "history-empty" }));
        return;
      }
      for (const item of items) {
        const row = make("div", null, { class: "history-item" });
        const head = make("div", (item.questionLabel || (item.questionNumber ? "Câu " + item.questionNumber : "Lượt")) + " · " + item.answer.slice(0, 80), { class: "history-ans" });
        const sub = make("div", (item.question || "").slice(0, 100), { class: "history-q" });
        row.append(head, sub);
        ui.historyList.append(row);
      }
      requestAnimationFrame(() => positionPanel());
    } catch {
      clearNode(ui.historyList);
      ui.historyList.append(make("p", "Không tải được lịch sử.", { class: "history-empty" }));
    }
  }

  function updateAssistButtons() {
    if (!ui) return;
    const discreet = settings?.discreetMode === true;
    if (ui.discreetToggle) {
      ui.discreetToggle.setAttribute("aria-pressed", String(discreet));
      ui.discreetToggle.title = discreet ? "Tắt chế độ kín" : "Bật chế độ kín (ẩn bảng, chỉ hiện chấm nhỏ)";
    }
    if (discreet) {
      ui.panel.hidden = true;
      ui.bubble.hidden = true;
      ui.discreetDot.hidden = false;
    } else {
      ui.discreetDot.hidden = true;
      ui.panel.hidden = collapsed;
      ui.bubble.hidden = !collapsed;
    }
  }

  function updateOpacity(value) {
    const opacity = Number.isFinite(Number(value)) ? Math.max(20, Math.min(100, Math.round(Number(value)))) : 90;
    if (settings) settings.opacity = opacity;
    const effective = settings?.discreetMode === true ? Math.min(25, opacity) : opacity;
    if (host) host.style.setProperty("opacity", String(effective / 100), "important");
    if (ui?.opacity) { ui.opacity.value = String(opacity); ui.opacityValue.textContent = opacity + "%"; }
  }
  function setPosition(x, y) {
    const rect = host.getBoundingClientRect();
    const margin = Math.min(8, innerWidth / 2, innerHeight / 2);
    const position = { x: Math.round(Math.max(margin, Math.min(Number(x) || 0, Math.max(margin, innerWidth - rect.width - margin)))), y: Math.round(Math.max(margin, Math.min(Number(y) || 0, Math.max(margin, innerHeight - rect.height - margin)))) };
    host.style.setProperty("left", position.x + "px", "important");
    host.style.setProperty("top", position.y + "px", "important");
    host.style.setProperty("right", "auto", "important");
    host.style.setProperty("bottom", "auto", "important");
    return position;
  }
  function positionPanel() {
    if (!host || !ui) return;
    const discreet = settings?.discreetMode === true;
    if (discreet) {
      host.style.setProperty("width", "14px", "important");
      setPosition(innerWidth - 22, innerHeight - 22);
      return;
    }
    host.style.setProperty("width", collapsed ? "52px" : "min(240px, calc(100vw - 16px))", "important");
    const rect = host.getBoundingClientRect();
    if (collapsed) setPosition(innerWidth - 68, innerHeight - 68);
    else { const saved = settings?.panelPosition; setPosition(saved?.x ?? innerWidth - rect.width - 16, saved?.y ?? innerHeight - rect.height - 16); }
  }
  function collapsePanel(value) {
    const wasCollapsed = collapsed;
    collapsed = !!value;
    updateAssistButtons();
    positionPanel();
    focusConfig(false);
    if (wasCollapsed && !collapsed && settings?.discreetMode !== true) verifyResultContext();
  }
  function hidePanel() {
    stopPlatformAuto();
    cancelCrop(false);
    clearAutoClick();
    clearHighlights(true);
    visible = false;
    restorePanel();
    focusConfig(false);
  }
  function buildPanel() {
    host = document.createElement("div");
    const styles = { all: "initial", position: "fixed", "z-index": "2147483647", display: "none", visibility: "visible", "color-scheme": "light", "text-align": "left", "max-height": "calc(100dvh - 16px)" };
    for (const [key, value] of Object.entries(styles)) host.style.setProperty(key, value, "important");
    shadow = host.attachShadow({ mode: "closed" });
    const style = make("style", [
      "*{box-sizing:border-box}[hidden]{display:none!important}",
      ':host{font:12px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif}',
      '.panel{font:12px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:#23312e;background:#faf9f4;border:1px solid #d8dfd8;border-radius:10px;box-shadow:0 5px 20px #132d3426;max-height:min(320px,calc(100dvh - 16px));overflow:auto;overscroll-behavior:contain}',
      ".head{display:flex;align-items:center;gap:4px;padding:6px 9px;background:#203c35;color:#fff;border-radius:9px 9px 0 0;cursor:grab;touch-action:none;user-select:none}.brand{flex:1;font-size:12px;font-weight:700}",
      ".body{padding:9px}button{font:inherit;cursor:pointer;border:1px solid #cbd8d0;border-radius:6px;padding:5px 8px;color:#273e35;background:#fff;min-height:28px}button:hover{background:#edf3ed}button:disabled{opacity:.6;cursor:wait}",
      "button:focus-visible,summary:focus-visible{outline:2px solid #55ba99;outline-offset:2px}.head button{color:white;background:transparent;border-color:#56776c;min-width:22px;min-height:22px;padding:0 5px;line-height:20px}.head button:hover{background:#315247}",
      ".result{margin-bottom:7px}.answer{font-size:20px;font-weight:780;line-height:1.25;color:#116d54;margin:0 0 4px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto;overscroll-behavior:contain}",
      ".label-row{display:flex;align-items:center;gap:5px;margin-bottom:5px}.label-row .answer{flex:1;min-width:0;margin:0}.question-label{font-weight:750;color:#116d54;padding:2px 5px;white-space:nowrap}.counter-reset{margin-left:auto;font-size:10px;padding:2px 5px;white-space:nowrap}.number-editor{display:flex;gap:4px;margin-bottom:6px}.number-editor input{min-width:0;width:70px;border:1px solid #9cb8aa;border-radius:5px;padding:4px;font:inherit}.opacity-row{display:flex;gap:5px;align-items:center;font-size:10px;margin-top:7px;color:#53695d}.opacity-row input{min-width:40px;flex:1;width:100px;accent-color:#087d63}",
      '.answer[data-multiple="true"]{font-size:14px;line-height:1.5}.model{font-size:10px;color:#647269;margin:3px 0;overflow-wrap:anywhere}',
      "summary{cursor:pointer;font-weight:600;font-size:11px;color:#466254;padding:3px 0}.explanation{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;margin:5px 0;max-height:112px;overflow:auto;overscroll-behavior:contain}.confidence{font-size:10px;color:#647269;margin:5px 0;overflow-wrap:anywhere}",
      '.buttons{display:flex;flex-wrap:wrap;align-items:center;gap:5px}.primary{background:#087d63;color:#fff;border-color:#087d63;font-weight:650;flex:1}.primary:hover{background:#07634f}.buttons [aria-pressed="true"]{background:#e2f3eb;border-color:#087d63;color:#075a47}.status{font-size:11px;color:#53695d;overflow-wrap:anywhere;margin:7px 0 0;max-height:80px;overflow:auto;overscroll-behavior:contain}.error{color:#a4392d}',
      ".bubble{width:52px;height:52px;min-height:52px;padding:0;border-radius:50%;border:1px solid #92b4a4;background:#203c35;color:#fff;box-shadow:0 5px 20px #17332c30;font:750 15px system-ui,sans-serif}.bubble:hover{background:#315247}",
      '.discreet-dot{width:10px;height:10px;min-height:10px;padding:0;border-radius:50%;border:1px solid rgba(255,255,255,0.3);background:#203c35;cursor:pointer}.discreet-dot[data-state="ready"]{background:#0d9488}.discreet-dot[data-state="busy"]{background:#c68a1a}.discreet-dot[data-state="error"]{background:#a4392d}',
      ".history-details{margin-top:6px;border-top:1px solid #e2e8e2;padding-top:4px}.history-bar{display:flex;gap:4px;margin:4px 0}.history-bar input{min-width:0;flex:1;border:1px solid #cbd8d0;border-radius:5px;padding:3px 6px;font:inherit;font-size:11px}.history-tools{display:flex;gap:4px;margin-bottom:5px}.history-tools button{font-size:10px;padding:2px 6px;min-height:22px}.history-list{max-height:96px;overflow:auto;display:flex;flex-direction:column;gap:4px}.history-item{padding:4px 6px;background:#fff;border:1px solid #e1e8e1;border-radius:5px}.history-ans{font-weight:700;font-size:11px;color:#116d54;overflow-wrap:anywhere}.history-q{font-size:10px;color:#647269;overflow-wrap:anywhere}.history-empty{margin:2px 0;font-size:10px;color:#647269}",
      "@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}"
    ].join("\n"));
    const panel = make("section", null, { id: "ql-panel", class: "panel", role: "region", "aria-labelledby": "ql-title", "aria-busy": "false" });
    const header = make("header", null, { class: "head", title: "Quiz Lens 3.4.0 · Kéo để di chuyển bảng" });
    const brand = make("strong", "Quiz Lens", { id: "ql-title", class: "brand" });
    const discreetToggle = make("button", "○", { id: "ql-discreet-toggle", type: "button", "aria-pressed": "false", "aria-label": "Bật/tắt chế độ kín", title: "Bật chế độ kín (ẩn bảng, chỉ hiện chấm nhỏ)" });
    const minimize = make("button", "−", { id: "ql-minimize", type: "button", "aria-label": "Thu gọn thành nút tròn", title: "Thu gọn" });
    const close = make("button", "×", { id: "ql-close", type: "button", "aria-label": "Ẩn bảng, giữ kết quả (Alt+H)", title: "Ẩn bảng · Alt+H" });
    header.append(brand, discreetToggle, minimize, close);
    const body = make("div", null, { class: "body" });
    const labelRow = make("div", null, { class: "label-row", hidden: "" });
    const questionLabelButton = make("button", "Lượt #1", { id: "ql-question-label", type: "button", class: "question-label", title: "Bấm để sửa số câu" });
    const counterReset = make("button", "Về #1", { id: "ql-counter-reset", type: "button", class: "counter-reset", title: "Đặt lượt giải tiếp theo về #1", "aria-label": "Đặt lượt giải tiếp theo về #1" });
    const numberEditor = make("div", null, { class: "number-editor", id: "ql-number-editor", hidden: "" });
    const numberInput = make("input", null, { id: "ql-number-input", type: "text", inputmode: "numeric", maxlength: "5", "aria-label": "Số câu muốn sửa" });
    const numberSave = make("button", "Lưu", { id: "ql-number-save", type: "button" });
    const numberCancel = make("button", "Hủy", { id: "ql-number-cancel", type: "button" });
    numberEditor.append(numberInput, numberSave, numberCancel);
    const result = make("section", null, { id: "ql-result", class: "result", hidden: "", "aria-label": "Đáp án gợi ý", "aria-live": "polite" });
    const answer = make("p", "", { id: "ql-answer", class: "answer", hidden: "" });
    labelRow.append(questionLabelButton, answer, counterReset);
    const model = make("p", "", { id: "ql-model", class: "model", hidden: "" });
    const explanationDetails = make("details", null, { id: "ql-explanation-details" });
    const explanation = make("p", "", { id: "ql-explanation", class: "explanation" });
    const confidence = make("p", "", { class: "confidence" });
    explanationDetails.append(make("summary", "Giải thích"), explanation, confidence);
    result.append(model, explanationDetails);
    const buttons = make("div", null, { class: "buttons" });
    const capture = make("button", "Chụp vùng", { id: "ql-capture", class: "primary", type: "button", title: "Alt+S · gửi ảnh bằng AI đã chọn" });
    const cancel = make("button", "Hủy", { id: "ql-cancel", type: "button", hidden: "" });
    buttons.append(capture, cancel);
    const waygroundToggle = waygroundPage ? make("button", "Tự giải Wayground", {
      id: "ql-wayground-auto", type: "button", "aria-pressed": "false",
      title: "Tự gửi câu trắc nghiệm đang hiển thị đến nguồn AI đã chọn"
    }) : null;
    if (waygroundToggle) {
      buttons.append(waygroundToggle);
      waygroundToggle.addEventListener("click", togglePlatformAuto);
    }
    const platformToggle = !waygroundPage && pagePlatform.autoWatch ? make("button", "Tự giải " + pagePlatform.label, {
      id: "ql-platform-auto", type: "button", "aria-pressed": "false",
      title: "Tự theo dõi và giải câu hỏi trên " + pagePlatform.label
    }) : null;
    if (platformToggle) {
      buttons.append(platformToggle);
      platformToggle.addEventListener("click", togglePlatformAuto);
    }
    const batchScan = pagePlatform.batchCapable && pagePlatform.id !== "generic" ? make("button", "Quét trang", {
      id: "ql-batch-scan", type: "button",
      title: "Quét và giải nhiều câu đang hiển thị trên trang (tối đa 10 câu)"
    }) : null;
    if (batchScan) {
      buttons.append(batchScan);
      batchScan.addEventListener("click", () => { void solveBatch(); });
    }
    const statusElement = make("p", "", { id: "ql-status", class: "status", role: "status", "aria-live": "polite", "aria-atomic": "true", hidden: "" });
    const opacityRow = make("label", null, { class: "opacity-row" });
    const opacity = make("input", null, { id: "ql-opacity", type: "range", min: "20", max: "100", step: "1", "aria-label": "Độ mờ bảng nổi" });
    const opacityValue = make("output", "90%", { id: "ql-opacity-value" });
    opacityRow.append(make("span", "Độ mờ"), opacity, opacityValue);

    const historyDetails = make("details", null, { id: "ql-history-details", class: "history-details" });
    const historySummary = make("summary", "Lịch sử phiên", { id: "ql-history-summary" });
    const historyBar = make("div", null, { class: "history-bar" });
    const historySearch = make("input", null, { id: "ql-history-search", type: "search", placeholder: "Tìm câu hỏi, đáp án…", "aria-label": "Tìm trong lịch sử đáp án" });
    historyBar.append(historySearch);
    const historyTools = make("div", null, { class: "history-tools" });
    const historyMd = make("button", "Xuất MD", { id: "ql-history-md", type: "button" });
    const historyJson = make("button", "Xuất JSON", { id: "ql-history-json", type: "button" });
    const historyClear = make("button", "Xóa", { id: "ql-history-clear", type: "button" });
    historyTools.append(historyMd, historyJson, historyClear);
    const historyList = make("div", null, { id: "ql-history-list", class: "history-list" });
    historyDetails.append(historySummary, historyBar, historyTools, historyList);

    body.append(labelRow, numberEditor, result, buttons, statusElement, opacityRow, historyDetails);
    panel.append(header, body);
    const bubble = make("button", "QL", { id: "ql-bubble", class: "bubble", type: "button", hidden: "", "aria-label": "Mở bảng Quiz Lens, giữ kết quả", title: "Mở Quiz Lens" });
    const discreetDot = make("button", "", { id: "ql-discreet-dot", class: "discreet-dot", type: "button", hidden: "", "data-state": "idle", "aria-label": "Quiz Lens chế độ kín, bấm để mở bảng", title: "Quiz Lens (Chế độ kín · bấm để mở)" });
    shadow.append(style, panel, bubble, discreetDot);
    ui = {
      panel, header, result, answer, model, explanation, explanationDetails, confidence, capture, cancel,
      waygroundToggle, platformToggle, batchScan, discreetToggle, discreetDot,
      status: statusElement, bubble, labelRow, questionLabel: questionLabelButton, counterReset,
      numberEditor, numberInput, opacity, opacityValue,
      historyDetails, historySummary, historySearch, historyList, historyMd, historyJson, historyClear
    };
    shadow.addEventListener("mousedown", (event) => {
      if (event.target === opacity || event.target.closest("button,.head,summary")) event.preventDefault();
    });
    shadow.addEventListener("pointerdown", () => focusConfig(true));
    shadow.addEventListener("pointerup", endInteraction);
    shadow.addEventListener("pointercancel", endInteraction);
    shadow.addEventListener("focusin", () => focusConfig(true));
    shadow.addEventListener("focusout", endInteraction);
    shadow.addEventListener("keydown", () => focusConfig(true));
    shadow.addEventListener("keyup", endInteraction);
    for (const type of ["mousedown", "mouseup", "click", "dblclick", "pointerdown", "pointerup"]) shadow.addEventListener(type, (event) => event.stopPropagation());
    close.addEventListener("click", hidePanel);
    minimize.addEventListener("click", () => collapsePanel(true));
    bubble.addEventListener("click", () => collapsePanel(false));
    discreetToggle.addEventListener("click", toggleDiscreetMode);
    discreetDot.addEventListener("click", () => {
      if (settings) settings.discreetMode = false;
      updateOpacity(settings?.opacity);
      updateAssistButtons();
      positionPanel();
      if (activeHighlights.length) renderHighlights(activeHighlights);
      send({ type: "SET_DISCREET_MODE", discreetMode: false }).catch(() => {});
    });
    cancel.addEventListener("click", () => cancelSolve());
    capture.addEventListener("click", () => startCrop());
    questionLabelButton.addEventListener("click", () => {
      if (active || !displayContext) return;
      previousEditorFocus = document.activeElement;
      numberInput.value = number(displayContext.manualNumber ?? displayContext.questionNumber) || "";
      numberEditor.hidden = false;
      numberInput.focus({ preventScroll: true }); numberInput.select(); positionPanel();
    });
    numberSave.addEventListener("click", () => finishNumberEdit(true));
    numberCancel.addEventListener("click", () => finishNumberEdit(false));
    numberInput.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finishNumberEdit(event.key === "Enter"); }
    });
    counterReset.addEventListener("click", () => { if (!active) { nextTurn = 1; status("Đã đặt lượt giải tiếp theo về #1."); } });
    const saveOpacity = () => send({ type: "SET_OPACITY", opacity: Number(opacity.value) }).catch(() => status("Chưa lưu được độ mờ.", true));
    opacity.addEventListener("input", () => updateOpacity(opacity.value));
    opacity.addEventListener("change", saveOpacity);
    opacity.addEventListener("pointerdown", event => {
      event.preventDefault();
      const setFromPointer = next => {
        const rect = opacity.getBoundingClientRect();
        updateOpacity(20 + 80 * Math.max(0, Math.min(1, (next.clientX - rect.left) / Math.max(1, rect.width))));
      };
      opacity.setPointerCapture?.(event.pointerId); setFromPointer(event);
      const move = next => { if (next.pointerId === event.pointerId) setFromPointer(next); };
      const end = next => {
        if (next.pointerId !== event.pointerId) return;
        opacity.removeEventListener("pointermove", move);
        opacity.removeEventListener("pointerup", end);
        opacity.removeEventListener("pointercancel", end);
        saveOpacity();
      };
      opacity.addEventListener("pointermove", move); opacity.addEventListener("pointerup", end); opacity.addEventListener("pointercancel", end);
    });
    explanationDetails.addEventListener("toggle", () => requestAnimationFrame(() => positionPanel()));
    historyDetails.addEventListener("toggle", () => {
      if (historyDetails.open) void loadHistoryList();
      requestAnimationFrame(() => positionPanel());
    });
    historySearch.addEventListener("input", () => { void loadHistoryList(); });
    historySearch.addEventListener("keydown", (event) => { event.stopPropagation(); });
    historyMd.addEventListener("click", async () => {
      const res = await send({ type: "EXPORT_HISTORY", format: "markdown", query: historySearch.value || "" });
      if (res?.ok && res.content) {
        downloadOrCopy(res.filename, res.content, res.mimeType);
        status("Đã xuất lịch sử Markdown.");
      }
    });
    historyJson.addEventListener("click", async () => {
      const res = await send({ type: "EXPORT_HISTORY", format: "json", query: historySearch.value || "" });
      if (res?.ok && res.content) {
        downloadOrCopy(res.filename, res.content, res.mimeType);
        status("Đã xuất lịch sử JSON.");
      }
    });
    historyClear.addEventListener("click", async () => {
      await send({ type: "CLEAR_HISTORY" });
      await loadHistoryList();
      status("Đã xóa lịch sử phiên.");
    });
    header.addEventListener("pointerdown", startDrag);
    updateOpacity(settings?.opacity);
    updateAssistButtons();
    positionPanel();
  }
  function toggleDiscreetMode() {
    if (!permitted()) return;
    if (!visible) openPanel();
    const nextMode = settings?.discreetMode !== true;
    if (settings) settings.discreetMode = nextMode;
    updateOpacity(settings?.opacity);
    updateAssistButtons();
    positionPanel();
    if (activeHighlights.length) renderHighlights(activeHighlights);
    send({ type: "SET_DISCREET_MODE", discreetMode: nextMode }).catch(() => {});
  }
  function toggleAutoClickSetting() {
    if (!permitted() || !settings) return;
    const nextValue = settings.autoClick !== true;
    settings.autoClick = nextValue;
    if (!nextValue) clearAutoClick();
    if (ui) status(nextValue ? "Đã bật tự bấm đáp án." : "Đã tắt tự bấm đáp án.");
    send({ type: "SET_AUTO_CLICK", autoClick: nextValue }).catch(() => {});
  }
  function toggleHighlightSetting() {
    if (!permitted() || !settings) return;
    const nextValue = settings.highlightAnswers === false;
    settings.highlightAnswers = nextValue;
    if (!nextValue) clearHighlights(true);
    else if (activeHighlights.length && visible) renderHighlights(activeHighlights);
    if (ui) status(nextValue ? "Đã bật highlight đáp án." : "Đã tắt highlight đáp án.");
    send({ type: "SET_HIGHLIGHT_ANSWERS", highlightAnswers: nextValue }).catch(() => {});
  }
  function runPageShortcut(action) {
    if (!permitted()) return;
    if (ui && !ui.numberEditor.hidden) finishNumberEdit(false);
    if (action === "discreet") {
      toggleDiscreetMode();
    } else if (action === "auto") {
      if (!pagePlatform.autoWatch) {
        if (!visible) openPanel();
        status("Trang này chưa hỗ trợ Tự giải liên tục. Dùng Alt+X hoặc Alt+A.", true);
        return;
      }
      if (!visible) openPanel();
      togglePlatformAuto();
    } else if (action === "batch") {
      void solveBatch();
    } else if (action === "autoclick") {
      toggleAutoClickSetting();
    } else if (action === "highlight") {
      toggleHighlightSetting();
    }
  }
  function isEditableTarget(target) {
    const el = target?.nodeType === 1 ? target : target?.parentElement;
    if (!el) return false;
    const name = (el.localName || "").toLowerCase();
    return name === "input" || name === "textarea" || name === "select" || el.isContentEditable === true || el.getAttribute?.("role") === "textbox";
  }
  function openPanel() {
    if (!permitted()) return false;
    if (!ui) buildPanel();
    const mount = document.fullscreenElement || document.documentElement;
    if (host.parentElement !== mount) mount.appendChild(host);
    visible = true;
    warmSessionOnce();
    updateAssistButtons();
    restorePanel();
    positionPanel();
    return true;
  }
  function startDrag(event) {
    if (event.button !== 0 || event.target.closest("button") || !permitted()) return;
    event.preventDefault();
    const rect = host.getBoundingClientRect();
    const current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
    drag = current;
    ui.header.setPointerCapture?.(event.pointerId);
    const move = (next) => { if (next.pointerId !== drag?.id) return; next.preventDefault(); focusConfig(true); setPosition(drag.left + next.clientX - drag.x, drag.top + next.clientY - drag.y); };
    const cleanup = () => {
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", end, true);
      document.removeEventListener("pointercancel", end, true);
      drag = null;
      endInteraction();
    };
    const end = (next) => {
      if (next.pointerId !== drag?.id) return;
      const bounds = host.getBoundingClientRect();
      const position = setPosition(bounds.left, bounds.top);
      cleanup();
      if (!permitted()) return;
      settings.panelPosition = position;
      send({ type: "SET_PANEL_POSITION", position }).then((response) => { if (!response.ok) status(response.error || "Chưa lưu được vị trí bảng.", true); }).catch(() => status("Chưa lưu được vị trí bảng.", true));
    };
    current.cleanup = cleanup;
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", end, true);
    document.addEventListener("pointercancel", end, true);
  }
  function cancelCrop(restore = true) {
    if (!crop) return;
    const previous = crop;
    crop = null;
    previous.host.remove();
    if (restore) visible = previous.wasVisible;
    restorePanel();
    focusConfig(false);
  }
  function startCrop() {
    if (!permitted() || crop || active) return;
    warmSessionOnce();
    clearHighlights(true);
    if (!ui) buildPanel();
    const overlay = document.createElement("div");
    for (const [key, value] of Object.entries({ all: "initial", position: "fixed", inset: "0", "z-index": "2147483647", display: "block", cursor: "crosshair", "touch-action": "none" })) overlay.style.setProperty(key, value, "important");
    const root = overlay.attachShadow({ mode: "closed" });
    const surface = make("div", null, { class: "surface" });
    const box = make("div", null, { class: "box", hidden: "" });
    const note = make("div", "Kéo chọn vùng câu hỏi · Esc để hủy", { class: "note", role: "status" });
    root.append(make("style", ":host{position:fixed;inset:0}.surface{position:absolute;inset:0;cursor:crosshair;background:#18382e18;touch-action:none}.box{position:absolute;border:2px solid #0b8063;background:#f9fff51a;box-shadow:0 0 0 99999px #17392d30;pointer-events:none}.note{position:absolute;left:50%;top:18px;transform:translateX(-50%);padding:9px 15px;border-radius:10px;background:#203c35;color:white;font:13px system-ui,sans-serif;pointer-events:none;max-width:calc(100vw - 24px);box-sizing:border-box}[hidden]{display:none!important}"), surface, box, note);
    crop = { host: overlay, shadow: root, wasVisible: visible, geometryVersion, start: null };
    restorePanel();
    focusConfig(false);
    (document.fullscreenElement || document.documentElement).appendChild(overlay);
    root.addEventListener("mousedown", (event) => event.preventDefault());
    root.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !crop || crop.start) return;
      event.preventDefault();
      crop.start = { x: Math.max(0, Math.min(innerWidth, event.clientX)), y: Math.max(0, Math.min(innerHeight, event.clientY)), pointerId: event.pointerId };
      surface.setPointerCapture?.(event.pointerId);
      box.hidden = false;
      Object.assign(box.style, { left: crop.start.x + "px", top: crop.start.y + "px", width: "0px", height: "0px" });
    });
    const regionFor = (event) => {
      const x = Math.max(0, Math.min(innerWidth, event.clientX));
      const y = Math.max(0, Math.min(innerHeight, event.clientY));
      return { x: Math.min(crop.start.x, x), y: Math.min(crop.start.y, y), width: Math.abs(x - crop.start.x), height: Math.abs(y - crop.start.y) };
    };
    root.addEventListener("pointermove", (event) => {
      if (!crop?.start || event.pointerId !== crop.start.pointerId) return;
      event.preventDefault();
      const region = regionFor(event);
      Object.assign(box.style, { left: region.x + "px", top: region.y + "px", width: region.width + "px", height: region.height + "px" });
    });
    root.addEventListener("pointerup", (event) => {
      if (!crop?.start || event.pointerId !== crop.start.pointerId) return;
      event.preventDefault();
      const region = regionFor(event);
      const version = crop.geometryVersion;
      cancelCrop();
      openPanel();
      collapsePanel(false);
      if (version !== geometryVersion) { status("Trang đã cuộn hoặc đổi kích thước. Chọn lại vùng ảnh.", true); return; }
      if (region.width < 4 || region.height < 4) { status("Vùng ảnh quá nhỏ. Dùng Alt+S để chọn lại.", true); return; }
      solveCapture(region, version);
    });
    root.addEventListener("pointercancel", () => cancelCrop());
    for (const type of ["mousedown", "mouseup", "click", "pointerdown", "pointermove", "pointerup", "wheel"]) root.addEventListener(type, (event) => { if (type === "wheel") event.preventDefault(); event.stopPropagation(); }, { passive: false });
  }
  async function command(action, timestamp = Date.now()) {
    await settingsReady;
    if (!permitted()) return { ok: false, error: "Quiz Lens đang tắt hoặc trang này chưa được cho phép." };
    const now = Date.now();
    const stamp = Number.isFinite(timestamp) ? timestamp : now;
    const previous = recentCommands.get(action);
    if (action !== "open" && previous && (Math.abs(stamp - previous.stamp) < 450 || now - previous.received < 450)) return { ok: true, duplicate: true };
    recentCommands.set(action, { stamp, received: now });
    if (ui && !ui.numberEditor.hidden) finishNumberEdit(false);
    if (action === "toggle") { if (crop) cancelCrop(); else if (visible) hidePanel(); else if (openPanel()) { collapsePanel(false); verifyResultContext(); } }
    else if (action === "capture") startCrop();
    else if (action === "ask") solveText("auto").catch(() => status("Chưa đọc được câu hỏi.", true));
    else if (action === "selection") solveText("selection").catch(() => status("Chưa đọc được phần bôi đen.", true));
    else if (action === "open") { if (openPanel()) { collapsePanel(false); verifyResultContext(); } }
    return { ok: true };
  }
  document.addEventListener("pointerdown", (event) => { if (!panelNode(event.target)) focusConfig(false); }, true);
  if (pagePlatform.autoWatch) {
    window.addEventListener("pagehide", stopPlatformAuto);
    document.addEventListener("visibilitychange", () => {
      if (platformAuto && !document.hidden) queuePlatformCheck(platformAuto);
    });
  }
  document.addEventListener("pointermove", event => { if (!panelNode(event.target) && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) lastPoint = { x: Math.max(0, event.clientX), y: Math.max(0, event.clientY) }; }, { passive: true });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && crop) { event.preventDefault(); event.stopImmediatePropagation(); cancelCrop(); return; }
    const lowerKey = String(event.key || "").toLowerCase();
    if (!permitted() || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const pageAction = pageShortcuts[lowerKey];
    if (pageAction) {
      if (pageAction !== "discreet" && isEditableTarget(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      runPageShortcut(pageAction);
      return;
    }
    const action = shortcuts[lowerKey];
    if (!action) return;
    const assigned = nativeShortcuts?.[shortcutCommands[action]];
    if (nativeShortcuts === null || typeof assigned === "string" && assigned.replace(/\s+/gu, "").toLowerCase() === "alt+" + lowerKey) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (event.repeat) return;
    if (action === "toggle") command(action, Date.now()).catch(() => {});
    else {
      openPanel(); collapsePanel(false);
      status("Phím này chưa được Chrome đăng ký cho Quiz Lens. Bấm biểu tượng Quiz Lens trên thanh Chrome → Chụp vùng, hoặc gán phím tại chrome://extensions/shortcuts.", true);
    }
  }, true);
  document.addEventListener("scroll", (event) => {
    if (panelNode(event.target)) return;
    geometryVersion += 1;
    lastScrollAt = Date.now();
    if (crop) cancelCrop();
    const target = event.target;
    const isDocScroll = !target || target === document || target === document.documentElement || target === document.body;
    if (isDocScroll) {
      repositionHighlights();
    } else if (highlightOverlay && typeof target.getBoundingClientRect === "function") {
      const r = target.getBoundingClientRect();
      if (r.width >= innerWidth * 0.5 && r.height >= innerHeight * 0.5) clearHighlights();
    }
    if (platformAuto && pagePlatform.batchCapable) queuePlatformCheck(platformAuto, 220);
  }, { capture: true, passive: true });
  window.addEventListener("resize", () => { geometryVersion += 1; if (crop) cancelCrop(); positionPanel(); clearHighlights(true); }, { passive: true });
  document.addEventListener("fullscreenchange", () => { geometryVersion += 1; if (crop) cancelCrop(); if (visible) openPanel(); });
  window.addEventListener("blur", () => focusConfig(false));
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== "object") return false;
    if (message.type === "QUIZ_LENS_FOCUS_STATE") {
      if (typeof message.enabled === "boolean" && typeof message.interacting === "boolean") {
        const enabled = focusGuardEnabled(settings) && permitted();
        dispatchFocusConfig(enabled, enabled && message.interacting);
        sendResponse({ ok: true });
      }
      return false;
    }
    if (message.type === "QUIZ_LENS_SETTINGS") {
      if (Object.hasOwn(message, "shortcuts")) nativeShortcuts = message.shortcuts;
      applySettings(message.settings); sendResponse({ ok: true }); return false;
    }
    if (message.type === "QUIZ_LENS_CAPTURE_DONE") {
      const request = active;
      if (!request || message.requestId !== request.id) { sendResponse({ ok: false, error: "Yêu cầu chụp đã hủy hoặc thay thế." }); return false; }
      request.hidingForCapture = false;
      restorePanel();
      if (!permitted() || !request.imageCaptured && !capturePositionMatches(request)) { cancelSolve("Vùng câu hỏi đã đổi khi chụp. Hãy chọn lại."); sendResponse({ ok: false, error: "Vùng câu hỏi đã đổi khi chụp." }); }
      else {
        request.imageCaptured = true;
        request.observer?.disconnect();
        status("Đang giải " + questionLabel(request) + " từ ảnh đã chụp…");
        sendResponse({ ok: true });
      }
      return false;
    }
    if (message.type === "QUIZ_LENS_PROGRESS") {
      if (!active || message.requestId !== active.id || !ui) return false;
      if (message.stage === "answer-preview") {
        showPlatformPreview(active, message.answer).catch(() => {});
        return false;
      }
      if (active.previewShown && message.stage === "receiving") return false;
      if (message.stage === "uploading") status("Đang gửi ảnh đã chụp đến Gemini…");
      else if (message.stage === "generating") status("Gemini đang tạo câu trả lời…");
      else if (message.stage === "receiving") {
        const size = Number.isSafeInteger(message.bytesReceived) ? Math.max(0, Math.min(2000000, message.bytesReceived)) : 0;
        status("Gemini đang nhận phản hồi" + (size ? " · " + (size < 1024 ? size + " B" : (size / 1024).toFixed(0) + " KB") : "") + "…");
      } else if (message.stage === "retry-format") status("Đang thử lại một lần để sửa định dạng phản hồi…");
      else if (message.stage === "preparing") status("Đang chuẩn bị phiên Gemini…");
      return false;
    }
    const action = commandTypes[message.type];
    if (!action) return false;
    command(action, message.timestamp).then(sendResponse).catch(() => sendResponse({ ok: false, error: "Chưa mở được bảng. Tải lại trang rồi thử lại." }));
    return true;
  });
})();

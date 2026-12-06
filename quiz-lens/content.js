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
    let iframeSettingsRevision=0;
    chrome.runtime.onMessage.addListener((message) => {
      if(message?.type==="QUIZ_LENS_SETTINGS") {
        iframeSettingsRevision++;
        iframeFocusEnabled=focusGuardEnabled(message.settings);
        dispatchFocusConfig(iframeFocusEnabled,false);
        return false;
      }
      if (message?.type !== "QUIZ_LENS_FOCUS_STATE" || typeof message.enabled !== "boolean" || typeof message.interacting !== "boolean") return false;
      dispatchFocusConfig(iframeFocusEnabled, iframeFocusEnabled && message.interacting);
      return false;
    });
    const initialRevision=iframeSettingsRevision;
    chrome.runtime.sendMessage({ type: "GET_PUBLIC_SETTINGS" }).then((response) => {
      if(iframeSettingsRevision!==initialRevision) return;
      iframeFocusEnabled = focusGuardEnabled(response?.settings);
      dispatchFocusConfig(iframeFocusEnabled, false);
    }).catch(() => { if(iframeSettingsRevision===initialRevision){iframeFocusEnabled = false; dispatchFocusConfig(false, false);} });
    return;
  }
  const IMAGE_QUESTION = "Đọc và giải tất cả các câu hỏi trong vùng ảnh đã chọn, tối đa 10 câu. Giữ nhãn hoặc số thứ tự từng câu; nếu có lựa chọn, nêu đáp án đúng cho từng câu.";
  const shortcuts = { h: "toggle", a:"ask", s: "capture", q:"selection" };
  const commandTypes = { QUIZ_LENS_TOGGLE: "toggle", QUIZ_LENS_CAPTURE: "capture", QUIZ_LENS_OPEN: "open", QUIZ_LENS_ASK:"ask", QUIZ_LENS_SELECTION:"selection" };
  let settings = null, settingsRevision = 0, host = null, shadow = null, ui = null;
  let nativeShortcuts=null;
  const shortcutCommands={toggle:'toggle-panel',ask:'ask-question',capture:'capture-question',selection:'solve-selection'};
  let visible = false, collapsed = false;
  let active = null, crop = null, drag = null, guardTimer = null;
  let interacting = false, geometryVersion = 0, lastFocusState = null;
  let nextTurn=1, displayContext=null, lastPoint=null, previousEditorFocus=null;
  const recentCommands = new Map();

  function panelNode(node) {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    return !!element && !!(element === host || element === crop?.host || element.getRootNode?.() === shadow || element.getRootNode?.() === crop?.shadow);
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
  function applySettings(next) {
    settingsRevision += 1;
    settings = next && typeof next === "object" ? next : null;
    if (!permitted()) {
      cancelCrop(false);
      cancelSolve("Quiz Lens đã tắt trên trang này.");
      drag?.cleanup();
      visible = false;
      restorePanel();
      focusConfig(false);
      return;
    }
    if (ui) { updateOpacity(settings.opacity); if (!drag) positionPanel(); }
    focusConfig(interacting);
  }
  const settingsReady = (async () => {
    const revision = settingsRevision;
    try {
      const response = await send({ type: "GET_PUBLIC_SETTINGS" });
      if (revision === settingsRevision) {
        nativeShortcuts=response.shortcuts&&typeof response.shortcuts==='object'?response.shortcuts:null;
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
  }
  function restorePanel() {
    if (!host) return;
    host.style.setProperty("display", visible && permitted() ? "block" : "none", "important");
    host.style.setProperty("visibility", crop || active?.hidingForCapture ? "hidden" : "visible", "important");
  }
  function busy(value) {
    ui.capture.disabled = value;
    ui.questionLabel.disabled=value;
    ui.counterReset.disabled=value;
    ui.cancel.hidden = !value;
    ui.panel.setAttribute("aria-busy", String(value));
    ui.bubble.textContent = value ? "···" : "QL";
  }
  function number(value) {
    if(typeof value!=="string"&&typeof value!=="number") return null;
    const text=String(value).trim();
    return /^\d{1,5}$/u.test(text)&&Number(text)>0?String(Number(text)):null;
  }
  function questionLabel(context=displayContext) {
    const value=number(context?.manualNumber??context?.questionNumber);
    return value?"Câu "+value:"Lượt #"+(context?.turn??nextTurn);
  }
  function showQuestionLabel(context) {
    displayContext=context;
    ui.questionLabel.textContent=questionLabel(context);
    ui.labelRow.hidden=false;
    ui.numberEditor.hidden=true;
  }
  function finishNumberEdit(save) {
    if(save) {
      const value=number(ui.numberInput.value);
      if(!value) {status("Nhập số câu từ 1 đến 99999.",true);return;}
      displayContext.manualNumber=value;
      ui.questionLabel.textContent=questionLabel();
    }
    ui.numberEditor.hidden=true;
    const previous=previousEditorFocus;
    previousEditorFocus=null;
    if(previous?.isConnected&&typeof previous.focus==="function") previous.focus({preventScroll:true});
    positionPanel();
  }
  function clearResult() {
    ui.result.hidden = true;
    ui.answer.textContent = "";
    ui.answer.hidden=true;
    ui.explanation.textContent = "";
    ui.explanationDetails.open = false;
    ui.model.textContent = "";
    ui.model.hidden = true;
  }
  function pageUrl() { return typeof location.href === "string" ? location.href : ""; }
  async function verifyResultContext() {
    const previous=displayContext;
    if(!previous||!ui||ui.result.hidden||active) return;
    const currentUrl=pageUrl();
    let snapshot=null;
    const urlChanged=!!previous.pageUrl&&!!currentUrl&&previous.pageUrl!==currentUrl;
    if(!urlChanged&&previous.questionSignature) {
      try { snapshot=await send({type:"READ_QUESTION",mode:previous.questionMode||"auto",...(previous.questionPoint?{point:previous.questionPoint}:{})}); } catch { return; }
      if(active||displayContext!==previous||!visible) return;
      const signature=snapshot?.ok?snapshot.question?.signature:null;
      if(typeof signature!=="string"||!signature||signature===previous.questionSignature) return;
    } else if(!urlChanged) return;
    clearResult();
    const next={...previous,pageUrl:currentUrl,questionSignature:snapshot?.question?.signature||null,
      questionNumber:number(snapshot?.question?.questionNumber),turn:nextTurn++};
    showQuestionLabel(next);
    status("Nội dung câu hỏi đã thay đổi. Đáp án cũ đã xóa; hãy quét câu hiện tại.");
  }
  function showResult(response,request=displayContext) {
    const result = response.result;
    if(request) {
      request.questionNumber=number(response.questionNumber??result.questionNumber)||request.questionNumber;
      showQuestionLabel(request);
    }
    const confidence = { high: "cao", medium: "vừa", low: "thấp" };
    const answers = Array.isArray(result.answers) && result.answers.length > 1 && result.answers.length <= 10 ? result.answers : null;
    ui.answer.textContent = answers ? answers.map((item) => item.questionLabel + ": " + (item.needsMoreContext ? "Chưa đủ dữ kiện" : item.answer)).join("\n") : result.needsMoreContext ? "Cần thêm thông tin" : String(result.answer || "Chưa có đáp án");
    ui.answer.hidden=false;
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
    ui.model.textContent = providerLabel + (validAccount ? " · /u/" + accountIndex : "") + " · " + modelLabel + (response.fallbackUsed ? " · dự phòng" : "");
    ui.model.setAttribute("title", "Nguồn phản hồi: " + providerLabel + (validAccount ? " · tài khoản /u/" + accountIndex : "") + ". Model hiển thị là model đã chọn; model thực tế có thể không được dịch vụ xác nhận.");
    ui.model.hidden = false;
    ui.confidence.textContent = "AI tự đánh giá: " + (confidence[result.confidence] || "chưa rõ") + ". Hãy đối chiếu đáp án gốc.";
    ui.explanationDetails.open = false;
    ui.result.hidden = false;
    status(response.fallbackUsed&&response.fallbackReason?response.fallbackReason+" · Đã chuyển sang "+providerLabel+".":"");
    ui.bubble.title = "Mở đáp án: " + ui.answer.textContent.slice(0, 160);
    requestAnimationFrame(() => positionPanel());
  }
  function stopRequest(request) {
    clearTimeout(request.timer);
    request.observer?.disconnect();
    request.hidingForCapture = false;
    if (active === request) active = null;
    restorePanel();
    if (ui) busy(false);
  }
  function cancelSolve(message = "Đã hủy yêu cầu.") {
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
    // Capture geometry once, with a fixed budget for pages with very large DOMs.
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
    const request = { id: crypto.randomUUID(), turn:nextTurn++, questionNumber:null, questionMode:"auto", questionPoint:{x:region.x+region.width/2,y:region.y+region.height/2}, pageUrl:pageUrl(), region, viewport, geometryVersion: selectedGeometryVersion, regionChanged: false, imageCaptured: false, hidingForCapture: true };
    active = request;
    request.timer = setTimeout(() => { if (active === request) cancelSolve("Yêu cầu đã hết thời gian chờ. Hãy thử lại."); }, 180000);
    observeRegion(request);
    clearResult();
    showQuestionLabel(request);
    busy(true);
    status("Đang chụp "+questionLabel(request)+"…");
    try {
      restorePanel();
      focusConfig(false);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (active !== request) return;
      try {
        const snapshot=await send({type:"READ_QUESTION",mode:"auto",point:request.questionPoint});
        if(active!==request) return;
        request.questionNumber=number(snapshot.question?.questionNumber);
        request.questionSignature=typeof snapshot.question?.signature==="string"?snapshot.question.signature:null;
        showQuestionLabel(request);
      } catch { /* Image solving works even if the optional DOM label is unavailable. */ }
      if (!permitted() || !capturePositionMatches(request)) { cancelSolve("Vùng ảnh đã thay đổi trước khi gửi. Hãy chọn lại."); return; }
      const response = await send({ type: "SOLVE_QUESTION", requestId: request.id, question: IMAGE_QUESTION, questionNumber:request.questionNumber, includeImage: true, region, viewport });
      if (active !== request) return;
      const valid = permitted();
      stopRequest(request);
      if (!valid) { clearResult(); status("Quiz Lens đã tắt trên trang này.", true); return; }
      if (!response.ok || !response.result || typeof response.result !== "object") { status(response.error || "Câu trả lời không hợp lệ. Hãy thử lại.", true); return; }
      if (!request.imageCaptured) { status("Chưa xác nhận ảnh đã chụp. Hãy thử chụp lại.", true); return; }
      showResult(response,request);
    } catch {
      if (active === request) { stopRequest(request); status("Mất kết nối với tiện ích. Tải lại trang rồi thử lại.", true); }
    }
  }

  async function solveText(mode) {
    await settingsReady;
    if(!permitted()||active) return;
    cancelCrop();
    if(!openPanel()) return;
    collapsePanel(false);
    const request={id:crypto.randomUUID(),turn:nextTurn++,questionNumber:null,questionSignature:null,questionMode:mode,questionPoint:mode==="auto"&&lastPoint?{...lastPoint}:null,pageUrl:pageUrl(),imageCaptured:true,hidingForCapture:false};
    active=request;
    request.timer=setTimeout(()=>{if(active===request) cancelSolve("Yêu cầu đã hết thời gian chờ.");},180000);
    clearResult();showQuestionLabel(request);busy(true);status("Đang đọc "+questionLabel(request)+"…");
    try {
      const snapshot=await send({type:"READ_QUESTION",mode,...(mode==="auto"&&lastPoint?{point:lastPoint}:{})});
      if(active!==request) return;
      if(!snapshot.ok||!snapshot.question?.text) {stopRequest(request);status(snapshot.error||"Chưa đọc được nội dung. Dùng Alt+S để chụp vùng.",true);return;}
      if(snapshot.question.needsImage||snapshot.question.truncated) {stopRequest(request);status("Câu hỏi có hình/công thức chưa đọc đủ hoặc bị cắt. Dùng Alt+S để chụp trọn vùng.",true);return;}
      request.questionNumber=number(snapshot.question.questionNumber);
      request.questionSignature=typeof snapshot.question.signature==="string"?snapshot.question.signature:null;
      showQuestionLabel(request);status("Đang giải "+questionLabel(request)+"…");
      const response=await send({type:"SOLVE_QUESTION",requestId:request.id,question:snapshot.question.text,questionNumber:request.questionNumber,includeImage:false});
      if(active!==request) return;
      stopRequest(request);
      if(!permitted()) {clearResult();return;}
      if(!response.ok||!response.result||typeof response.result.answer!=="string") {status(response.error||"Câu trả lời không hợp lệ.",true);return;}
      showResult(response,request);
    } catch {if(active===request) {stopRequest(request);status("Mất kết nối với tiện ích. Tải lại trang rồi thử lại.",true);}}
  }

  function updateOpacity(value) {
    const opacity = Number.isFinite(Number(value)) ? Math.max(20, Math.min(100, Math.round(Number(value)))) : 90;
    if (settings) settings.opacity = opacity;
    if (host) host.style.setProperty("opacity", String(opacity / 100), "important");
    if(ui?.opacity) {ui.opacity.value=String(opacity);ui.opacityValue.textContent=opacity+"%";}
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
    host.style.setProperty("width", collapsed ? "52px" : "min(240px, calc(100vw - 16px))", "important");
    const rect = host.getBoundingClientRect();
    if (collapsed) setPosition(innerWidth - 68, innerHeight - 68);
    else { const saved = settings?.panelPosition; setPosition(saved?.x ?? innerWidth - rect.width - 16, saved?.y ?? innerHeight - rect.height - 16); }
  }
  function collapsePanel(value) {
    const wasCollapsed=collapsed;
    collapsed = !!value;
    ui.panel.hidden = collapsed;
    ui.bubble.hidden = !collapsed;
    positionPanel();
    focusConfig(false);
    if(wasCollapsed&&!collapsed) verifyResultContext();
  }
  function hidePanel() {
    cancelCrop(false);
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
      '*{box-sizing:border-box}[hidden]{display:none!important}',
      ':host{font:12px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif}',
      '.panel{font:12px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:#23312e;background:#faf9f4;border:1px solid #d8dfd8;border-radius:10px;box-shadow:0 5px 20px #132d3426;max-height:min(320px,calc(100dvh - 16px));overflow:auto;overscroll-behavior:contain}',
      '.head{display:flex;align-items:center;gap:5px;padding:6px 9px;background:#203c35;color:#fff;border-radius:9px 9px 0 0;cursor:grab;touch-action:none;user-select:none}.brand{flex:1;font-size:12px;font-weight:700}',
      '.body{padding:9px}button{font:inherit;cursor:pointer;border:1px solid #cbd8d0;border-radius:6px;padding:5px 8px;color:#273e35;background:#fff;min-height:28px}button:hover{background:#edf3ed}button:disabled{opacity:.6;cursor:wait}',
      'button:focus-visible,summary:focus-visible{outline:2px solid #55ba99;outline-offset:2px}.head button{color:white;background:transparent;border-color:#56776c;min-width:22px;min-height:22px;padding:0 5px;line-height:20px}.head button:hover{background:#315247}',
      '.result{margin-bottom:7px}.answer{font-size:20px;font-weight:780;line-height:1.25;color:#116d54;margin:0 0 4px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto;overscroll-behavior:contain}',
      '.label-row{display:flex;align-items:center;gap:5px;margin-bottom:5px}.label-row .answer{flex:1;min-width:0;margin:0}.question-label{font-weight:750;color:#116d54;padding:2px 5px;white-space:nowrap}.counter-reset{margin-left:auto;font-size:10px;padding:2px 5px;white-space:nowrap}.number-editor{display:flex;gap:4px;margin-bottom:6px}.number-editor input{min-width:0;width:70px;border:1px solid #9cb8aa;border-radius:5px;padding:4px;font:inherit}.opacity-row{display:flex;gap:5px;align-items:center;font-size:10px;margin-top:7px;color:#53695d}.opacity-row input{min-width:40px;flex:1;width:100px;accent-color:#087d63}',
      '.answer[data-multiple="true"]{font-size:14px;line-height:1.5}.model{font-size:10px;color:#647269;margin:3px 0;overflow-wrap:anywhere}',
      'summary{cursor:pointer;font-weight:600;font-size:11px;color:#466254;padding:3px 0}.explanation{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;margin:5px 0;max-height:112px;overflow:auto;overscroll-behavior:contain}.confidence{font-size:10px;color:#647269;margin:5px 0;overflow-wrap:anywhere}',
      '.buttons{display:flex;align-items:center;gap:5px}.primary{background:#087d63;color:#fff;border-color:#087d63;font-weight:650;flex:1}.primary:hover{background:#07634f}.status{font-size:11px;color:#53695d;overflow-wrap:anywhere;margin:7px 0 0;max-height:80px;overflow:auto;overscroll-behavior:contain}.error{color:#a4392d}',
      '.bubble{width:52px;height:52px;min-height:52px;padding:0;border-radius:50%;border:1px solid #92b4a4;background:#203c35;color:#fff;box-shadow:0 5px 20px #17332c30;font:750 15px system-ui,sans-serif}.bubble:hover{background:#315247}',
      '@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}'
    ].join("\n"));
    const panel = make("section", null, { id: "ql-panel", class: "panel", role: "region", "aria-labelledby": "ql-title", "aria-busy": "false" });
    const header = make("header", null, { class: "head", title: "Quiz Lens 3.3.4 · Kéo để di chuyển bảng" });
    const brand = make("strong", "Quiz Lens", { id: "ql-title", class: "brand" });
    const minimize = make("button", "−", { id: "ql-minimize", type: "button", "aria-label": "Thu gọn thành nút tròn", title: "Thu gọn" });
    const close = make("button", "×", { id: "ql-close", type: "button", "aria-label": "Ẩn bảng, giữ kết quả (Alt+H)", title: "Ẩn bảng · Alt+H" });
    header.append(brand, minimize, close);
    const body = make("div", null, { class: "body" });
    const labelRow=make("div",null,{class:"label-row",hidden:""});
    const questionLabelButton=make("button","Lượt #1",{id:"ql-question-label",type:"button",class:"question-label",title:"Bấm để sửa số câu"});
    const counterReset=make("button","Về #1",{id:"ql-counter-reset",type:"button",class:"counter-reset",title:"Đặt lượt giải tiếp theo về #1","aria-label":"Đặt lượt giải tiếp theo về #1"});
    const numberEditor=make("div",null,{class:"number-editor",id:"ql-number-editor",hidden:""});
    const numberInput=make("input",null,{id:"ql-number-input",type:"text",inputmode:"numeric",maxlength:"5","aria-label":"Số câu muốn sửa"});
    const numberSave=make("button","Lưu",{id:"ql-number-save",type:"button"});
    const numberCancel=make("button","Hủy",{id:"ql-number-cancel",type:"button"});
    numberEditor.append(numberInput,numberSave,numberCancel);
    const result = make("section", null, { id: "ql-result", class: "result", hidden: "", "aria-label": "Đáp án gợi ý", "aria-live": "polite" });
    const answer = make("p", "", { id: "ql-answer", class: "answer",hidden:"" });
    labelRow.append(questionLabelButton,answer,counterReset);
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
    const statusElement = make("p", "", { id: "ql-status", class: "status", role: "status", "aria-live": "polite", "aria-atomic": "true", hidden: "" });
    const opacityRow=make("label",null,{class:"opacity-row"});
    const opacity=make("input",null,{id:"ql-opacity",type:"range",min:"20",max:"100",step:"1","aria-label":"Độ mờ bảng nổi"});
    const opacityValue=make("output","90%",{id:"ql-opacity-value"});
    opacityRow.append(make("span","Độ mờ"),opacity,opacityValue);
    body.append(labelRow,numberEditor,result, buttons, statusElement,opacityRow);
    panel.append(header, body);
    const bubble = make("button", "QL", { id: "ql-bubble", class: "bubble", type: "button", hidden: "", "aria-label": "Mở bảng Quiz Lens, giữ kết quả", title: "Mở Quiz Lens" });
    shadow.append(style, panel, bubble);
    ui = { panel, header, result, answer, model, explanation, explanationDetails, confidence, capture, cancel, status: statusElement, bubble,
      labelRow,questionLabel:questionLabelButton,counterReset,numberEditor,numberInput,opacity,opacityValue };
    shadow.addEventListener("mousedown", (event) => { if (event.target===opacity||event.target.closest("button,.head,summary")) event.preventDefault(); });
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
    cancel.addEventListener("click", () => cancelSolve());
    capture.addEventListener("click", () => startCrop());
    questionLabelButton.addEventListener("click",()=>{
      if(active||!displayContext) return;
      previousEditorFocus=document.activeElement;
      numberInput.value=number(displayContext.manualNumber??displayContext.questionNumber)||"";
      numberEditor.hidden=false;
      numberInput.focus({preventScroll:true});numberInput.select();positionPanel();
    });
    numberSave.addEventListener("click",()=>finishNumberEdit(true));
    numberCancel.addEventListener("click",()=>finishNumberEdit(false));
    numberInput.addEventListener("keydown",event=>{
      if(event.key==="Enter"||event.key==="Escape") {event.preventDefault();event.stopPropagation();finishNumberEdit(event.key==="Enter");}
    });
    counterReset.addEventListener("click",()=>{if(!active){nextTurn=1;status("Đã đặt lượt giải tiếp theo về #1.");}});
    const saveOpacity=()=>send({type:"SET_OPACITY",opacity:Number(opacity.value)}).catch(()=>status("Chưa lưu được độ mờ.",true));
    opacity.addEventListener("input",()=>updateOpacity(opacity.value));
    opacity.addEventListener("change",saveOpacity);
    opacity.addEventListener("pointerdown",event=>{
      event.preventDefault();
      const setFromPointer=next=>{
        const rect=opacity.getBoundingClientRect();
        updateOpacity(20+80*Math.max(0,Math.min(1,(next.clientX-rect.left)/Math.max(1,rect.width))));
      };
      opacity.setPointerCapture?.(event.pointerId);setFromPointer(event);
      const move=next=>{if(next.pointerId===event.pointerId) setFromPointer(next);};
      const end=next=>{
        if(next.pointerId!==event.pointerId) return;
        opacity.removeEventListener("pointermove",move);
        opacity.removeEventListener("pointerup",end);
        opacity.removeEventListener("pointercancel",end);
        saveOpacity();
      };
      opacity.addEventListener("pointermove",move);opacity.addEventListener("pointerup",end);opacity.addEventListener("pointercancel",end);
    });
    explanationDetails.addEventListener("toggle", () => requestAnimationFrame(() => positionPanel()));
    header.addEventListener("pointerdown", startDrag);
    updateOpacity(settings?.opacity);
    positionPanel();
  }
  function openPanel() {
    if (!permitted()) return false;
    if (!ui) buildPanel();
    const mount = document.fullscreenElement || document.documentElement;
    if (host.parentElement !== mount) mount.appendChild(host);
    visible = true;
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
    if(ui&&!ui.numberEditor.hidden) finishNumberEdit(false);
    if (action === "toggle") { if (crop) cancelCrop(); else if (visible) hidePanel(); else if(openPanel()) {collapsePanel(false);verifyResultContext();} }
    else if (action === "capture") startCrop();
    else if (action === "ask") solveText("auto").catch(()=>status("Chưa đọc được câu hỏi.",true));
    else if (action === "selection") solveText("selection").catch(()=>status("Chưa đọc được phần bôi đen.",true));
    else if (action === "open") { if(openPanel()) {collapsePanel(false);verifyResultContext();} }
    return { ok: true };
  }
  document.addEventListener("pointerdown", (event) => { if (!panelNode(event.target)) focusConfig(false); }, true);
  document.addEventListener("pointermove",event=>{if(!panelNode(event.target)&&Number.isFinite(event.clientX)&&Number.isFinite(event.clientY))lastPoint={x:Math.max(0,event.clientX),y:Math.max(0,event.clientY)};},{passive:true});
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && crop) { event.preventDefault(); event.stopImmediatePropagation(); cancelCrop(); return; }
    const action = shortcuts[event.key.toLowerCase()];
    if (!permitted() || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !action) return;
    const assigned=nativeShortcuts?.[shortcutCommands[action]];
    // Only the browser's commands API invocation grants activeTab. A page keydown does not.
    if(nativeShortcuts===null||typeof assigned==='string'&&assigned.replace(/\s+/gu,'').toLowerCase()==='alt+'+event.key.toLowerCase()) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if(event.repeat) return;
    if(action==='toggle') command(action,Date.now()).catch(()=>{});
    else {
      openPanel();collapsePanel(false);
      status("Phím này chưa được Chrome đăng ký cho Quiz Lens. Bấm biểu tượng Quiz Lens trên thanh Chrome → Chụp vùng, hoặc gán phím tại chrome://extensions/shortcuts.",true);
    }
  }, true);
  document.addEventListener("scroll", (event) => { if (panelNode(event.target)) return; geometryVersion += 1; if (crop) cancelCrop(); }, { capture: true, passive: true });
  window.addEventListener("resize", () => { geometryVersion += 1; if (crop) cancelCrop(); positionPanel(); }, { passive: true });
  document.addEventListener("fullscreenchange", () => { geometryVersion += 1; if (crop) cancelCrop(); if (visible) openPanel(); });
  window.addEventListener("blur", () => focusConfig(false));
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== "object") return false;
    if (message.type === "QUIZ_LENS_FOCUS_STATE") {
      if (typeof message.enabled === "boolean" && typeof message.interacting === "boolean") {
        const enabled=focusGuardEnabled(settings)&&permitted();
        dispatchFocusConfig(enabled,enabled&&message.interacting);
        sendResponse({ ok: true });
      }
      return false;
    }
    if (message.type === "QUIZ_LENS_SETTINGS") {
      if(Object.hasOwn(message,"shortcuts")) nativeShortcuts=message.shortcuts;
      applySettings(message.settings); sendResponse({ ok: true }); return false;
    }
    if (message.type === "QUIZ_LENS_CAPTURE_DONE") {
      const request = active;
      if (!request || message.requestId !== request.id) { sendResponse({ ok: false, error: "Yêu cầu chụp đã hủy hoặc thay thế." }); return false; }
      request.hidingForCapture = false;
      restorePanel();
      if (!permitted() || !request.imageCaptured && !capturePositionMatches(request)) { cancelSolve("Vùng câu hỏi đã đổi khi chụp. Hãy chọn lại."); sendResponse({ ok: false, error: "Vùng câu hỏi đã đổi khi chụp." }); }
      else {
        // The Worker acknowledges only after capture and crop produced an immutable image.
        request.imageCaptured = true;
        request.observer?.disconnect();
        status("Đang giải "+questionLabel(request)+" từ ảnh đã chụp…");
        sendResponse({ ok: true });
      }
      return false;
    }
    if (message.type === "QUIZ_LENS_PROGRESS") {
      if (!active || message.requestId !== active.id || !ui) return false;
      if (message.stage === "uploading") status("Đang gửi ảnh đã chụp đến Gemini…");
      else if (message.stage === "generating") status("Gemini đang tạo câu trả lời…");
      else if (message.stage === "receiving") {
        const size=Number.isSafeInteger(message.bytesReceived)?Math.max(0,Math.min(2000000,message.bytesReceived)):0;
        status("Gemini đang nhận phản hồi"+(size?" · "+(size<1024?size+" B":(size/1024).toFixed(0)+" KB"):"")+"…");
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

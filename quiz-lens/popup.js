"use strict";

(() => {
  const controls = document.getElementById("quick-controls");
  const quickProvider = document.getElementById("quick-provider");
  const quickModel = document.getElementById("quick-model");
  const enabled = document.getElementById("enabled");
  const fastMode = document.getElementById("fast-mode");
  const focusGuard = document.getElementById("focus-guard");
  const highlightAnswers = document.getElementById("highlight-answers");
  const discreetMode = document.getElementById("discreet-mode");
  const autoClick = document.getElementById("auto-click");
  const opacity = document.getElementById("opacity");
  const opacityValue = document.getElementById("opacity-value");
  const connectionState = document.getElementById("connection-state");
  const accountState = document.getElementById("account-state");
  const checkButton = document.getElementById("check-connection");
  const reloadModelsButton = document.getElementById("reload-models");
  const openButton = document.getElementById("open-panel");
  const openHistoryButton = document.getElementById("open-history");
  const captureButton = document.getElementById("start-capture");
  const optionsButton = document.getElementById("open-options");
  const closeOptionsButton = document.getElementById("close-options");
  const popupView = document.getElementById("popup-view");
  const optionsView = document.getElementById("options-view");
  const optionsFrame = document.getElementById("options-frame");
  const historyView = document.getElementById("history-view");
  const closeHistoryButton = document.getElementById("close-history");
  const historySearch = document.getElementById("history-search");
  const historyExportMd = document.getElementById("history-export-md");
  const historyExportJson = document.getElementById("history-export-json");
  const historyClear = document.getElementById("history-clear");
  const historyStatus = document.getElementById("history-status");
  const historyList = document.getElementById("history-list");
  const status = document.getElementById("status");
  let ready = false;
  let busy = false;
  let settings = null;
  const providerLabels = { "gemini-web": "Gemini Web", "claude-web": "Claude Web" };
  const modelLists = new Map();

  function showStatus(message, kind = "info") {
    status.hidden = false;
    status.dataset.kind = kind;
    status.textContent = message;
  }

  async function send(message, fallback) {
    let response;
    try {
      response = await chrome.runtime.sendMessage(message);
    } catch {
      throw new Error("Chưa liên lạc được với tiện ích. Hãy tải lại tiện ích rồi thử lại.");
    }
    if (!response || response.ok !== true) {
      throw new Error(typeof response?.error === "string" ? response.error.slice(0, 700) : fallback);
    }
    return response;
  }

  function updateControls() {
    controls.disabled = busy || !ready;
    openButton.disabled = busy || !ready || !settings?.enabled;
    captureButton.disabled = busy || !ready || !settings?.enabled;
    optionsButton.disabled = busy;
    reloadModelsButton.disabled = busy || !ready;
  }

  function updateOpacity() {
    opacityValue.value = opacity.value + "%";
    opacity.setAttribute("aria-valuetext", opacity.value + " phần trăm");
  }

  function renderQuickModel() {
    const provider = settings.activeProvider || settings.provider || "gemini-web";
    const config = settings.providerConfigs?.[provider] || { modelId: "auto" };
    const savedModelId = config.modelId || "auto";
    const passiveModel = provider === "gemini-web" && savedModelId === "auto" &&
      settings.passiveGeminiModel?.accountIndex === (config.accountIndex ?? settings.accountIndex ?? 0) ? settings.passiveGeminiModel : null;
    const modelId = savedModelId;
    const models = modelLists.get(provider) || [];
    const rows = models.length ? models.map(model=>({...model})) : [{ id: "auto", label: "Tự động / mặc định", description: "" }];
    if(passiveModel) {
      const auto=rows.find(model=>model.id==="auto");
      if(auto) {auto.label="Tự động · gần nhất: "+passiveModel.modelLabel;auto.description="Lựa chọn đã quan sát; chỉ dùng khi phiên tài khoản hiện tại vẫn hỗ trợ.";}
    }
    if (!rows.some(model => model.id === modelId)) rows.push({ id: modelId, label: modelId === "auto" ? "Tự động / mặc định" : modelId, description: "Model đã lưu." });
    if (quickModel.replaceChildren) quickModel.replaceChildren();
    else quickModel.innerHTML = "";
    for (const model of rows) {
      const option = document.createElement("option");
      option.value = model.id;
      option.textContent = model.label;
      option.title = model.description || "";
      option.disabled = model.available === false;
      quickModel.appendChild(option);
    }
    quickModel.value = modelId;
    const label = rows.find(model => model.id === modelId)?.label || modelId;
    accountState.textContent = provider === "gemini-web"
      ? providerLabels[provider] + " · tài khoản " + String(config.accountIndex ?? settings.accountIndex ?? 0) + " · " + (passiveModel ? "Model đồng bộ: " + passiveModel.modelLabel : label)
      : (providerLabels[provider] || provider) + " · " + label;
    const providerHelp = document.getElementById("provider-capability");
    if (providerHelp) providerHelp.textContent = provider === "gemini-web"
      ? "Gửi ảnh vùng đã chọn bằng phiên Gemini Web; kiểm tra ngầm gửi câu hỏi thử thật."
      : "Claude Web: gửi ảnh qua phiên trình duyệt. Giao thức thử nghiệm; chưa kiểm chứng với tài khoản thật.";
  }

  function resetConnection() {
    connectionState.textContent = "Chưa kiểm tra kết nối";
    connectionState.dataset.kind = "info";
  }

  function renderShortcuts(shortcuts) {
    const controls = { "toggle-panel": "shortcut-toggle", "ask-question": "shortcut-ask", "capture-question": "shortcut-capture", "solve-selection": "shortcut-selection" };
    const help = document.getElementById("shortcut-status");
    if (!shortcuts || typeof shortcuts !== "object") {
      help.textContent = "Bấm Chụp vùng tại đây để cấp quyền chụp cho tab hiện tại.";
      return;
    }
    let missing = false;
    for (const [command, id] of Object.entries(controls)) {
      const shortcut = typeof shortcuts[command] === "string" ? shortcuts[command] : "";
      document.getElementById(id).textContent = shortcut || "Chưa gán";
      missing ||= !shortcut;
    }
    help.textContent = missing
      ? "Có phím chưa được Chrome gán. Dùng Chụp vùng tại đây hoặc tự gán tại chrome://extensions/shortcuts."
      : "Dùng phím tắt Chrome hoặc Chụp vùng tại đây để cấp quyền cho tab hiện tại.";
  }

  function applySettings(response) {
    if (!response.settings || typeof response.settings !== "object") throw new Error("Phản hồi cài đặt không hợp lệ.");
    settings = response.settings;
    settings.activeProvider = settings.activeProvider || settings.provider || "gemini-web";
    quickProvider.value = settings.activeProvider;
    enabled.checked = settings.enabled === true;
    fastMode.checked = settings.fastMode !== false;
    focusGuard.checked = settings.focusGuard === true;
    highlightAnswers.checked = settings.highlightAnswers !== false;
    discreetMode.checked = settings.discreetMode === true;
    autoClick.checked = settings.autoClick === true;
    opacity.value = String(settings.opacity ?? 90);
    renderQuickModel();
    renderShortcuts(response.shortcuts);
    updateOpacity();
    ready = true;
    updateControls();
  }

  async function loadSettings() {
    ready = false;
    updateControls();
    try {
      applySettings(await send({ type: "GET_SETTINGS" }, "Chưa đọc được cài đặt."));
    } catch (error) {
      accountState.textContent = "Chưa đọc được tài khoản Gemini";
      showStatus(error.message, "error");
    } finally {
      updateControls();
    }
  }

  async function saveSettings(partial) {
    if (!ready || busy) return;
    const previous = settings;
    busy = true;
    updateControls();
    try {
      applySettings(await send({ type: "SAVE_SETTINGS", settings: partial }, "Chưa lưu được thay đổi."));
      showStatus("Đã lưu thiết lập.");
      return true;
    } catch (error) {
      settings = previous;
      quickProvider.value = previous.activeProvider || previous.provider || "gemini-web";
      enabled.checked = previous.enabled;
      fastMode.checked = previous.fastMode !== false;
      focusGuard.checked = previous.focusGuard;
      highlightAnswers.checked = previous.highlightAnswers !== false;
      discreetMode.checked = previous.discreetMode === true;
      autoClick.checked = previous.autoClick === true;
      opacity.value = String(previous.opacity);
      updateOpacity();
      renderQuickModel();
      showStatus(error.message, "error");
      return false;
    } finally {
      busy = false;
      updateControls();
    }
  }

  async function loadQuickModels(provider) {
    const config = { ...(settings.providerConfigs?.[provider] || { modelId: "auto" }) };
    try {
      const response = await send({ type: "LIST_MODELS", provider, config }, "Chưa tải được danh sách model.");
      if (Array.isArray(response.models)) modelLists.set(provider, response.models.filter(model => model && typeof model.id === "string" && typeof model.label === "string"));
      if (settings.activeProvider === provider) renderQuickModel();
    } catch (error) {
      if (settings.activeProvider === provider) showStatus(error.message, "error");
    }
  }

  document.getElementById("quick-settings").addEventListener("submit", (event) => event.preventDefault());
  enabled.addEventListener("change", () => saveSettings({ enabled: enabled.checked }));
  fastMode.addEventListener("change", () => saveSettings({ fastMode: fastMode.checked }));
  focusGuard.addEventListener("change", () => saveSettings({ focusGuard: focusGuard.checked }));
  highlightAnswers.addEventListener("change", () => saveSettings({ highlightAnswers: highlightAnswers.checked }));
  discreetMode.addEventListener("change", () => saveSettings({ discreetMode: discreetMode.checked }));
  autoClick.addEventListener("change", () => saveSettings({ autoClick: autoClick.checked }));
  opacity.addEventListener("input", updateOpacity);
  opacity.addEventListener("change", () => saveSettings({ opacity: Number(opacity.value) }));
  quickProvider.addEventListener("change", async () => {
    if (!ready || busy) return;
    const provider = quickProvider.value;
    const fallbackProvider = settings.fallbackProvider === provider ? "none" : settings.fallbackProvider || "none";
    const saved = await saveSettings({ activeProvider: provider, fallbackProvider });
    if (saved) await loadQuickModels(provider);
  });
  quickModel.addEventListener("change", () => {
    if (!ready || busy) return;
    const provider = settings.activeProvider || settings.provider || "gemini-web";
    const providerConfigs = { [provider]: { ...(settings.providerConfigs?.[provider] || { modelId: "auto" }), modelId: quickModel.value } };
    saveSettings({ providerConfigs });
  });
  quickModel.addEventListener("focus", async () => {
    if (ready) await loadQuickModels(settings.activeProvider || settings.provider || "gemini-web");
  });
  reloadModelsButton.addEventListener("click", async () => {
    if(!ready||busy) return;
    busy=true;
    updateControls();
    showStatus("Đang tải lại danh sách model…");
    try {
      const provider=settings.activeProvider||settings.provider||"gemini-web";
      const config={...(settings.providerConfigs?.[provider]||{modelId:"auto"})};
      const response=await send({type:"LIST_MODELS",provider,config},"Chưa tải được danh sách model.");
      if(!Array.isArray(response.models)||response.models.some(model=>!model||typeof model.id!=="string"||typeof model.label!=="string")) throw new Error("Danh sách model không hợp lệ.");
      modelLists.set(provider,response.models);
      renderQuickModel();
      showStatus("Đã tải "+response.models.length+" model cho "+providerLabels[provider]+".");
    } catch(error) {showStatus(error.message,"error");}
    finally {busy=false;updateControls();}
  });

  checkButton.addEventListener("click", async () => {
    if (!ready || busy) return;
    const provider = settings.activeProvider || settings.provider || "gemini-web";
    const providerLabel = providerLabels[provider] || provider;
    busy = true;
    updateControls();
    connectionState.textContent = "Đang kiểm tra ngầm…";
    connectionState.dataset.kind = "info";
    showStatus("Đang kiểm tra kết nối với " + providerLabel + " đã chọn…");
    try {
      const response = await send({ type: "CHECK_CONNECTION" }, "Chưa kết nối được với " + providerLabel + ".");
      connectionState.textContent = response.sessionOnly ? "Đã nhận diện phiên" : "Đã kết nối";
      connectionState.dataset.kind = response.sessionOnly ? "info" : "success";
      showStatus(typeof response.message === "string" ? response.message.slice(0, 700) : "Kết nối thành công.");
    } catch (error) {
      connectionState.textContent = "Chưa kết nối";
      connectionState.dataset.kind = "error";
      showStatus(error.message, "error");
    } finally {
      busy = false;
      updateControls();
    }
  });

  async function openOnCurrentTab(type, progress, fallback) {
    if (!ready || busy || !settings.enabled) return;
    busy = true;
    updateControls();
    showStatus(progress);
    try {
      await send({ type }, fallback);
      window.close();
    } catch (error) {
      showStatus(error.message, "error");
    } finally {
      busy = false;
      updateControls();
    }
  }
  openButton.addEventListener("click", () => openOnCurrentTab("OPEN_PANEL", "Đang mở bảng nhỏ…", "Không mở được bảng trên trang này. Hãy thử trên một trang bài tập."));
  captureButton.addEventListener("click", () => openOnCurrentTab("START_CAPTURE", "Đang chọn vùng chụp…", "Không chụp được trang này. Hãy tải lại trang rồi thử lại."));

  async function loadPopupHistory() {
    historyStatus.textContent = "Đang tải lịch sử…";
    try {
      const response = await send({ type: "GET_HISTORY", query: historySearch.value || "", limit: 100 }, "Chưa đọc được lịch sử phiên.");
      const items = Array.isArray(response.items) ? response.items : [];
      historyStatus.textContent = items.length
        ? "Hiển thị " + items.length + " / " + (response.total ?? items.length) + " mục."
        : (historySearch.value ? "Không có kết quả khớp." : "Chưa có câu hỏi nào được giải trong phiên này.");
      if (historyList.replaceChildren) historyList.replaceChildren();
      else historyList.innerHTML = "";
      for (const item of items) {
        const card = document.createElement("article");
        if (card.setAttribute) card.setAttribute("class", "history-card");
        const head = document.createElement("div");
        if (head.setAttribute) head.setAttribute("class", "history-card-head");
        head.textContent = (item.questionLabel || (item.questionNumber ? "Câu " + item.questionNumber : "Lượt")) + (item.host ? " · " + item.host : "");
        const q = document.createElement("p");
        if (q.setAttribute) q.setAttribute("class", "history-card-q");
        q.textContent = (item.question || "").slice(0, 160);
        const a = document.createElement("p");
        if (a.setAttribute) a.setAttribute("class", "history-card-a");
        a.textContent = item.answer || "";
        if (card.appendChild) { card.appendChild(head); card.appendChild(q); card.appendChild(a); }
        if (historyList.appendChild) historyList.appendChild(card);
      }
    } catch (error) {
      historyStatus.textContent = error.message;
    }
  }

  function downloadFile(filename, content, mimeType) {
    try {
      if (typeof Blob === "function" && typeof URL?.createObjectURL === "function") {
        const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click?.();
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

  openHistoryButton.addEventListener("click", () => {
    popupView.hidden = true;
    optionsView.hidden = true;
    historyView.hidden = false;
    closeHistoryButton.focus();
    void loadPopupHistory();
  });
  closeHistoryButton.addEventListener("click", () => {
    historyView.hidden = true;
    popupView.hidden = false;
    openHistoryButton.focus();
  });
  historySearch.addEventListener("input", () => { void loadPopupHistory(); });
  historyExportMd.addEventListener("click", async () => {
    try {
      const res = await send({ type: "EXPORT_HISTORY", format: "markdown", query: historySearch.value || "" }, "Chưa xuất được lịch sử.");
      downloadFile(res.filename, res.content, res.mimeType);
      historyStatus.textContent = "Đã xuất " + res.filename + ".";
    } catch (error) { historyStatus.textContent = error.message; }
  });
  historyExportJson.addEventListener("click", async () => {
    try {
      const res = await send({ type: "EXPORT_HISTORY", format: "json", query: historySearch.value || "" }, "Chưa xuất được lịch sử.");
      downloadFile(res.filename, res.content, res.mimeType);
      historyStatus.textContent = "Đã xuất " + res.filename + ".";
    } catch (error) { historyStatus.textContent = error.message; }
  });
  historyClear.addEventListener("click", async () => {
    try {
      await send({ type: "CLEAR_HISTORY" }, "Chưa xóa được lịch sử.");
      await loadPopupHistory();
      historyStatus.textContent = "Đã xóa lịch sử phiên.";
    } catch (error) { historyStatus.textContent = error.message; }
  });

  optionsButton.addEventListener("click", () => {
    optionsFrame.src = "options.html?embedded=1";
    popupView.hidden = true;
    optionsView.hidden = false;
    document.body.dataset.view = "options";
    closeOptionsButton.focus();
  });

  closeOptionsButton.addEventListener("click", () => {
    optionsView.hidden = true;
    popupView.hidden = false;
    delete document.body.dataset.view;
    resetConnection();
    loadSettings();
    optionsButton.focus();
  });

  loadSettings();
})();

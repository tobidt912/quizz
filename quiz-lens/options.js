"use strict";

(() => {
  if (window.self !== window.top) document.body.classList.add("embedded");
  const form = document.getElementById("settings-form");
  const fields = document.getElementById("settings-fields");
  const activeProvider = document.getElementById("active-provider");
  const fallbackProvider = document.getElementById("fallback-provider");
  const providerHelp = document.getElementById("provider-help");
  const modelId = document.getElementById("model-id");
  const modelStatus = document.getElementById("model-status");
  const geminiAccountField = document.getElementById("gemini-account-field");
  const accountIndex = document.getElementById("account-index");
  const answerMode = document.getElementById("answer-mode");
  const enabled = document.getElementById("enabled");
  const fastMode = document.getElementById("fast-mode");
  const focusGuard = document.getElementById("focus-guard");
  const highlightAnswers = document.getElementById("highlight-answers");
  const discreetMode = document.getElementById("discreet-mode");
  const autoClick = document.getElementById("auto-click");
  const autoClickMin = document.getElementById("auto-click-min");
  const autoClickMax = document.getElementById("auto-click-max");
  const domains = document.getElementById("allowed-domains");
  const domainsError = document.getElementById("domains-error");
  const focusExceptions = document.getElementById("focus-exceptions");
  const focusExceptionsError = document.getElementById("focus-exceptions-error");
  const saveButton = document.getElementById("save");
  const checkButton = document.getElementById("check");
  const reloadModelsButton = document.getElementById("reload-models");
  const status = document.getElementById("status");
  let ready = false;
  let busy = false;
  let currentSettings = null;
  let lastActiveProvider = "gemini-web";
  const draftModelIds = Object.create(null);
  const modelLists = new Map();
  const providerInfo = {
    "gemini-web": { label: "Gemini Web", help: "Dùng phiên Gemini Web; chọn tài khoản /u/0–/u/9." },
    "claude-web": { label: "Claude Web", help: "Gửi ảnh qua phiên trình duyệt; giao thức thử nghiệm, chưa kiểm chứng bằng tài khoản thật." }
  };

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
    fields.disabled = busy || !ready;
  }

  function addModelOption(model, disabled = false) {
    const option = document.createElement("option");
    option.value = model.id;
    option.textContent = model.label;
    option.title = model.description || "";
    option.disabled = disabled || model.available === false;
    modelId.appendChild(option);
    return option;
  }

  function renderModels(provider, selectedModel) {
    const models = modelLists.get(provider);
    const passiveModel = provider === "gemini-web" && selectedModel === "auto" &&
      currentSettings?.passiveGeminiModel?.accountIndex === Number(accountIndex.value) ? currentSettings.passiveGeminiModel : null;
    if (modelId.replaceChildren) modelId.replaceChildren();
    else modelId.innerHTML = "";
    if (!models?.length) {
      addModelOption({ id: "auto", label: "Tự động / mặc định" });
    } else {
      for (const model of models) addModelOption(model);
    }
    if(passiveModel) {
      const auto=[...modelId.options].find(option=>option.value==="auto");
      if(auto) {auto.textContent="Tự động · gần nhất: "+passiveModel.modelLabel;auto.title="Lựa chọn đã quan sát; chỉ dùng khi tài khoản hiện tại còn hỗ trợ.";}
    }
    if (selectedModel && ![...modelId.options].some(option => option.value === selectedModel)) {
      addModelOption({ id: selectedModel, label: selectedModel === "auto" ? "Tự động / mặc định" : selectedModel, description: "Model đã lưu nhưng chưa có trong danh sách hiện tại." }, true);
    }
    modelId.value = selectedModel || "auto";
  }

  function updateProvider() {
    const provider = activeProvider.value;
    const info = providerInfo[provider];
    const config = currentSettings?.providerConfigs?.[provider] || { modelId: "auto" };
    providerHelp.textContent = info?.help || "";
    geminiAccountField.hidden = provider !== "gemini-web";
    accountIndex.required = provider === "gemini-web";
    accountIndex.disabled = provider !== "gemini-web";
    renderModels(provider, draftModelIds[provider] || config.modelId || "auto");
    const fallbackOptions = [...fallbackProvider.options];
    for (const option of fallbackOptions) option.disabled = option.value === provider;
    if (fallbackProvider.value === provider) fallbackProvider.value = "none";
    const passiveModel = provider === "gemini-web" && (draftModelIds[provider] || config.modelId || "auto") === "auto" &&
      currentSettings?.passiveGeminiModel?.accountIndex === Number(accountIndex.value)
      ? currentSettings.passiveGeminiModel
      : null;
    modelStatus.textContent = passiveModel
      ? "Đã quan sát trên Gemini: " + passiveModel.modelLabel + ". Chỉ dùng trong Tự động khi phiên hiện tại còn hỗ trợ."
      : modelLists.has(provider)
      ? "Đã tải " + modelLists.get(provider).length + " model cho " + (info?.label || provider) + "."
      : "Model sẽ tải khi bạn yêu cầu.";
  }

  function applySettings(response) {
    const settings = response.settings;
    if (!settings || typeof settings !== "object") throw new Error("Phản hồi cài đặt không hợp lệ.");
    currentSettings = settings;
    activeProvider.value = settings.activeProvider || settings.provider || "gemini-web";
    lastActiveProvider = activeProvider.value;
    for (const provider of Object.keys(providerInfo)) draftModelIds[provider] = settings.providerConfigs?.[provider]?.modelId || "auto";
    fallbackProvider.value = settings.fallbackProvider || "none";
    accountIndex.value = String(settings.accountIndex ?? 0);
    answerMode.value = settings.answerMode === "answer-only" ? "answer-only" : "short";
    enabled.checked = settings.enabled === true;
    fastMode.checked = settings.fastMode !== false;
    focusGuard.checked = settings.focusGuard === true;
    highlightAnswers.checked = settings.highlightAnswers !== false;
    discreetMode.checked = settings.discreetMode === true;
    autoClick.checked = settings.autoClick === true;
    autoClickMin.value = String(settings.autoClickMinMs ?? 800);
    autoClickMax.value = String(settings.autoClickMaxMs ?? 2200);
    domains.value = Array.isArray(settings.allowedDomains) ? settings.allowedDomains.join("\n") : "";
    focusExceptions.value = Array.isArray(settings.focusExceptions) ? settings.focusExceptions.join("\n") : "";
    domains.removeAttribute("aria-invalid");
    domainsError.hidden = true;
    domainsError.textContent = "";
    updateProvider();
    ready = true;
    updateControls();
  }

  function readDomains(field, errorElement) {
    const result = [];
    const seen = new Set();
    const lines = field.value.split(/\r?\n/);
    field.removeAttribute("aria-invalid");
    errorElement.hidden = true;
    for (let index = 0; index < lines.length; index += 1) {
      const entry = lines[index].trim().toLowerCase().replace(/\.$/, "");
      if (!entry) continue;
      const wildcard = entry.startsWith("*.");
      const rawHost = wildcard ? entry.slice(2) : entry;
      let hostname = "";
      try {
        if (!rawHost || /[\s/:?#@\\*]/u.test(rawHost)) throw new Error("host");
        hostname = new URL("https://" + rawHost).hostname;
        if (hostname.length > 253 || !hostname.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) throw new Error("host");
      } catch {
        const message = "Dòng " + (index + 1) + ": dùng tên miền như example.com hoặc *.example.com; không thêm URL hay đường dẫn.";
        field.setAttribute("aria-invalid", "true");
        errorElement.textContent = message;
        errorElement.hidden = false;
        field.focus();
        throw new Error(message);
      }
      const normalized = (wildcard ? "*." : "") + hostname;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        result.push(normalized);
      }
    }
    if (result.length > 100) {
      const message = "Danh sách tối đa 100 tên miền.";
      field.setAttribute("aria-invalid", "true");
      errorElement.textContent = message;
      errorElement.hidden = false;
      field.focus();
      throw new Error(message);
    }
    return result;
  }

  function readInput() {
    if (!form.reportValidity()) throw new Error("Hãy kiểm tra các ô được đánh dấu trước khi tiếp tục.");
    const inputAccount = Number(accountIndex.value);
    if (activeProvider.value === "gemini-web" && (!accountIndex.value.trim() || !Number.isInteger(inputAccount) || inputAccount < 0 || inputAccount > 9)) throw new Error("Chỉ số tài khoản phải là số nguyên từ 0 đến 9.");
    const hasValidAccountInput = accountIndex.value.trim() && Number.isInteger(inputAccount) && inputAccount >= 0 && inputAccount <= 9;
    const account = hasValidAccountInput ? inputAccount : Number(currentSettings.providerConfigs?.["gemini-web"]?.accountIndex ?? currentSettings.accountIndex ?? 0);
    if (fallbackProvider.value === activeProvider.value) throw new Error("Nhà cung cấp dự phòng phải khác nhà cung cấp chính.");
    const providerConfigs = Object.fromEntries(Object.entries(currentSettings.providerConfigs || {}).map(([provider, config]) => [provider, { ...config }]));
    for (const provider of Object.keys(providerInfo)) {
      if (!providerConfigs[provider]) providerConfigs[provider] = { modelId: "auto" };
    }
    draftModelIds[activeProvider.value] = modelId.value || "auto";
    for (const provider of Object.keys(providerInfo)) providerConfigs[provider].modelId = draftModelIds[provider] || providerConfigs[provider].modelId || "auto";
    providerConfigs["gemini-web"].accountIndex = account;
    const minDelay = Number(autoClickMin.value);
    const maxDelay = Number(autoClickMax.value);
    if (!Number.isFinite(minDelay) || minDelay < 0 || minDelay > 10000) throw new Error("Độ trễ tối thiểu phải từ 0 đến 10.000 ms.");
    if (!Number.isFinite(maxDelay) || maxDelay < 0 || maxDelay > 15000) throw new Error("Độ trễ tối đa phải từ 0 đến 15.000 ms.");
    if (maxDelay < minDelay) throw new Error("Độ trễ tối đa phải lớn hơn hoặc bằng độ trễ tối thiểu.");
    return { settings: {
      enabled: enabled.checked,
      fastMode: fastMode.checked,
      activeProvider: activeProvider.value,
      fallbackProvider: fallbackProvider.value,
      providerConfigs,
      accountIndex: account,
      answerMode: answerMode.value,
      focusGuard: focusGuard.checked,
      highlightAnswers: highlightAnswers.checked,
      discreetMode: discreetMode.checked,
      autoClick: autoClick.checked,
      autoClickMinMs: Math.round(minDelay),
      autoClickMaxMs: Math.round(maxDelay),
      allowedDomains: readDomains(domains, domainsError),
      focusExceptions: readDomains(focusExceptions, focusExceptionsError)
    } };
  }

  async function loadSettings() {
    updateControls();
    try {
      applySettings(await send({ type: "GET_SETTINGS" }, "Chưa đọc được cài đặt. Hãy tải lại tiện ích rồi mở lại thiết lập."));
    } catch (error) {
      showStatus(error.message, "error");
    } finally {
      updateControls();
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!ready || busy) return;
    let payload;
    try {
      payload = readInput();
    } catch (error) {
      showStatus(error.message, "error");
      return;
    }
    busy = true;
    updateControls();
    saveButton.textContent = "Đang lưu…";
    showStatus("Đang lưu thiết lập…");
    try {
      applySettings(await send({ type: "SAVE_SETTINGS", ...payload }, "Chưa lưu được thiết lập. Hãy thử lại."));
      showStatus("Đã lưu thiết lập.");
    } catch (error) {
      showStatus(error.message, "error");
    } finally {
      busy = false;
      saveButton.textContent = "Lưu thiết lập";
      updateControls();
    }
  });

  activeProvider.addEventListener("change", () => {
    draftModelIds[lastActiveProvider] = modelId.value || "auto";
    lastActiveProvider = activeProvider.value;
    updateProvider();
  });
  modelId.addEventListener("change", () => { draftModelIds[activeProvider.value] = modelId.value || "auto"; });
  accountIndex.addEventListener("change", () => {
    modelLists.delete("gemini-web");
    draftModelIds["gemini-web"]="auto";
    updateProvider();
  });

  reloadModelsButton.addEventListener("click", async () => {
    if (!ready || busy) return;
    const provider = activeProvider.value;
    const config = { ...(currentSettings.providerConfigs?.[provider] || { modelId: "auto" }), modelId: draftModelIds[provider] || "auto" };
    if (provider === "gemini-web") {
      const selectedAccount = Number(accountIndex.value);
      if (!accountIndex.value.trim() || !Number.isInteger(selectedAccount) || selectedAccount < 0 || selectedAccount > 9) {
        const message = "Chỉ số tài khoản phải là số nguyên từ 0 đến 9.";
        modelStatus.textContent = message;
        showStatus(message, "error");
        accountIndex.focus();
        return;
      }
      config.accountIndex = selectedAccount;
    }
    busy = true;
    updateControls();
    const label = providerInfo[provider]?.label || provider;
    modelStatus.textContent = "Đang tải danh sách model của " + label + "…";
    showStatus("Đang tải model…");
    try {
      const response = await send({ type: "LIST_MODELS", provider, config }, "Chưa tải được danh sách model.");
      if (!Array.isArray(response.models) || response.models.some(model => !model || typeof model.id !== "string" || typeof model.label !== "string")) throw new Error("Danh sách model không hợp lệ.");
      modelLists.set(provider, response.models);
      const selected = provider === activeProvider.value ? (draftModelIds[provider] || modelId.value) : config.modelId;
      renderModels(provider, selected);
      modelStatus.textContent = response.models.length
        ? "Đã tải " + response.models.length + " model cho " + label + "."
        : "Nhà cung cấp này chưa có model dùng được.";
      showStatus(modelStatus.textContent, response.models.length ? "success" : "error");
    } catch (error) {
      modelStatus.textContent = error.message;
      showStatus(error.message, "error");
    } finally {
      busy = false;
      updateControls();
    }
  });

  checkButton.addEventListener("click", async () => {
    if (!ready || busy) return;
    let payload;
    try {
      payload = readInput();
    } catch (error) {
      showStatus(error.message, "error");
      return;
    }
    busy = true;
    updateControls();
    checkButton.textContent = "Đang kiểm tra…";
    showStatus("Đang kiểm tra ngầm với thiết lập đang nhập…");
    try {
      const response = await send({ type: "CHECK_CONNECTION", ...payload }, "Chưa kết nối được với nhà cung cấp đã chọn.");
      const message = typeof response.message === "string" ? response.message.slice(0, 700) : "Kết nối thành công.";
      showStatus(message + " Các thay đổi chưa được lưu.");
    } catch (error) {
      showStatus(error.message, "error");
    } finally {
      busy = false;
      checkButton.textContent = "Kiểm tra kết nối ngầm";
      updateControls();
    }
  });

  for (const [field, errorElement] of [[domains, domainsError], [focusExceptions, focusExceptionsError]]) {
    field.addEventListener("input", () => {
      field.removeAttribute("aria-invalid");
      errorElement.hidden = true;
    });
  }

  loadSettings();
})();

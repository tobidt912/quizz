(() => {
  "use strict";
  if (window !== window.top || location.origin !== "https://gemini.google.com") return;
  const currentAccount=()=>{const match=/^\/(?:u\/([0-9])\/)?app(?:\/|$)/u.exec(location.pathname);return match?Number(match[1]??0):null;};
  let accountIndex=currentAccount();
  if(accountIndex===null) return;
  let models = [];
  let pending = 0;
  let last = "";

  const clean = value => String(value || "").replace(/[\s\u00a0]+/gu, " ").trim();
  function isSelected(element) {
    return element.getAttribute("aria-pressed") === "true" || element.getAttribute("aria-selected") === "true" ||
      element.getAttribute("data-selected") === "true" || element.getAttribute("data-state") === "active";
  }
  function elementModel(element) {
    const label = clean(element.innerText || element.textContent);
    const aria = clean(element.getAttribute("aria-label"));
    const title = clean(element.getAttribute("title"));
    const matches=models.filter(item => item.id !== "auto" && item.available!==false && [label, aria, title].some(value =>
      value.toLocaleLowerCase() === item.label.toLocaleLowerCase() ||
      (value.toLocaleLowerCase().includes("model") && value.toLocaleLowerCase().endsWith(item.label.toLocaleLowerCase()))));
    return matches.length===1?matches[0]:null;
  }
  function sync(model) {
    if (!model) return;
    const signature = `${accountIndex}:${model.id}:${model.label}`;
    if (signature === last) return;
    last = signature;
    chrome.runtime.sendMessage({ type: "SYNC_GEMINI_MODEL_LABEL", accountIndex, modelId: model.id, modelLabel: model.label }).catch(() => {});
  }
  function inspect() {
    const next=currentAccount();
    if(next===null) return;
    if(next!==accountIndex) {accountIndex=next;models=[];last="";loadModels();return;}
    if (!models.length || !document.documentElement) return;
    const matches = [...document.querySelectorAll("button,[role=button],[role=combobox]")].map(element => ({element,model:elementModel(element)})).filter(item=>item.model);
    const selected = matches.find(({element})=>isSelected(element));
    const selector = selected || matches.find(({element})=>element.getAttribute("role")==="combobox"||!!element.getAttribute("aria-haspopup"));
    if (selector) return sync(selector.model);
  }

  function scheduleInspect() {
    if (pending) return;
    pending = requestAnimationFrame(() => { pending = 0; inspect(); });
  }

  async function loadModels() {
    const requestedAccount=accountIndex;
    try {
      const response = await chrome.runtime.sendMessage({ type: "LIST_MODELS", provider: "gemini-web", config: { accountIndex, modelId: "auto" } });
      if (response?.ok && Array.isArray(response.models)&&accountIndex===requestedAccount&&currentAccount()===requestedAccount) {
        models = response.models.filter(model => model && typeof model.id === "string" && typeof model.label === "string");
        scheduleInspect();
      }
    } catch { /* Reading visible model labels is optional; do not touch the page. */ }
  }

  const observer = new MutationObserver(scheduleInspect);
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["aria-pressed", "aria-selected", "data-selected", "data-state", "aria-label", "title"] });
  loadModels();
})();

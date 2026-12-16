export const PROVIDERS = Object.freeze([
  Object.freeze({ id: "gemini-web", label: "Gemini Web" }),
  Object.freeze({ id: "claude-web", label: "Claude Web" })
]);

export const PROVIDER_LABELS = Object.freeze(Object.fromEntries(PROVIDERS.map(({ id, label }) => [id, label])));

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  activeProvider: "gemini-web",
  fallbackProvider: "none",
  providerConfigs: Object.freeze({
    "gemini-web": Object.freeze({ accountIndex: 0, modelId: "auto" }),
    "claude-web": Object.freeze({ modelId: "auto" })
  }),
  provider: "gemini-web",
  accountIndex: 0,
  answerMode: "short", focusGuard: false, focusExceptions: [], opacity: 90, allowedDomains: [], panelPosition: null,
  highlightAnswers: true, autoClick: false, autoClickMinMs: 800, autoClickMaxMs: 2200, discreetMode: false, fastMode: true
});

const PROVIDER_IDS = PROVIDERS.map(({ id }) => id);
const hasProvider = value => PROVIDER_IDS.includes(value);

function defaultProviderConfigs() {
  return {
    "gemini-web": { accountIndex: 0, modelId: "auto" },
    "claude-web": { modelId: "auto" }
  };
}

function normalizeModelId(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 120 || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new Error("Mô hình không hợp lệ.");
  }
  return value.trim();
}

export function normalizeDomains(input) {
  if (!Array.isArray(input) || input.length > 100) throw new Error("Danh sách tối đa 100 tên miền.");
  return [...new Set(input.map(value => {
    if (typeof value !== "string") throw new Error("Tên miền không hợp lệ.");
    const text = value.trim().toLowerCase().replace(/\.$/, "");
    const wildcard = text.startsWith("*.");
    const name = wildcard ? text.slice(2) : text;
    if (!name || /[\s/:?#@\\*]/u.test(name)) throw new Error("Chỉ nhập tên miền, ví dụ example.com hoặc *.example.com.");
    let hostname;
    try { hostname = new URL("https://" + name).hostname; } catch { throw new Error("Tên miền không hợp lệ."); }
    if (hostname.length > 253 || !hostname.split(".").every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) throw new Error("Tên miền không hợp lệ.");
    return (wildcard ? "*." : "") + hostname;
  }))];
}

export function normalizeSettings(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Cài đặt không hợp lệ.");
  const result = { ...DEFAULT_SETTINGS, providerConfigs: defaultProviderConfigs(), allowedDomains: [], focusExceptions: [], panelPosition: null };
  for (const name of ["enabled", "focusGuard", "highlightAnswers", "autoClick", "discreetMode", "fastMode"]) {
    if (input[name] !== undefined && typeof input[name] !== "boolean") throw new Error("Công tắc không hợp lệ.");
    if (input[name] !== undefined) result[name] = input[name];
  }
  const legacyProvider = input.provider;
  if (legacyProvider !== undefined && !hasProvider(legacyProvider)) throw new Error("Nhà cung cấp không hợp lệ.");
  const activeProvider = input.activeProvider ?? legacyProvider ?? "gemini-web";
  if (!hasProvider(activeProvider)) throw new Error("Nhà cung cấp không hợp lệ.");
  result.activeProvider = activeProvider;
  result.provider = activeProvider;

  const fallbackProvider = input.fallbackProvider ?? "none";
  if (fallbackProvider !== "none" && (!hasProvider(fallbackProvider) || fallbackProvider === activeProvider)) throw new Error("Nhà cung cấp dự phòng không hợp lệ.");
  result.fallbackProvider = fallbackProvider;

  if (input.providerConfigs !== undefined && (!input.providerConfigs || typeof input.providerConfigs !== "object" || Array.isArray(input.providerConfigs))) throw new Error("Cấu hình nhà cung cấp không hợp lệ.");
  const configs = defaultProviderConfigs();
  const sourceConfigs = input.providerConfigs || {};
  for (const provider of PROVIDER_IDS) {
    const config = sourceConfigs[provider];
    if (config !== undefined && (!config || typeof config !== "object" || Array.isArray(config))) throw new Error("Cấu hình nhà cung cấp không hợp lệ.");
    if (config?.modelId !== undefined) configs[provider].modelId = normalizeModelId(config.modelId);
  }
  const geminiConfig = configs["gemini-web"];
  const legacyAccount = input.accountIndex;
  const configuredAccount = sourceConfigs["gemini-web"]?.accountIndex;
  const accountIndex = configuredAccount ?? legacyAccount ?? 0;
  if (!Number.isInteger(accountIndex) || accountIndex < 0 || accountIndex > 9) throw new Error("Tài khoản phải từ /u/0 đến /u/9.");
  geminiConfig.accountIndex = accountIndex;
  result.providerConfigs = configs;
  result.accountIndex = accountIndex;
  if (input.modelId !== undefined && sourceConfigs[activeProvider]?.modelId === undefined) {
    result.providerConfigs[activeProvider].modelId = normalizeModelId(input.modelId);
  }
  if (input.answerMode !== undefined) {
    if (!["short", "answer-only"].includes(input.answerMode)) throw new Error("Chế độ trả lời không hợp lệ.");
    result.answerMode = input.answerMode;
  }
  if (input.opacity !== undefined) {
    if (typeof input.opacity !== "number" || !Number.isFinite(input.opacity)) throw new Error("Độ mờ không hợp lệ.");
    result.opacity = Math.round(Math.max(20, Math.min(100, input.opacity)));
  }
  if (input.autoClickMinMs !== undefined) {
    if (typeof input.autoClickMinMs !== "number" || !Number.isFinite(input.autoClickMinMs)) throw new Error("Độ trễ tối thiểu không hợp lệ.");
    result.autoClickMinMs = Math.round(Math.max(0, Math.min(10000, input.autoClickMinMs)));
  }
  if (input.autoClickMaxMs !== undefined) {
    if (typeof input.autoClickMaxMs !== "number" || !Number.isFinite(input.autoClickMaxMs)) throw new Error("Độ trễ tối đa không hợp lệ.");
    result.autoClickMaxMs = Math.round(Math.max(0, Math.min(15000, input.autoClickMaxMs)));
  }
  if (result.autoClickMaxMs < result.autoClickMinMs) {
    result.autoClickMaxMs = result.autoClickMinMs;
  }
  if (input.allowedDomains !== undefined) result.allowedDomains = normalizeDomains(input.allowedDomains);
  if (input.focusExceptions !== undefined) result.focusExceptions = normalizeDomains(input.focusExceptions);
  if (input.panelPosition !== undefined && input.panelPosition !== null) {
    const { x, y } = input.panelPosition;
    if (![x,y].every(n => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100000)) throw new Error("Vị trí bảng không hợp lệ.");
    result.panelPosition = { x: Math.round(x), y: Math.round(y) };
  }
  return result;
}

export function isAllowedUrl(value, settings) {
  let url;
  try { url = new URL(value); } catch { return false; }
  if (!["http:", "https:", "file:"].includes(url.protocol)) return false;
  const domains = settings.allowedDomains || [];
  if (!domains.length) return true;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  return domains.some(domain => domain.startsWith("*.") ? host.endsWith(domain.slice(1)) && host !== domain.slice(2) : host === domain);
}

export async function readSettings(chromeApi = chrome) {
  const stored = await chromeApi.storage.local.get("quizLensSettings");
  const input = stored.quizLensSettings || {};
  let settings;
  try {
    const requestedProvider=input.activeProvider ?? input.provider;
    const activeProvider=hasProvider(requestedProvider)?requestedProvider:"gemini-web";
    const removedProvider=requestedProvider!==undefined&&!hasProvider(requestedProvider);
    const fallbackProvider=!removedProvider&&hasProvider(input.fallbackProvider)&&input.fallbackProvider!==activeProvider?input.fallbackProvider:"none";
    const migrated={...input,activeProvider,provider:activeProvider,fallbackProvider};
    if(removedProvider) delete migrated.modelId;
    settings = normalizeSettings(migrated);
  } catch { settings = normalizeSettings(); }
  return { ok: true, settings };
}

export async function saveSettings(message, chromeApi = chrome) {
  if (message && Object.hasOwn(message, "apiKey")) throw new Error("Không lưu khóa API.");
  const current = await readSettings(chromeApi);
  if (!message?.settings || typeof message.settings !== "object" || Array.isArray(message.settings)) throw new Error("Cài đặt không hợp lệ.");
  const incoming = message.settings;
  if (incoming.providerConfigs !== undefined && (!incoming.providerConfigs || typeof incoming.providerConfigs !== "object" || Array.isArray(incoming.providerConfigs))) throw new Error("Cấu hình nhà cung cấp không hợp lệ.");
  const settings = normalizeSettings({
    ...current.settings,
    ...incoming,
    providerConfigs: incoming.providerConfigs === undefined
      ? {
        ...current.settings.providerConfigs,
        "gemini-web": incoming.accountIndex === undefined
          ? current.settings.providerConfigs["gemini-web"]
          : { ...current.settings.providerConfigs["gemini-web"], accountIndex: incoming.accountIndex }
      }
      : Object.fromEntries(PROVIDER_IDS.map(provider => [provider, {
        ...(current.settings.providerConfigs[provider] || {}),
        ...(incoming.providerConfigs[provider] || {}),
        ...(provider === "gemini-web" && incoming.accountIndex !== undefined && incoming.providerConfigs[provider]?.accountIndex === undefined
          ? { accountIndex: incoming.accountIndex }
          : {})
      }]))
  });
  const stored = { quizLensSettings: settings };
  await chromeApi.storage.local.set(stored);
  return readSettings(chromeApi);
}

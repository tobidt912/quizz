import * as gemini from "./gemini-core.js";

const safeFallbackMessage = "Không thể xác nhận phiên Gemini Web. Kiểm tra kết nối rồi thử lại.";
const safeErrorMessage = error => {
  const message = error instanceof Error ? error.message : "";
  if (!message || message.length > 700 || /(?:token|cookie|secret|password|authorization|bearer)/iu.test(message)) return safeFallbackMessage;
  return message;
};
const settingsFrom = config => {
  const settings = { ...(config || {}) };
  delete settings.signal;
  return settings;
};

function normalizeModels(models) {
  if (!Array.isArray(models)) return [];
  const valid = models.map(model => {
    const row = typeof model === "string" ? { id: model, label: model } : model;
    if (!row || typeof row !== "object" || typeof row.id !== "string" || !row.id.length || row.id.length > 120) return null;
    const label = typeof row.label === "string" && row.label.length > 0 && row.label.length <= 120 ? row.label : row.id;
    const description = typeof row.description === "string" && row.description.length <= 300 ? row.description : "";
    return { id: row.id, label, description, available: row.available !== false };
  }).filter(Boolean);
  return valid;
}

export const geminiWebProvider = Object.freeze({
  async checkSession(config = {}, deps = {}) {
    const check = deps.checkGeminiConnection || gemini.checkGeminiConnection;
    try {
      const result = await check({ settings: settingsFrom(config), signal: deps.signal ?? config.signal }, deps);
      return { ok: result?.ok !== false, message: typeof result?.message === "string" ? result.message : safeFallbackMessage };
    } catch (error) {
      return { ok: false, message: safeErrorMessage(error), ...(error?.code ? { code: error.code } : {}) };
    }
  },

  async listModels(config = {}, deps = {}) {
    const list = deps.listGeminiModels || gemini.listGeminiModels;
    const result = await list({ settings: settingsFrom(config), signal: config.signal }, deps);
    return normalizeModels(Array.isArray(result) ? result : result?.models);
  },

  async probe({ config, signal }, deps = {}) {
    return gemini.probeGemini({ settings: settingsFrom(config), signal }, deps);
  },

  async ask({ prompt, imageBase64 = null, model, config = {}, signal }, deps = {}) {
    const solve = deps.solveWithGemini || gemini.solveWithGemini;
    const imageDataUrl = typeof imageBase64 !== "string" || imageBase64 === "" ? imageBase64 :
      imageBase64.startsWith("data:image/jpeg;base64,") ? imageBase64 : `data:image/jpeg;base64,${imageBase64}`;
    const settings = settingsFrom(config);
    const modelId = typeof model === "string" ? model : model && typeof model.id === "string" ? model.id : undefined;
    if (modelId !== undefined) settings.modelId = modelId;
    const result = await solve({ question: prompt, imageDataUrl, settings, signal }, deps);
    return { ...result, provider: "gemini-web" };
  }
});

import { getProvider as registryGetProvider, listProviderModels as registryListProviderModels } from "./providers/index.js";
import { extractQuestionNumber, normalizeQuestionNumber } from "./question-number.js";
import { buildWebPrompt, parseWebResult, solveWithGemini, checkGeminiConnection, listGeminiModels } from "./providers/gemini-core.js";

export { buildWebPrompt, parseWebResult, solveWithGemini, checkGeminiConnection, listGeminiModels };

const PROVIDER_LABEL = Object.freeze({
  "gemini-web": "Gemini Web",
  "claude-web": "Claude Web"
});
const TRANSIENT_FALLBACK_CODES = new Set(["auth", "timeout", "network", "upload"]);

function selectedProviderSettings(settings = {}, providerId = settings.activeProvider || settings.provider || "gemini-web") {
  const config = settings.providerConfigs?.[providerId] || {};
  return {
    ...config,
    ...(providerId === "gemini-web" && config.accountIndex === undefined ? { accountIndex: settings.accountIndex ?? 0 } : {}),
    answerMode: settings.answerMode || "short"
  };
}

function normalizeProviderResult(response, providerId, fallbackUsed, question="", domNumber=null) {
  if (typeof response === "string") throw new Error("Nhà cung cấp trả về kết quả chưa chuẩn hóa.");
  const result = response?.result && typeof response.result === "object" ? response.result :
    response && typeof response.answer === "string" ? response : null;
  if (!result || typeof result.answer !== "string") throw new Error("Nhà cung cấp trả về kết quả chưa chuẩn hóa.");
  const first=result.answers?.[0];
  const aiNumber=normalizeQuestionNumber(result.questionNumber??response.questionNumber??first?.questionNumber)||
    extractQuestionNumber(first?.questionLabel||"");
  const textNumber=extractQuestionNumber(question);
  const detectedDomNumber=normalizeQuestionNumber(domNumber);
  return {
    ...response,
    result,
    provider: providerId,
    providerLabel: PROVIDER_LABEL[providerId] || providerId,
    fallbackUsed: Boolean(fallbackUsed),
    questionNumber:aiNumber||textNumber||detectedDomNumber,
    questionNumberSource:aiNumber?"ai":textNumber?"text":detectedDomNumber?"dom":"counter"
  };
}

function providerFrom(deps, providerId) {
  return (deps.getProvider || registryGetProvider)(providerId);
}

export async function solveWithAI({ question, questionNumber=null, imageDataUrl = null, settings = {}, signal }, deps = {}) {
  const primaryId = settings.activeProvider || settings.provider || "gemini-web";
  const fallbackId = settings.fallbackProvider || "none";
  const attempt = async providerId => {
    const provider = providerFrom(deps, providerId);
    const config = selectedProviderSettings(settings, providerId);
    const response = await provider.ask({ prompt: question, imageBase64: imageDataUrl, model: config.modelId || "auto", config, signal }, deps);
    return normalizeProviderResult(response, providerId, providerId !== primaryId,question,questionNumber);
  };
  try {
    return await attempt(primaryId);
  } catch (error) {
    if (signal?.aborted || !TRANSIENT_FALLBACK_CODES.has(error?.code) || fallbackId === "none" || fallbackId === primaryId) throw error;
    const fallback = providerFrom(deps, fallbackId);
    const config = selectedProviderSettings(settings, fallbackId);
    try {
    if (typeof fallback.checkSession === "function") {
      const session = await fallback.checkSession(config, { ...deps, signal });
      if (!session?.ok) throw new Error(session?.message || "Phiên AI dự phòng chưa sẵn sàng.");
    }
    const response = await fallback.ask({ prompt: question, imageBase64: imageDataUrl, model: config.modelId || "auto", config, signal }, deps);
    return {...normalizeProviderResult(response, fallbackId, true,question,questionNumber),
      ...(error.code==="upload"?{fallbackReason:String(error.message).replace(/[\u0000-\u001f\u007f]/gu," ").slice(0,400)}:{})};
    } catch(fallbackError) {
      if(error.code!=="upload"||signal?.aborted) throw fallbackError;
      const original=String(error.message).replace(/[\u0000-\u001f\u007f]/gu," ").slice(0,350);
      const reason=fallbackError instanceof Error?fallbackError.message:"Không nhận được phản hồi.";
      throw Object.assign(new Error(original+" · "+(PROVIDER_LABEL[fallbackId]||fallbackId)+" dự phòng: "+reason.slice(0,350)),{code:fallbackError?.code||"fallback"});
    }
  }
}

export async function listModelsForProvider(providerId, config = {}, deps = {}) {
  const models = await (deps.listProviderModels || registryListProviderModels)(providerId, config, deps);
  if (!Array.isArray(models)) throw new Error("Nhà cung cấp chưa trả danh sách model hợp lệ.");
  return models;
}

export async function checkProviderConnection({ settings = {}, signal }, deps = {}) {
  const now = deps.now || Date.now;
  const startedAt = now();
  const providerId = settings.activeProvider || settings.provider || "gemini-web";
  const provider = providerFrom(deps, providerId);
  const config = selectedProviderSettings(settings, providerId);
  let response;
  if (typeof provider.probe === "function") {
    response = await provider.probe({ config, signal }, deps);
  } else {
    if (typeof provider.checkSession !== "function") throw new Error("Nhà cung cấp chưa hỗ trợ kiểm tra phiên.");
    const session = await provider.checkSession(config, { ...deps, signal });
    if (!session?.ok) {
      throw Object.assign(new Error(session?.message || "Chưa xác thực được phiên đăng nhập."), { code: session?.code || "auth" });
    }
    if (session.sessionOnly) return { ok: true, provider: providerId, sessionOnly: true, message: session.message };
    if (typeof provider.ask !== "function") throw new Error("Nhà cung cấp chưa hỗ trợ gửi câu hỏi thử.");
    response = await provider.ask({ prompt: "Chỉ trả lời đúng 2 ký tự: OK", imageBase64: null, model: config.modelId || "auto", config, signal }, deps);
  }
  const answer = response?.result?.answer ?? response?.answer;
  if (typeof answer !== "string" || !answer.trim()) throw new Error("Phiên đã xác thực nhưng phản hồi thử không có nội dung.");
  if (answer.trim().toLocaleUpperCase() !== "OK") throw new Error(`${PROVIDER_LABEL[providerId] || providerId} đã phản hồi nhưng câu trả lời thử không đúng “OK”. Hãy thử lại hoặc kiểm tra model đang chọn.`);
  const elapsedMs = Math.max(0, now() - startedAt);
  const modelLabel = response.modelLabel || response.model || (config.modelId && config.modelId !== "auto" ? config.modelId : "Mặc định tài khoản");
  const account = providerId === "gemini-web" ? ` (/u/${config.accountIndex ?? 0})` : "";
  const cleanAnswer = answer.trim().replace(/[\r\n"]+/gu, " ").slice(0, 120);
  const shownModel = response.modelId === "auto" || modelLabel === "Mặc định tài khoản" ? "Mặc định tài khoản" : modelLabel + " (đã gửi)";
  return { ok: true, provider: providerId, providerLabel: PROVIDER_LABEL[providerId] || providerId,
    accountIndex: providerId === "gemini-web" ? config.accountIndex ?? 0 : null, model: modelLabel,
    modelId: response.modelId || config.modelId || "auto", response: cleanAnswer, elapsedMs,
    message: `${PROVIDER_LABEL[providerId] || providerId}${account} · Kết nối thành công · Model: ${shownModel} · Phản hồi: "${cleanAnswer}" (${elapsedMs} ms)` };
}

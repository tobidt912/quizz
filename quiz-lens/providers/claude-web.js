import { buildWebPrompt, parseWebResult } from "./gemini-core.js";
import { imageInput } from "./image-input.js";

const ORGANIZATIONS_URL = "https://claude.ai/api/organizations";
const MODEL_CACHE_TTL = 2 * 60 * 1000;
const CONVERSATION_CACHE_TTL = 24 * 60 * 60 * 1000;
const DEFAULT_MODEL = Object.freeze({ id: "auto", label: "Tự động (model mặc định Claude)", description: "Dùng model mặc định của Claude Web.", available: true });
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/u;
const ID = /^[A-Za-z0-9_-]{1,128}$/u;
const fail = (stage, status, detail) => {
  const error = new Error(`${stage}: HTTP ${status}${status === 401 ? " — phiên Claude đã hết hạn; hãy tự tải lại claude.ai rồi thử lại." : status === 403 ? " — Claude từ chối yêu cầu hoặc yêu cầu xác minh trình duyệt; hãy tự tải lại claude.ai." : detail ? " — " + detail : ""}`);
  error.code = status === 401 || status === 403 ? "auth" : status === 429 ? "quota" : status >= 500 ? "server" : "protocol";
  error.status = status;
  return error;
};
const conversationKey = orgId => `quizLensClaudeConversation:${orgId}`;
const safeLabel = value => typeof value === "string" && value.trim() && value.length <= 120 && !/[\u0000-\u001f\u007f\u2028\u2029]/u.test(value) ? value.trim() : "";
const safeId = value => typeof value === "string" && MODEL_ID.test(value) ? value : "";
const resolveFetch = deps => deps.fetchImpl || globalThis.fetch;
const resolveStorage = deps => deps.storage || deps.sessionStorage || globalThis.chrome?.storage?.session;
const now = deps => (deps.now || Date.now)();

function organizationFrom(value) {
  const rows = Array.isArray(value) ? value : Array.isArray(value?.organizations) ? value.organizations :
    value && typeof value === "object" ? [value] : [];
  return rows.map(row => ({
    id: row?.uuid || row?.organization_id || row?.id,
    raw: row
  })).find(row => typeof row.id === "string" && ID.test(row.id)) || null;
}

function modelRowsFrom(value) {
  const roots = [];
  const add = candidate => { if (Array.isArray(candidate)) roots.push(candidate); };
  if (Array.isArray(value)) add(value);
  add(value?.models); add(value?.available_models); add(value?.model_configs);
  for (const organization of Array.isArray(value) ? value : Array.isArray(value?.organizations) ? value.organizations : [value]) {
    add(organization?.models); add(organization?.available_models); add(organization?.model_configs);
  }
  const seen = new Set();
  const models = [];
  for (const rows of roots) {
    for (const row of rows) {
      const id = safeId(typeof row === "string" ? row : row?.id || row?.model || row?.model_id || row?.slug || row?.value);
      if (!id || seen.has(id)) continue;
      const label = safeLabel(typeof row === "string" ? row : row?.display_name || row?.name || row?.label || row?.title) || id;
      seen.add(id);
      models.push({ id, label, description: "Model được báo bởi phiên Claude Web.", available: row?.available !== false && row?.disabled !== true });
    }
  }
  return [DEFAULT_MODEL, ...models];
}

async function readBounded(response, limit = 1_000_000) {
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let result = "";
    let bytes = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > limit) {
          await reader.cancel();
          throw new Error("Claude response exceeded size limit.");
        }
        result += decoder.decode(chunk.value, { stream: true });
      }
      return result + decoder.decode();
    } finally { reader.releaseLock(); }
  }
  const result = await response.text();
  if (result.length > limit) throw new Error("Claude response exceeded size limit.");
  return result;
}

async function requestJson(url, { method = "GET", body, formData, signal, stage }, deps) {
  const fetchImpl = resolveFetch(deps);
  if (typeof fetchImpl !== "function") throw new Error("Claude Web không có fetch trong Service Worker.");
  let response;
  try {
    response = await fetchImpl(url, {
      method, credentials: "include", cache: "no-store", redirect: "manual", signal,
      headers: { Accept: "application/json", ...(body === undefined || formData ? {} : { "Content-Type": "application/json" }) },
      ...(formData ? {body:formData} : body === undefined ? {} : { body: JSON.stringify(body) })
    });
  } catch (error) {
    if (signal?.aborted) throw Object.assign(new Error("Đã hủy yêu cầu Claude Web."), { code: "cancelled" });
    throw Object.assign(new Error(`${stage}: không kết nối được tới Claude Web.`), { code: "network" });
  }
  if (!response?.ok) throw fail(stage, Number(response?.status) || 0);
  let text;
  try { text = await readBounded(response); } catch { throw new Error(`${stage}: phản hồi Claude quá lớn hoặc không đọc được.`); }
  try { return text ? JSON.parse(text) : {}; } catch { throw new Error(`${stage}: phản hồi JSON không hợp lệ.`); }
}

async function getOrganization(config = {}, deps = {}) {
  if(config.refreshOrganization!==true) {
    const storage=resolveStorage(deps);
    try {
      const cached=(await storage?.get?.("quizLensClaudeSession"))?.quizLensClaudeSession;
      if(cached&&typeof cached.organizationId==="string"&&ID.test(cached.organizationId)&&Number.isFinite(cached.checkedAt)&&
        cached.checkedAt<=now(deps)&&now(deps)-cached.checkedAt<MODEL_CACHE_TTL&&Array.isArray(cached.models)) return {id:cached.organizationId,models:cached.models};
    } catch { /* Refresh from the authenticated organization endpoint. */ }
  }
  const rows = await requestJson(ORGANIZATIONS_URL, { signal: config.signal, stage: "Claude session" }, deps);
  const organization = organizationFrom(rows);
  if (!organization) throw new Error("Claude session: phản hồi /api/organizations không có organization_id hợp lệ.");
  const models = modelRowsFrom(organization.raw);
  const storage = resolveStorage(deps);
  try {
    await storage?.set?.({ quizLensClaudeSession: { organizationId: organization.id, models, checkedAt: now(deps) } });
  } catch { /* Organization cache is optional; never persist authentication material. */ }
  return { id: organization.id, models };
}

async function ensureConversation(organization, modelId, config = {}, deps = {}) {
  const storage = resolveStorage(deps);
  const key = conversationKey(organization.id);
  try {
    const cached = (await storage?.get?.(key))?.[key];
    if (cached && cached.organizationId === organization.id && typeof cached.conversationId === "string" && ID.test(cached.conversationId) &&
      Number.isFinite(cached.createdAt) && now(deps) - cached.createdAt < CONVERSATION_CACHE_TTL && cached.modelId === (modelId || "auto")) return cached.conversationId;
  } catch { /* Create a conversation if the session cache is unavailable. */ }
  const uuid = globalThis.crypto?.randomUUID?.();
  if (!uuid) throw new Error("Claude Web: không tạo được mã hội thoại.");
  const created = await requestJson(`https://claude.ai/api/organizations/${encodeURIComponent(organization.id)}/chat_conversations`, {
    method: "POST", signal: config.signal, stage: "Claude create conversation",
    body: { name: "Quiz Lens", uuid, include_in_recent_chats: false, ...(modelId && modelId !== "auto" ? { model: modelId } : {}) }
  }, deps);
  const conversationId = created?.uuid || created?.conversation_uuid || created?.id;
  if (typeof conversationId !== "string" || !ID.test(conversationId)) throw new Error("Claude create conversation: phản hồi thiếu conversation ID hợp lệ.");
  try { await storage?.set?.({ [key]: { organizationId: organization.id, conversationId, modelId:modelId||"auto", createdAt: now(deps) } }); } catch { /* Reuse cache is an optimization only. */ }
  return conversationId;
}

function parseSse(raw) {
  let answer = "";
  for (const block of raw.split(/\r?\n\r?\n/u)) {
    const lines=block.split(/\r?\n/u);
    const eventName=lines.find(line=>line.startsWith("event:"))?.slice(6).trim();
    const text=lines.filter(line=>line.startsWith("data:")).map(line=>line.slice(5).trimStart()).join("\n").trim();
    if (!text || text === "[DONE]") continue;
    let payload;
    try { payload = JSON.parse(text); } catch {throw Object.assign(new Error("Claude completion: JSON SSE không hợp lệ."),{code:"protocol"});}
    const type=eventName||payload.type;
    if(type==="error"||payload.error) throw Object.assign(new Error("Claude completion: dịch vụ trả lỗi trong luồng SSE."),{code:"server"});
    if ((type === "completion" || !type) && typeof payload?.completion === "string") {
      answer += payload.completion;
    } else if (type === "content_block_delta" && typeof payload?.delta?.text === "string") {
      answer += payload.delta.text;
    }
  }
  return answer.trim();
}

async function withRequest(signal,deps,operation) {
  if(signal?.aborted) throw Object.assign(new Error("Đã hủy yêu cầu Claude Web."),{code:"cancelled"});
  const controller=new AbortController();
  let rejectStopped;
  const stopped=new Promise((_resolve,reject)=>{rejectStopped=reject;});
  const stop=code=>{
    controller.abort();
    rejectStopped(Object.assign(new Error(code==="timeout"?"Claude request: quá thời gian chờ.":"Đã hủy yêu cầu Claude Web."),{code}));
  };
  const abort=()=>stop("cancelled");
  signal?.addEventListener("abort",abort,{once:true});
  const timeout=Number.isFinite(deps.timeoutMs)&&deps.timeoutMs>0?Math.min(deps.timeoutMs,110000):85000;
  const timer=setTimeout(()=>stop("timeout"),timeout);
  try {return await Promise.race([Promise.resolve().then(()=>operation(controller.signal)),stopped]);}
  finally {clearTimeout(timer);signal?.removeEventListener("abort",abort);}
}

async function readSseResponse(url, body, config, deps) {
  const fetchImpl = resolveFetch(deps);
  if (typeof fetchImpl !== "function") throw new Error("Claude Web không có fetch trong Service Worker.");
  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST", credentials: "include", cache: "no-store", redirect: "manual", signal: config.signal,
      headers: { Accept: "text/event-stream", "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
  } catch {
    if (config.signal?.aborted) throw Object.assign(new Error("Đã hủy yêu cầu Claude Web."), { code: "cancelled" });
    throw Object.assign(new Error("Claude completion: không kết nối được tới Claude Web."), { code: "network" });
  }
  if (!response?.ok) throw fail("Claude completion", Number(response?.status) || 0);
  const text = await readBounded(response, 2_000_000).catch(() => { throw new Error("Claude completion: luồng SSE quá lớn hoặc không đọc được."); });
  const answer = parseSse(text);
  if (!answer) throw new Error("Claude completion: không có event completion hoặc content_block_delta với nội dung.");
  return answer;
}

export const claudeWebProvider = Object.freeze({
  async checkSession(config = {}, deps = {}) {
    try {
      await withRequest(config.signal??deps.signal,deps,signal=>getOrganization({ ...config,signal,refreshOrganization:true },deps));
      return { ok: true, message: "Đã nhận diện phiên Claude Web." };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Claude session: lỗi không xác định.";
      return { ok: false, message: message.slice(0, 350), ...(error?.code ? { code: error.code } : {}) };
    }
  },

  async listModels(config = {}, deps = {}) {
    return withRequest(config.signal??deps.signal,deps,async signal=>(await getOrganization({ ...config,signal,refreshOrganization:true },deps)).models);
  },

  async probe({config={},signal},deps={}) {
    return generate({prompt:"Chỉ trả lời đúng 2 ký tự: OK",model:config.modelId||"auto",config:{...config,refreshOrganization:true},signal},deps,true);
  },

  async ask(input,deps={}) {
    return generate(input,deps,false);
  }
});

async function generate({ prompt, imageBase64 = null, model = "auto", config = {}, signal }, deps = {}, probe=false) {
    if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 12000) throw new Error("Câu hỏi Claude không hợp lệ hoặc quá dài.");
    return withRequest(signal??config.signal??deps.signal,deps,async signal=>{
    const image=await imageInput(imageBase64,deps);
    const organization = await getOrganization({ ...config, signal }, deps);
    const selected = organization.models.find(item => item.id === model && item.available);
    if (model !== "auto" && !selected) throw Object.assign(new Error("Claude Web: model đã chọn không có trong danh sách của phiên. Tải lại danh sách model."),{code:"model"});
    const modelId = model === "auto" ? "" : model;
    const files=[];
    if(image) {
      try {
        const formData=new FormData();
        formData.append("file",image.blob,image.filename);
        const uploaded=await requestJson(`https://claude.ai/api/${encodeURIComponent(organization.id)}/upload`,
          {method:"POST",formData,signal,stage:"Claude upload"},deps);
        if(signal.aborted) throw Object.assign(new Error("Đã hủy yêu cầu Claude Web."),{code:"cancelled"});
        if(typeof uploaded?.file_uuid!=="string"||!ID.test(uploaded.file_uuid)) {
          throw new Error("Claude upload: phản hồi thiếu mã tệp hợp lệ.");
        }
        files.push(uploaded.file_uuid);
      } catch(error) {
        if(signal.aborted||error?.code==="cancelled") {
          throw Object.assign(new Error("Đã hủy yêu cầu Claude Web."),{code:"cancelled"});
        }
        const failure=error instanceof Error?error:new Error("Claude upload: không tải được ảnh.");
        failure.code="upload";
        failure.stage="upload";
        throw failure;
      }
    }
    const conversationId = await ensureConversation(organization, modelId, { ...config, signal }, deps);
    const completion = await readSseResponse(
      `https://claude.ai/api/organizations/${encodeURIComponent(organization.id)}/chat_conversations/${encodeURIComponent(conversationId)}/completion`,
      { rendering_mode: "raw", files, timezone: "UTC", ...(modelId?{model:modelId}:{}),
        prompt: probe?prompt:buildWebPrompt(prompt,"background",config.answerMode).prompt, attachments: [] },
      { ...config, signal }, deps
    );
    const result=probe?null:parseWebResult(completion);
    if(result&&config.answerMode==="answer-only") {
      result.explanation="";
      if(result.answers) result.answers=result.answers.map(row=>({...row,explanation:""}));
    }
    return {
      ...(probe?{answer:completion}:result),
      modelId: modelId || "auto",
      modelLabel: selected?.label || "Mặc định tài khoản Claude",
      provider: "claude-web"
    };
    });
}

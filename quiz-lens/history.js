export const HISTORY_KEY = "quizLensHistory";
export const MAX_HISTORY_ITEMS = 100;

function sanitizeString(value, limit) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, "").trim().slice(0, limit);
}

function hostFromUrl(value) {
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function resolveStorage(chromeApi) {
  const session = chromeApi?.storage?.session;
  return session && typeof session.get === "function" && typeof session.set === "function" ? session : null;
}

export function normalizeHistoryEntry(input = {}) {
  const answer = sanitizeString(input.answer, 5000);
  if (!answer) return null;
  const url = sanitizeString(input.url, 1000);
  const id = sanitizeString(input.id, 120) || (globalThis.crypto?.randomUUID?.() ?? `h-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const timestamp = Number.isFinite(input.timestamp) ? input.timestamp : Date.now();
  return {
    id,
    timestamp,
    url,
    host: sanitizeString(input.host, 253) || hostFromUrl(url),
    platform: sanitizeString(input.platform, 40) || "generic",
    questionNumber: sanitizeString(String(input.questionNumber ?? ""), 10),
    questionLabel: sanitizeString(input.questionLabel, 80),
    question: sanitizeString(input.question, 1000),
    answer,
    explanation: sanitizeString(input.explanation, 3200),
    confidence: ["high", "medium", "low"].includes(input.confidence) ? input.confidence : "low",
    provider: sanitizeString(input.provider, 40) || "gemini-web",
    providerLabel: sanitizeString(input.providerLabel, 60) || "Gemini Web",
    modelLabel: sanitizeString(input.modelLabel, 120) || "Mặc định tài khoản"
  };
}

export async function readHistory(chromeApi = chrome, { query = "", limit = MAX_HISTORY_ITEMS } = {}) {
  const storage = resolveStorage(chromeApi);
  let items = [];
  try {
    const raw = (await storage?.get?.(HISTORY_KEY))?.[HISTORY_KEY];
    if (Array.isArray(raw)) {
      items = raw.map(normalizeHistoryEntry).filter(Boolean);
    }
  } catch {
    items = [];
  }
  const total = items.length;
  const term = sanitizeString(query, 200).toLowerCase();
  const filtered = term
    ? items.filter(item =>
      item.question.toLowerCase().includes(term) ||
      item.answer.toLowerCase().includes(term) ||
      item.explanation.toLowerCase().includes(term) ||
      item.questionLabel.toLowerCase().includes(term) ||
      item.host.toLowerCase().includes(term) ||
      item.platform.toLowerCase().includes(term)
    )
    : items;
  const max = Number.isInteger(limit) && limit > 0 ? Math.min(limit, MAX_HISTORY_ITEMS) : MAX_HISTORY_ITEMS;
  return { ok: true, items: filtered.slice(0, max), total };
}

export async function recordHistoryEntry(input, chromeApi = chrome) {
  const entry = normalizeHistoryEntry(input);
  if (!entry) return null;
  const storage = resolveStorage(chromeApi);
  if (!storage?.get || !storage?.set) return entry;
  try {
    const existingRaw = (await storage.get(HISTORY_KEY))?.[HISTORY_KEY];
    const existing = Array.isArray(existingRaw) ? existingRaw.map(normalizeHistoryEntry).filter(Boolean) : [];
    const deduped = existing.filter(item =>
      !(item.url === entry.url && item.question === entry.question && item.answer === entry.answer)
    );
    const next = [entry, ...deduped].slice(0, MAX_HISTORY_ITEMS);
    await storage.set({ [HISTORY_KEY]: next });
  } catch {
    // Session history persistence is best-effort and never blocks solving.
  }
  return entry;
}

export async function clearHistory(chromeApi = chrome) {
  const storage = resolveStorage(chromeApi);
  try {
    await storage?.set?.({ [HISTORY_KEY]: [] });
  } catch {
    // Ignore when storage is unavailable.
  }
  return { ok: true, items: [], total: 0 };
}

export function formatHistoryExport(items = [], format = "markdown") {
  const rows = Array.isArray(items) ? items.map(normalizeHistoryEntry).filter(Boolean) : [];
  if (format === "json") {
    return {
      format: "json",
      mimeType: "application/json",
      filename: "quiz-lens-history.json",
      content: JSON.stringify({ exportedAt: new Date().toISOString(), count: rows.length, items: rows }, null, 2)
    };
  }
  const lines = [
    "# Quiz Lens — Lịch sử đáp án",
    "",
    `Tổng số mục: ${rows.length}`,
    ""
  ];
  rows.forEach((item, index) => {
    const title = item.questionLabel || (item.questionNumber ? `Câu ${item.questionNumber}` : `Mục #${index + 1}`);
    lines.push(`## ${index + 1}. ${title}${item.host ? ` (${item.host})` : ""}`);
    if (item.question) {
      lines.push("", "**Câu hỏi:**", "", item.question);
    }
    lines.push("", "**Đáp án:**", "", item.answer);
    if (item.explanation) {
      lines.push("", "**Giải thích:**", "", item.explanation);
    }
    lines.push("", `_Nguồn: ${item.providerLabel} · ${item.modelLabel}_`, "");
  });
  return {
    format: "markdown",
    mimeType: "text/markdown;charset=utf-8",
    filename: "quiz-lens-history.md",
    content: lines.join("\n")
  };
}

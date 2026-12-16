const MAX_VIEWPORT_SIDE = 25000;
const MAX_BITMAP_PIXELS = 16 * 1024 * 1024;
const MAX_INPUT_URL_CHARS = 16 * 1024 * 1024;
const MAX_OUTPUT_URL_CHARS = 4 * 1024 * 1024;
const MAX_OUTPUT_SIDE = 1280;
const FAST_OUTPUT_SIDE = 1024;

export function normalizeRegion(region, viewport) {
  if (!region || !viewport || typeof region !== "object" || typeof viewport !== "object") {
    throw new Error("Chưa xác định được vùng câu hỏi cần chụp.");
  }
  const numbers = [region.x, region.y, region.width, region.height, viewport.width, viewport.height];
  if (!numbers.every((value) => typeof value === "number" && Number.isFinite(value))) {
    throw new Error("Kích thước vùng câu hỏi không hợp lệ.");
  }
  if (viewport.width < 1 || viewport.height < 1 || viewport.width > MAX_VIEWPORT_SIDE || viewport.height > MAX_VIEWPORT_SIDE || region.width < 4 || region.height < 4) {
    throw new Error("Vùng câu hỏi quá nhỏ hoặc kích thước màn hình không hợp lệ.");
  }
  const right = region.x + region.width;
  const bottom = region.y + region.height;
  if (region.x < -1 || region.y < -1 || right > viewport.width + 1 || bottom > viewport.height + 1) {
    throw new Error("Câu hỏi chưa nằm trọn trong vùng đang hiển thị. Cuộn để thấy đủ câu hỏi và các lựa chọn rồi thử lại.");
  }
  const x = Math.max(0, region.x);
  const y = Math.max(0, region.y);
  const width = Math.min(viewport.width, right) - x;
  const height = Math.min(viewport.height, bottom) - y;
  if (width < 4 || height < 4) throw new Error("Vùng câu hỏi không đủ lớn để đọc ảnh.");
  return { x, y, width, height };
}

async function assertActiveTab(sourceTabId, windowId, chromeApi) {
  const tabs = await chromeApi.tabs.query({ active: true, windowId });
  const active = tabs[0];
  if (active?.id !== sourceTabId || active?.windowId !== windowId) {
    throw new Error("Tab bài đã thay đổi. Quay lại câu hỏi rồi thử chụp lại.");
  }
}

function decodeJpeg(dataUrl) {
  if (typeof dataUrl !== "string" || dataUrl.length > MAX_INPUT_URL_CHARS || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(dataUrl)) {
    throw new Error("Ảnh chụp trình duyệt không hợp lệ hoặc quá lớn.");
  }
  const encoded = dataUrl.slice(dataUrl.indexOf(",") + 1);
  let binary;
  try { binary = atob(encoded); }
  catch { throw new Error("Không giải mã được ảnh chụp trình duyệt."); }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: "image/jpeg" });
}

function encodeBase64(bytes) {
  const chunks = [];
  for (let start = 0; start < bytes.length; start += 16384) {
    chunks.push(String.fromCharCode(...bytes.subarray(start, start + 16384)));
  }
  return btoa(chunks.join(""));
}

export async function captureQuestionImage({ sourceTabId, windowId, region, viewport, fast = false }, chromeApi = chrome) {
  if (!Number.isInteger(sourceTabId) || sourceTabId < 0 || !Number.isInteger(windowId) || windowId < 0) {
    throw new Error("Tab bài không hợp lệ để chụp câu hỏi.");
  }
  const crop = normalizeRegion(region, viewport);
  await assertActiveTab(sourceTabId, windowId, chromeApi);
  const captured = await chromeApi.tabs.captureVisibleTab(windowId, { format: "jpeg", quality: fast ? 60 : 68 });
  await assertActiveTab(sourceTabId, windowId, chromeApi);
  let bitmap;
  try {
    bitmap = await createImageBitmap(decodeJpeg(captured));
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > MAX_BITMAP_PIXELS) {
      throw new Error("Ảnh màn hình quá lớn. Giảm kích thước cửa sổ hoặc độ phóng đại rồi thử lại.");
    }
    const scaleX = bitmap.width / viewport.width;
    const scaleY = bitmap.height / viewport.height;
    const left = Math.max(0, Math.floor(crop.x * scaleX));
    const top = Math.max(0, Math.floor(crop.y * scaleY));
    const right = Math.min(bitmap.width, Math.ceil((crop.x + crop.width) * scaleX));
    const bottom = Math.min(bitmap.height, Math.ceil((crop.y + crop.height) * scaleY));
    const sourceWidth = right - left;
    const sourceHeight = bottom - top;
    if (sourceWidth < 2 || sourceHeight < 2) throw new Error("Vùng ảnh câu hỏi quá nhỏ để đọc.");
    const maxSide = fast ? FAST_OUTPUT_SIDE : MAX_OUTPUT_SIDE;
    const resize = Math.min(1, maxSide / sourceWidth, maxSide / sourceHeight);
    const outputWidth = Math.max(1, Math.round(sourceWidth * resize));
    const outputHeight = Math.max(1, Math.round(sourceHeight * resize));
    const canvas = new OffscreenCanvas(outputWidth, outputHeight);
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Trình duyệt chưa hỗ trợ cắt ảnh câu hỏi.");
    context.drawImage(bitmap, left, top, sourceWidth, sourceHeight, 0, 0, outputWidth, outputHeight);
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: fast ? 0.68 : 0.74 });
    if (blob.size > 3 * 1024 * 1024) throw new Error("Ảnh câu hỏi quá lớn. Thu nhỏ vùng câu hỏi rồi thử lại.");
    const dataUrl = "data:image/jpeg;base64," + encodeBase64(new Uint8Array(await blob.arrayBuffer()));
    if (dataUrl.length > MAX_OUTPUT_URL_CHARS) throw new Error("Ảnh câu hỏi vượt giới hạn 4 MB.");
    await assertActiveTab(sourceTabId, windowId, chromeApi);
    return dataUrl;
  } catch (error) {
    if (error instanceof Error && /^(Ảnh|Vùng|Trình duyệt|Tab bài)/.test(error.message)) throw error;
    throw new Error("Không tạo được ảnh riêng của câu hỏi. Cuộn để thấy đủ câu rồi thử lại.");
  } finally {
    bitmap?.close();
  }
}

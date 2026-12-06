import test from "node:test";
import assert from "node:assert/strict";
import { claudeWebProvider as provider } from "../providers/claude-web.js";

const image = "data:image/jpeg;base64,/9j/2Q==";
const uploadUrl = "https://claude.ai/api/org-synthetic/upload";
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { "Content-Type": "application/json" }
});

function fixture(upload) {
  const calls = [];
  const deps = {
    imageDimensions: { width: 1, height: 1 },
    async fetchImpl(url, options) {
      calls.push({ url, options });
      if (url === "https://claude.ai/api/organizations") return json([{ uuid: "org-synthetic" }]);
      if (String(url).endsWith("/upload")) return upload(url, options);
      if (url === "https://claude.ai/api/organizations/org-synthetic/chat_conversations") {
        return json({ uuid: "conversation-synthetic" }, 201);
      }
      if (url === "https://claude.ai/api/organizations/org-synthetic/chat_conversations/conversation-synthetic/completion") {
        return new Response('event: completion\ndata: {"completion":"B"}\n\n');
      }
      throw new Error("Unexpected destination in fixture");
    }
  };
  return { deps, calls };
}

test("Claude image upload uses /api/{orgId}/upload with named multipart bytes before completion", async () => {
  const { deps, calls } = fixture((url, options) => {
    assert.equal(url, uploadUrl);
    assert.equal(options.method, "POST");
    assert.equal(options.credentials, "include");
    assert.equal(options.redirect, "manual");
    assert.ok(options.body instanceof FormData);
    assert.equal(Object.keys(options.headers).some(name => name.toLowerCase() === "content-type"), false);
    assert.equal(options.body.get("file").name, "question.jpg");
    assert.equal(options.body.get("file").type, "image/jpeg");
    return json({ file_uuid: "image-synthetic" });
  });
  const actual = await provider.ask({ prompt: "Giải ảnh", imageBase64: image }, deps);
  assert.equal(actual.answer, "B");
  const uploaded = calls.find(call => call.url === uploadUrl);
  assert.deepEqual([...new Uint8Array(await uploaded.options.body.get("file").arrayBuffer())], [255, 216, 255, 217]);
  const completion = calls.find(call => call.url.endsWith("/completion"));
  assert.deepEqual(JSON.parse(completion.options.body).files, ["image-synthetic"]);
  assert.equal(calls.filter(call => call.url.endsWith("/upload")).length, 1);
});

test("Claude upload HTTP failures expose a fallback-specific code, stage and status without response data", async () => {
  for (const status of [401, 403, 404, 415, 429, 500]) {
    const { deps, calls } = fixture(() => json({ private: "synthetic-private-upload-body" }, status));
    await assert.rejects(provider.ask({ prompt: "Giải ảnh", imageBase64: image }, deps), error => {
      assert.equal(error.code, "upload");
      assert.equal(error.stage, "upload");
      assert.equal(error.status, status);
      assert.match(error.message, new RegExp("Claude upload: HTTP " + status));
      assert.doesNotMatch(error.message, /synthetic-private-upload-body/);
      return true;
    });
    assert.equal(calls.some(call => call.url.endsWith("/chat_conversations") || call.url.endsWith("/completion")), false);
  }
});

test("Claude malformed upload acknowledgements keep errors at upload stage and never create a conversation", async () => {
  for (const acknowledgement of [
    () => new Response("synthetic-private-invalid-json"),
    () => json({ file_uuid: "" }),
    () => json({ file_uuid: "../invalid-id" }),
    () => json({ another_field: "synthetic-private-acknowledgement" })
  ]) {
    const { deps, calls } = fixture(acknowledgement);
    await assert.rejects(provider.ask({ prompt: "Giải ảnh", imageBase64: image }, deps), error =>
      error.code === "upload" && error.stage === "upload" && !/synthetic-private/.test(error.message));
    assert.equal(calls.some(call => call.url.endsWith("/chat_conversations") || call.url.endsWith("/completion")), false);
  }
});

test("Claude upload network failures are safe fallback errors", async () => {
  const { deps } = fixture(() => { throw new Error("synthetic-private-network-detail"); });
  await assert.rejects(provider.ask({ prompt: "Giải ảnh", imageBase64: image }, deps), error =>
    error.code === "upload" && error.stage === "upload" && /Claude upload/.test(error.message) &&
    !error.message.includes("synthetic-private-network-detail"));
});

test("Claude cancellation during upload remains cancelled and never advances the conversation", async () => {
  const controller = new AbortController();
  const { deps, calls } = fixture(() => {
    controller.abort();
    return json({ file_uuid: "late-image-synthetic" });
  });
  await assert.rejects(provider.ask({ prompt: "Giải ảnh", imageBase64: image, signal: controller.signal }, deps), error =>
    error.code === "cancelled");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.some(call => call.url.endsWith("/chat_conversations") || call.url.endsWith("/completion")), false);
});

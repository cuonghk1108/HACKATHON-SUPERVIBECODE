import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createWorker } from "tesseract.js";
import "./prepare-chat-ocr.mjs";

const worker = await createWorker("vie", 1, {
  langPath: fileURLToPath(new URL("../public/chat-ocr/", import.meta.url)), cacheMethod: "none",
});
try {
  const image = fileURLToPath(new URL("../../fixtures/ai05/chat-mau.png", import.meta.url));
  const { data } = await worker.recognize(image);
  assert.equal(data.text.trim().replace(/\s+/g, " "), "Mai trả trước 20 triệu, phần còn lại tuần sau.");
  console.log(JSON.stringify({ message: data.text.trim() }));
} finally {
  await worker.terminate();
}

import { copyFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const target = new URL("../public/chat-ocr/", import.meta.url);
await mkdir(target, { recursive: true });
for (const path of [
  "tesseract.js/dist/worker.min.js",
  "tesseract.js-core/tesseract-core-lstm.wasm.js",
  "@tesseract.js-data/vie/4.0.0_best_int/vie.traineddata.gz",
]) {
  await copyFile(require.resolve(path), fileURLToPath(new URL(path.split("/").pop(), target)));
}

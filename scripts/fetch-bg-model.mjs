// Downloads the background-removal model and ONNX runtime once, so the site
// serves them itself instead of depending on IMG.LY's CDN at runtime.
// Usage: node scripts/fetch-bg-model.mjs
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '1.7.0';
const SOURCE = `https://staticimgly.com/@imgly/background-removal-data/${VERSION}/dist/`;
// Only what the app uses: the small quantized model on the CPU (wasm) backend.
const KEEP = ['/models/isnet_quint8', '/onnxruntime-web/ort-wasm-simd-threaded.wasm', '/onnxruntime-web/ort-wasm-simd-threaded.mjs'];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'frontend/public/bg-model');
await mkdir(out, { recursive: true });

const all = await (await fetch(SOURCE + 'resources.json')).json();
const resources = Object.fromEntries(KEEP.map(key => {
  if (!all[key]) throw new Error(`Missing ${key} in resources.json`);
  return [key, all[key]];
}));

const sha = buf => createHash('sha256').update(buf).digest('hex');
for (const { chunks } of Object.values(resources)) for (const { hash } of chunks) {
  const file = path.join(out, hash);
  const existing = await readFile(file).catch(() => null);
  if (existing && sha(existing) === hash) continue;
  const res = await fetch(SOURCE + hash);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${hash}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (sha(buf) !== hash) throw new Error(`Hash mismatch for ${hash}`);
  await writeFile(file, buf);
  console.log('saved', hash.slice(0, 12), buf.length);
}
await writeFile(path.join(out, 'resources.json'), JSON.stringify(resources, null, 2) + '\n');
console.log('done:', out);

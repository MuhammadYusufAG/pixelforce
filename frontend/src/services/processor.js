// All image work happens in the visitor's browser: nothing is uploaded.
export const MAX_BYTES = 25 * 1024 * 1024;
const MAX_PIXELS = 40_000_000, MAX_SIDE = 16383;
const fail = message => Object.assign(new Error(message), { userFacing: true });

export function targetSize(width, height, resize) {
  if (!resize) return { width, height };
  const scale = Math.min(resize.width ? resize.width / width : Infinity, resize.height ? resize.height / height : Infinity, resize.enlarge ? Infinity : 1);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function outputNameFor(name, taken) {
  const stem = name.replace(/\.[^.]*$/, '').replace(/(?:\.(?:jpe?g|png|svg|webp))+$/i, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120).replace(/[. ]+$/g, '') || 'image';
  let out = `${stem}.webp`, n = 2;
  while (taken.has(out.toLowerCase())) out = `${stem} (${n++}).webp`;
  taken.add(out.toLowerCase());
  return out;
}

// Checks the real file contents, not just the extension.
export function sniff(bytes, name) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if ([0x89, 0x50, 0x4e, 0x47].every((b, i) => bytes[i] === b)) {
    const text = new TextDecoder('latin1').decode(bytes);
    const actl = text.indexOf('acTL'), idat = text.indexOf('IDAT');
    if (actl !== -1 && (idat === -1 || actl < idat)) throw fail('PNG animasi belum didukung.');
    return 'png';
  }
  if (/\.svg$/i.test(name) && /<svg[\s>]/i.test(new TextDecoder().decode(bytes))) return 'svg';
  throw fail('Isi file harus berupa JPEG, PNG, atau SVG.');
}

function makeCanvas(width, height) {
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  return c;
}
function toBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('encode')), type, quality));
}

async function decode(file, format) {
  if (format !== 'svg') {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return { source: bmp, width: bmp.width, height: bmp.height, vector: false, close: () => bmp.close() };
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try { await img.decode(); } catch (e) { URL.revokeObjectURL(url); throw e; }
  // SVGs without an intrinsic size fall back to a sensible canvas.
  const width = img.naturalWidth || 1024, height = img.naturalHeight || 1024;
  return { source: img, width, height, vector: true, close: () => URL.revokeObjectURL(url) };
}

// Halve repeatedly before the final draw so large downscales stay sharp.
function draw({ source, width, height, vector }, w, h) {
  let cur = source, cw = width, ch = height;
  if (!vector) while (cw / 2 >= w * 1.5 && ch / 2 >= h * 1.5) {
    const next = makeCanvas(Math.round(cw / 2), Math.round(ch / 2));
    const ctx = next.getContext('2d'); ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cur, 0, 0, next.width, next.height);
    cur = next; cw = next.width; ch = next.height;
  }
  const out = makeCanvas(w, h);
  const ctx = out.getContext('2d'); ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cur, 0, 0, w, h);
  return out;
}

let bgModule;
async function removeBackgroundFrom(canvas, onStage) {
  onStage?.('model');
  bgModule ??= import('@imgly/background-removal');
  const { removeBackground } = await bgModule;
  const png = await toBlob(canvas, 'image/png');
  // Model files are served by this site (see scripts/fetch-bg-model.mjs), not IMG.LY's CDN.
  const publicPath = new URL('/bg-model/', window.location.origin).href;
  const result = await removeBackground(png, { publicPath, model: 'isnet_quint8', device: 'cpu', output: { format: 'image/png' } });
  const mask = await createImageBitmap(result);
  const out = makeCanvas(canvas.width, canvas.height);
  const ctx = out.getContext('2d');
  ctx.drawImage(mask, 0, 0, out.width, out.height);
  mask.close();
  // Keep any transparency that was already in the source image.
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(canvas, 0, 0);
  return out;
}

export async function convertImage(file, { quality, resize, removeBackground }, onStage) {
  const format = sniff(new Uint8Array(await file.slice(0, 65536).arrayBuffer()), file.name);
  let image;
  try { image = await decode(file, format); }
  catch { throw fail('Gambar rusak atau tidak dapat dibaca browser.'); }
  try {
    if (image.width * image.height > MAX_PIXELS) throw fail('Gambar terlalu besar (maks. 40 megapiksel).');
    const { width, height } = targetSize(image.width, image.height, resize);
    if (width * height > MAX_PIXELS || Math.max(width, height) > MAX_SIDE) throw fail('Ukuran hasil terlalu besar. Kurangi lebar atau tinggi (maks. 40 megapiksel dan 16383 px per sisi).');
    let canvas = draw(image, width, height);
    if (removeBackground) {
      try { canvas = await removeBackgroundFrom(canvas, onStage); }
      catch { throw fail('Background gagal dihapus. Periksa koneksi internet (model AI diunduh saat pertama dipakai), lalu coba lagi.'); }
    }
    onStage?.('encode');
    const blob = await toBlob(canvas, 'image/webp', quality / 100);
    if (blob.type !== 'image/webp') throw fail('Browser ini belum bisa membuat WebP. Gunakan Chrome, Edge, atau Firefox terbaru.');
    return { blob, width, height };
  } finally { image.close(); }
}

export async function buildZip(files) {
  const { zip } = await import('fflate');
  const entries = {};
  for (const f of files) entries[f.name] = [new Uint8Array(await f.blob.arrayBuffer()), { level: 0 }];
  const data = await new Promise((resolve, reject) => zip(entries, (err, out) => err ? reject(err) : resolve(out)));
  return new Blob([data], { type: 'application/zip' });
}

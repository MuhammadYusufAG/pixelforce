// All image work happens in the visitor's browser: nothing is uploaded.
export const MAX_BYTES = 25 * 1024 * 1024;
const MAX_PIXELS = 40_000_000, MAX_SIDE = 16383;
const fail = message => Object.assign(new Error(message), { userFacing: true });

export function targetSize(width, height, resize) {
  if (!resize) return { width, height };
  const scale = Math.min(resize.width ? resize.width / width : Infinity, resize.height ? resize.height / height : Infinity, resize.enlarge ? Infinity : 1);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// Output formats. `quality` only applies to WebP; SVG uses `colors`.
export const FORMATS = {
  webp: { label: 'WebP', ext: 'webp', mime: 'image/webp' },
  gif: { label: 'GIF', ext: 'gif', mime: 'image/gif' },
  svg: { label: 'SVG', ext: 'svg', mime: 'image/svg+xml' },
};
const TRACE_SIDE = 1200;

export function outputNameFor(name, taken, ext = 'webp') {
  const stem = name.replace(/\.[^.]*$/, '').replace(/(?:\.(?:jpe?g|png|svg|webp|gif))+$/i, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120).replace(/[. ]+$/g, '') || 'image';
  let out = `${stem}.${ext}`, n = 2;
  while (taken.has(out.toLowerCase())) out = `${stem} (${n++}).${ext}`;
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
  if (bytes.length >= 16 && [0x52, 0x49, 0x46, 0x46].every((b, i) => bytes[i] === b) && [0x57, 0x45, 0x42, 0x50].every((b, i) => bytes[8 + i] === b)) {
    const animated = String.fromCharCode(...bytes.slice(12, 16)) === 'VP8X' && (bytes[20] & 0x02) !== 0;
    if (animated) throw fail('WebP animasi belum didukung.');
    return 'webp';
  }
  if (/\.svg$/i.test(name) && /<svg[\s>]/i.test(new TextDecoder().decode(bytes))) return 'svg';
  throw fail('Isi file harus berupa JPEG, PNG, WebP, atau SVG.');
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

function toGif(canvas) {
  return import('gifenc').then(({ GIFEncoder, quantize, applyPalette }) => {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    // GIF only has on/off transparency, so partially transparent edges become solid or clear.
    const palette = quantize(data, 256, { format: 'rgba4444', oneBitAlpha: true });
    const index = applyPalette(data, palette, 'rgba4444');
    const transparentIndex = palette.findIndex(c => c[3] === 0);
    const gif = GIFEncoder();
    gif.writeFrame(index, canvas.width, canvas.height, { palette, transparent: transparentIndex >= 0, transparentIndex });
    gif.finish();
    return new Blob([gif.bytes()], { type: 'image/gif' });
  });
}

// Traces colour regions into vector paths. Good for logos and illustrations; photos become a stylised approximation.
async function toSvg(canvas, width, height, colors) {
  const mod = await import('imagetracerjs');
  const ImageTracer = mod.default ?? mod;
  const k = Math.min(1, TRACE_SIDE / Math.max(canvas.width, canvas.height));
  const src = k < 1 ? draw({ source: canvas, width: canvas.width, height: canvas.height, vector: false }, Math.max(1, Math.round(canvas.width * k)), Math.max(1, Math.round(canvas.height * k))) : canvas;
  const imageData = src.getContext('2d').getImageData(0, 0, src.width, src.height);
  let svg = ImageTracer.imagedataToSVG(imageData, { numberofcolors: colors, viewbox: true, strokewidth: 0, ltres: 1, qtres: 1, pathomit: 8, colorsampling: 2, blurradius: 0 });
  // The tracer emits invisible paths for transparent areas; drop them.
  svg = svg.replace(/<path\b[^>]*\sopacity="0"[^>]*\/>\s*/g, '').replace('<svg ', `<svg width="${width}" height="${height}" `);
  return new Blob([svg], { type: 'image/svg+xml' });
}

export async function convertImage(file, { format = 'webp', quality, colors = 16, resize, removeBackground }, onStage) {
  const kind = sniff(new Uint8Array(await file.slice(0, 65536).arrayBuffer()), file.name);
  let image;
  try { image = await decode(file, kind); }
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
    let blob;
    if (format === 'gif') blob = await toGif(canvas);
    else if (format === 'svg') blob = await toSvg(canvas, width, height, colors);
    else {
      blob = await toBlob(canvas, 'image/webp', quality / 100);
      if (blob.type !== 'image/webp') throw fail('Browser ini belum bisa membuat WebP. Gunakan Chrome, Edge, atau Firefox terbaru.');
    }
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

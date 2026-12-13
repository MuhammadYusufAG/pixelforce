import express from 'express';
import { removePhotoBackground } from './background.js';
import multer from 'multer';
import sharp from 'sharp';
import { ZipArchive } from 'archiver';
import pLimit from 'p-limit';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const TTL = 60 * 60 * 1000;
const MAX_BYTES = 25 * 1024 * 1024;
const fail = (status, message) => Object.assign(new Error(message), { status });
function parseBackground(value = false) {
  if (typeof value !== 'boolean') throw fail(400, 'Pengaturan hapus background harus boolean.');
  return value;
}
function parseResize(value) {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw fail(400, 'Pengaturan ukuran tidak valid.');
  for (const key of ['width', 'height']) if (value[key] != null && (!Number.isInteger(value[key]) || value[key] < 1 || value[key] > 8192)) throw fail(400, 'Lebar dan tinggi harus bilangan bulat 1–8192 px.');
  if (value.width == null && value.height == null) throw fail(400, 'Isi lebar atau tinggi untuk mengubah ukuran.');
  if (value.enlarge != null && typeof value.enlarge !== 'boolean') throw fail(400, 'Pengaturan perbesar tidak valid.');
  return { width: value.width ?? null, height: value.height ?? null, enlarge: value.enlarge ?? false };
}
sharp.cache({ memory: 64, files: 0, items: 32 });
sharp.concurrency(1);

export async function createApp({ tempRoot = process.env.TEMP_DIR || path.resolve(here, '../temp'), concurrency = 2, backgroundRemover = removePhotoBackground, ttl = TTL, allowedOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean) } = {}) {
  await mkdir(tempRoot, { recursive: true });
  const jobs = new Map();
  const limit = pLimit(concurrency);
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));
  // Only explicitly configured frontend origins may call the API cross-origin.
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.vary('Origin');
    const origin = req.get('origin');
    if (origin) {
      let parsed;
      try { parsed = new URL(origin); } catch { return next(fail(403, 'Origin tidak diizinkan.')); }
      if (!['http:', 'https:'].includes(parsed.protocol) || (parsed.host !== req.get('host') && !allowedOrigins.includes(origin))) return next(fail(403, 'Origin tidak diizinkan.'));
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  const publicFile = f => ({ id: f.id, name: f.name, outputName: f.outputName, size: f.size, outputSize: f.outputSize, width: f.width, height: f.height, status: f.status, error: f.error });
  const publicJob = j => ({ id: j.id, quality: j.quality, resize: j.resize, removeBackground: j.removeBackground, expiresAt: j.touched + ttl, files: [...j.files.values()].map(publicFile) });
  function getJob(req, res, next) {
    const j = jobs.get(req.params.job);
    if (!j || j.deleting) return next(fail(404, 'Batch tidak ditemukan atau sudah kedaluwarsa.'));
    j.touched = Date.now(); req.job = j; next();
  }
  function getFile(req, res, next) {
    const f = req.job.files.get(req.params.file);
    if (!f) return next(fail(404, 'File tidak ditemukan.'));
    req.item = f; next();
  }
  async function cleanup() {
    for (const entry of await readdir(tempRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[0-9a-f-]{36}$/.test(entry.name)) continue;
      const j = jobs.get(entry.name);
      const dir = path.join(tempRoot, entry.name);
      const touched = j?.touched ?? (await stat(dir)).mtimeMs;
      if (Date.now() - touched > ttl && (!j || !j.busy)) {
        if (j) j.deleting = true;
        await rm(dir, { recursive: true, force: true }); jobs.delete(entry.name);
      }
    }
  }
  await cleanup();
  const timer = setInterval(() => cleanup().catch(console.error), 60_000).unref();
  const upload = multer({
    storage: multer.diskStorage({ destination: (req, file, cb) => cb(null, req.job.dir), filename: (req, file, cb) => cb(null, randomUUID() + '.upload') }),
    limits: { fileSize: MAX_BYTES, files: 1, fields: 0, parts: 1 },
    fileFilter: (req, file, cb) => cb(/\.(jpe?g|png|svg)$/i.test(file.originalname) ? null : fail(415, 'Hanya JPG, JPEG, PNG, dan SVG yang didukung.'), true),
  }).single('image');

  function enqueue(j, f) {
    f.status = 'queued'; f.error = null; j.busy++;
    limit(async () => {
      f.status = 'processing';
      try {
        let engine = sharp(f.input, { limitInputPixels: 40_000_000, failOn: 'warning' });
        const meta = await engine.metadata();
        if (!['jpeg', 'png', 'svg'].includes(meta.format)) throw new Error('Isi file harus berupa JPEG, PNG, atau SVG.');
        if ((meta.pages ?? 1) > 1) throw new Error('PNG animasi belum didukung.');
        engine.rotate();
        if (j.resize) {
          const swapped = meta.orientation >= 5 && meta.orientation <= 8;
          const width = swapped ? meta.height : meta.width, height = swapped ? meta.width : meta.height;
          const scale = Math.min(j.resize.width ? j.resize.width / width : Infinity, j.resize.height ? j.resize.height / height : Infinity, j.resize.enlarge ? Infinity : 1);
          if (Math.round(width * scale) * Math.round(height * scale) > 40_000_000 || Math.max(width * scale, height * scale) > 16383) throw fail(400, 'Ukuran hasil terlalu besar. Kurangi lebar atau tinggi (maks. 40 megapiksel dan 16383 px per sisi).');
          engine.resize({ width: j.resize.width || undefined, height: j.resize.height || undefined, fit: 'inside', withoutEnlargement: !j.resize.enlarge });
        }
        if (j.removeBackground) {
          try {
            const foreground = await backgroundRemover(await engine.png().toBuffer());
            engine = sharp(foreground, { limitInputPixels: 40_000_000 });
          } catch {
            throw fail(400, 'Background gagal dihapus. Coba lagi atau nonaktifkan Hapus background foto.');
          }
        }
        const info = await engine.webp({ quality: j.quality, effort: 4 }).toFile(f.output);
        f.outputSize = info.size; f.width = info.width; f.height = info.height; f.status = 'done';
      } catch (err) {
        f.status = 'error'; f.error = err.status === 400 || err.message.includes('Isi file') || err.message.includes('animasi') ? err.message : 'Gambar rusak, terlalu besar (maks. 40 megapiksel), atau tidak dapat diproses.';
        await rm(f.output, { force: true }).catch(() => {});
      } finally { j.busy--; j.touched = Date.now(); }
    }).catch(console.error);
  }
  app.get('/api/health', (req, res) => res.json({ ok: true, concurrency, maxFileBytes: MAX_BYTES }));
  app.post('/api/jobs', async (req, res) => {
    const quality = req.body?.quality ?? 80;
    const resize = parseResize(req.body?.resize);
    const removeBackground = parseBackground(req.body?.removeBackground);
    if (!Number.isInteger(quality) || quality < 40 || quality > 100) throw fail(400, 'Kualitas harus 40–100.');
    const id = randomUUID(); const dir = path.join(tempRoot, id);
    await mkdir(dir);
    const j = { id, dir, quality, resize, removeBackground, files: new Map(), names: new Set(), busy: 0, touched: Date.now() };
    jobs.set(id, j); res.status(201).json(publicJob(j));
  });
  app.get('/api/jobs/:job', getJob, (req, res) => res.json(publicJob(req.job)));
  app.post(['/api/jobs/:job/resize', '/api/jobs/:job/settings'], getJob, (req, res) => {
    if (req.job.busy) throw fail(409, 'Tunggu konversi atau unduhan selesai sebelum mengubah pengaturan foto.');
    if (!Object.hasOwn(req.body ?? {}, 'resize')) throw fail(400, 'Pengaturan ukuran wajib disertakan.');
    const resize = parseResize(req.body.resize);
    const removeBackground = Object.hasOwn(req.body, 'removeBackground') ? parseBackground(req.body.removeBackground) : req.job.removeBackground;
    req.job.resize = resize;
    req.job.removeBackground = removeBackground;
    for (const f of req.job.files.values()) enqueue(req.job, f);
    res.status(202).json(publicJob(req.job));
  });
  app.post('/api/jobs/:job/files', getJob, (req, res, next) => {
    const j = req.job; j.busy++;
    upload(req, res, async err => {
      try {
        if (err) throw err;
        if (!req.file) throw fail(400, 'Pilih satu gambar.');
        const id = randomUUID();
        const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
        const stem = path.parse(name).name.replace(/(?:\.(?:jpe?g|png|svg|webp))+$/i, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120).replace(/[. ]+$/g, '') || 'image';
        let outputName = `${stem}.webp`, n = 2;
        while (j.names.has(outputName.toLowerCase())) outputName = `${stem} (${n++}).webp`;
        j.names.add(outputName.toLowerCase());
        const f = { id, name, outputName, size: req.file.size, outputSize: null, input: req.file.path, output: path.join(j.dir, `${id}.webp`) };
        j.files.set(id, f); enqueue(j, f);
        res.status(202).json(publicFile(f));
      } catch (error) { if (req.file) await rm(req.file.path, { force: true }).catch(() => {}); next(error); }
      finally { j.busy--; j.touched = Date.now(); }
    });
  });
  app.post('/api/jobs/:job/files/:file/retry', getJob, getFile, (req, res) => {
    if (req.item.status !== 'error') throw fail(409, 'Hanya file gagal yang dapat dicoba lagi.');
    enqueue(req.job, req.item); res.status(202).json(publicFile(req.item));
  });
  app.delete('/api/jobs/:job/files/:file', getJob, getFile, async (req, res) => {
    if (req.job.busy) throw fail(409, 'Tunggu batch dan unduhan selesai sebelum menghapus.');
    req.job.busy++;
    try { await Promise.all([rm(req.item.input, { force: true }), rm(req.item.output, { force: true })]); req.job.files.delete(req.item.id); res.sendStatus(204); }
    finally { req.job.busy--; }
  });
  app.delete('/api/jobs/:job', getJob, async (req, res) => {
    if (req.job.busy) throw fail(409, 'Tunggu batch dan unduhan selesai sebelum menghapus.');
    req.job.deleting = true;
    await rm(req.job.dir, { recursive: true, force: true }); jobs.delete(req.job.id); res.sendStatus(204);
  });
  app.get('/api/jobs/:job/files/:file/download', getJob, getFile, (req, res, next) => {
    if (req.item.status !== 'done') throw fail(409, 'File belum selesai dikonversi.');
    req.job.busy++;
    res.download(req.item.output, req.item.outputName, err => { req.job.busy--; req.job.touched = Date.now(); if (err && !res.headersSent) next(err); });
  });
  app.get('/api/jobs/:job/download', getJob, (req, res) => {
    const files = [...req.job.files.values()].filter(f => f.status === 'done');
    if (!files.length) throw fail(409, 'Belum ada hasil untuk diunduh.');
    req.job.busy++;
    const zip = new ZipArchive({ zlib: { level: 0 } });
    res.attachment('pixelforge-webp.zip');
    res.on('close', () => { zip.abort(); req.job.busy--; req.job.touched = Date.now(); });
    zip.on('error', err => res.destroy(err)); zip.on('warning', err => res.destroy(err));
    zip.pipe(res);
    files.forEach(f => zip.file(f.output, { name: f.outputName }));
    zip.finalize().catch(err => res.destroy(err));
  });
  app.use('/api', (req, res, next) => next(fail(404, 'Endpoint tidak ditemukan.')));
  const dist = path.resolve(here, '../../frontend/dist');
  app.use(express.static(dist));
  app.get('/{*path}', (req, res) => res.sendFile(path.join(dist, 'index.html')));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err instanceof multer.MulterError ? 400 : err.status || 500;
    res.status(status).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Ukuran gambar maksimal 25 MB.' : status === 500 ? 'Terjadi kesalahan server. Coba lagi.' : err.message });
  });
  return { app, cleanup, close: () => clearInterval(timer) };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { app } = await createApp();
  const port = Number(process.env.PORT || 3001);
  app.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`PixelForge: http://127.0.0.1:${port}`));
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createApp } from '../src/server.js';

test('real HTTP conversion, batch queue, failures, downloads and cleanup', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'pixelforge-test-'));
  const service = await createApp({ tempRoot: root, concurrency: 2 });
  const server = service.app.listen(0, '127.0.0.1');
  await new Promise(ok => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = (url, init) => fetch(base + url, init);
  const create = async (quality = 80, resize = null) => (await call('/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quality, resize }) })).json();
  const png = await sharp({ create: { width: 96, height: 72, channels: 4, background: { r: 30, g: 110, b: 70, alpha: .5 } } }).png().toBuffer();
  const jpeg = await sharp(png).flatten().jpeg().toBuffer();
  async function upload(id, data = png, name = 'photo.png') {
    const body = new FormData(); body.append('image', new Blob([data]), name);
    return call(`/jobs/${id}/files`, { method: 'POST', body });
  }
  async function wait(id, count) {
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      const j = await (await call(`/jobs/${id}`)).json();
      assert.ok(j.files.filter(f => f.status === 'processing').length <= 2, 'At most two conversions may run at once');
      if (j.files.length === count && j.files.every(f => ['done', 'error'].includes(f.status))) return j;
      await new Promise(ok => setTimeout(ok, 30));
    }
    throw new Error('Batch timed out');
  }
  try {
    await t.test('SVG rasterization preserves content, alpha, viewBox, resize and unique names; invalid inputs fail', async () => {
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="72"><rect x="24" y="18" width="48" height="36" fill="#226644"/></svg>');
      const viewBox = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 72"><circle cx="48" cy="36" r="16" fill="#226644"/></svg>');
      const j = await create();
      for (const [name, input] of [['icon.SVG', svg], ['icon.svg.svg', viewBox], ['broken.svg', Buffer.from('<svg invalid')], ['huge.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10000" height="10000"><rect width="10000" height="10000"/></svg>')]]) {
        assert.equal((await upload(j.id, input, name)).status, 202);
      }
      const batch = await wait(j.id, 4);
      assert.deepEqual(batch.files.map(f => f.status), ['done', 'done', 'error', 'error']);
      assert.deepEqual(batch.files.slice(0, 2).map(f => f.outputName), ['icon.webp', 'icon (2).webp']);
      for (const f of batch.files.slice(0, 2)) {
        const response = await call('/jobs/' + j.id + '/files/' + f.id + '/download');
        assert.equal(response.status, 200); assert.match(response.headers.get('content-type'), /^image\/webp/);
        const output = Buffer.from(await response.arrayBuffer());
        const meta = await sharp(output).metadata();
        assert.equal(meta.format, 'webp'); assert.equal(meta.width, 96); assert.equal(meta.height, 72); assert.equal(meta.hasAlpha, true);
        const { data, info } = await sharp(output).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        assert.equal(data[3], 0, 'corner stays transparent');
        const center = (36 * info.width + 48) * info.channels;
        assert.equal(data[center + 3], 255, 'shape stays opaque');
        assert.ok(Math.abs(data[center + 1] - 102) < 12, 'shape color is preserved');
      }
      // Reprocessing uses the same stored SVG, including its vector dimensions.
      assert.equal((await call('/jobs/' + j.id + '/resize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resize: { width: 48 } }) })).status, 202);
      const resized = await wait(j.id, 4);
      assert.equal(resized.files[0].status, 'done'); assert.equal(resized.files[0].width, 48); assert.equal(resized.files[0].height, 36);
      await call('/jobs/' + j.id, { method: 'DELETE' });
    });
    await t.test('completed batch can resize again and restore original dimensions without uploading again', async () => {
      const j = await create(80, { width: 48 });
      await upload(j.id);
      const first = (await wait(j.id, 1)).files[0];
      assert.equal(first.width, 48);
      for (const [resize, width, height] of [[{ width: 24 }, 24, 18], [null, 96, 72]]) {
        const response = await call(`/jobs/${j.id}/resize`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resize }) });
        assert.equal(response.status, 202);
        const f = (await wait(j.id, 1)).files[0];
        assert.equal(f.id, first.id); assert.equal(f.outputName, first.outputName);
        const output = Buffer.from(await (await call(`/jobs/${j.id}/files/${f.id}/download`)).arrayBuffer());
        const meta = await sharp(output).metadata();
        assert.equal(meta.width, width); assert.equal(meta.height, height); assert.equal(meta.format, 'webp');
      }
      const invalid = await call(`/jobs/${j.id}/resize`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resize: { width: 0 } }) });
      assert.equal(invalid.status, 400);
      assert.equal((await wait(j.id, 1)).files[0].status, 'done');
      await call(`/jobs/${j.id}`, { method: 'DELETE' });
    });
    await t.test('resize width, height, bounding box, enlargement, transparency and EXIF orientation', async () => {
      const rotated = await sharp(jpeg).withMetadata({ orientation: 6 }).jpeg().toBuffer();
      const cases = [
        [{ width: 48 }, png, 'image.png', 48, 36],
        [{ height: 36 }, jpeg, 'image.jpg', 48, 36],
        [{ width: 48, height: 24 }, png, 'image.png', 32, 24],
        [{ width: 192 }, png, 'image.png', 96, 72],
        [{ width: 192, enlarge: true }, png, 'image.png', 192, 144],
        [{ width: 36 }, rotated, 'rotated.jpeg', 36, 48],
      ];
      for (const [resize, input, name, width, height] of cases) {
        const j = await create(80, resize);
        assert.equal(j.resize.width, resize.width ?? null);
        assert.equal(j.resize.height, resize.height ?? null);
        assert.equal((await upload(j.id, input, name)).status, 202);
        const result = await wait(j.id, 1); const f = result.files[0];
        assert.equal(f.status, 'done', f.error);
        const response = await call(`/jobs/${j.id}/files/${f.id}/download`);
        const bytes = Buffer.from(await response.arrayBuffer());
        const meta = await sharp(bytes).metadata();
        assert.equal(meta.format, 'webp'); assert.equal(meta.width, width); assert.equal(meta.height, height);
        assert.equal(f.width, width); assert.equal(f.height, height);
        if (name.endsWith('.png')) assert.equal(meta.hasAlpha, true);
        await sharp(bytes).raw().toBuffer();
        await call(`/jobs/${j.id}`, { method: 'DELETE' });
      }
    });
    await t.test('invalid resize dimensions are rejected before creating a batch', async () => {
      for (const resize of [{}, { width: 0 }, { height: -1 }, { width: 8193 }, { width: 2.5 }, { width: '80' }, { width: 80, enlarge: 'true' }, [], 'resize']) {
        const response = await call('/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resize }) });
        assert.equal(response.status, 400);
      }
      const j = await create(80, { width: 8192, height: 8192, enlarge: true });
      await upload(j.id);
      const result = await wait(j.id, 1);
      assert.equal(result.files[0].status, 'error'); assert.match(result.files[0].error, /Ukuran hasil terlalu besar/);
      await call(`/jobs/${j.id}`, { method: 'DELETE' });
    });
    await t.test('repeated image extensions are removed from single downloads and ZIP, preserving unique names', async () => {
      const j = await create();
      const names = ['IMG_5792.JPG.jpeg', 'IMG_5792.jpg', 'banner.PNG.JPG.png', 'photo.v2.jpeg', 'photo.webp.JPG'];
      const expected = ['IMG_5792.webp', 'IMG_5792 (2).webp', 'banner.webp', 'photo.v2.webp', 'photo.webp'];
      for (const name of names) assert.equal((await upload(j.id, jpeg, name)).status, 202);
      const result = await wait(j.id, names.length);
      assert.deepEqual(result.files.map(f => f.outputName), expected);
      for (const f of result.files) {
        assert.equal(f.status, 'done');
        const response = await call(`/jobs/${j.id}/files/${f.id}/download`);
        assert.equal(response.status, 200);
        assert.ok(response.headers.get('content-disposition').includes(f.outputName));
        assert.match(response.headers.get('content-type'), /^image\/webp/);
        assert.equal((await sharp(Buffer.from(await response.arrayBuffer())).metadata()).format, 'webp');
      }
      const zip = Buffer.from(await (await call(`/jobs/${j.id}/download`)).arrayBuffer());
      const entries = [];
      for (let i = 0; i < zip.length - 46; i++) if (zip.readUInt32LE(i) === 0x02014b50) {
        const len = zip.readUInt16LE(i + 28); entries.push(zip.subarray(i + 46, i + 46 + len).toString());
      }
      assert.deepEqual(entries.sort(), [...expected].sort());
      assert.equal((await call(`/jobs/${j.id}`, { method: 'DELETE' })).status, 204);
    });
    for (const extension of ['png', 'jpeg', 'jpg']) await t.test(`${extension.toUpperCase()} upload converts to a decodable WebP with preserved image content`, async () => {
      const width = 320, height = 240;
      const pixels = Buffer.alloc(width * height * 3);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * 3;
        pixels[offset] = Math.round(x / (width - 1) * 255);
        pixels[offset + 1] = Math.round(y / (height - 1) * 255);
        pixels[offset + 2] = Math.round((x + y) / (width + height - 2) * 255);
      }
      const source = sharp(pixels, { raw: { width, height, channels: 3 } });
      const input = await (extension === 'png' ? source.png() : source.jpeg({ quality: 95 })).toBuffer();
      const j = await create(80);
      assert.equal((await upload(j.id, input, `test-image.${extension}`)).status, 202);
      const result = await wait(j.id, 1);
      const file = result.files[0];
      assert.equal(file.status, 'done', file.error);
      assert.equal(file.outputName, 'test-image.webp');
      const response = await call(`/jobs/${j.id}/files/${file.id}/download`);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), /^image\/webp(?:;|$)/);
      assert.match(response.headers.get('content-disposition'), /^attachment;\s*filename=(?:"test-image\.webp"|test-image\.webp)(?:;|$)/);
      const output = Buffer.from(await response.arrayBuffer());
      assert.equal(output.toString('ascii', 0, 4), 'RIFF');
      assert.equal(output.toString('ascii', 8, 12), 'WEBP');
      const metadata = await sharp(output).metadata();
      assert.equal(metadata.format, 'webp');
      assert.equal(metadata.width, width);
      assert.equal(metadata.height, height);
      const decoded = await sharp(output).removeAlpha().raw().toBuffer();
      const reference = await sharp(input).removeAlpha().raw().toBuffer();
      assert.equal(decoded.length, reference.length);
      let difference = 0;
      for (let i = 0; i < decoded.length; i++) difference += Math.abs(decoded[i] - reference[i]);
      const meanError = difference / decoded.length;
      assert.ok(meanError < 12, `Image content changed unexpectedly: mean channel error ${meanError}`);
      assert.equal(file.outputSize, output.length);
      console.log(JSON.stringify({ input: extension, output: metadata.format, dimensions: `${width}x${height}`, inputBytes: input.length, outputBytes: output.length, meanChannelError: +meanError.toFixed(2), fullyDecoded: true }));
      assert.equal((await call(`/jobs/${j.id}`, { method: 'DELETE' })).status, 204);
    });
    await t.test('quality bounds, cross-origin rejection and missing jobs', async () => {
      for (const quality of [39, 101, '80', 80.5]) assert.ok((await create(quality)).error);
      assert.equal((await call('/jobs/missing')).status, 404);
      assert.equal((await call('/jobs', { method: 'POST', headers: { Origin: 'https://other.example' } })).status, 403);
    });
    await t.test('PNG transparency, JPEG, unique names, ZIP entries, retry and delete', async () => {
      const j = await create();
      assert.equal((await upload(j.id)).status, 202);
      assert.equal((await upload(j.id, jpeg, 'photo.jpg')).status, 202);
      assert.equal((await upload(j.id, Buffer.from('broken'), 'broken.png')).status, 202);
      assert.equal((await upload(j.id, png, 'bad.gif')).status, 415);
      const result = await wait(j.id, 3);
      const done = result.files.filter(f => f.status === 'done');
      assert.equal(done.length, 2);
      assert.deepEqual(done.map(f => f.outputName), ['photo.webp', 'photo (2).webp']);
      const data = Buffer.from(await (await call(`/jobs/${j.id}/files/${done[0].id}/download`)).arrayBuffer());
      const meta = await sharp(data).metadata();
      assert.equal(meta.format, 'webp'); assert.equal(meta.width, 96); assert.equal(meta.hasAlpha, true);
      const zip = Buffer.from(await (await call(`/jobs/${j.id}/download`)).arrayBuffer());
      assert.equal(zip.readUInt32LE(), 0x04034b50);
      // Read the actual central directory, not text matches in compressed payloads.
      const entries = [];
      for (let i = 0; i < zip.length - 46; i++) if (zip.readUInt32LE(i) === 0x02014b50) {
        const len = zip.readUInt16LE(i + 28); entries.push(zip.subarray(i + 46, i + 46 + len).toString());
      }
      assert.deepEqual(entries.sort(), done.map(f => f.outputName).sort());
      const broken = result.files.find(f => f.status === 'error');
      assert.equal((await call(`/jobs/${j.id}/files/${broken.id}/download`)).status, 409);
      assert.equal((await call(`/jobs/${j.id}/files/${broken.id}/retry`, { method: 'POST' })).status, 202);
      assert.equal((await wait(j.id, 3)).files.find(f => f.id === broken.id).status, 'error');
      assert.equal((await call(`/jobs/${j.id}/files/${broken.id}`, { method: 'DELETE' })).status, 204);
      assert.equal((await call(`/jobs/${j.id}`, { method: 'DELETE' })).status, 204);
      assert.equal((await call(`/jobs/${j.id}`)).status, 404);
    });
    await t.test('25 MB limit and empty ZIP', async () => {
      const j = await create();
      assert.equal((await call(`/jobs/${j.id}/download`)).status, 409);
      assert.equal((await upload(j.id, Buffer.alloc(25 * 1024 * 1024 + 1))).status, 400);
      assert.deepEqual(await readdir(path.join(root, j.id)), []);
      await call(`/jobs/${j.id}`, { method: 'DELETE' });
    });
    for (const count of [10, 100, 500]) await t.test(`batch of ${count} files with three concurrent uploads`, async () => {
      const start = performance.now(); const j = await create(); let cursor = 0;
      await Promise.all(Array.from({ length: 3 }, async () => {
        while (cursor++ < count) assert.equal((await upload(j.id)).status, 202);
      }));
      const result = await wait(j.id, count);
      assert.equal(result.files.filter(f => f.status === 'done').length, count);
      assert.equal(new Set(result.files.map(f => f.outputName)).size, count);
      console.log(JSON.stringify({ files: count, seconds: +((performance.now() - start) / 1000).toFixed(2), rssMB: Math.round(process.memoryUsage().rss / 1048576), fixture: '96x72 PNG' }));
      await call(`/jobs/${j.id}`, { method: 'DELETE' });
    });
    await t.test('mixed full-size images preserve dimensions and use a bounded queue', async () => {
      const j = await create(85);
      const large = await sharp({ create: { width: 3200, height: 2400, channels: 3, background: '#648f76' } }).jpeg().toBuffer();
      const portrait = await sharp({ create: { width: 1080, height: 1920, channels: 4, background: { r: 70, g: 120, b: 90, alpha: .4 } } }).png().toBuffer();
      let peakRSS = process.memoryUsage().rss;
      const sampler = setInterval(() => { peakRSS = Math.max(peakRSS, process.memoryUsage().rss); }, 20);
      const start = performance.now();
      try {
        for (let i = 0; i < 6; i++) assert.equal((await upload(j.id, i % 2 ? portrait : large, i % 2 ? 'portrait.png' : 'large.jpg')).status, 202);
        const result = await wait(j.id, 6);
        assert.equal(result.files.filter(f => f.status === 'done').length, 6);
        for (const f of result.files) {
          const output = Buffer.from(await (await call(`/jobs/${j.id}/files/${f.id}/download`)).arrayBuffer());
          const meta = await sharp(output).metadata();
          assert.equal(meta.width, f.name === 'large.jpg' ? 3200 : 1080);
          assert.equal(meta.height, f.name === 'large.jpg' ? 2400 : 1920);
        }
        console.log(JSON.stringify({ files: 6, seconds: +((performance.now() - start) / 1000).toFixed(2), peakRssMB: Math.round(peakRSS / 1048576), fixture: 'solid JPEG 3200x2400 and transparent PNG 1080x1920; test process includes fixture generation' }));
      } finally { clearInterval(sampler); }
      await call(`/jobs/${j.id}`, { method: 'DELETE' });
    });
    assert.deepEqual(await readdir(root), []);
  } finally {
    service.close(); await new Promise(ok => server.close(ok)); await rm(root, { recursive: true, force: true });
  }
});

test('inactive temporary batches are removed', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'pixelforge-ttl-'));
  const service = await createApp({ tempRoot: root, ttl: 20 });
  const server = service.app.listen(0, '127.0.0.1'); await new Promise(ok => server.once('listening', ok));
  try {
    await fetch(`http://127.0.0.1:${server.address().port}/api/jobs`, { method: 'POST' });
    await new Promise(ok => setTimeout(ok, 50)); await service.cleanup();
    assert.deepEqual(await readdir(root), []);
  } finally { service.close(); await new Promise(ok => server.close(ok)); await rm(root, { recursive: true, force: true }); }
});

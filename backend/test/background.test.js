import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createApp } from '../src/server.js';
import { removePhotoBackground } from '../src/background.js';

test('background settings validate atomically, reprocess originals, retain alpha, and recover from inference failure', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'pixelforge-background-'));
  let calls = 0, fail = false;
  const service = await createApp({ tempRoot: root, backgroundRemover: async png => {
    calls++;
    if (fail) throw new Error('inference unavailable');
    const meta = await sharp(png).metadata();
    assert.equal(meta.width, 24); assert.equal(meta.height, 18);
    return sharp(png).ensureAlpha(.25).png().toBuffer();
  } });
  const server = service.app.listen(0, '127.0.0.1');
  await new Promise(ok => server.once('listening', ok));
  const base = 'http://127.0.0.1:' + server.address().port + '/api';
  const post = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const call = (url, init) => fetch(base + url, init);
  const wait = async id => {
    for (let i = 0; i < 200; i++) {
      const j = await (await call('/jobs/' + id)).json();
      if (j.files.length && j.files.every(f => ['done', 'error'].includes(f.status))) return j;
      await new Promise(ok => setTimeout(ok, 20));
    }
    throw new Error('Timed out');
  };
  try {
    for (const value of ['true', 1, null, {}]) assert.equal((await call('/jobs', post({ removeBackground: value }))).status, 400);
    const j = await (await call('/jobs', post({}))).json();
    assert.equal(j.removeBackground, false);
    const png = await sharp({ create: { width: 48, height: 36, channels: 3, background: 'green' } }).png().toBuffer();
    const form = new FormData(); form.append('image', new Blob([png]), 'photo.png');
    assert.equal((await call('/jobs/' + j.id + '/files', { method: 'POST', body: form })).status, 202);
    const original = (await wait(j.id)).files[0]; assert.equal(calls, 0);
    const settings = '/jobs/' + j.id + '/settings';
    assert.equal((await call(settings, post({ resize: { width: 24 }, removeBackground: 'yes' }))).status, 400);
    const unchanged = await (await call('/jobs/' + j.id)).json();
    assert.equal(unchanged.resize, null); assert.equal(unchanged.removeBackground, false);
    assert.equal((await call(settings, post({ resize: { width: 24 }, removeBackground: true }))).status, 202);
    const removed = await wait(j.id); assert.equal(removed.removeBackground, true); assert.equal(calls, 1);
    const f = removed.files[0]; assert.equal(f.status, 'done', f.error); assert.equal(f.id, original.id);
    const output = Buffer.from(await (await call('/jobs/' + j.id + '/files/' + f.id + '/download')).arrayBuffer());
    const meta = await sharp(output).metadata(); assert.equal(meta.format, 'webp'); assert.equal(meta.hasAlpha, true); assert.equal(meta.width, 24);
    const { data, info } = await sharp(output).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.ok(data[info.channels - 1] < 255);
    fail = true;
    await call(settings, post({ resize: { width: 24 }, removeBackground: true }));
    const broken = (await wait(j.id)).files[0]; assert.equal(broken.status, 'error'); assert.match(broken.error, /Background gagal/);
    assert.equal((await call('/jobs/' + j.id + '/files/' + f.id + '/download')).status, 409);
    fail = false;
    await call('/jobs/' + j.id + '/files/' + f.id + '/retry', { method: 'POST' });
    assert.equal((await wait(j.id)).files[0].status, 'done');
    await call(settings, post({ resize: null, removeBackground: false }));
    const restored = (await wait(j.id)).files[0]; assert.equal(restored.width, 48); assert.equal(restored.height, 36); assert.equal(restored.id, original.id);
    const legacy = await call('/jobs/' + j.id + '/resize', post({ resize: { width: 24 } })); assert.equal(legacy.status, 202);
    assert.equal((await wait(j.id)).removeBackground, false);
  } finally {
    await new Promise(ok => server.close(ok)); service.close(); await rm(root, { recursive: true, force: true });
  }
});

test('bundled AI model runs locally and emits transparent pixels at original dimensions', async () => {
  const png = await sharp({ create: { width: 96, height: 72, channels: 4, background: { r: 238, g: 238, b: 238, alpha: .5 } } }).png().toBuffer();
  const result = await removePhotoBackground(png);
  const meta = await sharp(result).metadata(); assert.equal(meta.width, 96); assert.equal(meta.height, 72); assert.equal(meta.hasAlpha, true);
  const { data, info } = await sharp(result).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.ok(data.some((value, i) => i % info.channels === info.channels - 1 && value < 128));
  assert.ok(data.every((value, i) => i % info.channels !== info.channels - 1 || value <= 128), 'Original transparency is retained');
});

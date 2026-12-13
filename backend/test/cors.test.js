import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createApp } from '../src/server.js';

test('Vercel origin can preflight, upload, poll and download; other origins are rejected', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'pixelforge-cors-'));
  const origin = 'https://pixelforge-test.vercel.app';
  const service = await createApp({ tempRoot: root, allowedOrigins: [origin] });
  const server = service.app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  try {
    const preflight = await fetch(base + '/jobs', { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
    assert.equal(preflight.status, 204); assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    assert.match(preflight.headers.get('access-control-allow-headers'), /Content-Type/);
    const blocked = await fetch(base + '/jobs', { method: 'OPTIONS', headers: { Origin: 'https://attacker.example' } });
    assert.equal(blocked.status, 403); assert.equal(blocked.headers.get('access-control-allow-origin'), null);
    assert.equal((await fetch(base + '/jobs', { method: 'POST', headers: { Origin: 'null' } })).status, 403);
    const created = await fetch(base + '/jobs', { method: 'POST', headers, body: JSON.stringify({ quality: 80 }) });
    assert.equal(created.status, 201); assert.equal(created.headers.get('access-control-allow-origin'), origin);
    const j = await created.json();
    const body = new FormData(); body.append('image', new Blob([await sharp({ create: { width: 64, height: 48, channels: 3, background: '#347856' } }).png().toBuffer()]), 'photo.png');
    const upload = await fetch(`${base}/jobs/${j.id}/files`, { method: 'POST', headers: { Origin: origin }, body });
    assert.equal(upload.status, 202); assert.equal(upload.headers.get('access-control-allow-origin'), origin);
    const file = await upload.json();
    let item;
    for (let i = 0; i < 100; i++) {
      const state = await fetch(`${base}/jobs/${j.id}`, { headers: { Origin: origin } });
      assert.equal(state.headers.get('access-control-allow-origin'), origin);
      item = (await state.json()).files[0]; if (item.status === 'done') break;
      await new Promise(r => setTimeout(r, 20));
    }
    assert.equal(item.status, 'done');
    const download = await fetch(`${base}/jobs/${j.id}/files/${file.id}/download`, { headers: { Origin: origin } });
    assert.equal(download.headers.get('access-control-allow-origin'), origin);
    assert.equal((await sharp(Buffer.from(await download.arrayBuffer())).metadata()).format, 'webp');
    const deleted = await fetch(`${base}/jobs/${j.id}`, { method: 'DELETE', headers: { Origin: origin } }); assert.equal(deleted.status, 204);
  } finally { service.close(); await new Promise(r => server.close(r)); await rm(root, { recursive: true, force: true }); }
});

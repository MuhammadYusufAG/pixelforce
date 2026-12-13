import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createApp } from '../../backend/src/server.js';
import { api, CONNECTION_MESSAGE, resetMissingBatch, watchJob } from '../src/services/api.js';

test('HTTP status and network failures remain distinguishable', async () => {
  await assert.rejects(api('/jobs/old', {}, async () => new Response('{"error":"Batch hilang"}', { status: 404 })), e => e.status === 404 && e.message === 'Batch hilang');
  await assert.rejects(api('/jobs/old', {}, async () => { throw new TypeError('Failed to fetch'); }), e => e.status === 0 && e.message === CONNECTION_MESSAGE);
});

test('polling retries a disconnected server, then stops permanently on missing batch', async () => {
  let calls = 0, errors = 0, missing = 0;
  await new Promise(resolve => {
    watchJob('old', { onData: () => assert.fail('Unexpected data'), onError: () => errors++, onMissing: () => { missing++; resolve(); } }, {
      interval: 1,
      request: async () => { calls++; throw Object.assign(new Error('unavailable'), { status: calls === 1 ? 0 : 404 }); },
    });
  });
  await new Promise(r => setTimeout(r, 30));
  assert.equal(calls, 2); assert.equal(errors, 1); assert.equal(missing, 1);
});

test('disposed polling ignores late replies from the previous batch', async () => {
  let reject;
  const stop = watchJob('old', { onData: () => assert.fail('Stale data'), onError: () => assert.fail('Stale error'), onMissing: () => assert.fail('Stale reset') }, { request: () => new Promise((_, no) => { reject = no; }) });
  stop(); reject(Object.assign(new Error('missing'), { status: 404 }));
  await new Promise(r => setTimeout(r, 5));
});

test('real backend restart: old batch stops polling, original files can convert again', async () => {
  const tempRoot = await mkdtemp(path.join(tmpdir(), 'pixelforge-recovery-'));
  let service, server;
  async function start(port = 0) {
    service = await createApp({ tempRoot });
    server = service.app.listen(port, '127.0.0.1');
    await new Promise(r => server.once('listening', r));
    return server.address().port;
  }
  async function stop() { service.close(); await new Promise(r => server.close(r)); }
  try {
    const port = await start();
    const origin = `http://127.0.0.1:${port}`;
    const request = (url, options) => api(url, options, (relative, init) => fetch(origin + relative, init));
    const old = await request('/jobs', { method: 'POST' });
    const input = new File([await sharp({ create: { width: 128, height: 96, channels: 3, background: '#347856' } }).png().toBuffer()], 'source.png');
    let items = [{ id: 'local', file: input, preview: 'blob:original', remoteId: 'old-file', status: 'processing', outputSize: 42 }];
    await stop(); await start(port);
    let calls = 0;
    await new Promise(resolve => {
      watchJob(old.id, {
        onData: () => assert.fail('Old batch should be missing after restart'),
        onError: e => assert.fail(e.message),
        onMissing: () => { items = resetMissingBatch(items); resolve(); },
      }, { interval: 1, request: url => { calls++; return request(url); } });
    });
    await new Promise(r => setTimeout(r, 20));
    assert.equal(calls, 1);
    assert.equal(items[0].file, input); assert.equal(items[0].preview, 'blob:original');
    assert.equal(items[0].status, 'ready'); assert.equal(items[0].remoteId, undefined); assert.equal(items[0].outputSize, null);
    const fresh = await request('/jobs', { method: 'POST' });
    const body = new FormData(); body.append('image', items[0].file);
    const uploaded = await request(`/jobs/${fresh.id}/files`, { method: 'POST', body });
    await new Promise((resolve, reject) => {
      const cancel = watchJob(fresh.id, {
        onData: data => { const f = data.files.find(f => f.id === uploaded.id); if (f.status === 'done') { cancel(); resolve(); } if (f.status === 'error') { cancel(); reject(new Error(f.error)); } },
        onMissing: () => reject(new Error('New batch lost')), onError: reject,
      }, { interval: 5, request });
    });
    const result = await fetch(`${origin}/api/jobs/${fresh.id}/files/${uploaded.id}/download`);
    const output = Buffer.from(await result.arrayBuffer());
    assert.equal((await sharp(output).metadata()).format, 'webp');
    await sharp(output).raw().toBuffer();
  } finally { if (server?.listening) await stop(); await rm(tempRoot, { recursive: true, force: true }); }
});

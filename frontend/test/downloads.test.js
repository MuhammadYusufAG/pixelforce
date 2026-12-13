import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downloadFiles, saveDownload } from '../src/services/downloads.js';

const files = Array.from({ length: 60 }, (_, i) => ({ name: 'photo (' + (i + 1) + ').webp', url: 'https://api.example.com/api/jobs/batch/files/' + i + '/download' }));

test('downloads across all pages fetch sequentially and preserve distinct output names', async () => {
  let active = 0;
  const saved = [], progress = [];
  const result = await downloadFiles(files, {
    fetchImpl: async url => {
      assert.equal(active++, 0, 'Only one file may be held at a time');
      assert.equal(url, files[saved.length].url);
      return new Response(new Blob(['webp result'], { type: 'image/webp' }));
    },
    save: async (blob, name) => { assert.equal(blob.type, 'image/webp'); saved.push(name); active--; },
    onProgress: value => progress.push(value),
  });
  assert.equal(result.started, 60); assert.deepEqual(result.failed, []);
  assert.deepEqual(saved, files.map(f => f.name));
  assert.deepEqual(progress.at(-1), { current: 60, total: 60 });
});

test('HTTP and network failures are reported and remaining files still download', async () => {
  const saved = [];
  const result = await downloadFiles(files.slice(0, 3), {
    fetchImpl: async url => {
      if (url === files[0].url) return new Response('{}', { status: 404 });
      if (url === files[1].url) throw new Error('Connection lost');
      return new Response('webp');
    },
    save: async (_, name) => saved.push(name),
  });
  assert.equal(result.started, 1); assert.equal(result.failed.length, 2);
  assert.deepEqual(saved, [files[2].name]); assert.equal(result.cancelled, false);
});

test('cancelling stops further requests and does not report cancellation as a failed file', async () => {
  const controller = new AbortController(); let requests = 0;
  const result = await downloadFiles(files, {
    signal: controller.signal,
    fetchImpl: async (_, { signal }) => { requests++; assert.equal(signal, controller.signal); return new Response('webp'); },
    save: async () => controller.abort(),
  });
  assert.equal(requests, 1); assert.equal(result.started, 1);
  assert.equal(result.cancelled, true); assert.deepEqual(result.failed, []);
});

test('browser download releases its blob URL and anchor even if starting the download fails', async () => {
  const originalDocument = globalThis.document;
  const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
  let removed = false, revoked = null;
  globalThis.document = { body: { appendChild() {} }, createElement: () => ({ click() { throw new Error('Download blocked'); }, remove() { removed = true; } }) };
  URL.createObjectURL = () => 'blob:test-result'; URL.revokeObjectURL = url => { revoked = url; };
  try {
    await assert.rejects(saveDownload(new Blob(['webp']), 'photo.webp'), /Download blocked/);
    assert.equal(removed, true); assert.equal(revoked, 'blob:test-result');
  } finally {
    globalThis.document = originalDocument;
    URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke;
  }
});

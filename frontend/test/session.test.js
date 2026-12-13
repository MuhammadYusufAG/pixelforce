import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readBatch, rememberBatch, mergeBatchFiles } from '../src/services/session.js';
import { resetMissingBatch } from '../src/services/api.js';

const id = '695d41da-7bc5-4c2c-8eaa-b8f17a7b2112';
const remote = { id: 'file-1', name: 'photo.jpg', size: 2000, outputSize: 600, outputName: 'photo.webp', status: 'done', error: null };
test('Back/refresh restores the saved batch from the URL or tab storage; clear removes it', () => {
  const values = new Map();
  const storage = { getItem: k => values.get(k), setItem: (k,v) => values.set(k,v), removeItem: k => values.delete(k) };
  const location = { href: 'http://127.0.0.1:3001/' };
  const history = { state: {}, replaceState: (_, __, url) => { location.href = url.href; } };
  rememberBatch(id, storage, location, history);
  assert.equal(readBatch(storage, location.href), id);
  assert.equal(readBatch(storage, 'http://127.0.0.1:3001/'), id);
  assert.equal(readBatch({ getItem: () => { throw Error('disabled'); } }, location.href), id);
  rememberBatch(null, storage, location, history);
  assert.equal(readBatch(storage, location.href), null);
});
test('empty page restores completed files, download links, sizes and retryable errors', () => {
  const restored = mergeBatchFiles([], { id, files: [remote, { ...remote, id: 'file-2', status: 'error', error: 'Gambar rusak' }] });
  assert.equal(restored.length, 2);
  assert.equal(restored[0].file.name, 'photo.jpg'); assert.equal(restored[0].file.size, 2000);
  assert.equal(restored[0].outputSize, 600); assert.equal(restored[0].status, 'done');
  assert.equal(restored[0].preview, `/api/jobs/${id}/files/file-1/download`);
  assert.equal(restored[1].remoteId, 'file-2'); assert.equal(restored[1].error, 'Gambar rusak');
  assert.equal(mergeBatchFiles(restored, { id, files: [remote] }).length, 2);
  assert.deepEqual(resetMissingBatch(restored), []);
});
test('polling during upload does not duplicate an accepted file before upload response arrives', () => {
  const file = new File(['content'], 'photo.jpg');
  const local = [{ id: 'local', file, status: 'uploading', preview: 'blob:original' }];
  const duringUpload = mergeBatchFiles(local, { id, files: [remote] }, false);
  assert.equal(duringUpload.length, 1); assert.equal(duringUpload[0].file, file);
  const complete = mergeBatchFiles([{ ...duringUpload[0], remoteId: remote.id }], { id, files: [remote] }, false);
  assert.equal(complete.length, 1); assert.equal(complete[0].status, 'done'); assert.equal(complete[0].preview, 'blob:original');
});

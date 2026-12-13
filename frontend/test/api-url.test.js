import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApiUrl } from '../src/services/api-url.js';

test('local API keeps same origin; hosted upload, status and downloads go directly to backend', () => {
  assert.equal(createApiUrl()('/jobs'), '/api/jobs');
  const hosted = createApiUrl('https://api.example.com/');
  for (const route of ['/jobs', '/jobs/batch/files', '/jobs/batch', '/jobs/batch/files/file/download', '/jobs/batch/download', '/jobs/batch/resize']) assert.equal(hosted(route), `https://api.example.com/api${route}`);
});
test('rejects API base values that would generate broken endpoints or expose credentials', () => {
  for (const value of ['not-a-url', 'ftp://api.example.com', 'https://api.example.com/api', 'https://user:secret@api.example.com', 'https://api.example.com/?token=secret']) assert.throws(() => createApiUrl(value));
});

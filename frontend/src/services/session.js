import { apiUrl } from './api-url.js';
const KEY = 'pixelforge.active-batch';
const valid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value || '');

export function readBatch(storage, href) {
  const fromUrl = new URL(href).searchParams.get('batch');
  if (valid(fromUrl)) return fromUrl;
  try { const saved = storage.getItem(KEY); return valid(saved) ? saved : null; }
  catch { return null; }
}

export function rememberBatch(job, storage, location, history) {
  try { if (job) storage.setItem(KEY, job); else storage.removeItem(KEY); } catch { /* URL still supports restoring this page. */ }
  const url = new URL(location.href);
  if (job) url.searchParams.set('batch', job); else url.searchParams.delete('batch');
  history.replaceState(history.state, '', url);
}

export function mergeBatchFiles(items, batch, includeUnknown = true) {
  const remote = new Map(batch.files.map(f => [f.id, f]));
  const known = new Set(items.map(f => f.remoteId).filter(Boolean));
  const merged = items.map(f => {
    const r = remote.get(f.remoteId);
    return r ? { ...f, status: r.status, outputSize: r.outputSize, outputName: r.outputName, error: r.error,
      preview: f.restored && r.status === 'done' ? apiUrl(`/jobs/${batch.id}/files/${r.id}/download`) : f.preview } : f;
  });
  for (const f of batch.files) if (includeUnknown && !known.has(f.id)) merged.push({
    id: f.id, remoteId: f.id, restored: true,
    file: { name: f.name, size: f.size },
    preview: f.status === 'done' ? apiUrl(`/jobs/${batch.id}/files/${f.id}/download`) : null, status: f.status, outputSize: f.outputSize, outputName: f.outputName, error: f.error,
  });
  return merged;
}

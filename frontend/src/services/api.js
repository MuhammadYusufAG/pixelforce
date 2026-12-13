import { apiUrl } from './api-url.js';
export const CONNECTION_MESSAGE = 'Koneksi ke server terputus. Pastikan server tetap berjalan; status akan diperiksa kembali otomatis.';

export async function api(url, options, fetcher = fetch) {
  let res;
  try { res = await fetcher(apiUrl(url), options); }
  catch (cause) { throw Object.assign(new Error(CONNECTION_MESSAGE, { cause }), { status: 0 }); }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw Object.assign(new Error(body.error || 'Server tidak dapat dihubungi.'), { status: res.status });
  }
  return res.status === 204 ? null : res.json();
}

export function resetMissingBatch(items) {
  // Keep the original browser File and preview so the user can upload again.
  return items.filter(f => !f.restored).map(f => ({ ...f, remoteId: undefined, status: 'ready', uploadPercent: 0, outputSize: null, outputName: undefined, error: null }));
}

export function watchJob(job, { onData, onMissing, onError }, { request = api, interval = 800, maxDelay = 10000 } = {}) {
  let stopped = false, timer, failures = 0;
  async function poll() {
    try {
      const data = await request(`/jobs/${job}`);
      if (stopped) return;
      failures = 0; onData(data);
    } catch (error) {
      if (stopped) return;
      if (error.status === 404) { stopped = true; onMissing(); return; }
      failures++; onError(error);
    }
    if (!stopped) timer = setTimeout(poll, Math.min(maxDelay, interval * 2 ** Math.min(failures, 5)));
  }
  poll();
  return () => { stopped = true; clearTimeout(timer); };
}

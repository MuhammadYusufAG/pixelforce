export function createApiUrl(base = '') {
  const cleaned = base.trim().replace(/\/+$/, '');
  if (cleaned) {
    const url = new URL(cleaned);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('VITE_API_BASE_URL harus berupa origin backend, misalnya https://api.example.com (tanpa /api).');
  }
  return path => `${cleaned}/api${path}`;
}

export const apiUrl = createApiUrl(import.meta.env?.VITE_API_BASE_URL || '');

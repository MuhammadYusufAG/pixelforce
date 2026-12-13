import { defineConfig, loadEnv } from 'vite';
import { createApiUrl } from './src/services/api-url.js';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  const base = env.VITE_API_BASE_URL || '';
  createApiUrl(base);
  if (env.VERCEL && (!base || new URL(base).protocol !== 'https:')) throw new Error('Deployment Vercel membutuhkan VITE_API_BASE_URL=https://alamat-backend-anda tanpa /api. Siapkan backend terlebih dahulu.');
  return { plugins: [react(), tailwind()], server: { proxy: { '/api': { target: 'http://127.0.0.1:3001', changeOrigin: false } } } };
});

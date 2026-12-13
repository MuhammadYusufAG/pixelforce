import { mkdir } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { ZipArchive } from 'archiver';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'release/pixelforge-deploy-source.zip');
await mkdir(path.dirname(output), { recursive: true });
const stream = createWriteStream(output);
const zip = new ZipArchive({ zlib: { level: 9 } });
const completed = new Promise((resolve, reject) => { stream.on('close', resolve); stream.on('error', reject); zip.on('error', reject); zip.on('warning', reject); });
zip.pipe(stream);
// Explicit allowlist: never include user uploads, logs, node_modules or real .env files.
for (const file of ['package.json', 'package-lock.json', '.gitignore', '.vercelignore', '.dockerignore', '.env.example', 'vercel.json', 'Dockerfile', 'compose.yaml', 'README.md', 'DEPLOYMENT.md', 'VERIFICATION.md', 'frontend/package.json', 'frontend/index.html', 'frontend/vite.config.js', 'frontend/.env.example', 'backend/package.json', 'scripts/package-deploy.mjs']) zip.file(path.join(root, file), { name: file });
for (const dir of ['frontend/src', 'frontend/public', 'frontend/test', 'backend/src', 'backend/test']) zip.directory(path.join(root, dir), dir);
await zip.finalize(); await completed;
console.log(output);

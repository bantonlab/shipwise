// Build: npm run build:ui (writes ../dist, which is committed).
// Dev: start `sgb dashboard --port 4317 --no-open` in a target repo, run `npm run dev:ui`, then
// open http://localhost:5173/auth?token=<token from the dashboard URL>.
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const target = process.env.SGB_DASHBOARD ?? 'http://127.0.0.1:4317';
const proxy = {
  target,
  changeOrigin: true,
  configure: (/** @type {any} */ p) => p.on('proxyReq', (/** @type {any} */ req) => req.setHeader('origin', target)),
};

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/',
  plugins: [react()],
  build: {
    outDir: fileURLToPath(new URL('../dist', import.meta.url)),
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
  },
  server: { proxy: { '/api': proxy, '/auth': proxy } },
});

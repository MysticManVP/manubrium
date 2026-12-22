import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import pkg from './package.json' with { type: 'json' };

// Only the app's own code may run. Servers can be at any address, so data, images and video may come
// from anywhere; that is what lets people use their own Jellyfin.
const CSP = [
  "default-src 'none'",
  "script-src 'self' blob: 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' http: https: data: blob: manubrium-stream:",
  "media-src http: https: blob: manubrium-stream:",
  "connect-src 'self' http: https: ws: wss: data: blob: manubrium-stream:",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
const csp = {
  name: 'csp',
  apply: 'build', // the dev server needs inline scripts for hot reload
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }],
};

export default defineConfig({
  base: './',
  plugins: [react(), csp],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { port: 5173, strictPort: true },
  // these load their own workers and WebAssembly by address, which pre-bundling would break
  optimizeDeps: { exclude: ['jassub', 'libbitsub'], include: ['jassub > rvfc-polyfill', 'jassub > throughput'] },
  worker: { format: 'es' },
  build: { outDir: 'dist', target: 'chrome120' },
});

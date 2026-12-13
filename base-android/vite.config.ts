import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// A6: CSP só no build (o servidor de desenvolvimento precisa de inline/HMR).
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'", // o worker do pdf.js 4.10 usa WebAssembly para decodificar imagens JPEG 2000 (JPX); não é mais pelo Tesseract (D55/D64)
  "worker-src 'self' blob:",
  "connect-src 'self' blob: data:",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:", // sem mediastream: (câmera do escaneamento, removido na D55)
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
].join('; ');

const csp = (): Plugin => ({
  name: 'csp-meta',
  apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }],
});

export default defineConfig({
  plugins: [react(), csp()],
  base: './',
  build: { target: 'es2020' },
  worker: { format: 'es' },
});

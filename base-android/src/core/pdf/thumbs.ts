/**
 * Miniaturas de páginas (S08, lista de arquivos). Uma fila em segundo plano, uma página por vez, com
 * prioridade para o pedido mais recente (o que está na tela agora); cache em memória por documento
 * (WeakMap: some junto com o PDFDocumentProxy). Pedidos podem ser cancelados com AbortSignal.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';

/** Tetos da miniatura (CV8, D58): nunca pedir um canvas maior que isso, venha o que vier no MediaBox/CropBox/UserUnit. */
export const THUMB_MAX_W = 512, THUMB_MAX_AREA = 1_000_000, THUMB_MAX_RATIO = 2;
/** Escala do desenho fora disso = página com tamanho absurdo (ex.: 0,01 pt de largura); não desenha. */
const MIN_SCALE = 1e-4, MAX_SCALE = 64;

/** Miniatura impossível de desenhar com segurança: a lista mostra o estado "falhou" (sem tentar de novo). */
export class ThumbSizeError extends Error { constructor() { super('A página tem um tamanho inválido para a miniatura.'); this.name = 'ThumbSizeError'; } }

/**
 * Tamanho do canvas da miniatura (puro, testado). Largura pedida até THUMB_MAX_W; altura até 2× a largura (página
 * mais alta que isso mostra só o topo, como os apps de arquivos); área até 1 MP. Dimensão não finita ou ≤ 0, ou escala
 * absurda = ThumbSizeError, sem desenhar.
 */
export function thumbCanvasSize(pageW: number, pageH: number, width: number): { w: number; h: number; scale: number } {
  if (![pageW, pageH, width].every(n => Number.isFinite(n) && n > 0)) throw new ThumbSizeError();
  let w = Math.min(Math.round(width), THUMB_MAX_W);
  if (w < 1) throw new ThumbSizeError();
  let scale = w / pageW;
  if (!(scale >= MIN_SCALE && scale <= MAX_SCALE)) throw new ThumbSizeError();
  let h = Math.min(pageH * scale, w * THUMB_MAX_RATIO);
  if (!Number.isFinite(h)) throw new ThumbSizeError();
  if (w * h > THUMB_MAX_AREA) { const k = Math.sqrt(THUMB_MAX_AREA / (w * h)); w = Math.floor(w * k); h *= k; scale *= k; }
  return { w: Math.max(1, w), h: Math.max(1, Math.round(h)), scale };
}

/** Desenha a página `index` (0-based) com `width` px de largura e devolve um data URL JPEG (com os tetos do CV8). */
export async function renderThumb(pdf: PDFDocumentProxy, index: number, width: number, quality = 0.72, signal?: AbortSignal): Promise<string> {
  const page = await pdf.getPage(index + 1);
  const base = page.getViewport({ scale: 1 });
  const size = thumbCanvasSize(base.width, base.height, width);   // lança ThumbSizeError antes de criar o canvas
  const vp = page.getViewport({ scale: size.scale });
  const c = document.createElement('canvas');
  c.width = size.w; c.height = size.h;                           // página alta: o canvas corta e fica o topo
  try {
    const ctx = c.getContext('2d', { alpha: false })!;
    ctx.fillStyle = 'white'; ctx.fillRect(0, 0, c.width, c.height);   // JPEG sem fundo sairia preto
    const task = page.render({ canvasContext: ctx, viewport: vp });
    const stop = () => task.cancel();
    signal?.addEventListener('abort', stop, { once: true });
    try { await task.promise; } finally { signal?.removeEventListener('abort', stop); }
    if (signal?.aborted) throw new DOMException('cancelado', 'AbortError');
    return c.toDataURL('image/jpeg', quality);
  } finally {
    c.width = 0; c.height = 0;   // devolve a memória do canvas na hora (WebView Android)
  }
}

type Job = { pdf: PDFDocumentProxy; index: number; width: number; key: string; resolve(s: string): void; reject(e: unknown): void; signal?: AbortSignal };
const cache = new WeakMap<PDFDocumentProxy, Map<string, string>>();
const queue: Job[] = [];
let running = false;
const keyOf = (index: number, width: number) => `${index}:${width}`;

export function cachedThumb(pdf: PDFDocumentProxy, index: number, width: number): string | undefined {
  return cache.get(pdf)?.get(keyOf(index, width));
}

/** Miniatura da página (fila em segundo plano + cache). */
export function thumbFor(pdf: PDFDocumentProxy, index: number, width: number, signal?: AbortSignal): Promise<string> {
  const hit = cachedThumb(pdf, index, width);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve, reject) => {
    const job: Job = { pdf, index, width, key: keyOf(index, width), resolve, reject, signal };
    queue.push(job);
    signal?.addEventListener('abort', () => {
      const k = queue.indexOf(job);
      if (k >= 0) { queue.splice(k, 1); reject(new DOMException('cancelado', 'AbortError')); }
    }, { once: true });
    void pump();
  });
}

async function pump() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const job = queue.pop()!;                       // o mais recente primeiro
      if (job.signal?.aborted) { job.reject(new DOMException('cancelado', 'AbortError')); continue; }
      const hit = cachedThumb(job.pdf, job.index, job.width);
      if (hit) { job.resolve(hit); continue; }
      try {
        const url = await renderThumb(job.pdf, job.index, job.width);
        let m = cache.get(job.pdf); if (!m) { m = new Map(); cache.set(job.pdf, m); }
        m.set(job.key, url);
        job.resolve(url);
      } catch (e) { job.reject(e); }
      await new Promise(r => setTimeout(r, 0));       // cede a vez para a interface entre uma e outra
    }
  } finally { running = false; }
}

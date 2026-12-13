/**
 * Busca no texto do documento (S07). Puro (sem DOM): roda no node em tests/search.test.ts.
 * - Ignora acentos, maiúsculas e ligaduras ("acao" acha "AÇÃO"; "fi" acha "ﬁ") e trata espaços em sequência como um só.
 * - Devolve, para cada ocorrência, retângulos no espaço do PDF (pontos), prontos para pdfRectToLocalBox.
 * - Percorre página por página, cedendo a vez entre elas; pode ser cancelada por AbortSignal.
 * Os textos de cada página ficam em cache por documento (WeakMap: somem junto com o PDFDocumentProxy).
 */
import type { Rect } from '../edit/ops';

/** O que usamos do pdf.js (assim o teste não precisa do tipo completo). */
interface TextItemLike { str: string; transform: number[]; width: number; height: number; hasEOL?: boolean }
interface PageLike { getTextContent(): Promise<{ items: unknown[] }> }
export interface PdfLike { numPages: number; getPage(n: number): Promise<PageLike> }

/** Texto de uma página, já normalizado para busca. */
export interface PageText {
  /** texto original (itens concatenados; quebra de linha vira espaço) */
  str: string;
  /** texto normalizado (sem acento, minúsculo, espaços colapsados) */
  norm: string;
  /** norm[i] veio de str[map[i]] */
  map: Int32Array;
  /** cada item do pdf.js: faixa [start, end) em `str` e a geometria */
  items: { start: number; end: number; t: number[]; width: number; height: number }[];
}

export interface SearchHit {
  pageIndex: number;
  /** faixa [start, end) em PageText.str */
  start: number; end: number;
  /** retângulos no espaço do PDF (um por item de texto tocado) */
  rects: Rect[];
}

const COMBINING = /[\u0300-\u036f]/g;

/** Normaliza um caractere (ou par substituto) para comparação. Pode virar 0, 1 ou vários caracteres. */
function foldChar(ch: string): string {
  return ch.normalize('NFKD').replace(COMBINING, '').toLowerCase();
}
const isSpace = (c: string) => /\s/.test(c);

/** Normaliza o termo de busca do mesmo jeito que o texto da página. */
export function normalizeQuery(q: string): string {
  let out = '';
  for (const ch of q) {
    const f = foldChar(ch);
    for (const c of f) {
      if (isSpace(c)) { if (out && !out.endsWith(' ')) out += ' '; } else out += c;
    }
  }
  return out.trim();
}

/** Monta o PageText a partir dos itens do getTextContent. */
export function buildPageText(rawItems: unknown[]): PageText {
  let str = '';
  const items: PageText['items'] = [];
  for (const raw of rawItems) {
    const it = raw as TextItemLike;
    if (typeof it?.str !== 'string') continue;   // markedContent
    const start = str.length;
    str += it.str;
    items.push({ start, end: str.length, t: it.transform, width: it.width, height: it.height });
    if (it.hasEOL) str += ' ';
  }
  const norm: string[] = [];
  const map: number[] = [];
  let prevSpace = true;            // tira espaços do começo
  let i = 0;
  for (const ch of str) {
    const f = foldChar(ch);
    for (const c of f) {
      if (isSpace(c)) {
        if (!prevSpace) { norm.push(' '); map.push(i); prevSpace = true; }
      } else { norm.push(c); map.push(i); prevSpace = false; }
    }
    i += ch.length;
  }
  return { str, norm: norm.join(''), map: Int32Array.from(map), items };
}

/** Faixas [start, end) em `str` onde o termo aparece. */
export function findInPage(pt: PageText, q: string): [number, number][] {
  const out: [number, number][] = [];
  if (!q) return out;
  let from = 0;
  for (;;) {
    const k = pt.norm.indexOf(q, from);
    if (k < 0) break;
    const s = pt.map[k];
    const lastOrig = pt.map[k + q.length - 1];
    // fim = depois do caractere original (inclui par substituto)
    const cp = pt.str.codePointAt(lastOrig) ?? 0;
    out.push([s, lastOrig + (cp > 0xffff ? 2 : 1)]);
    from = k + Math.max(1, q.length);
  }
  return out;
}

/**
 * Retângulos (espaço do PDF) para a faixa [start, end) do texto. A largura de cada caractere é
 * aproximada pela média do item (o pdf.js não dá a largura por glifo); serve para realçar e rolar até lá.
 */
export function rangeRects(pt: PageText, start: number, end: number): Rect[] {
  const rects: Rect[] = [];
  for (const it of pt.items) {
    if (it.end <= start || it.start >= end || it.end === it.start) continue;
    const len = it.end - it.start;
    const s = Math.max(start, it.start) - it.start, e = Math.min(end, it.end) - it.start;
    const [a, b, c, d, ox, oy] = it.t;
    const ul = Math.hypot(a, b) || 1, vl = Math.hypot(c, d) || 1;
    const ux = a / ul, uy = b / ul, vx = c / vl, vy = d / vl;     // direção do texto e "para cima"
    const h = it.height || vl;
    const x0 = (it.width * s) / len, x1 = (it.width * e) / len;
    const ys = [-0.25 * h, 0.9 * h];
    const xs: number[] = [], yy: number[] = [];
    for (const x of [x0, x1]) for (const y of ys) { xs.push(ox + ux * x + vx * y); yy.push(oy + uy * x + vy * y); }
    rects.push([Math.min(...xs), Math.min(...yy), Math.max(...xs), Math.max(...yy)]);
  }
  return rects;
}

/* ---------- cache por documento ---------- */
const cache = new WeakMap<object, Map<number, Promise<PageText>>>();
export function pageText(pdf: PdfLike, pageIndex: number): Promise<PageText> {
  let m = cache.get(pdf);
  if (!m) { m = new Map(); cache.set(pdf, m); }
  let p = m.get(pageIndex);
  if (!p) {
    p = pdf.getPage(pageIndex + 1).then(pg => pg.getTextContent()).then(tc => buildPageText(tc.items));
    p.catch(() => m!.delete(pageIndex));        // erro numa página: tenta de novo na próxima busca
    m.set(pageIndex, p);
  }
  return p;
}

export interface SearchProgress { hits: SearchHit[]; done: number; total: number; noText: boolean }

/**
 * Busca em todas as páginas. `onProgress` é chamado a cada página com os resultados acumulados.
 * `noText` = nenhuma página tem texto (PDF escaneado sem OCR). Página que falha é pulada.
 */
export async function searchDocument(pdf: PdfLike, query: string, o: { signal?: AbortSignal; onProgress?(p: SearchProgress): void } = {}): Promise<SearchProgress> {
  const q = normalizeQuery(query);
  const hits: SearchHit[] = [];
  let chars = 0;
  const total = pdf.numPages;
  for (let i = 0; i < total; i++) {
    if (o.signal?.aborted) throw new DOMException('Busca cancelada', 'AbortError');
    let pt: PageText;
    try { pt = await pageText(pdf, i); } catch { continue; }
    chars += pt.norm.replace(/ /g, '').length;
    if (q) for (const [s, e] of findInPage(pt, q)) hits.push({ pageIndex: i, start: s, end: e, rects: rangeRects(pt, s, e) });
    o.onProgress?.({ hits: hits.slice(), done: i + 1, total, noText: false });
    if (i % 8 === 7) await new Promise(r => setTimeout(r, 0));   // deixa a interface respirar
  }
  return { hits, done: total, total, noText: chars === 0 };
}

/**
 * Conversão tela ↔ PDF. Tudo passa pelo viewport do pdf.js (que já sabe escala e /Rotate da página).
 * "Cliente" = coordenadas de getBoundingClientRect/getClientRects; "PDF" = espaço de usuário em pontos.
 * Puro (sem DOM): testável no node com tests/coords.test.ts.
 */
import type { Pt, Rect } from '../edit/ops';

/** O que usamos do PageViewport do pdf.js. */
export interface ViewportLike {
  convertToPdfPoint(x: number, y: number): number[];
  convertToViewportPoint(x: number, y: number): number[];
  convertToViewportRectangle(rect: number[]): number[];
}
export interface BoxLike { left: number; top: number; right: number; bottom: number }
export interface PageGeom { index: number; box: BoxLike; viewport: ViewportLike }

const norm = (a: number, b: number, c: number, d: number): Rect => [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];

/** Ponto na tela → ponto do PDF, dado o retângulo da página na tela. */
export function clientToPdfPoint(x: number, y: number, box: BoxLike, vp: ViewportLike): Pt {
  const [px, py] = vp.convertToPdfPoint(x - box.left, y - box.top);
  return [px, py];
}
/** Ponto do PDF → ponto local da página (px, origem no canto superior esquerdo da página). */
export function pdfToLocalPoint(p: Pt, vp: ViewportLike): Pt {
  const [x, y] = vp.convertToViewportPoint(p[0], p[1]);
  return [x, y];
}
/** Retângulo da tela → retângulo normalizado do PDF [x0, y0, x1, y1]. Funciona com páginas giradas. */
export function clientRectToPdfRect(r: BoxLike, box: BoxLike, vp: ViewportLike): Rect {
  const [ax, ay] = vp.convertToPdfPoint(r.left - box.left, r.top - box.top);
  const [bx, by] = vp.convertToPdfPoint(r.right - box.left, r.bottom - box.top);
  return norm(ax, ay, bx, by);
}
/** Retângulo do PDF → caixa CSS local da página (para desenhar previews). */
export function pdfRectToLocalBox(rect: Rect, vp: ViewportLike): { left: number; top: number; width: number; height: number } {
  const [x0, y0, x1, y1] = vp.convertToViewportRectangle(rect);
  return { left: Math.min(x0, x1), top: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) };
}

/**
 * Retângulos de uma seleção de texto (Range.getClientRects) → quads por página.
 * Cada retângulo vai para a página que contém o seu centro. Pedaços na mesma linha
 * (o pdf.js quebra palavras em vários spans) são unidos.
 */
export function selectionRectsToQuads(rects: Iterable<BoxLike>, pages: PageGeom[]): Map<number, Rect[]> {
  const byPage = new Map<number, Rect[]>();
  for (const rect of rects) {
    if (rect.right - rect.left < 1 || rect.bottom - rect.top < 1) continue;
    const cx = (rect.left + rect.right) / 2, cy = (rect.top + rect.bottom) / 2;
    const pg = pages.find(p => cx >= p.box.left && cx <= p.box.right && cy >= p.box.top && cy <= p.box.bottom);
    if (!pg) continue;
    const q = clientRectToPdfRect(rect, pg.box, pg.viewport);
    const list = byPage.get(pg.index) ?? [];
    const same = list.find(o => Math.abs(o[1] - q[1]) < 2 && Math.abs(o[3] - q[3]) < 2 && q[0] <= o[2] + 3 && q[2] >= o[0] - 3);
    if (same) { same[0] = Math.min(same[0], q[0]); same[2] = Math.max(same[2], q[2]); } else list.push(q);
    byPage.set(pg.index, list);
  }
  return byPage;
}

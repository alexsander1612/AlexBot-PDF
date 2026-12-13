/**
 * Anotações já gravadas no PDF, lidas pelo pdf.js (só dados: nada de HTML do PDF vai para a tela).
 * Cache por documento aberto: depois de salvar o host troca o PDFDocumentProxy e o cache se renova sozinho.
 */
import { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from '../../../core/pdf/engine';
import type { Pt, Rect } from '../../../core/edit/ops';

/** Tipos de marcação que entram na lista e que a borracha apaga (links, widgets e popups ficam de fora). */
export const markupSubtypes = new Set(['Text', 'FreeText', 'Highlight', 'Underline', 'StrikeOut', 'Squiggly', 'Ink',
  'Line', 'Square', 'Circle', 'Polygon', 'PolyLine', 'Stamp', 'Caret']);

export interface SavedAnnot {
  id: string; pageIndex: number; subtype: string; rect: Rect;
  quads: Rect[]; inkPaths: Pt[][];
  author: string; contents: string; modified?: Date;
}

const str = (v: unknown) => (v && typeof v === 'object' && typeof (v as { str?: unknown }).str === 'string' ? (v as { str: string }).str : '');
const toRect = (r: ArrayLike<number> | undefined): Rect | null =>
  r && r.length === 4 && Array.from(r).every(Number.isFinite) ? [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])] : null;

/** Data do PDF "D:20261126103000-03'00'" → Date (só para exibir). */
export function pdfDate(s: unknown): Date | undefined {
  if (typeof s !== 'string') return undefined;
  const m = /D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(s);
  if (!m) return undefined;
  const d = new Date(Date.UTC(+m[1], +(m[2] ?? 1) - 1, +(m[3] ?? 1), +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)));
  const tz = /([+-])(\d{2})'?(\d{2})?/.exec(s.slice(m[0].length));
  if (tz) d.setUTCMinutes(d.getUTCMinutes() - (tz[1] === '+' ? 1 : -1) * (+tz[2] * 60 + +(tz[3] ?? 0)));
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function parse(raw: unknown[], pageIndex: number): SavedAnnot[] {
  const out: SavedAnnot[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    const subtype = typeof r.subtype === 'string' ? r.subtype : '';
    if (!markupSubtypes.has(subtype) || typeof r.id !== 'string') continue;
    const rect = toRect(r.rect as ArrayLike<number>);
    if (!rect) continue;
    const quads: Rect[] = [];
    const qp = r.quadPoints as ArrayLike<number> | undefined;
    if (qp && qp.length % 8 === 0) for (let i = 0; i < qp.length; i += 8) {
      const xs = [qp[i], qp[i + 2], qp[i + 4], qp[i + 6]], ys = [qp[i + 1], qp[i + 3], qp[i + 5], qp[i + 7]];
      quads.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
    }
    const inkPaths: Pt[][] = [];
    for (const l of (r.inkLists as ArrayLike<number>[] | undefined) ?? []) {
      const p: Pt[] = []; for (let i = 0; i + 1 < l.length; i += 2) p.push([l[i], l[i + 1]]); inkPaths.push(p);
    }
    out.push({
      id: r.id, pageIndex, subtype, rect, quads, inkPaths,
      author: str(r.titleObj), contents: str(r.contentsObj),
      modified: pdfDate(r.modificationDate) ?? pdfDate(r.creationDate),
    });
  }
  return out;
}

const cache = new WeakMap<PDFDocumentProxy, Map<number, Promise<SavedAnnot[]>>>();
export function loadSaved(pdf: PDFDocumentProxy, pageIndex: number): Promise<SavedAnnot[]> {
  let m = cache.get(pdf); if (!m) { m = new Map(); cache.set(pdf, m); }
  let p = m.get(pageIndex);
  if (!p) {
    p = pdf.getPage(pageIndex + 1).then(pg => pg.getAnnotations({ intent: 'display' })).then(a => parse(a, pageIndex));
    p.catch(() => m!.delete(pageIndex));
    m.set(pageIndex, p);
  }
  return p;
}

export function useSavedPage(pdf: PDFDocumentProxy, pageIndex: number): SavedAnnot[] {
  const [list, setList] = useState<SavedAnnot[]>([]);
  useEffect(() => {
    let alive = true;
    loadSaved(pdf, pageIndex).then(l => { if (alive) setList(l); }, () => { if (alive) setList([]); });
    return () => { alive = false; };
  }, [pdf, pageIndex]);
  return list;
}

/**
 * Texto marcado por destaque/sublinhado/riscado, tirado do textContent da página (texto puro).
 * Pega os itens cujo retângulo cruza algum quad e corta pela proporção horizontal.
 */
export async function markedText(pdf: PDFDocumentProxy, a: SavedAnnot): Promise<string> {
  if (!a.quads.length) return '';
  const page = await pdf.getPage(a.pageIndex + 1);
  const tc = await page.getTextContent();
  const parts: string[] = [];
  for (const it of tc.items as { str?: string; transform?: number[]; width?: number; height?: number }[]) {
    if (!it.str || !it.transform) continue;
    const [, b, , , x, y] = it.transform;
    const w = it.width ?? 0, h = it.height || Math.hypot(it.transform[2], it.transform[3]) || 10;
    const vertical = Math.abs(b) > 0.5;
    const box: Rect = vertical ? [x - h, y, x, y + w] : [x, y, x + w, y + h];
    for (const q of a.quads) {
      const ix0 = Math.max(q[0], box[0]), ix1 = Math.min(q[2], box[2]);
      const iy0 = Math.max(q[1], box[1]), iy1 = Math.min(q[3], box[3]);
      if (ix1 <= ix0 || iy1 <= iy0) continue;
      let s = it.str;
      if (!vertical && w > 0) {
        const from = Math.floor(((ix0 - box[0]) / w) * s.length + 0.3), to = Math.ceil(((ix1 - box[0]) / w) * s.length - 0.3);
        s = s.slice(Math.max(0, from), Math.max(from, to));
      }
      if (s.trim()) parts.push(s.trim());
      break;
    }
  }
  return parts.join(' ').replace(/\s+/g, ' ').slice(0, 500);
}

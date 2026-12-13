/** Geometria do modo Preencher e assinar: caixas locais (px, como o leitor vê) ↔ retângulos do PDF (pontos). */
import type { Pt, Rect } from '../../../core/edit/ops';
import { clientRectToPdfRect, pdfRectToLocalBox, type ViewportLike } from '../../../core/pdf/coords';

export interface Box { left: number; top: number; width: number; height: number }
type Vp = ViewportLike & { width: number; height: number; scale: number };

const ORIGIN = { left: 0, top: 0, right: 0, bottom: 0 };

export const rectToBox = (r: Rect, vp: Vp): Box => pdfRectToLocalBox(r, vp);
export const boxToRect = (b: Box, vp: Vp): Rect =>
  clientRectToPdfRect({ left: b.left, top: b.top, right: b.left + b.width, bottom: b.top + b.height }, ORIGIN, vp);

/** Mantém a caixa dentro da página. */
export function clampBox(b: Box, vp: Vp): Box {
  const width = Math.min(b.width, vp.width), height = Math.min(b.height, vp.height);
  return { width, height, left: Math.min(Math.max(0, b.left), vp.width - width), top: Math.min(Math.max(0, b.top), vp.height - height) };
}

/** Caixa de wPt × hPt (tamanho visual em pontos do PDF) com o centro-esquerdo (ou o centro) no ponto local. */
export function rectAt(vp: Vp, at: Pt, wPt: number, hPt: number, anchor: 'center' | 'left' = 'center'): Rect {
  const w = wPt * vp.scale, h = hPt * vp.scale;
  const left = anchor === 'center' ? at[0] - w / 2 : at[0];
  return boxToRect(clampBox({ left, top: at[1] - h / 2, width: w, height: h }, vp), vp);
}

/* ---------- medida de texto (Helvetica ≈ Arial ≈ Liberation Sans, mesmas larguras) ---------- */
export const TEXT_FONT = 'Helvetica, Arial, "Liberation Sans", sans-serif';
export const LINE_H = 1.2;
let measureCtx: CanvasRenderingContext2D | null = null;
/** Largura do texto em tamanho 1. */
export function textWidth1(text: string): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 0.55;
  measureCtx.font = `100px ${TEXT_FONT}`;
  return measureCtx.measureText(text).width / 100;
}
/** Mesmo cálculo do handler (form.ts textOps): o tamanho que faz o texto caber na caixa. */
export function fitTextSize(text: string, w: number, h: number): number {
  const lines = text.split('\n');
  let size = h / (lines.length * LINE_H);
  for (const l of lines) { const wl = textWidth1(l); if (wl > 0) size = Math.min(size, (w * 0.98) / wl); }
  return Math.max(1, size);
}
/** Caixa (em pontos) para o texto num tamanho dado. */
export function textSizePt(text: string, sizePt: number): [number, number] {
  const lines = (text || ' ').split('\n');
  const w = Math.max(...lines.map(l => textWidth1(l))) * sizePt / 0.98 + 1;
  return [Math.max(w, sizePt), lines.length * sizePt * LINE_H];
}

/** Data de hoje dd/mm/aaaa (igual ao handler). */
export function hojeBR(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

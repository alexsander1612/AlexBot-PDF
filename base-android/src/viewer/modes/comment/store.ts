/** Estado do modo Comentar compartilhado entre a barra, as sobreposições das páginas e o painel. */
import { create } from 'zustand';
import type { Pt, Rect, RGB } from '../../../core/edit/ops';

export type CommentTool = 'highlight' | 'underline' | 'strike' | 'note' | 'text' | 'ink' | 'eraser';
export const textTools: CommentTool[] = ['highlight', 'underline', 'strike'];

/** Cores da paleta (nomes dos tokens --annot-*). */
export const colorKeys = ['yellow', 'green', 'blue', 'pink', 'orange', 'ink-black', 'ink-blue', 'ink-red'] as const;
export type ColorKey = typeof colorKeys[number];
export const colorNames: Record<ColorKey, string> = {
  yellow: 'Amarelo', green: 'Verde', blue: 'Azul-claro', pink: 'Rosa', orange: 'Laranja',
  'ink-black': 'Preto', 'ink-blue': 'Azul', 'ink-red': 'Vermelho',
};
/** Reserva, caso o CSS ainda não tenha carregado (mesmos valores dos tokens). */
const fallback: Record<ColorKey, RGB> = {
  yellow: [1, 0.831, 0], green: [0.373, 0.816, 0.408], blue: [0.31, 0.706, 1], pink: [1, 0.435, 0.694], orange: [1, 0.604, 0.18],
  'ink-black': [0.067, 0.067, 0.067], 'ink-blue': [0.122, 0.31, 0.82], 'ink-red': [0.831, 0.125, 0.125],
};
export function colorRgb(key: ColorKey): RGB {
  const v = typeof document !== 'undefined' ? getComputedStyle(document.documentElement).getPropertyValue(`--annot-${key}`).trim() : '';
  const m = /^#?([0-9a-f]{6})$/i.exec(v);
  if (!m) return fallback[key];
  return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16) / 255) as RGB;
}

/** Espessura da caneta (pt) e tamanho do texto (pt), em 3 níveis. */
export const inkWidths = [1, 2.5, 5] as const;
export const textSizes = [10, 14, 20] as const;
export const levelNames = ['Fino', 'Médio', 'Grosso'] as const;

export interface TextDraft { pageIndex: number; rect: Rect }
export interface NoteDraft { pageIndex: number; at: Pt }

interface CommentState {
  tool: CommentTool; color: ColorKey; level: 0 | 1 | 2;
  /** caixa de texto sendo digitada (uma por vez) */
  textDraft: TextDraft | null;
  /** nota recém-colocada esperando o texto */
  noteDraft: NoteDraft | null;
  /** retângulos das anotações SALVAS (id do pdf.js → rect), para as previews de "será apagada" */
  savedRects: Record<string, Rect>;
  setTool(t: CommentTool): void; setColor(c: ColorKey): void; setLevel(l: 0 | 1 | 2): void;
  setTextDraft(d: TextDraft | null): void; setNoteDraft(d: NoteDraft | null): void;
  rememberRects(r: Record<string, Rect>): void;
}

export const useComment = create<CommentState>(set => ({
  tool: 'highlight', color: 'yellow', level: 1, textDraft: null, noteDraft: null, savedRects: {},
  setTool: tool => set(s => ({
    tool,
    // a caneta e o texto começam com uma cor de tinta; o destaque, com uma cor clara
    color: (tool === 'ink' || tool === 'text') && !s.color.startsWith('ink-') ? 'ink-black'
      : textTools.includes(tool) && s.color === 'ink-black' ? 'yellow' : s.color,
    textDraft: null, noteDraft: null,
  })),
  setColor: color => set({ color }), setLevel: level => set({ level }),
  setTextDraft: textDraft => set({ textDraft }), setNoteDraft: noteDraft => set({ noteDraft }),
  rememberRects: r => set(s => ({ savedRects: { ...s.savedRects, ...r } })),
}));

export const newId = () => crypto.randomUUID();

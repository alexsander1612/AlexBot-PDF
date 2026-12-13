/**
 * Fase C (C06, Flora): auxiliares dos leitores de texto Word (DOCX, ODT, RTF, DOC). Puro: roda no worker e no node.
 * Sem DOM, sem rede. Unidades do modelo: pontos (1/72 pol.).
 */
import type { Alinhamento, RGB } from '../contrato.ts';
import { LIMITES } from '../limites.ts';
import { elementos, nomeLocal } from '../xml/sax.ts';
import type { No } from '../xml/sax.ts';

/** Windows-1252: 0x80..0x9F viram caracteres especiais; o resto é Latin-1. */
const CP1252_80_9F = [
  0x20ac, 0x0081, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008d, 0x017d, 0x008f,
  0x0090, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x009d, 0x017e, 0x0178,
];

/** Um byte em Windows-1252 para o caractere correspondente. */
export function cp1252(b: number): string {
  if (b >= 0x80 && b <= 0x9f) return String.fromCharCode(CP1252_80_9F[b - 0x80]);
  return String.fromCharCode(b);
}

/** Bytes em Windows-1252 para texto. */
export function decodificarCp1252(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += cp1252(b[i]);
  return s;
}

/** Twips (1/20 pt) para pontos. */
export const twipsPt = (t: number): number => t / 20;

/** EMU (1/914400 pol.) para pontos. */
export const emuPt = (e: number): number => e / 12700;

/** Número finito ou `padrao`. */
export function numeroOu(v: string | number | undefined | null, padrao: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : padrao;
}

/** Cor `RRGGBB` ou `#RRGGBB` para RGB 0..1. Qualquer outra coisa (ex.: `auto`) é `undefined`. */
export function corHex(h: string | undefined | null): RGB | undefined {
  if (typeof h !== 'string') return undefined;
  const m = /^#?([0-9A-Fa-f]{6})$/.exec(h.trim());
  if (!m) return undefined;
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * Medida com unidade (`2.5cm`, `12pt`, `1in`, `10mm`, `16px`, `1pc`) para pontos.
 * Sem unidade ou desconhecida: `undefined`.
 */
export function medidaPt(s: string | undefined | null): number | undefined {
  if (typeof s !== 'string') return undefined;
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(cm|mm|in|pt|px|pc)\s*$/i.exec(s);
  if (!m) return undefined;
  const v = parseFloat(m[1]);
  switch (m[2].toLowerCase()) {
    case 'cm': return v * 28.3465;
    case 'mm': return v * 2.83465;
    case 'in': return v * 72;
    case 'pc': return v * 12;
    case 'px': return v * 0.75;
    default: return v;
  }
}

/** Alinhamento de Word (`w:jc`, valores do OOXML) para o modelo. */
export function alinhamentoOoxml(v: string | undefined): Alinhamento | undefined {
  switch (v) {
    case 'center': return 'centro';
    case 'right': case 'end': return 'direita';
    case 'both': case 'distribute': return 'justificado';
    case 'left': case 'start': return 'esquerda';
    default: return undefined;
  }
}

/** Verdadeiro para um `w:b`, `w:i`... sem valor ou com valor que não é falso (`0`, `false`, `off`, `none`). */
export function ligadoOoxml(v: string | undefined | null, presente: boolean): boolean {
  if (!presente) return false;
  return !(v === '0' || v === 'false' || v === 'off' || v === 'none');
}

/** Busca em profundidade o primeiro elemento com esse nome local (para em `LIMITES.profundidade`). */
export function buscar(no: No, nome: string, prof = 0): No | undefined {
  if (prof > LIMITES.profundidade) return undefined;
  for (const f of elementos(no)) {
    if (nomeLocal(f.nome) === nome) return f;
    const r = buscar(f, nome, prof + 1);
    if (r) return r;
  }
  return undefined;
}

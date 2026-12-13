/**
 * Leitura em voz (D18): frases de um documento do pdf.js, página a página, com o realce já calculado.
 * Puro (sem DOM): usa o cache de texto da busca (`pageText`, um getTextContent por página e documento).
 */
import { pageText, rangeRects, normalizeQuery, findInPage, type PdfLike } from '../pdf/search.ts';
import { splitLines, findBoilerplate, segmentPage, sentenceAt, type Sentence } from './segment.ts';
import type { SentenceSource, Pos } from './player.ts';

/** Quantas páginas olhar para achar cabeçalho e rodapé repetidos. */
export const BOILER_SAMPLE = 8;

/** Janela de amostra perto da página onde a leitura começa. */
export function sampleWindow(numPages: number, near: number): number[] {
  const len = Math.min(BOILER_SAMPLE, numPages);
  const a = Math.max(0, Math.min(near - 2, numPages - len));
  return Array.from({ length: len }, (_, k) => a + k);
}

export interface PdfSource extends SentenceSource {
  /** Posição da frase que contém o trecho selecionado na página (ou null se o texto não for achado). */
  posForSelection(pageIndex: number, selected: string): Promise<Pos | null>;
}

export function createPdfSource(pdf: PdfLike, near = 0): PdfSource {
  let boiler: Promise<Set<string>> | null = null;
  const getBoiler = () => (boiler ??= (async () => {
    const pages = await Promise.all(sampleWindow(pdf.numPages, near).map(i => pageText(pdf, i).then(splitLines).catch(() => [])));
    return findBoilerplate(pages);
  })());

  const cache = new Map<number, Promise<Sentence[]>>();
  const sentences = (i: number) => {
    let p = cache.get(i);
    if (!p) {
      p = (async () => {
        const [pt, b] = await Promise.all([pageText(pdf, i), getBoiler()]);
        return segmentPage(pt, i, b).map(s => ({ ...s, rects: rangeRects(pt, s.start, s.end) }));
      })();
      p.catch(() => cache.delete(i));
      cache.set(i, p);
    }
    return p;
  };

  return {
    numPages: pdf.numPages,
    sentences,
    async posForSelection(pageIndex, selected) {
      const q = normalizeQuery(selected.slice(0, 200));
      if (!q || pageIndex < 0 || pageIndex >= pdf.numPages) return null;
      const pt = await pageText(pdf, pageIndex);
      const hit = findInPage(pt, q)[0];
      if (!hit) return null;
      const idx = sentenceAt(await sentences(pageIndex), hit[0]);
      return idx < 0 ? null : { page: pageIndex, idx };
    },
  };
}

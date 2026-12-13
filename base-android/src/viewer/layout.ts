/**
 * Posições fixas do visualizador, em px a partir do pé da tela (sem a área segura). Puro: testado em
 * tests/salvar.test.ts. G83: a barra de leitura em voz (TtsBar) e o toast nunca se cobrem; o toast sobe acima
 * do que estiver aberto (barra do modo, indicador de página, TtsBar).
 */

/**
 * Indicador de página: no modo Ler fica logo acima da barra (64 px + 16); no Comentar, acima da barra de 3–4 linhas
 * (dica 49 + cores 48 + espessura 48 no celular + ferramentas 52 + borda ≈ 198, + 16) (V2, D79); nos outros modos, acima das barras mais altas.
 */
export const PAGE_PILL_BOTTOM = { read: 80, comment: 214, other: 140 } as const;
/** Altura do indicador de página (botões de 48 px na página única). */
export const PAGE_PILL_H = 48;
/** TtsBar: acima do indicador de página do modo Ler (80 + 48 + 4). */
export const TTS_BAR_BOTTOM = PAGE_PILL_BOTTOM.read + PAGE_PILL_H + 4;
/** Folga entre o toast e o que está embaixo dele. */
export const TOAST_GAP = 8;

/** Folga entre a barra inferior do modo e o indicador de página. */
export const PILL_GAP = 16;

/**
 * Indicador de página logo acima da barra inferior do modo. N2 (Otto): com a altura MEDIDA da barra (muda com a
 * Borracha, com a largura ≥ 640 px e com a área segura); sem medida válida, os valores fixos acima.
 */
export function pagePillBottom(mode: string, barH?: number): number {
  if (typeof barH === 'number' && Number.isFinite(barH) && barH > 0) return Math.ceil(barH) + PILL_GAP;
  return mode === 'read' ? PAGE_PILL_BOTTOM.read : mode === 'comment' ? PAGE_PILL_BOTTOM.comment : PAGE_PILL_BOTTOM.other;
}

/**
 * Distância do toast até o pé da tela no visualizador: acima do indicador de página e, com a leitura em voz aberta,
 * acima da TtsBar (altura medida, que cresce quando mostra um aviso). Altura inválida conta como a mínima (56 px).
 */
export function viewerToastBottom(o: { mode: string; ttsOpen: boolean; ttsHeight: number; barH?: number }): number {
  const pill = pagePillBottom(o.mode, o.barH) + PAGE_PILL_H + TOAST_GAP;
  if (!o.ttsOpen || o.mode !== 'read') return pill;
  const h = Number.isFinite(o.ttsHeight) && o.ttsHeight > 0 ? o.ttsHeight : 56;
  return Math.max(pill, TTS_BAR_BOTTOM + Math.ceil(h) + TOAST_GAP);
}

/**
 * Tempo-limite do OCR (C03, Íris). Puro: roda no node.
 * Por que existe: no tesseract.js 7 a promessa do `createWorker` pode NUNCA resolver nem rejeitar (achado E-C2 do Elo),
 * e uma página difícil pode prender o wasm por tempo indefinido. Quem estoura o limite é encerrado por nós.
 */
import { ErroOcr } from './erros.ts';

/** Limites padrão (ms). A inicialização lê ~4,4 MB de dados e ~3,9 MB de núcleo: folgado para celular modesto. */
export const LIMITES_OCR = {
  inicializacaoMs: 60_000,
  /** Base por página mais um tanto por megapixel: página A4 a 300 dpi tem 8,7 MP. */
  paginaBaseMs: 60_000,
  paginaPorMegapixelMs: 15_000,
  paginaTetoMs: 300_000,
  /** Teto de pixels de uma página entregue ao OCR (A4 a 300 dpi = 8,7 MP; folga para Ofício/A3 a 200 dpi). */
  maxPixels: 16_000_000,
  /** O heap do wasm só cresce: o worker é trocado por um novo a cada tantas páginas. */
  reciclarAposPaginas: 25,
} as const;

/** Tempo-limite de uma página, proporcional ao tamanho da imagem. */
export function limiteDaPagina(largura: number, altura: number): number {
  const mp = Math.max(0, largura * altura) / 1e6;
  const ms = LIMITES_OCR.paginaBaseMs + mp * LIMITES_OCR.paginaPorMegapixelMs;
  return Math.round(Math.min(LIMITES_OCR.paginaTetoMs, ms));
}

/**
 * Espera `promessa` por no máximo `ms`. Se estourar: chama `aoEstourar` (encerrar o worker) e rejeita com
 * ErroOcr('SEM_RESPOSTA'). O temporizador é sempre limpo. Um resultado que chegue depois do estouro é ignorado.
 */
export function comLimite<T>(promessa: Promise<T>, ms: number, aoEstourar?: () => void): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) throw new ErroOcr('INTERNO', undefined, `tempo-limite inválido: ${ms}`);
  return new Promise<T>((resolver, rejeitar) => {
    let fechado = false;
    const relogio = setTimeout(() => {
      if (fechado) return;
      fechado = true;
      try { aoEstourar?.(); } catch { /* encerrar nunca pode esconder o erro principal */ }
      rejeitar(new ErroOcr('SEM_RESPOSTA'));
    }, ms);
    promessa.then(
      v => { if (!fechado) { fechado = true; clearTimeout(relogio); resolver(v); } },
      e => { if (!fechado) { fechado = true; clearTimeout(relogio); rejeitar(e); } },
    );
  });
}

/**
 * Fase C (C10, Íris): a página onde uma imagem cai. Uma imagem = uma página A4 (retrato ou paisagem, pela proporção),
 * com a imagem inteira dentro da margem, centralizada. Unidade: pontos (1 px da imagem = 1 pt antes do encaixe).
 * Puro.
 */
import type { Pagina, PaginaFixa, ImagemPosta, IdImagem } from '../modelo.ts';
import { PAGINA_A4 } from '../modelo.ts';

export const MARGEM_IMAGEM_PT = 36;   // meia polegada, dos dois lados

const arred = (n: number) => Math.round(n * 100) / 100;

export function paginaParaImagem(largura: number, altura: number): { pagina: Pagina; caixa: { x: number; y: number; largura: number; altura: number } } {
  const retrato = altura >= largura;
  const pw = retrato ? PAGINA_A4.largura : PAGINA_A4.altura;
  const ph = retrato ? PAGINA_A4.altura : PAGINA_A4.largura;
  const aw = pw - 2 * MARGEM_IMAGEM_PT, ah = ph - 2 * MARGEM_IMAGEM_PT;
  const s = Math.min(aw / largura, ah / altura);
  const w = largura * s, h = altura * s;
  return {
    pagina: { largura: arred(pw), altura: arred(ph), margem: { cima: MARGEM_IMAGEM_PT, direita: MARGEM_IMAGEM_PT, baixo: MARGEM_IMAGEM_PT, esquerda: MARGEM_IMAGEM_PT } },
    caixa: { x: arred((pw - w) / 2), y: arred((ph - h) / 2), largura: arred(w), altura: arred(h) },
  };
}

/** Página fixa com uma imagem só (o que o leitor de imagem e a fonte de SVG/HEIC montam). */
export function paginaFixaDaImagem(id: IdImagem, largura: number, altura: number): PaginaFixa {
  const { pagina, caixa } = paginaParaImagem(largura, altura);
  const posta: ImagemPosta = { imagem: id, x: caixa.x, y: caixa.y, largura: caixa.largura, altura: caixa.altura };
  return { pagina, caixas: [], imagens: [posta] };
}

/**
 * Fase C (C04, Tito): figuras vetoriais (plano seção 3.2, item 8). CÓDIGO PURO.
 * Região com muitos traços e sem texto (gráfico desenhado) vira imagem. Esta função só ACHA as regiões; quem
 * recorta os pixels é a janela (a página rasterizada), pelo gancho `recortar` da análise.
 */
import type { Traco } from '../contrato.ts';
import { componentes } from './grupos.ts';
import type { Caixa, Item } from './linhas.ts';

/** Traços mínimos para uma região ser figura. */
export const TRACOS_MINIMOS = 20;
/** Tamanho mínimo da região, em pontos (largura e altura). */
export const LADO_MINIMO = 40;
/** Folga (pt) para considerar um traço dentro de uma área já ocupada por tabela ou imagem. */
const FOLGA_EXCLUIDA = 1;
/** Distância (pt) para dois traços contarem como do mesmo desenho (agrupamento por contato). */
const TOLERANCIA_TRACOS = 2;

/**
 * Acha as regiões de figura vetorial. Como faz: cada traço vira uma caixa (traços dentro de tabela ou imagem já
 * conhecida são ignorados); os traços que se tocam formam grupos; grupo com TRACOS_MINIMOS traços e pelo menos
 * LADO_MINIMO de largura e altura, e sem texto dentro, vira figura. O texto é o critério de sobra: gráfico com
 * legenda ou rótulo não é desenho sem texto, e fica com o texto.
 */
export function figurasVetoriais(tracos: readonly Traco[], itens: readonly Item[], excluidas: readonly Caixa[], pulso: () => void = () => {}): Caixa[] {
  const caixas: Caixa[] = [];
  for (const t of tracos) {
    const x0 = Math.min(t.x1, t.x2), x1 = Math.max(t.x1, t.x2), top = Math.min(t.y1, t.y2), bottom = Math.max(t.y1, t.y2);
    const dentro = excluidas.some(e => x0 >= e.x0 - FOLGA_EXCLUIDA && x1 <= e.x1 + FOLGA_EXCLUIDA && top >= e.top - FOLGA_EXCLUIDA && bottom <= e.bottom + FOLGA_EXCLUIDA);
    if (!dentro) caixas.push({ x0, x1, top, bottom });
  }
  const saida: Caixa[] = [];
  for (const grupo of componentes(caixas, TOLERANCIA_TRACOS, pulso)) {
    if (grupo.length < TRACOS_MINIMOS) continue;
    let x0 = Infinity, x1 = -Infinity, top = Infinity, bottom = -Infinity;
    for (const i of grupo) {
      const c = caixas[i];
      if (c.x0 < x0) x0 = c.x0;
      if (c.x1 > x1) x1 = c.x1;
      if (c.top < top) top = c.top;
      if (c.bottom > bottom) bottom = c.bottom;
    }
    if (x1 - x0 < LADO_MINIMO || bottom - top < LADO_MINIMO) continue;
    const temTexto = itens.some(it => {
      const cx = (it.x0 + it.x1) / 2, cy = (it.top + it.bottom) / 2;
      return cx >= x0 && cx <= x1 && cy >= top && cy <= bottom;
    });
    if (!temTexto) saida.push({ x0, x1, top, bottom });
  }
  return saida;
}

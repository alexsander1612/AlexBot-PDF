/**
 * Fase C (C09, Tito): planilha → fluxo, para o PDF (plano 4.3, grade paginada). PURO: roda no worker e no node.
 *
 * - Cada aba vira um título (nome da aba) e uma tabela; a tabela quebra entre páginas (compor/fluxo.ts).
 * - Aba LARGA: se as colunas não cabem na largura útil com 72 pt cada, a aba é dividida em partes de colunas, com
 *   o título "Nome, parte 2 de 3". Cada parte cabe na página sem reduzir a fonte. (O plano fala em paisagem e em
 *   reduzir até 60%: o modelo de fluxo tem uma página só, então paisagem fica para quando o modelo aceitar página
 *   por aba. Pedido no relatório.)
 * - Tetos (`limites.ts`): 50 abas; 1 milhão de células; 2 000 páginas. A contagem de páginas é uma ESTIMATIVA pela
 *   altura das linhas (22 pt), feita antes de compor: passa do teto → GRANDE_DEMAIS com a frase "escolha menos abas".
 *
 * Mesclagens: a que começa numa parte fica na parte (recortada); a que começa antes dela some (as células continuam
 * no texto).
 */
import type { Aba, DocModel, Pagina } from '../modelo.ts';
import { PAGINA_A4 } from '../modelo.ts';
import { planilhaParaFluxo } from '../adaptar.ts';
import { ConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES } from '../limites.ts';

/** Largura mínima de coluna para a grade continuar legível (pt). */
export const LARGURA_MINIMA_COLUNA = 72;
/** Altura estimada de uma linha da grade e do título de uma aba (pt). */
export const ALTURA_LINHA = 22;
const ALTURA_TITULO = 40;

const colunasDe = (linhas: readonly unknown[][]): number => linhas.reduce((m, l) => Math.max(m, l.length), 0);

/** Parte de uma aba: colunas [c0, c1) das linhas dela, com mesclagens recortadas. */
export function parteDaAba(aba: Aba, c0: number, c1: number, nome: string): Aba {
  const parte: Aba = { nome, linhas: aba.linhas.map(l => l.slice(c0, c1)) };
  if (aba.larguras) parte.larguras = aba.larguras.slice(c0, c1);
  const mesclas = (aba.mesclas ?? [])
    .filter(m => m.c >= c0 && m.c < c1)
    .map(m => ({ l: m.l, c: m.c - c0, linhas: m.linhas, colunas: Math.min(m.colunas, c1 - m.c) }))
    .filter(m => m.linhas * m.colunas > 1);
  if (mesclas.length) parte.mesclas = mesclas;
  return parte;
}

/** Abas → partes que cabem na largura (uma aba estreita continua inteira). */
export function dividirAbas(abas: readonly Aba[], maxColunas: number): Aba[] {
  const saida: Aba[] = [];
  for (const aba of abas) {
    const colunas = colunasDe(aba.linhas);
    if (colunas <= maxColunas) { saida.push(aba); continue; }
    const n = Math.ceil(colunas / maxColunas);
    for (let k = 0; k < n; k++) {
      const c0 = k * maxColunas, c1 = Math.min(colunas, c0 + maxColunas);
      saida.push(parteDaAba(aba, c0, c1, `${aba.nome}, parte ${k + 1} de ${n}`));
    }
  }
  return saida;
}

/** Páginas estimadas de uma lista de abas numa página de altura útil `util`. */
export function paginasEstimadas(abas: readonly Aba[], util: number): number {
  let n = 0;
  for (const aba of abas) n += Math.max(1, Math.ceil((ALTURA_TITULO + aba.linhas.length * ALTURA_LINHA) / util));
  return n;
}

/**
 * Planilha → fluxo pronto para o PDF. Lança GRANDE_DEMAIS (frase de `limites.ts`) se passar dos tetos.
 * Sem ler nada da entrada além do modelo.
 */
export function planilhaParaFluxoPdf(doc: DocModel, pagina: Pagina = PAGINA_A4): DocModel {
  if (doc.conteudo.forma !== 'planilha') throw new ConvertError('INTERNO');
  const abas = doc.conteudo.abas;
  if (abas.length > LIMITES.planilha.abas) throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.planilhaPdf);
  let celulas = 0;
  for (const aba of abas) celulas += aba.linhas.length * colunasDe(aba.linhas);
  if (celulas > LIMITES.planilha.celulas) throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.planilhaGrande);

  const margem = pagina.margem ?? { cima: 0, direita: 0, baixo: 0, esquerda: 0 };
  const util = pagina.largura - margem.esquerda - margem.direita;
  const alturaUtil = pagina.altura - margem.cima - margem.baixo;
  const maxColunas = Math.max(1, Math.floor(util / LARGURA_MINIMA_COLUNA));
  const partes = dividirAbas(abas, maxColunas);
  if (paginasEstimadas(partes, alturaUtil) > LIMITES.planilha.paginasPdf) throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.planilhaPdf);
  return planilhaParaFluxo({ meta: doc.meta, conteudo: { forma: 'planilha', abas: partes }, imagens: doc.imagens, avisos: doc.avisos }, pagina);
}

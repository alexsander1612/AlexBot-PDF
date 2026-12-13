/**
 * Fase C (C04, Tito): títulos (plano seção 3.2, item 4). CÓDIGO PURO.
 *
 * Corpo = tamanho com mais caracteres. Título = tamanho ≥ 1,15 × corpo (e isolado ou curto), ou negrito isolado e
 * curto. Níveis 1 a 3 pela ordem dos tamanhos. Etiqueta de estrutura do PDF (H1…H6) tem prioridade sobre a heurística.
 */
import type { Linha } from './linhas.ts';

/** Título = tamanho de fonte de pelo menos 1,15 vez o corpo (texto de corpo tem 1 x corpo). */
export const FATOR_TITULO = 1.15;
/** Sem texto para medir, o corpo assume 10 pt (tamanho típico de documento). */
const CORPO_PADRAO = 10;
/** Isolado = espaço de pelo menos 60% do tamanho da letra acima e abaixo da linha (título fica solto na página). */
const FRACAO_ISOLAMENTO = 0.6;
/** Título de texto comprido só vale se isolado: até 15 palavras sem isolamento ainda conta (título de uma frase). */
const PALAVRAS_TITULO = 15;
/** Negrito isolado vira título de nível 3 se tiver até 12 palavras e tamanho de pelo menos 90% do corpo. */
const PALAVRAS_NEGRITO = 12;
const FRACAO_CORPO_NEGRITO = 0.9;
/** Nível máximo que a heurística atribui (3). Títulos com etiqueta H1 a H6 do PDF não passam por aqui e mantêm o nível da etiqueta. */
const NIVEL_MAX_HEURISTICO = 3;
/** Passo de arredondamento dos tamanhos (meio ponto), para agrupar tamanhos quase iguais. */
const PASSO_TAMANHO = 0.5;

/** Tamanho de fonte mais usado, pesado pelos caracteres. Sem texto: 10 pt. */
export function tamanhoDoCorpo(linhas: readonly Linha[]): number {
  const peso = new Map<number, number>();
  for (const l of linhas) {
    const k = Math.round(l.tamanho * (1 / PASSO_TAMANHO)) * PASSO_TAMANHO;
    peso.set(k, (peso.get(k) ?? 0) + l.texto.length);
  }
  let melhor = CORPO_PADRAO, pesoMelhor = -1;
  for (const [k, p] of peso) {
    if (p > pesoMelhor || (p === pesoMelhor && k < melhor)) { melhor = k; pesoMelhor = p; }
  }
  return melhor;
}

/** Nível de cada linha: 0 é texto corrido; 1 a 6 é título. Só títulos ganham nível. */
export function niveisDeTitulo(linhas: readonly Linha[], corpo: number): number[] {
  const n = linhas.length;
  const nivel = new Array<number>(n).fill(0);
  const candidatos: { i: number; tam: number }[] = [];
  for (let i = 0; i < n; i++) {
    const l = linhas[i];
    const et = l.etiqueta ?? '';
    const m = /^H([1-6])$/.exec(et);
    if (m) { nivel[i] = Number(m[1]); continue; }
    if (et === 'P' || et === 'L') continue;
    const palavras = l.texto.split(' ').length;
    const acima = i === 0 ? Infinity : l.top - linhas[i - 1].bottom;
    const abaixo = i === n - 1 ? Infinity : linhas[i + 1].top - l.bottom;
    const isolado = acima > FRACAO_ISOLAMENTO * l.tamanho && abaixo > FRACAO_ISOLAMENTO * l.tamanho;
    if (l.tamanho >= FATOR_TITULO * corpo && (isolado || palavras <= PALAVRAS_TITULO)) candidatos.push({ i, tam: Math.round(l.tamanho * (1 / PASSO_TAMANHO)) * PASSO_TAMANHO });
    else if (l.negrito && isolado && palavras <= PALAVRAS_NEGRITO && l.tamanho >= FRACAO_CORPO_NEGRITO * corpo) nivel[i] = NIVEL_MAX_HEURISTICO;
  }
  const tamanhos = [...new Set(candidatos.map(c => c.tam))].sort((a, b) => b - a);
  for (const c of candidatos) nivel[c.i] = Math.min(NIVEL_MAX_HEURISTICO, tamanhos.indexOf(c.tam) + 1);
  return nivel;
}

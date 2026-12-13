/**
 * Fase C (C04, Tito): listas (plano seção 3.2, item 5). CÓDIGO PURO.
 * Marcador no começo da linha: bolinha ou traço (não ordenada), ou número, letra ou romano com `.` ou `)` (ordenada).
 * Limite honesto: "I. Título" ou "A) texto" no começo de um parágrafo também viram item de lista.
 */

/** Marcador de item de lista: se é ordenado (1., a), i)) e quantos caracteres do começo da linha ele ocupa, para cortá-los do texto. */
export interface Marcador {
  ordenada: boolean;
  /** Quantos caracteres do começo da linha são o marcador (e o espaço depois dele). */
  cortar: number;
}

/** Espaçamento de recuo por nível de lista (em tamanhos de letra) e nível máximo aceito. */
const PASSO_NIVEL_EM = 2;
const NIVEL_MAXIMO_LISTA = 8;
/** Marcador de lista não ordenada: bolinhas e traços, seguidos de espaço e texto. */
const RE_NAO_ORDENADA = /^[•\-–—◦▪●○■□·*]\s+(?=\S)/;
/** Marcador ordenado: número até 3 dígitos, letra ou romano (até 6 letras), com "." ou ")", seguido de espaço e texto. */
const RE_ORDENADA = /^(\d{1,3}[.)]|[a-z]\)|[ivxlcdm]{1,6}[.)])\s+(?=\S)/i;

/** Reconhece o marcador no começo do texto. Como faz: tenta primeiro os não ordenados (bolinha, traço) e depois os ordenados (número, letra, romano). Devolve null se a linha não começa com marcador. */
export function marcadorDe(texto: string): Marcador | null {
  const a = RE_NAO_ORDENADA.exec(texto);
  if (a) return { ordenada: false, cortar: a[0].length };
  const b = RE_ORDENADA.exec(texto);
  if (b) return { ordenada: true, cortar: b[0].length };
  return null;
}

/**
 * Nível do item pelo recuo: a cada 2 tamanhos de letra de deslocamento a partir da margem (0 a 8). Quem chama usa o
 * nível para aninhar listas (sublista recuada). O tamanho mínimo de 1 pt evita divisão por zero.
 */
export function nivelDeLista(x0: number, margem: number, tamanho: number): number {
  const passo = PASSO_NIVEL_EM * Math.max(tamanho, 1);
  return Math.min(NIVEL_MAXIMO_LISTA, Math.max(0, Math.round((x0 - margem) / passo)));
}

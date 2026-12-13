/**
 * Fase C (C04, Tito): análise de estrutura, passo 1 (plano do Atlas, seção 3.2, item 1).
 * CÓDIGO PURO (roda no worker e no node): sem DOM, sem rede. Tipos vêm de contrato/modelo, por `import type`.
 *
 * Itens de texto (trechos com posição) → linhas (pela linha de base) → partes (separadas por paradas de coluna,
 * vão maior que 2 espaços) → trechos com estilo (runs). Itens inválidos (NaN, vazios) são descartados aqui.
 */
import type { ItemTexto } from '../contrato.ts';
import type { Bloco, Papel } from '../modelo.ts';

/** Retângulo em pontos; y cresce para baixo (top < bottom). */
export interface Caixa { x0: number; x1: number; top: number; bottom: number }

/** Item conferido: número finito, texto não vazio, tamanho plausível. */
export interface Item extends Caixa {
  texto: string; base: number; tamanho: number; fonte: string; negrito: boolean; italico: boolean;
}
/** Pedaço de texto com o mesmo estilo. */
export interface Run { texto: string; negrito: boolean; italico: boolean; tamanho: number; fonte: string }
/** Trecho da linha separado por parada de coluna. */
export interface Parte extends Caixa { texto: string; runs: Run[] }
/** Linha de texto: caixa, linha de base, tamanho mediano, texto, estilo (negrito e runs), partes (trechos entre paradas de coluna) e, se houver, a etiqueta da estrutura do PDF e o papel (cabeçalho ou rodapé). */
export interface Linha extends Caixa {
  tipo: 'linha';
  base: number; tamanho: number; texto: string; negrito: boolean;
  runs: Run[]; partes: Parte[];
  /** Etiqueta da estrutura do PDF (H1…H6, P, L, TABLE…), em maiúsculas, quando o PDF tem. */
  etiqueta?: string;
  papel?: Papel;
}
/** Bloco já pronto (tabela ou figura) tratado como um elemento da página na ordenação. */
export interface ElemBloco extends Caixa { tipo: 'bloco'; bloco: Bloco }
/** Elemento da página na ordenação de leitura: uma linha de texto ou um bloco já pronto (tabela ou figura). */
export type Elem = Linha | ElemBloco;

/** Dois itens são da mesma linha se as linhas de base distam até isto vezes a fonte (seção 3.2). */
export const TOLERANCIA_LINHA = 0.3;
/** Vão entre palavras, em em: acima disto vira espaço. */
export const VAO_ESPACO = 0.25;
/** Vão maior que 2 espaços: parada de coluna. */
export const VAO_PARADA = 0.5;
/** Folga (pt) para decidir se duas palavras estão separadas por um vão de coluna (ver cortarNosVaos). */
const FOLGA_VAO = 2;
/** Teto de altura de um item (pt). Acima disso o PDF está corrompido e o valor é cortado. */
const ALTURA_MAXIMA_ITEM = 2000;
/** Teto de tamanho de fonte (pt), pelo mesmo motivo. */
const TAMANHO_MAXIMO_ITEM = 1000;
/** Tamanho de fonte assumido quando o PDF não informa nenhum (10 pt, tamanho típico de texto corrido). */
const TAMANHO_PADRAO_ITEM = 10;
/** Quando o PDF não dá a linha de base, ela fica a 80% da altura do item, contando de cima (aproximação de fonte comum). */
const FRACAO_ASCENDENTE = 0.8;
/** Quando o PDF não dá a largura, estima 0,5 tamanho por caractere (média de fonte proporcional). */
const LARGURA_MEDIA_CARACTERE = 0.5;
/** A cada quantos itens a análise confere se o trabalho deve parar (cancelamento sem travar a tela). */
const PULSO_A_CADA_ITENS = 2000;

const finito = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Mediana (média dos dois do meio quando a quantidade é par). Lista vazia = 0. */
export function mediana(valores: readonly number[]): number {
  if (valores.length === 0) return 0;
  const s = valores.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Confere cada item do PDF (dado de fora): descarta o que não é número finito ou texto vazio, e corrige o que é só
 * implausível (altura e tamanho acima dos tetos, linha de base e largura ausentes). Espaços repetidos viram um só.
 */
export function limparItens(itens: unknown): Item[] {
  if (!Array.isArray(itens)) return [];
  const saida: Item[] = [];
  for (const bruto of itens) {
    const it = bruto as Partial<ItemTexto> | null;
    if (!it || typeof it !== 'object' || typeof it.texto !== 'string') continue;
    const texto = it.texto.replace(/\s+/g, ' ').trim();
    if (!texto || !finito(it.x) || !finito(it.y)) continue;
    const altura = finito(it.altura) && it.altura > 0 ? Math.min(it.altura, ALTURA_MAXIMA_ITEM) : 0;
    const tamanho = finito(it.tamanho) && it.tamanho > 0 ? Math.min(it.tamanho, TAMANHO_MAXIMO_ITEM) : (altura || TAMANHO_PADRAO_ITEM);
    const base = finito(it.base) ? it.base : it.y + (altura || tamanho) * FRACAO_ASCENDENTE;
    const largura = finito(it.largura) && it.largura > 0 ? it.largura : texto.length * tamanho * LARGURA_MEDIA_CARACTERE;
    saida.push({
      texto, x0: it.x, x1: it.x + largura, top: it.y, bottom: it.y + (altura || tamanho), base, tamanho,
      fonte: typeof it.fonte === 'string' ? it.fonte.slice(0, 200) : '',
      negrito: it.negrito === true, italico: it.italico === true,
    });
  }
  return saida;
}

/**
 * Junta os itens de uma página em linhas. Duas colunas que dividem a linha de base viram linhas separadas: a linha
 * é cortada nos vãos de coluna (`vaos`, de detectarVaos). `pulso` é chamado a cada 2 000 itens (cancelamento).
 */
export function montarLinhas(itens: readonly Item[], pulso: () => void = () => {}, vaos: readonly { a: number; b: number }[] = []): Linha[] {
  const ordem = itens.slice().sort((a, b) => a.base - b.base || a.x0 - b.x0);
  const grupos: Item[][] = [];
  let atual: Item[] = [];
  let ref = 0, tamRef = 0, n = 0;
  for (const it of ordem) {
    if (++n % PULSO_A_CADA_ITENS === 0) pulso();
    if (atual.length > 0 && Math.abs(it.base - ref) <= TOLERANCIA_LINHA * Math.max(it.tamanho, tamRef)) atual.push(it);
    else { atual = [it]; grupos.push(atual); ref = it.base; tamRef = it.tamanho; }
  }
  const saida: Linha[] = [];
  for (const g of grupos) for (const pedaco of cortarNosVaos(g, vaos)) saida.push(linhaDe(pedaco));
  return saida;
}

/** Corta um grupo da mesma linha de base onde um vão de coluna separa os itens (nenhum item atravessa o vão). */
function cortarNosVaos(grupo: Item[], vaos: readonly { a: number; b: number }[]): Item[][] {
  if (vaos.length === 0 || grupo.length < 2) return [grupo];
  const g = grupo.slice().sort((a, b) => a.x0 - b.x0);
  const pedacos: Item[][] = [[g[0]]];
  for (let k = 1; k < g.length; k++) {
    const a = g[k - 1], b = g[k];
    // Separa quando o trecho entre os dois itens está no vão: o item da esquerda pode invadir a sarjeta (linha
    // ragged), então basta ele terminar antes do fim do vão e o da direita começar no fim do vão.
    const separa = vaos.some(v => a.x1 <= v.b - FOLGA_VAO && b.x0 >= v.b - FOLGA_VAO);
    if (separa) pedacos.push([b]); else pedacos[pedacos.length - 1].push(b);
  }
  return pedacos;
}

/**
 * Monta uma linha a partir dos itens da mesma linha de base.
 * Como faz: ordena por x; um vão maior que VAO_PARADA × tamanho abre nova parte (coluna); um vão médio (VAO_ESPACO) vira espaço. A caixa vem dos itens e o tamanho é a mediana, para um item grande não estragar a linha.
 */
function linhaDe(grupo: Item[]): Linha {
  const g = grupo.slice().sort((a, b) => a.x0 - b.x0);
  const partes: Parte[] = [novaParte(g[0].x0)];
  let parte = partes[0];
  let anterior: Item | null = null;
  for (const it of g) {
    if (anterior) {
      const tam = Math.max(it.tamanho, anterior.tamanho);
      const vao = it.x0 - anterior.x1;
      if (vao > VAO_PARADA * tam) { parte = novaParte(it.x0); partes.push(parte); }
      else if (vao > VAO_ESPACO * tam) { parte.texto += ' '; separarRuns(parte.runs); }
    }
    acrescentarItem(parte, it);
    anterior = it;
  }
  const runs: Run[] = [];
  partes.forEach((p, k) => {
    if (k > 0) separarRuns(runs);
    acrescentarRuns(runs, p.runs);
  });
  let top = Infinity, bottom = -Infinity, x1 = -Infinity, soma = 0, negrito = true;
  for (const it of g) {
    if (it.top < top) top = it.top;
    if (it.bottom > bottom) bottom = it.bottom;
    if (it.x1 > x1) x1 = it.x1;
    soma += it.base;
    if (!it.negrito) negrito = false;
  }
  return {
    tipo: 'linha', x0: partes[0].x0, x1, top, bottom, base: soma / g.length,
    tamanho: mediana(g.map(i => i.tamanho)), texto: partes.map(p => p.texto).join(' '), negrito,
    runs, partes,
  };
}

/** Parte vazia (trecho entre duas paradas de coluna), começando em x0. */
function novaParte(x0: number): Parte {
  return { texto: '', x0, x1: x0, top: Infinity, bottom: -Infinity, runs: [] };
}

/** Acrescenta o texto de um item à parte e amplia a caixa da parte para incluí-lo. */
function acrescentarItem(parte: Parte, it: Item): void {
  parte.texto += it.texto;
  parte.x1 = Math.max(parte.x1, it.x1);
  parte.top = Math.min(parte.top, it.top);
  parte.bottom = Math.max(parte.bottom, it.bottom);
  const u = parte.runs[parte.runs.length - 1];
  if (u && u.negrito === it.negrito && u.italico === it.italico && u.tamanho === it.tamanho && u.fonte === it.fonte) u.texto += it.texto;
  else parte.runs.push({ texto: it.texto, negrito: it.negrito, italico: it.italico, tamanho: it.tamanho, fonte: it.fonte });
}

/** Um espaço entre palavras: vai para o fim do último trecho de estilo. */
export function separarRuns(runs: Run[]): void {
  const u = runs[runs.length - 1];
  if (u) u.texto += ' ';
}

/** Acrescenta `runs` ao fim de `acc`, juntando com o último quando o estilo é igual. Copia: não altera `runs`. */
export function acrescentarRuns(acc: Run[], runs: readonly Run[]): void {
  for (const r of runs) {
    const u = acc[acc.length - 1];
    if (u && u.negrito === r.negrito && u.italico === r.italico && u.tamanho === r.tamanho && u.fonte === r.fonte) u.texto += r.texto;
    else acc.push({ ...r });
  }
}

/** Tira os `n` primeiros caracteres (ex.: o marcador de uma lista). Copia os trechos. */
export function cortarInicio(runs: readonly Run[], n: number): Run[] {
  let resto = n;
  const saida: Run[] = [];
  for (const r of runs) {
    if (resto >= r.texto.length) { resto -= r.texto.length; continue; }
    saida.push({ ...r, texto: r.texto.slice(resto) });
    resto = 0;
  }
  return saida;
}

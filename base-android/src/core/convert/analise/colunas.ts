/**
 * Fase C (C04, Tito): colunas por corte XY (plano seção 3.2, item 2). CÓDIGO PURO.
 *
 * Uma faixa vertical vazia com 12 pt ou mais, livre em pelo menos 60% da altura do bloco, é um vão de coluna.
 * Elementos que atravessam um vão (títulos e tabelas largas) quebram a página em faixas de leitura. Dentro de cada
 * faixa, até 3 colunas; mais que isso cai na ordem simples de cima para baixo.
 */
import type { Caixa } from './linhas.ts';

/** Vão de coluna: faixa horizontal (de a até b, em pontos) sem texto. Separa colunas quando o vão é largo o bastante. */
export interface Vao { a: number; b: number }

/** Largura mínima de um vão de coluna, em pontos. */
export const LARGURA_VAO = 12;
/** Fração da altura do bloco que precisa estar livre na faixa. */
export const FRACAO_VAO = 0.6;
/** Folga (pt) para considerar que um elemento "cruza" o vão: encostar a até 2 pt da borda não é invadir. */
export const FOLGA = 2;
/** Quantidade mínima de caixas para haver algum vão (com menos, não há o que separar). */
const MIN_CAIXAS = 2;
/** Número máximo de faixas do histograma de x: a largura do bloco é dividida em no máximo esta quantidade (custo linear). */
const MAX_FAIXAS_HISTOGRAMA = 4000;
/** Tolerância para comparar frações de ponto flutuante (evita que 0,6 exato vire "não livre" por erro de arredondamento). */
const TOLERANCIA_FLUTUANTE = 1e-9;
/** Número máximo de passos no refinamento de cada vão (a sarjeta é procurada em até 600 faixas). */
const MAX_PASSOS_REFINO = 600;
/** Menor passo do refinamento, em pt (não adianta procurar com faixas menores que meio ponto). */
const PASSO_MINIMO_REFINO = 0.5;
/** Acima de 2 vãos na mesma faixa a página é texto complexo demais para dividir em colunas: fica uma sequência só. */
const MAX_VAOS_POR_FAIXA = 2;
/** Linhas (alturas diferentes de y) de cada lado: menos que isso é tabela curta, não coluna. */
export const LINHAS_POR_LADO = 5;

/**
 * Vãos verticais do bloco. Medida pela ALTURA do bloco (do topo ao pé), não pela soma das alturas dos itens:
 * uma faixa livre em 60% da altura do bloco é coluna. Cada lado do vão precisa de LINHAS_POR_LADO linhas, para
 * que uma tabela curta não vire duas colunas. Histograma por faixas de até 1/4 000 da largura: custo linear.
 */
export function detectarVaos<T extends Caixa>(caixas: readonly T[]): Vao[] {
  if (caixas.length < MIN_CAIXAS) return [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const c of caixas) {
    if (c.x0 < minX) minX = c.x0;
    if (c.x1 > maxX) maxX = c.x1;
    if (c.top < minY) minY = c.top;
    if (c.bottom > maxY) maxY = c.bottom;
  }
  const total = maxY - minY;
  if (!(total > 0) || !(maxX - minX >= 2 * LARGURA_VAO)) return [];
  const passo = Math.max(1, (maxX - minX) / MAX_FAIXAS_HISTOGRAMA);
  const n = Math.ceil((maxX - minX) / passo) + 1;
  const diff = new Float64Array(n + 1);
  for (const c of caixas) {
    const h = Math.max(c.bottom - c.top, 0);
    if (!(h > 0)) continue;
    const b0 = Math.floor((c.x0 - minX) / passo);
    const b1 = Math.min(n - 1, Math.max(b0, Math.ceil((c.x1 - minX) / passo)));
    diff[b0] += h;
    diff[b1 + 1] -= h;
  }
  const vaos: Vao[] = [];
  const fecha = (i: number, f: number): void => {
    if (i > 0 && f < n - 1 && (f - i + 1) * passo >= LARGURA_VAO) vaos.push({ a: minX + i * passo, b: minX + (f + 1) * passo });
  };
  let acc = 0, inicio = -1;
  for (let b = 0; b < n; b++) {
    acc += diff[b];
    const livre = total - acc >= FRACAO_VAO * total - TOLERANCIA_FLUTUANTE;
    if (livre) { if (inicio < 0) inicio = b; }
    else if (inicio >= 0) { fecha(inicio, b - 1); inicio = -1; }
  }
  if (inicio >= 0) fecha(inicio, n - 1);
  const refinados: Vao[] = [];
  for (const v of vaos) {
    const r = refinar(caixas, v);
    if (r) refinados.push(r);
  }
  return refinados;
}

/**
 * Encolhe o vão até o conteúdo real das colunas. Lado de cada caixa pelo ponto médio do vão: à esquerda, o que
 * termina antes; à direita, o que começa depois. A margem ragged (linhas curtas) alarga o vão para dentro do texto;
 * o refinamento devolve só a sarjeta, a folga entre o fim da coluna da esquerda e o começo da da direita.
 */
function refinar<T extends Caixa>(caixas: readonly T[], v: Vao): Vao | null {
  // A sarjeta é a maior faixa de x, dentro do vão candidato, que quase nenhuma LINHA de texto cobre (até 40% das
  // linhas). Conta linhas, não alturas: um título largo que atravessa as duas colunas cobre uma linha só e não
  // apaga a sarjeta. O ponto médio não serve: com o vão começando na margem da coluna da esquerda (texto curto),
  // ele cai dentro do texto e a conta falha.
  const dentro = caixas.filter(c => c.x1 > v.a - FOLGA && c.x0 < v.b + FOLGA);   // inclui as colunas encostadas no vão
  const linhasY = new Map<number, number>();
  for (const c of dentro) {
    const y = Math.round((c.top + c.bottom) / 2);
    if (!linhasY.has(y)) linhasY.set(y, linhasY.size);
  }
  const R = linhasY.size;
  if (R < LINHAS_POR_LADO) return null;
  const passo = Math.max(PASSO_MINIMO_REFINO, (v.b - v.a) / MAX_PASSOS_REFINO), nb = Math.max(1, Math.ceil((v.b - v.a) / passo));
  const cobre: Set<number>[] = Array.from({ length: nb }, () => new Set<number>());
  for (const c of dentro) {
    const id = linhasY.get(Math.round((c.top + c.bottom) / 2)) ?? 0;
    const b0 = Math.max(0, Math.floor((c.x0 - v.a) / passo));
    const b1 = Math.min(nb - 1, Math.ceil((c.x1 - v.a) / passo) - 1);
    for (let b = b0; b <= b1; b++) cobre[b].add(id);
  }
  let melhor: [number, number] | null = null, inicio = -1;
  for (let b = 0; b <= nb; b++) {
    const livre = b < nb && cobre[b].size <= (1 - FRACAO_VAO) * R;
    if (livre) { if (inicio < 0) inicio = b; continue; }
    if (inicio >= 0) {
      const a = v.a + inicio * passo, z = Math.min(v.b, v.a + b * passo);
      if (z - a >= LARGURA_VAO && (!melhor || z - a > melhor[1] - melhor[0])) melhor = [a, z];
      inicio = -1;
    }
  }
  if (!melhor) return null;
  const [fimEsq, iniDir] = melhor as [number, number];
  // Lado pelo centro da caixa: linha ragged da esquerda pode invadir a sarjeta, e não deve sumir da conta.
  const meio = (fimEsq + iniDir) / 2;
  const esq = new Set<number>(), dir = new Set<number>();
  for (const c of caixas) {
    const y = Math.round((c.top + c.bottom) / 2);
    if ((c.x0 + c.x1) / 2 < meio) esq.add(y);
    else dir.add(y);
  }
  if (Math.min(esq.size, dir.size) < LINHAS_POR_LADO) return null;
  return { a: fimEsq, b: iniDir };
}

/**
 * Elemento que avança sobre o vão até a coluna da direita (começa antes do vão e termina depois dele): não cabe em
 * uma coluna. Uma linha da esquerda que invade a sarjeta (ragged) não conta: ela termina dentro do vão.
 */
export function cruza(e: Caixa, v: Vao): boolean {
  return e.x0 < v.b - FOLGA && e.x1 > v.b + FOLGA;
}

/**
 * Ordem de leitura da página: lista de sequências. Cada sequência é um trecho que vira parágrafos sem atravessar
 * outro (uma coluna, uma faixa de largura total, ou um bloco de tabela/figura).
 */
export function ordenarLeitura<T extends Caixa>(elementos: readonly T[]): T[][] {
  const porTopo = elementos.slice().sort((p, q) => p.top - q.top || p.x0 - q.x0);
  if (porTopo.length === 0) return [];
  const vaosPagina = detectarVaos(porTopo);
  if (vaosPagina.length === 0) return [porTopo];
  const saida: T[][] = [];
  let banda: T[] = [];
  for (const e of porTopo) {
    if (vaosPagina.some(v => cruza(e, v))) {
      if (banda.length > 0) for (const c of colunasDaBanda(banda)) saida.push(c);
      banda = [];
      saida.push([e]);
    } else banda.push(e);
  }
  if (banda.length > 0) for (const c of colunasDaBanda(banda)) saida.push(c);
  return saida;
}

/** Divide uma faixa em colunas (de esquerda para direita). Sem vão, ou com mais de 2 vãos, fica uma sequência só. */
function colunasDaBanda<T extends Caixa>(banda: T[]): T[][] {
  const vaos = detectarVaos(banda);
  if (vaos.length === 0 || vaos.length > MAX_VAOS_POR_FAIXA) return [banda];
  if (banda.some(e => vaos.some(v => cruza(e, v)))) return [banda];
  const faixas: T[][] = Array.from({ length: vaos.length + 1 }, () => []);
  for (const e of banda) {
    let k = 0;
    while (k < vaos.length && vaos[k].b <= e.x0 + FOLGA) k++;
    faixas[k].push(e);
  }
  return faixas.filter(f => f.length > 0);
}

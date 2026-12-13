/**
 * Fase C (C04, Tito): tabelas (plano seção 3.2, item 6). CÓDIGO PURO.
 *
 * (a) COM BORDAS: traços horizontais e verticais que se tocam formam uma grade. Uma divisória existe se os traços
 *     cobrem pelo menos 80% do trecho; sem divisória, as células vizinhas se mesclam (retângulo guloso).
 * (b) SEM BORDAS: 3 ou mais linhas seguidas, com o mesmo número de partes (vão maior que 2 espaços) e os inícios
 *     alinhados na vertical. Sem mesclagem. Quem chama avisa TABELA_INCERTA.
 *
 * Quem chama: analise/index.ts (analisarPagina e analisarPlanilha). Entrada: traços da página e itens de texto.
 * Saída: grades com bordas (células e itens dentro delas) e tabelas sem bordas (linhas e sobras).
 */
import type { Traco } from '../contrato.ts';
import { componentes } from './grupos.ts';
import type { Caixa, Item, Linha } from './linhas.ts';
import { FATOR_TITULO } from './titulos.ts';
import { marcadorDe } from './listas.ts';

/** Célula da grade: posição (linha r, coluna c), quantas linhas e colunas ocupa (mesclagem) e os índices dos itens de texto dentro dela. */
export interface CelulaGrade { r: number; c: number; linhas: number; colunas: number; itens: number[] }
/** Grade de tabela com bordas: a caixa, as posições das bordas verticais (xs) e horizontais (ys) e a lista de células. */
export interface Grade extends Caixa { xs: number[]; ys: number[]; celulas: CelulaGrade[] }

/** Traço alinhado: k é a posição no eixo do traço (y para traço horizontal, x para vertical) e a..b é o intervalo que ele cobre no outro eixo. */
interface Segmento { k: number; a: number; b: number }

/** Divisória com pelo menos esta fração coberta por traços existe (80% do trecho). */
const COBERTURA = 0.8;
/** Teto de células por grade: acima disso a grade é descartada (proteção contra memória e tempo em páginas absurdas). */
const MAX_CELULAS = 4000;
/** Traço horizontal: altura até 1 pt. Vertical: largura até 1 pt. Abaixo disso é linha de tabela, não texto. */
const ESPESSURA_TRACO_MAX = 1;
/** Traço com menos de 4 pt de comprimento é ruído (marca de tinta, sublinhado curto), não divisória. */
const COMPRIMENTO_TRACO_MIN = 4;
/** Tolerância (pt) para juntar traços conectados em uma só componente e para agrupar divisórias da mesma posição. */
const TOL_TRACOS = 1.5;
/** Meia espessura de um traço: o traço vira uma caixa de 1 pt centrada na sua linha. */
const MEIA_ESPESSURA = 0.5;
/** Folga vertical entre linhas da mesma tabela sem bordas, em múltiplos do tamanho da letra. */
const FOLGA_ENTRE_LINHAS = 3;
/** Folga horizontal (em tamanhos de letra) para considerar que uma linha "encosta" na tabela. */
const MARGEM_HORIZONTAL = 1;
/** Deslocamento máximo de uma célula dentro da coluna, em tamanhos de letra. Acima disso a linha não é da tabela. */
const DESLOCAMENTO_MAX_LETRAS = 4;
/** Número mínimo de partes (colunas) para uma linha contar como candidata a tabela. */
const MIN_PARTES = 2;
/** Número mínimo de linhas para formar uma tabela sem bordas (menos que isso é só texto alinhado). */
const MIN_LINHAS_TABELA = 3;

/** Grades com bordas e os índices dos itens que ficaram dentro delas (esses itens saem do fluxo de texto). */
export function gradesComBordas(tracos: readonly Traco[], itens: readonly Item[], pulso: () => void = () => {}): { grades: Grade[]; usados: Set<number> } {
  // Separa os traços em horizontais (H) e verticais (V); traço que não é nem um nem outro é descartado.
  const H: Segmento[] = [], V: Segmento[] = [];
  for (const t of tracos) {
    const xa = Math.min(t.x1, t.x2), xb = Math.max(t.x1, t.x2), ya = Math.min(t.y1, t.y2), yb = Math.max(t.y1, t.y2);
    if (yb - ya <= ESPESSURA_TRACO_MAX && xb - xa >= COMPRIMENTO_TRACO_MIN) H.push({ k: (ya + yb) / 2, a: xa, b: xb });
    else if (xb - xa <= ESPESSURA_TRACO_MAX && yb - ya >= COMPRIMENTO_TRACO_MIN) V.push({ k: (xa + xb) / 2, a: ya, b: yb });
  }
  // Cada traço vira uma caixa fina para entrar no agrupamento por proximidade (componentes conectadas).
  const todos = H.concat(V);
  const caixas: Caixa[] = todos.map((s, i) => i < H.length
    ? { x0: s.a, x1: s.b, top: s.k - MEIA_ESPESSURA, bottom: s.k + MEIA_ESPESSURA }
    : { x0: s.k - MEIA_ESPESSURA, x1: s.k + MEIA_ESPESSURA, top: s.a, bottom: s.b });
  const grades: Grade[] = [];
  const usados = new Set<number>();
  // Cada componente de traços conectados é uma candidata a grade. Precisa de ao menos 2 linhas e 2 colunas de traço.
  for (const comp of componentes(caixas, TOL_TRACOS, pulso)) {
    const hc = comp.filter(i => i < H.length).map(i => H[i]);
    const vc = comp.filter(i => i >= H.length).map(i => V[i - H.length]);
    // Posições das divisórias (traços da mesma posição, com até TOL_TRACOS de diferença, viram uma só).
    const ys = agruparValores(hc.map(s => s.k), TOL_TRACOS);
    const xs = agruparValores(vc.map(s => s.k), TOL_TRACOS);
    if (ys.length < 2 || xs.length < 2) continue;
    const rows = ys.length - 1, cols = xs.length - 1;
    if (rows * cols > MAX_CELULAS) continue;

    // Traços de cada linha da grade, para medir a cobertura de cada divisória.
    const vInt: [number, number][][] = Array.from({ length: xs.length }, () => []);
    for (const s of vc) { const i = indiceProximo(xs, s.k, TOL_TRACOS); if (i >= 0) vInt[i].push([s.a, s.b]); }
    const hInt: [number, number][][] = Array.from({ length: ys.length }, () => []);
    for (const s of hc) { const b = indiceProximo(ys, s.k, TOL_TRACOS); if (b >= 0) hInt[b].push([s.a, s.b]); }
    // Divisória existe se os traços cobrem COBERTURA do trecho. As bordas externas (i = 0 ou o último) sempre existem.
    const vsep: boolean[][] = Array.from({ length: cols + 1 }, (_, i) => Array.from({ length: rows },
      (_2, r) => i === 0 || i === cols || cobertura(mesclar(vInt[i]), ys[r], ys[r + 1]) >= COBERTURA));
    const hsep: boolean[][] = Array.from({ length: rows + 1 }, (_, b) => Array.from({ length: cols },
      (_2, j) => b === 0 || b === rows || cobertura(mesclar(hInt[b]), xs[j], xs[j + 1]) >= COBERTURA));

    // Células: retângulos gulosos sem divisória entre elas. Cresce para a direita e depois para baixo, enquanto não
    // encontrar divisória nem célula já ocupada. Assim uma célula mesclada (ex.: cabeçalho que ocupa 2 colunas) sai inteira.
    const vis: boolean[][] = Array.from({ length: rows }, () => new Array<boolean>(cols).fill(false));
    const dono: (CelulaGrade | null)[][] = Array.from({ length: rows }, () => new Array<CelulaGrade | null>(cols).fill(null));
    const celulas: CelulaGrade[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (vis[r][c]) continue;
        let cs = 1;
        while (c + cs < cols && !vsep[c + cs][r] && !vis[r][c + cs]) cs++;
        let rs = 1;
        while (r + rs < rows) {
          let ok = true;
          for (let k = c; k < c + cs && ok; k++) if (vis[r + rs][k] || hsep[r + rs][k]) ok = false;
          for (let k = 1; k < cs && ok; k++) if (vsep[c + k][r + rs]) ok = false;
          if (!ok) break;
          rs++;
        }
        const cel: CelulaGrade = { r, c, linhas: rs, colunas: cs, itens: [] };
        celulas.push(cel);
        for (let dr = 0; dr < rs; dr++) for (let dc = 0; dc < cs; dc++) {
          vis[r + dr][c + dc] = true;
          dono[r + dr][c + dc] = cel;
        }
      }
    }

    // Itens com o centro dentro da grade vão para a célula onde estão (o centro decide, não a caixa inteira).
    const X0 = xs[0], X1 = xs[cols], Y0 = ys[0], Y1 = ys[rows];
    for (let k = 0; k < itens.length; k++) {
      if (usados.has(k)) continue;
      const it = itens[k];
      const cx = (it.x0 + it.x1) / 2, cy = (it.top + it.bottom) / 2;
      if (cx < X0 || cx > X1 || cy < Y0 || cy > Y1) continue;
      const c = ultimoAte(xs, cx, cols - 1), r = ultimoAte(ys, cy, rows - 1);
      const cel = dono[r][c];
      if (cel) { cel.itens.push(k); usados.add(k); }
    }
    grades.push({ x0: X0, x1: X1, top: Y0, bottom: Y1, xs, ys, celulas });
  }
  return { grades, usados };
}

/** Valores próximos (até `tol`) viram um só, pela média. Devolve os valores ordenados. */
function agruparValores(valores: readonly number[], tol: number): number[] {
  const s = valores.slice().sort((a, b) => a - b);
  const grupos: number[][] = [];
  for (const v of s) {
    const g = grupos[grupos.length - 1];
    if (g && v - g[g.length - 1] <= tol) g.push(v);
    else grupos.push([v]);
  }
  return grupos.map(g => g.reduce((a, b) => a + b, 0) / g.length);
}

/** Índice do primeiro valor a até `tol` de `v` (ou -1). Usado para casar um traço com sua divisória. */
function indiceProximo(valores: readonly number[], v: number, tol: number): number {
  for (let i = 0; i < valores.length; i++) if (Math.abs(valores[i] - v) <= tol) return i;
  return -1;
}

/** Maior índice i com arr[i] <= v, limitado a [0, max]. Busca binária: arr é crescente. */
function ultimoAte(arr: readonly number[], v: number, max: number): number {
  let lo = 0, hi = arr.length - 1, ans = 0;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (arr[m] <= v) { ans = m; lo = m + 1; } else hi = m - 1;
  }
  return Math.min(ans, max);
}

/** Junta intervalos que se tocam ou se sobrepõem. Devolve os intervalos disjuntos e ordenados. */
function mesclar(intervalos: [number, number][]): [number, number][] {
  const s = intervalos.slice().sort((p, q) => p[0] - q[0]);
  const saida: [number, number][] = [];
  for (const [a, b] of s) {
    const u = saida[saida.length - 1];
    if (u && a <= u[1]) u[1] = Math.max(u[1], b);
    else saida.push([a, b]);
  }
  return saida;
}

/** Fração de [a, b] coberta pelos intervalos (0 a 1). Usada para decidir se uma divisória existe. */
function cobertura(intervalos: [number, number][], a: number, b: number): number {
  let total = 0;
  for (const [p, q] of intervalos) {
    const x = Math.max(p, a), y = Math.min(q, b);
    if (y > x) total += y - x;
  }
  return b > a ? total / (b - a) : 0;
}

/** Trechos de linhas que formam uma tabela sem bordas: `linhas` em ordem de leitura, `colunas` partes cada. */
export interface TabelaSemBordas {
  linhas: Linha[];
  colunas: number;
  /** Há sinal real de incerteza (linha de colunas próprias perto da tabela que não entrou nela). Só então avisa. */
  incerta: boolean;
}

/**
 * Acha tabelas sem bordas entre as linhas da página. Sequência de 3 ou mais linhas com o mesmo número de partes,
 * com os inícios alinhados ao da primeira. Linhas de outra coluna (que não encostam na horizontal) são ignoradas.
 * Devolve as tabelas e as linhas que sobraram (na ordem de topo).
 * Como faz: a partir de cada linha candidata, anda para baixo juntando as linhas que cabem (cabeNaTabela) até
 * uma linha que não seja candidata ou que esteja longe demais verticalmente.
 */
export function detectarSemBordas(linhas: readonly Linha[], corpo: number): { tabelas: TabelaSemBordas[]; restantes: Linha[] } {
  const ord = linhas.slice().sort((a, b) => a.top - b.top || a.x0 - b.x0);
  const usada = new Set<Linha>();
  const tabelas: TabelaSemBordas[] = [];
  for (let i = 0; i < ord.length; i++) {
    const ini = ord[i];
    if (usada.has(ini) || !candidata(ini, corpo)) continue;
    const k = ini.partes.length;
    const grupo: Linha[] = [ini];
    let ultima = ini;
    for (let j = i + 1; j < ord.length; j++) {
      const l = ord[j];
      if (usada.has(l)) continue;
      // Longe demais verticalmente: a tabela acabou (paragrafo ou outro bloco).
      if (l.top > ultima.bottom + FOLGA_ENTRE_LINHAS * ini.tamanho) break;
      // Fora da faixa horizontal da tabela: é outra coluna ou outro bloco; ignora e segue.
      if (!(l.x0 < ini.x1 + MARGEM_HORIZONTAL * ini.tamanho && l.x1 > ini.x0 - MARGEM_HORIZONTAL * ini.tamanho)) continue;
      if (!candidata(l, corpo)) break;
      // Linha de texto que não segue as colunas da tabela (outra quantidade de partes ou fora do alinhamento): fica de
      // fora como sobra, sem partir a tabela. Se tiver 2 ou mais colunas e estiver perto, a tabela sai com aviso.
      if (!cabeNaTabela(l, ini)) continue;
      grupo.push(l);
      ultima = l;
    }
    if (grupo.length >= MIN_LINHAS_TABELA) {
      tabelas.push({ linhas: grupo, colunas: k, incerta: false });
      for (const g of grupo) usada.add(g);
    }
  }
  const sobras = ord.filter(l => !usada.has(l));
  for (const t of tabelas) t.incerta = haLinhaDuvidosa(t, sobras, corpo);
  return { tabelas, restantes: sobras };
}

/**
 * Sinal de incerteza de uma tabela sem bordas: uma linha que sobrou, com texto em duas ou mais partes (colunas), que
 * cai perto da tabela (dentro da faixa vertical dela, com uma folga) e se sobrepõe a ela na horizontal. Pode ser uma
 * linha da tabela que quebrou (outra quantidade de colunas ou fora do alinhamento) ou uma célula mal colocada: nos
 * dois casos o usuário precisa conferir. Texto corrido (uma parte só) abaixo ou acima da tabela não conta.
 */
function haLinhaDuvidosa(t: TabelaSemBordas, sobras: readonly Linha[], corpo: number): boolean {
  const ref = t.linhas[0];
  const folga = FOLGA_ENTRE_LINHAS * ref.tamanho;
  const topo = Math.min(...t.linhas.map(l => l.top));
  const base = Math.max(...t.linhas.map(l => l.bottom));
  const x0 = Math.min(...t.linhas.map(l => l.x0));
  const x1 = Math.max(...t.linhas.map(l => l.x1));
  return sobras.some(l =>
    l.partes.length >= MIN_PARTES && candidata(l, corpo) &&
    l.x0 < x1 + MARGEM_HORIZONTAL * ref.tamanho && l.x1 > x0 - MARGEM_HORIZONTAL * ref.tamanho &&
    l.bottom >= topo - folga && l.top <= base + folga,
  );
}

/**
 * Linha que pode ser linha de tabela: não é título, parágrafo nem item de lista (etiqueta de estrutura, tamanho de
 * título ou marcador no início), e tem pelo menos MIN_PARTES partes (colunas).
 */
function candidata(l: Linha, corpo: number): boolean {
  const et = l.etiqueta ?? '';
  if (/^(H[1-6]|P|L)$/.test(et)) return false;
  if (l.partes.length < MIN_PARTES) return false;
  if (l.tamanho >= FATOR_TITULO * corpo) return false;
  return marcadorDe(l.texto) === null;
}

/**
 * A linha entra na tabela da referência? Mesma quantidade de partes, e no máximo UMA parte fora do alinhamento, com
 * deslocamento pequeno (até DESLOCAMENTO_MAX_LETRAS vezes o tamanho da letra): é uma célula deslocada dentro da mesma
 * coluna, e a tabela fica inteira. Duas ou mais partes fora, ou outra quantidade de partes: a linha não é da tabela
 * (é sobra, e a tabela sai com aviso de incerteza, em vez de sair partida ou com coluna a mais).
 */
function cabeNaTabela(l: Linha, ref: Linha): boolean {
  if (l.partes.length !== ref.partes.length) return false;
  const tol = Math.max(l.tamanho, ref.tamanho);
  const limite = DESLOCAMENTO_MAX_LETRAS * Math.max(l.tamanho, ref.tamanho);
  let fora = 0;
  for (let m = 0; m < ref.partes.length; m++) {
    const d = Math.abs(l.partes[m].x0 - ref.partes[m].x0);
    if (d > tol) { fora++; if (d > limite) return false; }
  }
  return fora <= 1;
}

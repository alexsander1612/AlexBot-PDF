/**
 * Fase C (C04, Tito): parágrafos, títulos e listas a partir das linhas de uma sequência (plano seção 3.2, itens 3 a 5).
 * CÓDIGO PURO. Uma sequência é uma coluna, uma faixa de largura total ou uma célula de tabela.
 *
 * Quebra de parágrafo: entrelinha grande, mudança de tamanho, recuo de primeira linha, ou linha que não encheu
 * (a próxima palavra caberia). Palavra partida com hífen no fim da linha é juntada quando a seguinte começa em
 * minúscula (erra em compostos como "guarda-chuva" partidos na quebra: limite aceito).
 */
import type { Alinhamento, Bloco, Familia, Papel, Trecho } from '../modelo.ts';
import { acrescentarRuns, cortarInicio, mediana, separarRuns } from './linhas.ts';
import type { Linha, Run } from './linhas.ts';
import { marcadorDe, nivelDeLista } from './listas.ts';
import type { Marcador } from './listas.ts';

/** Linha com a classificação já decidida (título, item de lista, papel). */
export interface Anotada {
  linha: Linha;
  nivel: number;
  marcador: Marcador | null;
  papel?: Papel;
}

/** Anota uma linha: nível (0 = texto) e marcador de lista. Etiqueta P nunca vira lista. */
export function anotar(linha: Linha, nivel = 0): Anotada {
  const marcador = nivel > 0 || linha.etiqueta === 'P' ? null : marcadorDe(linha.texto);
  const a: Anotada = { linha, nivel, marcador };
  if (linha.papel) a.papel = linha.papel;
  return a;
}

/** Margens da página (esquerda e direita) e o espaçamento normal entre linhas (ent), usados para decidir quando uma linha começa um parágrafo novo. */
interface Contexto { margem: number; direita: number; ent: number }

/** Os trechos de uma linha inteira (sem alterar o que veio do PDF). */
export function trechosDeRuns(runs: readonly Run[]): Trecho[] {
  const saida: Trecho[] = [];
  for (const r of runs) {
    if (r.texto.length === 0) continue;
    const t: Trecho = { texto: r.texto };
    if (r.negrito) t.negrito = true;
    if (r.italico) t.italico = true;
    if (r.tamanho > 0) t.tamanho = Math.round(r.tamanho * 10) / 10;
    const f = familiaDe(r.fonte);
    if (f) t.familia = f;
    if (r.fonte) t.fonte = r.fonte;
    saida.push(t);
  }
  return saida;
}

/** Família aproximada pelo nome da fonte (o nome original só vira informação). Desconhecida: sem família. */
export function familiaDe(fonte: string): Familia | undefined {
  if (!fonte) return undefined;
  if (/mono|courier|consol|typewriter/i.test(fonte)) return 'mono';
  if (/sans|arial|helvet|calibri|verdana|tahoma|segoe|roboto|dejavu|carlito|liberation/i.test(fonte)) return 'sem-serifa';
  if (/times|georgia|garamond|cambria|palatino|minion|roman|serif|batang|mincho/i.test(fonte)) return 'serifa';
  return undefined;
}

/** Hífen de final de linha que junta palavra: "abre-" + "viação". */
function ehHifen(anterior: string, seguinte: string): boolean {
  return /[A-Za-zÀ-ÿ]-$/.test(anterior) && /^[a-zà-ÿ]/.test(seguinte);
}

/** Variação de tamanho (fração) acima da qual a linha é outro tipo de texto (quebra). */
const VARIACAO_TAMANHO_QUEBRA = 0.1;
/** Distância entre linhas de base, em múltiplos do espaçamento normal entre linhas (ent), acima da qual há parágrafo novo. */
const ESPACO_PARAGRAFO = 1.5;
/** Recuo (em tamanhos de letra) que marca início de parágrafo, dentro de item de lista ou fora dele. */
const RECUO_ITEM = 0.5;
const RECUO_PARAGRAFO = 0.5;
/** Espaço médio entre palavras e largura média de letra, em tamanhos de letra (estimativa sem fonte). */
const LARGURA_ESPACO = 0.5;
const LARGURA_LETRA = 0.5;
/** Folga para a última palavra caber na linha: se couber, a quebra foi fim de parágrafo, não quebra de linha. */
const FOLGA_FIM_LINHA = 0.25;

/**
 * Quebra entre duas linhas seguidas da mesma sequência. `inicioItem`: x0 da linha que abriu o item de lista (ou null
 * fora de lista). Dentro de um item, a linha continua só com recuo (texto pendurado), não pela largura.
 */
function quebra(P: Anotada, L: Anotada, c: Contexto, inicioItem: number | null): boolean {
  if (L.marcador) return true;
  const p = P.linha, l = L.linha;
  if (Math.abs(l.tamanho - p.tamanho) > VARIACAO_TAMANHO_QUEBRA * p.tamanho) return true;
  if (l.base - p.base > ESPACO_PARAGRAFO * c.ent) return true;
  if (inicioItem !== null) return !(l.x0 - inicioItem > RECUO_ITEM * p.tamanho);
  if (l.x0 - c.margem > RECUO_PARAGRAFO * l.tamanho) return true;
  // Linha que não encheu: se a primeira palavra da seguinte caberia, a quebra foi o fim do parágrafo.
  const palavra = l.texto.split(' ')[0] ?? '';
  const sobra = p.x1 + LARGURA_ESPACO * p.tamanho + palavra.length * LARGURA_LETRA * p.tamanho;
  return sobra <= c.direita + FOLGA_FIM_LINHA * p.tamanho;
}

/** Alinhamento pelas bordas das linhas. Esquerda (padrão) devolve undefined. */
export function alinhamentoDe(linhas: readonly Linha[], margem: number, direita: number): Alinhamento | undefined {
  const tol = mediana(linhas.map(l => l.tamanho));
  if (linhas.length === 1) {
    const l = linhas[0];
    const cx = (l.x0 + l.x1) / 2;
    if (l.x1 - l.x0 < 0.9 * (direita - margem) && Math.abs(cx - (margem + direita) / 2) <= tol) return 'centro';
    if (direita - l.x1 <= tol && l.x0 - margem > 2 * tol) return 'direita';
    return undefined;
  }
  const meio = linhas.slice(0, -1);
  const ult = linhas[linhas.length - 1];
  const x0s = linhas.map(l => l.x0), x1s = linhas.map(l => l.x1), centros = linhas.map(l => (l.x0 + l.x1) / 2);
  const meioX1 = meio.map(l => l.x1), meioX0 = meio.map(l => l.x0);
  if (amplitude(meioX1) <= tol && amplitude(meioX0) <= tol && ult.x1 < Math.max(...meioX1) - tol) return 'justificado';
  if (amplitude(centros) <= tol && amplitude(x0s) > tol) return 'centro';
  if (amplitude(x1s) <= tol && amplitude(x0s) > tol) return 'direita';
  return undefined;
}

/** Diferença entre o maior e o menor valor da lista. Usada para ver se as linhas estão alinhadas (mesma margem, mesmo centro ou mesma borda direita). */
function amplitude(v: readonly number[]): number {
  let min = Infinity, max = -Infinity;
  for (const x of v) { if (x < min) min = x; if (x > max) max = x; }
  return max - min;
}

/** Trechos de um grupo de linhas: junta com espaço, ou sem espaço quando há hífen de quebra. */
function trechosDoGrupo(grupo: readonly Anotada[]): Trecho[] {
  const acc: Run[] = [];
  grupo.forEach((a, k) => {
    let runs: readonly Run[] = a.linha.runs;
    if (k === 0 && a.marcador) runs = cortarInicio(runs, a.marcador.cortar);
    if (k === 0) { acrescentarRuns(acc, runs); return; }
    if (ehHifen(grupo[k - 1].linha.texto, a.linha.texto)) {
      const u = acc[acc.length - 1];
      if (u) u.texto = u.texto.slice(0, -1);
    } else separarRuns(acc);
    acrescentarRuns(acc, runs);
  });
  return trechosDeRuns(acc);
}

/**
 * Blocos de texto de uma sequência de linhas, na ordem de leitura. Não atravessa tabelas nem figuras (quem chama
 * fatia a sequência antes). Margem, largura e entrelinha são medidas na própria sequência.
 */
export function blocosDeTexto(anot: readonly Anotada[]): Bloco[] {
  if (anot.length === 0) return [];
  let margem = Infinity, direita = -Infinity;
  const passos: number[] = [], tams: number[] = [];
  for (let i = 0; i < anot.length; i++) {
    const a = anot[i];
    if (a.linha.x0 < margem) margem = a.linha.x0;
    if (a.linha.x1 > direita) direita = a.linha.x1;
    tams.push(a.linha.tamanho);
    if (i > 0 && a.nivel === 0 && anot[i - 1].nivel === 0) {
      const d = a.linha.base - anot[i - 1].linha.base;
      if (d > 0) passos.push(d);
    }
  }
  const ent = passos.length > 0 ? mediana(passos) : 1.2 * mediana(tams);
  const c: Contexto = { margem, direita, ent };

  // Agrupa as linhas em parágrafos, títulos e itens de lista.
  const grupos: Anotada[][] = [];
  let atual: Anotada[] = [];
  let inicioItem: number | null = null;
  for (const a of anot) {
    let novo = atual.length === 0;
    if (!novo) {
      const P = atual[atual.length - 1];
      if (a.nivel > 0 || P.nivel > 0) novo = !(a.nivel > 0 && a.nivel === P.nivel && a.linha.base - P.linha.base <= 1.5 * ent);
      else if (a.papel !== P.papel) novo = true;
      else novo = quebra(P, a, c, inicioItem);
    }
    if (novo) {
      atual = [a];
      grupos.push(atual);
      inicioItem = a.marcador !== null ? a.linha.x0 : null;
    } else atual.push(a);
  }

  const blocos: Bloco[] = [];
  let lista: { tipo: 'lista'; ordenada: boolean; itens: { nivel: number; blocos: Bloco[] }[] } | null = null;
  for (const g of grupos) {
    const primeiro = g[0];
    // Cabeçalho ou rodapé repetido nunca vira título: fica como parágrafo com papel (os escritores tratam assim).
    if (primeiro.nivel > 0 && !primeiro.papel) {
      lista = null;
      const titulo: { tipo: 'titulo'; nivel: 1 | 2 | 3 | 4 | 5 | 6; trechos: Trecho[]; alinhamento?: Alinhamento } = {
        tipo: 'titulo', nivel: primeiro.nivel as 1 | 2 | 3 | 4 | 5 | 6, trechos: trechosDoGrupo(g),
      };
      const al = alinhamentoDe(g.map(a => a.linha), margem, direita);
      if (al) titulo.alinhamento = al;
      blocos.push(titulo);
      continue;
    }
    if (primeiro.marcador) {
      const item = {
        nivel: nivelDeLista(primeiro.linha.x0, margem, primeiro.linha.tamanho),
        blocos: [{ tipo: 'p' as const, trechos: trechosDoGrupo(g) }] as Bloco[],
      };
      if (lista && lista.ordenada === primeiro.marcador.ordenada) lista.itens.push(item);
      else {
        lista = { tipo: 'lista', ordenada: primeiro.marcador.ordenada, itens: [item] };
        blocos.push(lista);
      }
      continue;
    }
    lista = null;
    const p: { tipo: 'p'; trechos: Trecho[]; alinhamento?: Alinhamento; recuo?: { primeira: number }; papel?: Papel } = {
      tipo: 'p', trechos: trechosDoGrupo(g),
    };
    const al = alinhamentoDe(g.map(a => a.linha), margem, direita);
    if (al) p.alinhamento = al;
    const recuo = primeiro.linha.x0 - margem;
    if (recuo > 0.5 * primeiro.linha.tamanho) p.recuo = { primeira: Math.round(recuo * 10) / 10 };
    if (primeiro.papel) p.papel = primeiro.papel;
    blocos.push(p);
  }
  return blocos;
}

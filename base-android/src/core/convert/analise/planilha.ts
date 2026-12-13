/**
 * Fase C (C09, Tito): PDF → planilha. Cada tabela detectada (analise/tabelas.ts, com e sem bordas) vira uma aba; o
 * texto que sobra de uma página vira uma aba de texto (uma linha por linha do PDF, colunas pelas paradas de coluna).
 * PURO: roda no worker e no node.
 *
 * Mesclagens da tabela viram `mesclas` da aba. Cada coluna passa por `colunaDeValores` (valores.ts): número e data só
 * quando a coluna inteira concorda. O texto da célula é o texto dos blocos dela (adaptar.textoDoBloco).
 */
import type { Aba, Bloco, Celula, Tabela, Valor } from '../modelo.ts';
import { textoDoBloco } from '../adaptar.ts';
import { colunaDeValores } from './valores.ts';
import type { Linha } from './linhas.ts';

/** Colunas de um conjunto de linhas de texto (grade já preenchida) → Valor[][] com a mesma forma. */
function colunasParaValores(grade: string[][], colunas: number): Valor[][] {
  const linhas: Valor[][] = grade.map(() => new Array<Valor>(colunas).fill(null));
  for (let c = 0; c < colunas; c++) {
    const textos = grade.map(l => l[c] ?? '');
    const vals = colunaDeValores(textos, 'pt');
    vals.forEach((v, r) => { linhas[r][c] = v; });
  }
  return linhas;
}

/** Tabela detectada → aba. Célula coberta por mescla fica vazia; a âncora leva o tamanho da mescla. */
export function abaDeTabela(t: Tabela, nome: string): Aba {
  const grade: string[][] = [];
  const mesclas: NonNullable<Aba['mesclas']> = [];
  const ocupada = new Set<string>();
  let colunas = 0;
  t.linhas.forEach((linha: Celula[], l) => {
    const linhaTexto: string[] = grade[l] ?? (grade[l] = []);
    let c = 0;
    for (const cel of linha) {
      while (ocupada.has(`${l},${c}`)) c++;
      const texto = cel.blocos.map((b: Bloco) => textoDoBloco(b)).filter(x => x !== '').join(' ');
      linhaTexto[c] = texto;
      const nc = Math.max(1, Math.floor(cel.colunas ?? 1)), nl = Math.max(1, Math.floor(cel.linhas ?? 1));
      if (nc > 1 || nl > 1) {
        mesclas.push({ l, c, linhas: nl, colunas: nc });
        for (let y = l; y < l + nl; y++) for (let x = c; x < c + nc; x++) if (y !== l || x !== c) ocupada.add(`${y},${x}`);
      }
      c += nc;
      colunas = Math.max(colunas, c);
    }
  });
  for (let l = 0; l < grade.length; l++) for (let c = 0; c < colunas; c++) if (grade[l][c] === undefined) grade[l][c] = '';
  const aba: Aba = { nome, linhas: colunasParaValores(grade, colunas) };
  if (mesclas.length) aba.mesclas = mesclas;
  return aba;
}

/**
 * Linhas de texto de uma página (sem as que viraram tabela) → aba. Colunas = grupos de partes que se sobrepõem
 * horizontalmente em qualquer linha da página. Um parágrafo de largura total vira uma coluna só.
 */
export function abaDeTexto(linhas: readonly Linha[], nome: string): Aba {
  type Parte = { linha: number; x0: number; x1: number; texto: string; grupo: number };
  const partes: Parte[] = [];
  linhas.forEach((l, i) => {
    const lista = l.partes && l.partes.length > 0 ? l.partes : [{ x0: l.x0, x1: l.x1, texto: l.texto }];
    for (const p of lista) partes.push({ linha: i, x0: p.x0, x1: p.x1, texto: p.texto, grupo: -1 });
  });
  partes.sort((a, b) => a.x0 - b.x0);
  const grupos: { x0: number; x1: number }[] = [];
  for (const p of partes) {
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && p.x0 < ultimo.x1 - 0.5) { ultimo.x1 = Math.max(ultimo.x1, p.x1); p.grupo = grupos.length - 1; }
    else { grupos.push({ x0: p.x0, x1: p.x1 }); p.grupo = grupos.length - 1; }
  }
  if (grupos.length === 0) return { nome, linhas: [] };
  const grade: string[][] = linhas.map(() => new Array<string>(grupos.length).fill(''));
  for (const p of partes) {
    const cel = grade[p.linha];
    cel[p.grupo] = cel[p.grupo] ? `${cel[p.grupo]} ${p.texto}` : p.texto;
  }
  return { nome, linhas: colunasParaValores(grade, grupos.length) };
}

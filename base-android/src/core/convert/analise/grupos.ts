/**
 * Fase C (C04, Tito): agrupamento de caixas que se tocam (união-busca sobre grade espacial). CÓDIGO PURO.
 * Usado para achar as grades de tabela (traços ligados) e as figuras vetoriais (traços soltos próximos).
 */
import type { Caixa } from './linhas.ts';

/** Lado (pt) de cada célula da grade espacial: caixas só são comparadas com as da mesma célula e das vizinhas. Evita comparar todas com todas. */
const CELULA = 64;
/** A cada quantas caixas a análise confere cancelamento (pulso). */
const PULSO_A_CADA_CAIXAS = 2000;

/**
 * Índices das caixas agrupadas por contato (com folga `tolerancia`). Como faz: união-busca (cada caixa se junta às
 * vizinhas que tocam, com folga), com as caixas guardadas numa grade espacial de células CELULA pt, para não comparar tudo com tudo.
 * `pulso` a cada PULSO_A_CADA_CAIXAS caixas.
 */
export function componentes(caixas: readonly Caixa[], tolerancia: number, pulso: () => void = () => {}): number[][] {
  const n = caixas.length;
  const pai = Array.from({ length: n }, (_, i) => i);
  const achar = (i: number): number => {
    while (pai[i] !== i) { pai[i] = pai[pai[i]]; i = pai[i]; }
    return i;
  };
  const grade = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const c = caixas[i];
    const gx0 = Math.floor((c.x0 - tolerancia) / CELULA), gx1 = Math.floor((c.x1 + tolerancia) / CELULA);
    const gy0 = Math.floor((c.top - tolerancia) / CELULA), gy1 = Math.floor((c.bottom + tolerancia) / CELULA);
    for (let x = gx0; x <= gx1; x++) {
      for (let y = gy0; y <= gy1; y++) {
        const chave = x + ',' + y;
        const lista = grade.get(chave);
        if (lista) {
          for (const j of lista) if (tocam(c, caixas[j], tolerancia)) unir(pai, achar, i, j);
          lista.push(i);
        } else grade.set(chave, [i]);
      }
    }
    if (i % PULSO_A_CADA_CAIXAS === PULSO_A_CADA_CAIXAS - 1) pulso();
  }
  const grupos = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = achar(i);
    const g = grupos.get(r);
    if (g) g.push(i); else grupos.set(r, [i]);
  }
  return [...grupos.values()];
}

/**
 * Duas caixas se tocam quando se sobrepõem com folga t em qualquer direção (teste de sobreposição de retângulos).
 * É a regra que liga traços ou itens que se encostam, sem olhar o resto da página.
 */
function tocam(a: Caixa, b: Caixa, t: number): boolean {
  return a.x0 <= b.x1 + t && b.x0 <= a.x1 + t && a.top <= b.bottom + t && b.top <= a.bottom + t;
}

/**
 * Junta o conjunto de i com o de j na união-busca: a raiz de um passa a apontar para a raiz do outro.
 * Se já estão no mesmo conjunto, não faz nada.
 */
function unir(pai: number[], achar: (i: number) => number, i: number, j: number): void {
  const ri = achar(i), rj = achar(j);
  if (ri !== rj) pai[ri] = rj;
}

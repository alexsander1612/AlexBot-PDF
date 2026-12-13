/**
 * Fase C (C04, Tito): cabeçalho e rodapé repetidos (plano seção 3.2, item 7). CÓDIGO PURO.
 * Texto que se repete na mesma faixa (topo ou pé da página) em metade ou mais das páginas recebe `papel`.
 * Números viram `#` antes de comparar, então "Página 3" e "Página 4" são o mesmo rodapé.
 */
import type { Linha } from './linhas.ts';

/** Faixa do topo e do pé da página, como fração da altura (8%): cabeçalho e rodapé ficam nesses extremos. */
const FAIXA = 0.08;
/** Texto com mais de 200 caracteres não é cabeçalho nem rodapé (é corpo), então nem entra na contagem. */
const TAMANHO_MAXIMO = 200;
/** Menos que isso de páginas com o mesmo texto não é repetição (duas páginas bastam em documento curto). */
const MINIMO_PAGINAS = 2;
/** Fração das páginas que precisa ter o texto: metade ou mais (ceil de n/2). */
const FRACAO_PAGINAS = 0.5;

/**
 * Só linhas curtas têm os números trocados por `#` (cabeçalho com número de página: "Relatório - página 3").
 * Uma frase longa do corpo, que cita um número diferente em cada página, NÃO é cabeçalho: não se iguala por número.
 */
const TAMANHO_COM_NUMERO = 40;

/** Chave de comparação: minúsculas, espaços juntados e, em linha curta, números trocados por `#` (ver TAMANHO_COM_NUMERO). */
export function normalizarRepetido(texto: string): string {
  const minusc = texto.toLowerCase();
  const sem = minusc.length <= TAMANHO_COM_NUMERO ? minusc.replace(/\d+/g, '#') : minusc;
  return sem.replace(/\s+/g, ' ').trim();
}

/**
 * Marca `papel` (cabeçalho ou rodapé) nas linhas repetidas. `paginas`: altura e linhas de cada página, na ordem.
 * Como faz: para cada linha curta no topo ou no pé, monta uma chave (zona + texto normalizado) e conta em quantas
 * páginas ela aparece; chave que aparece em metade ou mais das páginas (e em pelo menos 2) recebe o papel.
 */
export function marcarRepetidos(paginas: readonly { altura: number; linhas: readonly Linha[] }[]): void {
  const n = paginas.length;
  if (n < MINIMO_PAGINAS) return;
  const minimo = Math.max(MINIMO_PAGINAS, Math.ceil(n * FRACAO_PAGINAS));
  const contagem = new Map<string, Set<number>>();
  const chaves: (string | null)[][] = [];
  paginas.forEach((p, i) => {
    const altura = p.altura > 0 ? p.altura : Math.max(0, ...p.linhas.map(l => l.bottom));
    chaves.push(p.linhas.map(l => {
      if (l.texto.length === 0 || l.texto.length > TAMANHO_MAXIMO) return null;
      const zona = l.top < FAIXA * altura ? 'c' : l.bottom > (1 - FAIXA) * altura ? 'r' : null;
      if (!zona) return null;
      const chave = zona + '|' + normalizarRepetido(l.texto);
      const s = contagem.get(chave);
      if (s) s.add(i); else contagem.set(chave, new Set([i]));
      return chave;
    }));
  });
  paginas.forEach((p, i) => {
    p.linhas.forEach((l, k) => {
      const chave = chaves[i][k];
      if (!chave) return;
      if ((contagem.get(chave)?.size ?? 0) < minimo) return;
      l.papel = chave.startsWith('c') ? 'cabecalho' : 'rodape';
    });
  });
}

// tests/lia-colunas.test.ts : correção do motor (Lia, 11/12/2026), item 2 do pedido do Ale.
// Duas colunas de texto corrido saem coluna por coluna (esquerda inteira, depois a direita) e sem aviso falso
// TABELA_INCERTA. Uma tabela curta de verdade continua tabela. Roda com: node tests/lia-colunas.test.ts
// Páginas CRUAS sintéticas (sem pdf.js). Os PDFs reais (gabarito da Tânia) foram conferidos à parte.
import assert from 'node:assert/strict';
import { analisarPaginas } from '../src/core/convert/analise/index.ts';
import type { Ctx, ItemTexto, PaginaCrua } from '../src/core/convert/contrato.ts';
import type { Bloco, Paragrafo, Tabela } from '../src/core/convert/modelo.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

/** Um item de texto na linha de base `base`, com largura de 0,5 em por caractere (como as amostras da Tânia). */
function it(texto: string, x: number, base: number, tam = 10): ItemTexto {
  return {
    texto, x, y: base - tam * 0.8, largura: texto.length * tam * 0.5, altura: tam, tamanho: tam, fonte: 'Helvetica',
    negrito: false, italico: false, rotacao: 0, base,
  };
}

function pagina(itens: ItemTexto[]): PaginaCrua {
  return { indice: 0, largura: 595, altura: 842, itens, tracos: [], imagens: [] };
}

/** Contexto que guarda os avisos. */
function ctxComAvisos(): { ctx: Ctx; avisos: string[] } {
  const avisos: string[] = [];
  const ctx = {
    conferir() {}, progresso() {}, async ceder() {},
    aviso(codigo: string) { avisos.push(codigo); },
  } as unknown as Ctx;
  return { ctx, avisos };
}

/** Espaços simples entre palavras. */
function normalizar(t: string): string { return t.replace(/\s+/g, ' ').trim(); }

function textoDo(b: Bloco | undefined): string {
  if (!b || b.tipo !== 'p') return '';
  return (b as Paragrafo).trechos.map(t => t.texto).join('');
}

/* ============================== texto de duas colunas ============================== */

await test('duas colunas de frases (como o PDF 08): coluna da esquerda inteira, depois a da direita, sem aviso', async () => {
  // Mesma geometria do PDF 08 da Tânia (linhas exatas, posições do pdf.js): colunas em x=50 e x=320.
  const esqLinhas = ['Coluna da esquerda, primeira frase com', 'acento: ações rápidas.', 'Coluna da esquerda, segunda frase: o texto', 'segue a ordem de leitura.', 'Coluna da esquerda, terceira frase: fim da', 'coluna esquerda.'];
  const dirLinhas = ['Coluna da direita, primeira frase: começa', 'depois da esquerda.', 'Coluna da direita, segunda frase: não pode', 'misturar com a outra.', 'Coluna da direita, terceira frase: fim da coluna', 'direita.'];
  const bases = [82, 98, 123, 139, 164, 180];
  const itens: ItemTexto[] = [it('Texto em duas colunas', 50, 52, 12)];
  esqLinhas.forEach((t, i) => itens.push(it(t, 50, bases[i])));
  dirLinhas.forEach((t, i) => itens.push(it(t, 320, bases[i])));
  const { ctx, avisos } = ctxComAvisos();
  const doc = await analisarPaginas([pagina(itens)], ctx);
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  assert.equal(blocos.some(b => b.tipo === 'tabela'), false, 'texto de coluna não vira tabela');
  assert.deepEqual(avisos, [], 'sem aviso TABELA_INCERTA para texto corrido');
  const corpo = blocos.filter(b => b.tipo === 'p');
  // Parágrafos podem quebrar em frase (heurística do texto); o que importa é a ordem: esquerda inteira, depois direita.
  const esqTxt = esqLinhas.join(' ').replace(/ (?=Coluna da esquerda)/g, ' '), dirTxt = dirLinhas.join(' ');
  assert.equal(corpo.map(textoDo).join(' '), normalizar(esqTxt) + ' ' + normalizar(dirTxt), 'esquerda inteira, depois direita');
});

await test('título largo que atravessa as duas colunas continua antes delas; colunas não se misturam', async () => {
  const esq = 'Texto da coluna esquerda com várias palavras para a linha ficar bem cheia e natural. '.repeat(2);
  const dir = 'Texto da coluna direita com outras palavras para a linha ficar cheia e completa também. '.repeat(2);
  const itens: ItemTexto[] = [it('Um título que atravessa as duas colunas da página inteira', 72, 60, 12)];
  const quebrar = (t: string): string[] => {
    const linhas: string[] = []; let atual = '';
    for (const p of t.split(' ').filter(x => x)) {
      if (!atual) atual = p; else if (atual.length + 1 + p.length <= 40) atual += ' ' + p; else { linhas.push(atual); atual = p; }
    }
    if (atual) linhas.push(atual);
    return linhas;
  };
  const L = quebrar(esq), R = quebrar(dir);
  L.forEach((t, i) => itens.push(it(t, 72, 100 + i * 14)));
  R.forEach((t, i) => itens.push(it(t, 320, 100 + i * 14)));
  const { ctx, avisos } = ctxComAvisos();
  const doc = await analisarPaginas([pagina(itens)], ctx);
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  assert.equal(blocos[0]?.tipo, 'titulo', 'título primeiro');
  assert.equal(textoDo(blocos[1]), esq.trim().split(/\s+/).join(' '), 'coluna esquerda inteira');
  assert.equal(textoDo(blocos[2]), dir.trim().split(/\s+/).join(' '), 'depois a coluna direita');
  assert.deepEqual(avisos, [], 'sem aviso');
});

/* ============================== tabela curta continua tabela ============================== */

await test('tabela curta de 2 colunas (Item | Valor, 4 linhas) continua tabela, não vira colunas de texto', async () => {
  const linhas: [string, string][] = [['Item', 'Valor'], ['Caneta', '2,50'], ['Lápis', '1,20'], ['Borracha', '0,90']];
  const itens: ItemTexto[] = [];
  linhas.forEach(([a, b], i) => { itens.push(it(a, 72, 100 + i * 16)); itens.push(it(b, 320, 100 + i * 16)); });
  const { ctx } = ctxComAvisos();
  const doc = await analisarPaginas([pagina(itens)], ctx);
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  const tabelas = blocos.filter((b): b is Tabela => b.tipo === 'tabela');
  assert.equal(tabelas.length, 1, 'uma tabela');
  assert.equal(tabelas[0].linhas.length, 4, 'quatro linhas');
});

console.log(`\nlia-colunas: ${passed} ok, ${failed} falharam`);
if (failed > 0) process.exit(1);

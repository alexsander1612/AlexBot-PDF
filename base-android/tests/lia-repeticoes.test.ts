// tests/lia-repeticoes.test.ts : correção do motor (Lia, 11/12/2026), item 3 do pedido do Ale.
// (a) Frase longa do corpo, no topo de cada página, com um número diferente em cada página, NÃO é cabeçalho: sai
//     no texto (antes, os números viravam # e as 24 frases do PDF 10 eram tratadas como repetidas).
// (b) Cabeçalho que se repete (mesmo com número de página) sai UMA vez nos formatos de texto; um cabeçalho único
//     mantém o comportamento antigo (fora do corpo, com aviso). Roda com: node tests/lia-repeticoes.test.ts
import assert from 'node:assert/strict';
import { analisarPaginas } from '../src/core/convert/analise/index.ts';
import { normalizarRepetido } from '../src/core/convert/analise/repeticoes.ts';
import { papeis } from '../src/core/convert/escritores/comum.ts';
import type { Ctx, ItemTexto, PaginaCrua } from '../src/core/convert/contrato.ts';
import type { Bloco, Paragrafo } from '../src/core/convert/modelo.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

function it(texto: string, x: number, base: number, tam = 10): ItemTexto {
  return {
    texto, x, y: base - tam * 0.8, largura: texto.length * tam * 0.5, altura: tam, tamanho: tam, fonte: 'Helvetica',
    negrito: false, italico: false, rotacao: 0, base,
  };
}

function pagina(indice: number, itens: ItemTexto[]): PaginaCrua {
  return { indice, largura: 595, altura: 842, itens, tracos: [], imagens: [] };
}

function ctxComAvisos(): { ctx: Ctx; avisos: string[] } {
  const avisos: string[] = [];
  const ctx = { conferir() {}, progresso() {}, async ceder() {}, aviso(c: string) { avisos.push(c); } } as unknown as Ctx;
  return { ctx, avisos };
}

const textoDoP = (b: Bloco): string => (b.tipo === 'p' ? (b as Paragrafo).trechos.map(t => t.texto).join('') : '');

/* ============================== (a) frase do corpo no topo não é cabeçalho ============================== */

await test('normalização: número só vira # em linha curta; frase longa com número diferente fica diferente', () => {
  assert.equal(normalizarRepetido('Página 3 de 10'), normalizarRepetido('Página 4 de 10'), 'número de página é o mesmo cabeçalho');
  const a = 'Parágrafo da página 1: referência do texto de teste.';
  const b = 'Parágrafo da página 2: referência do texto de teste.';
  assert.notEqual(normalizarRepetido(a), normalizarRepetido(b), 'frase longa com número diferente não se iguala');
});

await test('três páginas com frase longa no topo (como o PDF 10): as três frases ficam no corpo, sem papel', async () => {
  const paginas = [0, 1, 2].map(i => pagina(i, [
    it(`Parágrafo da página ${i + 1}: referência do texto de teste.`, 72, 60),
    it(`Corpo da página ${i + 1}, com texto de exemplo que não se repete.`, 72, 120),
  ]));
  const { ctx, avisos } = ctxComAvisos();
  const doc = await analisarPaginas(paginas, ctx);
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  const ditos = blocos.map(textoDoP);
  for (let i = 1; i <= 3; i++) assert.ok(ditos.some(t => t.includes(`Parágrafo da página ${i}:`)), `frase da página ${i} no corpo`);
  assert.equal(blocos.filter(b => b.tipo === 'p' && (b as Paragrafo).papel !== undefined).length, 0, 'nenhum papel');
  assert.deepEqual(avisos, [], 'sem aviso');
});

/* ============================== (b) cabeçalho que se repete sai uma vez ============================== */

await test('cabeçalho repetido em 3 páginas (título em negrito 14 pt, como o PDF 09): vira parágrafo com papel, não título', async () => {
  const paginas = [0, 1, 2].map(i => pagina(i, [
    { ...it('Relatório Mensal de Vendas', 50, 40, 14), negrito: true, fonte: 'Helvetica-Bold' },
    it(`Corpo da página ${i + 1}, linha 1: texto de exemplo.`, 50, 94),
    it(`Página ${i + 1} de 3`, 260, 800, 9),
  ]));
  const { ctx } = ctxComAvisos();
  const doc = await analisarPaginas(paginas, ctx);
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  assert.equal(blocos.filter(b => b.tipo === 'titulo').length, 0, 'cabeçalho não é título');
  assert.equal(blocos.filter(b => b.tipo === 'p' && (b as Paragrafo).papel === 'cabecalho').length, 3, 'três cabeçalhos marcados (um por página)');
});

await test('papeis() em texto: cabeçalho repetido sai UMA vez no corpo; rodapé segue fora do corpo, com aviso', () => {
  const cab = (t: string): Bloco => ({ tipo: 'p', papel: 'cabecalho', trechos: [{ texto: t }] } as Bloco);
  const rod = (t: string): Bloco => ({ tipo: 'p', papel: 'rodape', trechos: [{ texto: t }] } as Bloco);
  const corpo = (t: string): Bloco => ({ tipo: 'p', trechos: [{ texto: t }] } as Bloco);
  const blocos: Bloco[] = [
    cab('Relatório Mensal de Vendas'), corpo('Corpo 1'), rod('Página 1 de 3'),
    cab('Relatório Mensal de Vendas'), corpo('Corpo 2'), rod('Página 2 de 3'),
    cab('Relatório Mensal de Vendas'), corpo('Corpo 3'), rod('Página 3 de 3'),
  ];
  const { ctx, avisos } = ctxComAvisos();
  const saida = papeis(blocos, ctx);
  const ditos = saida.map(textoDoP);
  assert.equal(ditos.filter(t => t === 'Relatório Mensal de Vendas').length, 1, 'cabeçalho uma vez');
  assert.equal(ditos[0], 'Relatório Mensal de Vendas', 'cabeçalho no começo do corpo');
  assert.deepEqual(ditos.filter(t => t.startsWith('Corpo')), ['Corpo 1', 'Corpo 2', 'Corpo 3'], 'corpo inteiro e na ordem');
  assert.equal(ditos.some(t => t.startsWith('Página')), false, 'rodapé fora do corpo');
  assert.equal(avisos.filter(a => a === 'CONTEUDO_NAO_SUPORTADO').length, 3, 'rodapé avisa (regra de antes)');
});

await test('papeis() em texto: cabeçalho único (uma página) entra no corpo UMA vez, sem aviso (decisão do coordenador, 11/12/2026)', () => {
  const blocos: Bloco[] = [
    { tipo: 'p', papel: 'cabecalho', trechos: [{ texto: 'Cabeçalho do documento' }] } as Bloco,
    { tipo: 'p', trechos: [{ texto: 'Corpo' }] } as Bloco,
  ];
  const { ctx, avisos } = ctxComAvisos();
  const saida = papeis(blocos, ctx);
  assert.equal(saida.filter(b => textoDoP(b).includes('Cabeçalho do documento')).length, 1, 'único entra no corpo, uma vez');
  assert.equal(avisos.length, 0, 'sem aviso: o cabeçalho não se perde');
});

console.log(`\nlia-repeticoes: ${passed} ok, ${failed} falharam`);
if (failed > 0) process.exit(1);

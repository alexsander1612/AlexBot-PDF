// tests/lia-tabela-fluxo.test.ts : correção do motor (Lia, 11/12/2026), item 1 propagado ao fluxo (DOCX, ODT, HTML).
// A tabela que atravessa páginas vira UM bloco de tabela no fluxo, com as linhas das páginas, em ordem, e o cabeçalho
// repetido na continuação sai. Quando as colunas não batem, não junta e avisa TABELA_INCERTA. Roda com:
// node tests/lia-tabela-fluxo.test.ts. Páginas CRUAS sintéticas (sem pdf.js).
import assert from 'node:assert/strict';
import { analisarPaginas } from '../src/core/convert/analise/index.ts';
import { LIMITES } from '../src/core/convert/limites.ts';
import type { Ctx, ItemTexto, PaginaCrua } from '../src/core/convert/contrato.ts';
import type { Bloco, Tabela } from '../src/core/convert/modelo.ts';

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

function linhaTab(a: string, b: string, c: string, base: number): ItemTexto[] {
  return [it(a, 72, base), it(b, 250, base), it(c, 400, base)];
}

function ctxComAvisos(): { ctx: Ctx; avisos: string[] } {
  const avisos: string[] = [];
  const ctx = {
    conferir() {}, progresso() {}, async ceder() {},
    limites: { planilha: LIMITES.planilha },
    aviso(c: string) { avisos.push(c); },
  } as unknown as Ctx;
  return { ctx, avisos };
}

const CABECALHO = ['Código', 'Descrição', 'Valor'] as const;

function paginaComTabela(indice: number, inicio: number, n: number, comCabecalho: boolean): PaginaCrua {
  const itens: ItemTexto[] = [];
  let base = 80;
  if (comCabecalho) { itens.push(...linhaTab(CABECALHO[0], CABECALHO[1], CABECALHO[2], base)); base += 16; }
  for (let k = 0; k < n; k++) { itens.push(...linhaTab(`ID-${String(inicio + k).padStart(3, '0')}`, `Item ${inicio + k}`, `${(inicio + k) * 1.5}`.replace('.', ','), base)); base += 16; }
  return pagina(indice, itens);
}

/** Tabelas do fluxo, na ordem em que aparecem (sem olhar parágrafos). */
function tabelasDo(blocos: readonly Bloco[]): Tabela[] {
  const saida: Tabela[] = [];
  for (const b of blocos) if (b.tipo === 'tabela') saida.push(b);
  return saida;
}

/** Textos da primeira coluna de uma tabela do fluxo. */
const primeiraColuna = (t: Tabela): string[] => t.linhas.map(l => {
  const c = l[0];
  return c ? c.blocos.map(b => (b.tipo === 'p' ? b.trechos.map(tr => tr.texto).join('') : '')).join('') : '';
});

await test('fluxo: tabela de 3 páginas sem bordas vira UM bloco de tabela com as 13 linhas, em ordem', async () => {
  const paginas = [paginaComTabela(0, 1, 4, true), paginaComTabela(1, 5, 4, false), paginaComTabela(2, 9, 4, false)];
  const { ctx, avisos } = ctxComAvisos();
  const doc = await analisarPaginas(paginas, ctx);
  assert.equal(doc.conteudo.forma, 'fluxo');
  const tabs = doc.conteudo.forma === 'fluxo' ? tabelasDo(doc.conteudo.blocos) : [];
  assert.equal(tabs.length, 1, 'uma tabela só no fluxo, não uma por página');
  assert.equal(tabs[0].linhas.length, 13, 'cabeçalho + 12 linhas');
  const ids = primeiraColuna(tabs[0]).slice(1);
  assert.deepEqual(ids, Array.from({ length: 12 }, (_, k) => `ID-${String(k + 1).padStart(3, '0')}`), 'ordem das linhas');
  assert.equal(avisos.filter(a => a === 'TABELA_INCERTA').length, 0, 'tabela limpa: nenhum aviso (regra do Ale, 11/12/2026)');
});

await test('fluxo: cabeçalho repetido na continuação sai (não vira linha de dados)', async () => {
  const paginas = [paginaComTabela(0, 1, 4, true), paginaComTabela(1, 5, 4, true)];
  const { ctx } = ctxComAvisos();
  const doc = await analisarPaginas(paginas, ctx);
  const tabs = doc.conteudo.forma === 'fluxo' ? tabelasDo(doc.conteudo.blocos) : [];
  assert.equal(tabs.length, 1, 'uma tabela');
  assert.equal(tabs[0].linhas.length, 9, 'cabeçalho + 8 linhas');
});

await test('fluxo: texto abaixo da tabela na página de cima impede a junção (duas tabelas no fluxo)', async () => {
  const p1 = paginaComTabela(0, 1, 4, true);
  p1.itens.push(it('Fim da tabela, observação em texto abaixo.', 72, 500));
  const paginas = [p1, paginaComTabela(1, 5, 4, false)];
  const { ctx } = ctxComAvisos();
  const doc = await analisarPaginas(paginas, ctx);
  const tabs = doc.conteudo.forma === 'fluxo' ? tabelasDo(doc.conteudo.blocos) : [];
  assert.equal(tabs.length, 2, 'não juntou: a tabela terminou na página 1');
});

await test('fluxo: colunas que não batem na continuação não juntam e avisam TABELA_INCERTA', async () => {
  const p2Itens: ItemTexto[] = [];
  let base = 80;
  for (let k = 0; k < 4; k++) { p2Itens.push(it(`ID-${String(5 + k).padStart(3, '0')}`, 72, base), it(`Valor ${k}`, 300, base)); base += 16; }
  const paginas = [paginaComTabela(0, 1, 4, true), pagina(1, p2Itens)];
  const { ctx, avisos } = ctxComAvisos();
  const doc = await analisarPaginas(paginas, ctx);
  const tabs = doc.conteudo.forma === 'fluxo' ? tabelasDo(doc.conteudo.blocos) : [];
  assert.equal(tabs.length, 2, 'duas tabelas (não juntou)');
  assert.ok(avisos.includes('TABELA_INCERTA'), 'avisa a incerteza');
});

console.log(`\nlia-tabela-fluxo: ${passed} ok, ${failed} falharam`);
if (failed > 0) process.exit(1);

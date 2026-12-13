// tests/lia-aviso-tabela.test.ts : TABELA_INCERTA só com sinal real de incerteza (Lia, 11/12/2026; regra do Ale: aviso
// falso tira a confiança). Tabela sem bordas bem detectada NÃO avisa; linha de colunas próprias perto da tabela que
// não entrou nela AVISA; texto corrido perto da tabela não avisa; junção de páginas com colunas diferentes continua
// avisando. Roda com: node tests/lia-aviso-tabela.test.ts. Páginas CRUAS sintéticas (sem pdf.js).
import assert from 'node:assert/strict';
import { analisarPlanilha } from '../src/core/convert/analise/index.ts';
import { LIMITES } from '../src/core/convert/limites.ts';
import type { Ctx, ItemTexto, PaginaCrua } from '../src/core/convert/contrato.ts';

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

/** Tabela de 3 colunas e 4 linhas, sem bordas, bem alinhada. */
function tabelaLimpa(base0 = 80): ItemTexto[] {
  const itens: ItemTexto[] = [];
  const dados = [['Item', 'Quantidade', 'Preço'], ['Caneta', '2', '3,50'], ['Caderno', '5', '12,00'], ['Borracha', '1', '0,80']];
  let base = base0;
  for (const [a, b, c] of dados) { itens.push(...linhaTab(a, b, c, base)); base += 16; }
  return itens;
}

const TIPOS_INCERTOS = (avisos: string[]) => avisos.filter(a => a === 'TABELA_INCERTA').length;

await test('tabela sem bordas bem detectada NÃO avisa (o caso do teste.pdf: a saída estava certa)', async () => {
  const { ctx, avisos } = ctxComAvisos();
  const c = await analisarPlanilha([pagina(0, tabelaLimpa())], ctx);
  assert.equal(c.forma, 'planilha');
  assert.equal((c.forma === 'planilha' ? c.abas : []).length, 1, 'a tabela saiu como uma aba');
  assert.equal(TIPOS_INCERTOS(avisos), 0, 'nenhum TABELA_INCERTA para tabela limpa');
});

await test('tabela limpa em 3 páginas (cada uma com a sua) NÃO avisa, e sai como uma tabela só', async () => {
  const p0 = pagina(0, tabelaLimpa(80));
  const p1 = pagina(1, tabelaLimpa(80));
  const p2 = pagina(2, tabelaLimpa(80));
  const { ctx, avisos } = ctxComAvisos();
  await analisarPlanilha([p0, p1, p2], ctx);
  assert.equal(TIPOS_INCERTOS(avisos), 0, 'nenhum aviso falso nas três páginas');
});

await test('linha de 2 colunas logo abaixo da tabela, fora do alinhamento: AVISA (pode ser linha da tabela que quebrou)', async () => {
  const itens = tabelaLimpa(80);
  // base 80 + 4*16 = 144: linha com 2 colunas (x = 72 e 300) encostada na última linha
  itens.push(it('Total', 72, 144), it('42,30', 300, 144));
  const { ctx, avisos } = ctxComAvisos();
  await analisarPlanilha([pagina(0, itens)], ctx);
  assert.ok(TIPOS_INCERTOS(avisos) >= 1, 'avisa a incerteza');
});

await test('texto corrido (uma parte) logo abaixo da tabela NÃO avisa (observação normal)', async () => {
  const itens = tabelaLimpa(80);
  itens.push(it('Observação: os preços incluem imposto.', 72, 144));
  const { ctx, avisos } = ctxComAvisos();
  await analisarPlanilha([pagina(0, itens)], ctx);
  assert.equal(TIPOS_INCERTOS(avisos), 0, 'texto corrido não é sinal de incerteza');
});

await test('colunas que não batem na junção de páginas continuam avisando (incerteza real)', async () => {
  const p2: ItemTexto[] = [];
  let base = 80;
  for (let k = 0; k < 4; k++) { p2.push(it(`ID-${String(5 + k).padStart(3, '0')}`, 72, base), it(`Valor ${k}`, 300, base)); base += 16; }
  const p1 = pagina(0, tabelaLimpa(80));
  const { ctx, avisos } = ctxComAvisos();
  await analisarPlanilha([p1, pagina(1, p2)], ctx);
  assert.ok(TIPOS_INCERTOS(avisos) >= 1, 'a continuação com outras colunas avisa');
});

console.log(`\nlia-aviso-tabela: ${passed} ok, ${failed} falharam`);
if (failed > 0) process.exit(1);

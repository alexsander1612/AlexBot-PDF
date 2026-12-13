// tests/lia-tabela-paginas.test.ts : correção do motor (Lia, 11/12/2026), item 1 do pedido do Ale.
// Tabela que atravessa páginas vira UMA aba quando as colunas batem (cabeçalho repetido na continuação sai); quando
// não bate, não junta e avisa TABELA_INCERTA; texto abaixo da tabela impede a junção. Roda com:
// node tests/lia-tabela-paginas.test.ts. Páginas CRUAS sintéticas (sem pdf.js). O PDF 10 real foi conferido à parte.
import assert from 'node:assert/strict';
import { analisarPlanilha } from '../src/core/convert/analise/index.ts';
import { LIMITES } from '../src/core/convert/limites.ts';
import type { Ctx, ItemTexto, PaginaCrua } from '../src/core/convert/contrato.ts';
import type { Aba, Valor } from '../src/core/convert/modelo.ts';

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

/** Uma linha de tabela sem bordas: três colunas em x = 72, 250 e 400. */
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

/** Página com cabeçalho (só na primeira) e `n` linhas de dados a partir de `inicio`. */
function paginaComTabela(indice: number, inicio: number, n: number, comCabecalho: boolean): PaginaCrua {
  const itens: ItemTexto[] = [];
  let base = 80;
  if (comCabecalho) { itens.push(...linhaTab(CABECALHO[0], CABECALHO[1], CABECALHO[2], base)); base += 16; }
  for (let k = 0; k < n; k++) { itens.push(...linhaTab(`ID-${String(inicio + k).padStart(3, '0')}`, `Item ${inicio + k}`, `${(inicio + k) * 1.5}`.replace('.', ','), base)); base += 16; }
  return pagina(indice, itens);
}

const celulasDoTexto = (aba: Aba): string[] => aba.linhas.map(l => { const v = l[0]; return v !== null && v.t !== 'data' ? String(v.v) : ''; });

/* ============================== junção ============================== */

await test('tabela de 3 páginas sem bordas, cabeçalho só na primeira: sai como UMA aba com as 13 linhas, em ordem', async () => {
  const paginas = [paginaComTabela(0, 1, 4, true), paginaComTabela(1, 5, 4, false), paginaComTabela(2, 9, 4, false)];
  const { ctx, avisos } = ctxComAvisos();
  const c = await analisarPlanilha(paginas, ctx);
  assert.equal(c.forma, 'planilha');
  const abas = c.forma === 'planilha' ? c.abas : [];
  assert.equal(abas.length, 1, 'uma aba só');
  assert.equal(abas[0].nome, 'Pág. 1 a 3 – Tabela 1', 'nome cobre as três páginas');
  assert.equal(abas[0].linhas.length, 13, 'cabeçalho + 12 linhas (sem repetir cabeçalho)');
  const ids = celulasDoTexto(abas[0]).slice(1);
  assert.deepEqual(ids, Array.from({ length: 12 }, (_, k) => `ID-${String(k + 1).padStart(3, '0')}`), 'ordem das linhas');
  assert.equal(avisos.filter(a => a === 'TABELA_INCERTA').length, 0, 'tabela limpa: nenhum aviso (regra do Ale, 11/12/2026)');
});

await test('cabeçalho repetido na continuação sai uma vez (não vira linha de dados)', async () => {
  const paginas = [paginaComTabela(0, 1, 4, true), paginaComTabela(1, 5, 4, true)];
  const { ctx } = ctxComAvisos();
  const c = await analisarPlanilha(paginas, ctx);
  const abas = c.forma === 'planilha' ? c.abas : [];
  assert.equal(abas.length, 1, 'uma aba');
  assert.equal(abas[0].linhas.length, 9, 'cabeçalho + 8 linhas: o cabeçalho repetido saiu');
});

await test('texto abaixo da tabela na página de cima impede a junção (a tabela terminou ali)', async () => {
  const p1 = paginaComTabela(0, 1, 4, true);
  p1.itens.push(it('Fim da tabela, observação em texto abaixo.', 72, 500));
  const paginas = [p1, paginaComTabela(1, 5, 4, false)];
  const { ctx, avisos } = ctxComAvisos();
  const c = await analisarPlanilha(paginas, ctx);
  const nomes = (c.forma === 'planilha' ? c.abas : []).map(a => a.nome);
  assert.ok(nomes.includes('Pág. 1 – Tabela 1'), 'página 1 separada: ' + nomes.join(' | '));
  assert.ok(nomes.includes('Pág. 2 – Tabela 1'), 'página 2 separada');
  assert.equal(avisos.filter(a => a === 'TABELA_INCERTA').length, 0, 'tabelas limpas: nenhum aviso (regra do Ale, 11/12/2026)');
});

/* ============================== incerteza ============================== */

await test('colunas que não batem na continuação: não junta e avisa TABELA_INCERTA', async () => {
  // Página 2 com DUAS colunas (x = 72 e 300), no mesmo lugar do topo: posição bate, colunas não.
  const p2Itens: ItemTexto[] = [];
  let base = 80;
  for (let k = 0; k < 4; k++) { p2Itens.push(it(`ID-${String(5 + k).padStart(3, '0')}`, 72, base), it(`Valor ${k}`, 300, base)); base += 16; }
  const paginas = [paginaComTabela(0, 1, 4, true), pagina(1, p2Itens)];
  const { ctx, avisos } = ctxComAvisos();
  const c = await analisarPlanilha(paginas, ctx);
  const abas = c.forma === 'planilha' ? c.abas : [];
  assert.equal(abas.length, 2, 'duas abas (não juntou)');
  assert.ok(avisos.includes('TABELA_INCERTA'), 'avisa a incerteza (a parte da página 2 é sem bordas: o aviso também sairia sem a junção)');
});

console.log(`\nlia-tabela-paginas: ${passed} ok, ${failed} falharam`);
if (failed > 0) process.exit(1);

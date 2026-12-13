// tests/lia-tabela-partida.test.ts : tabela sem bordas que se parte ou ganha coluna (Lia, 11/12/2026, medição da Tânia).
// Uma célula deslocada dentro da mesma coluna (amb-05, controle) fica na tabela, sem aviso. Linha com duas partes fora
// do alinhamento (amb-02), linha sem uma coluna (amb-04) ou cabeçalho com 2 rótulos (amb-06) não entram na tabela:
// a tabela sai inteira com as linhas alinhadas e o TABELA_INCERTA aparece. Roda com: node tests/lia-tabela-partida.test.ts
import assert from 'node:assert/strict';
import { analisarPlanilha } from '../src/core/convert/analise/index.ts';
import { LIMITES } from '../src/core/convert/limites.ts';
import type { Ctx, ItemTexto, PaginaCrua } from '../src/core/convert/contrato.ts';
import type { Aba } from '../src/core/convert/modelo.ts';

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
const pagina = (itens: ItemTexto[]): PaginaCrua => ({ indice: 0, largura: 595, altura: 842, itens, tracos: [], imagens: [] });

function ctxComAvisos(): { ctx: Ctx; avisos: string[] } {
  const avisos: string[] = [];
  const ctx = {
    conferir() {}, progresso() {}, async ceder() {},
    limites: { planilha: LIMITES.planilha },
    aviso(c: string) { avisos.push(c); },
  } as unknown as Ctx;
  return { ctx, avisos };
}

/** Linha de três colunas (x = 60, 220, 380), com `valores` nas posições pedidas. */
const linha = (y: number, celulas: [number, string][]): ItemTexto[] => celulas.map(([x, t]) => it(t, x, y));
const DADOS: [string, string, string][] = [['Caneta azul', '12', '24,50'], ['Papel A4', '5', '31,00'], ['Grampeador', '2', '48,90'], ['Pasta suspensa', '20', '112,00']];

function tabela(y0: number, mudar: (i: number) => [number, string][] | null): ItemTexto[] {
  const itens: ItemTexto[] = [];
  DADOS.forEach((r, i) => {
    const alt = mudar(i);
    const celulas: [number, string][] = alt ?? [[60, r[0]], [220, r[1]], [380, r[2]]];
    itens.push(...linha(y0 - 18 * i, celulas));
  });
  return itens;
}

async function abas(itens: ItemTexto[]): Promise<{ abas: Aba[]; avisos: string[] }> {
  const { ctx, avisos } = ctxComAvisos();
  const c = await analisarPlanilha([pagina(itens)], ctx);
  return { abas: c.forma === 'planilha' ? c.abas : [], avisos };
}

const textosDaAba = (a: Aba): string[][] => a.linhas.map(l => l.map(v => (v === null ? '' : String(v.v))));

await test('célula deslocada 20 pt dentro da mesma coluna (controle): tabela inteira, sem aviso', async () => {
  const itens = tabela(700, i => (i === 1 ? [[60, 'Papel A4'], [220, '5'], [400, '31,00']] : null));
  const { abas: a, avisos } = await abas(itens);
  assert.equal(avisos.filter(x => x === 'TABELA_INCERTA').length, 0, 'sem aviso: a célula está na mesma coluna');
  assert.equal(a.length, 1, 'uma aba só (a tabela inteira, sem partir)');
  assert.equal(a[0].linhas.length, 4, 'as 4 linhas estão na tabela');
  assert.deepEqual(textosDaAba(a[0])[2], ['Papel A4', '5', '31']);
});

await test('linha com duas partes fora do alinhamento (amb-02): a tabela sai sem essa linha e AVISA', async () => {
  const itens = tabela(700, i => (i === 1 ? [[60, 'Entrega parcial'], [150, 'Pendente'], [290, 'confirmar com o fornecedor']] : null));
  const { abas: a, avisos } = await abas(itens);
  assert.ok(avisos.includes('TABELA_INCERTA'), 'aviso de incerteza');
  const tab = a.find(x => x.nome.includes('Tabela'));
  assert.ok(tab, 'a tabela existe');
  assert.ok(!textosDaAba(tab!).some(l => l.includes('Entrega parcial')), 'a linha incerta não entra na tabela (sem coluna a mais)');
  assert.equal(tab!.linhas[0].length, 3, 'a tabela continua com 3 colunas');
});

await test('linha sem uma coluna (amb-04): a tabela não ganha coluna nem valores deslocados, e AVISA', async () => {
  const itens = tabela(700, i => (i === 1 ? [[60, 'Total'], [380, 'R$ 55,50']] : null));
  const { abas: a, avisos } = await abas(itens);
  assert.ok(avisos.includes('TABELA_INCERTA'), 'aviso de incerteza');
  for (const aba of a) assert.ok(aba.linhas.every(l => l.length <= 3), 'nenhuma aba com coluna a mais');
});

await test('cabeçalho com 2 rótulos sobre 3 colunas (amb-06): AVISA (a coluna do meio não tem título)', async () => {
  const itens = [
    ...linha(740, [[60, 'Produto'], [380, 'Valor']]),
    ...tabela(722, () => null),
  ];
  const { avisos } = await abas(itens);
  assert.ok(avisos.includes('TABELA_INCERTA'), 'aviso de incerteza');
});

await test('tabela limpa continua sem aviso e inteira (regressão do aviso falso)', async () => {
  const { abas: a, avisos } = await abas(tabela(700, () => null));
  assert.equal(avisos.filter(x => x === 'TABELA_INCERTA').length, 0);
  assert.equal(a[0].linhas.length, 4);
});

console.log(`\nlia-tabela-partida: ${passed} ok, ${failed} falharam`);
if (failed > 0) process.exit(1);

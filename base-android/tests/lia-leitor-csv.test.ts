// tests/lia-leitor-csv.test.ts : correção do motor (Lia, 11/12/2026), leitor de CSV com separador ','.
// Coluna com "2,50" (pt-BR, entre aspas) vira número, e não texto; "1234.56" (en) continua número; "1,234.56" (en)
// também. Coluna ambígua ("1.234": 1234 em pt, 1,234 em en) fica texto e avisa COLUNA_AMBIGUA. Com ';' nada muda.
// Roda com: node tests/lia-leitor-csv.test.ts
import assert from 'node:assert/strict';
import { lerCsv, valoresDaColunaComVirgula } from '../src/core/convert/leitores/csv.ts';
import { LIMITES } from '../src/core/convert/limites.ts';
import type { Ctx } from '../src/core/convert/contrato.ts';
import type { DocModel, Valor } from '../src/core/convert/modelo.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

const ctx = { conferir() {}, progresso() {}, async ceder() {}, aviso() {}, nomeBase: 'teste', limites: LIMITES } as unknown as Ctx;
const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

async function ler(s: string): Promise<Valor[][]> {
  const doc: DocModel = await lerCsv(bytes(s), ctx);
  if (doc.conteudo.forma !== 'planilha') throw new Error('forma');
  return doc.conteudo.abas[0].linhas.map(l => l.map(v => v as Valor));
}

const numeros = (vs: (Valor | null)[]): (number | string | null)[] => vs.map(v => (v === null ? null : v.t === 'numero' ? v.v : v.t === 'texto' ? v.v : v.t));

await test('separador vírgula, pt-BR: "2,50" e "1.234,56" entre aspas viram números (não texto)', async () => {
  const linhas = await ler('Item,Valor\nCaneta,"2,50"\nLivro,"1.234,56"\nLápis,"0,75"\n');
  assert.deepEqual(numeros(linhas.slice(1).map(l => l[1])), [2.5, 1234.56, 0.75]);
});

await test('en: "1234.56", "2.50" e "1,234.56" continuam números com o valor certo', async () => {
  const linhas = await ler('Item,Valor\nA,1234.56\nB,2.50\nC,"1,234.56"\n');
  assert.deepEqual(numeros(linhas.slice(1).map(l => l[1])), [1234.56, 2.5, 1234.56]);
});

await test('pt-BR com cabeçalho de texto: a primeira linha continua texto e o resto vira número', async () => {
  const linhas = await ler('Produto,Preço\nCaneta,"12,50"\nCaderno,"8,00"\n');
  assert.equal(linhas[0][1]?.t, 'texto');
  assert.deepEqual(numeros(linhas.slice(1).map(l => l[1])), [12.5, 8]);
});

await test('ambígua: "1.234" e "1,234" na mesma coluna ficam texto (não se escolhe um locale às cegas)', async () => {
  const r = valoresDaColunaComVirgula(['1.234', '1,234']);
  assert.equal(r.ambigua, true);
  assert.deepEqual(r.valores.map(v => v?.t), ['texto', 'texto']);
});

await test('ambígua: o leitor chama ctx.aviso(COLUNA_AMBIGUA) uma vez por coluna (o núcleo só conta ctx.aviso)', async () => {
  const chamados: string[] = [];
  const ctxAviso = { ...ctx, aviso(c: string) { chamados.push(c); } } as unknown as Ctx;
  const doc = await lerCsv(bytes('Item,Qtd\nA,"1.234"\nB,"1,234"\n'), ctxAviso);
  assert.deepEqual(chamados, ['COLUNA_AMBIGUA']);
  assert.deepEqual(doc.avisos, [], 'doc.avisos vazio: o aviso vai só pelo ctx');
});

await test('sem ambiguidade, nenhum aviso', async () => {
  const doc = await lerCsv(bytes('Item,Valor\nA,"2,50"\nB,"3,00"\n'), ctx);
  assert.deepEqual(doc.avisos, []);
});

await test('com ";" nada muda: "1.234,56" é 1234.56 (pt-BR, como antes)', async () => {
  const linhas = await ler('Item;Valor\nA;1.234,56\nB;2,5\n');
  assert.deepEqual(numeros(linhas.slice(1).map(l => l[1])), [1234.56, 2.5]);
});

await test('coluna em branco e texto misto ficam como estavam (texto)', async () => {
  const r = valoresDaColunaComVirgula(['abc', '', '2,50']);
  assert.equal(r.ambigua, false);
  assert.equal(r.valores[0]?.t, 'texto');
  assert.equal(r.valores[1], null);
});

await test('ida e volta com ",": o que o escritor grava ("12,5%", "1.234,56", "R$ 1.000,00") o leitor relê como número', async () => {
  const { escritor } = await import('../src/core/convert/escritores/csv.ts');
  const doc = {
    meta: {}, imagens: new Map(), avisos: [],
    conteudo: { forma: 'planilha', abas: [{ nome: 'Resumo', linhas: [
      [{ t: 'texto', v: 'Item' }, { t: 'texto', v: 'Valor' }],
      [{ t: 'texto', v: 'Caneta' }, { t: 'numero', v: 1234.56, formato: '#,##0.00' }],
      [{ t: 'texto', v: 'Taxa' }, { t: 'numero', v: 0.125, formato: '0.0%' }],
      [{ t: 'texto', v: 'Total' }, { t: 'numero', v: 1000, formato: '"R$ "#,##0.00' }],
    ] }] },
  } as unknown as DocModel;
  const partes: Uint8Array[] = [];
  const saida = { arquivo: () => ({ async escrever(p: Uint8Array) { partes.push(p); }, async fechar() {} }) };
  await escritor.escrever(doc, { separadorCsv: ',' }, ctx, saida);
  const todo = partes.reduce((acc, p) => { const r = new Uint8Array(acc.length + p.length); r.set(acc); r.set(p, acc.length); return r; }, new Uint8Array(0));
  const linhas = await ler(new TextDecoder().decode(todo).replace(/^﻿/, ''));
  assert.deepEqual(numeros(linhas.slice(1).map(l => l[1])), [1234.56, 0.125, 1000]);
});

console.log(`\nlia-leitor-csv: ${passed} ok, ${failed} falharam`);
if (failed > 0) process.exit(1);

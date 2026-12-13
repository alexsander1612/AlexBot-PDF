// tests/lia-csv-virgula.test.ts : correção do motor (Lia, 11/12/2026), decisão final do coordenador.
// Com separador ',', o número sai como a planilha exibe ("12,5%", "R$ 1.000,00", "1.234,56"), e o campo com vírgula
// vai entre aspas. Com ';' não muda (já fixado em lia-formato-numeros.test.ts). Número sem formato reconhecido sai
// como antes (ponto decimal com ','). Roda com: node tests/lia-csv-virgula.test.ts
import assert from 'node:assert/strict';
import { escritor as csv, campoCsv } from '../src/core/convert/escritores/csv.ts';
import type { Ctx, OpcoesSaida, Saida } from '../src/core/convert/contrato.ts';
import type { DocModel, Valor } from '../src/core/convert/modelo.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

const num = (v: number, formato?: string): Valor => ({ t: 'numero', v, ...(formato ? { formato } : {}) } as Valor);
const txt = (v: string): Valor => ({ t: 'texto', v });

/** Grava uma planilha de uma aba com o escritor de CSV e devolve o texto do arquivo. */
async function gravarCsv(linhas: Valor[][], sep: string): Promise<string> {
  const doc = {
    meta: {}, imagens: new Map(), avisos: [],
    conteudo: { forma: 'planilha', abas: [{ nome: 'Resumo', linhas }] },
  } as unknown as DocModel;
  const partes: Uint8Array[] = [];
  const saida: Saida = { arquivo: () => ({ async escrever(p: Uint8Array) { partes.push(p); }, async fechar() {} }) };
  const ctx = { conferir() {}, progresso() {}, async ceder() {}, aviso() {}, nomeBase: 'teste', limites: {} } as unknown as Ctx;
  await csv.escrever(doc, { separadorCsv: sep } as OpcoesSaida, ctx, saida);
  const total = partes.reduce((s, p) => s + p.length, 0);
  const todo = new Uint8Array(total);
  let o = 0;
  for (const p of partes) { todo.set(p, o); o += p.length; }
  return new TextDecoder().decode(todo).replace(/^﻿/, '');
}

await test('vírgula: porcentagem, moeda e milhar saem como exibidos', async () => {
  const s = await gravarCsv([[num(0.125, '0.0%'), num(1000, '"R$ "#,##0.00'), num(1234.56, '#,##0.00')]], ',');
  assert.equal(s, '"12,5%","R$ 1.000,00","1.234,56"\r\n', 'todo valor com vírgula decimal vai entre aspas');
});

await test('vírgula: negativo e inteiro com formato de milhar (sem vírgula, sem aspas)', async () => {
  const s = await gravarCsv([[num(-0.035, '0.0%'), num(-2000, '#,##0'), num(1, '0%')]], ',');
  assert.equal(s, '"-3,5%",-2.000,100%\r\n');
});

await test('vírgula: campo de texto com vírgula continua entre aspas, e o escape das aspas não muda', async () => {
  assert.equal(campoCsv(txt('a, b'), ','), '"a, b"');
  assert.equal(campoCsv(txt('diz "oi"'), ','), '"diz ""oi"""', 'aspas no texto: campo entre aspas, aspas dobradas');
  assert.equal(campoCsv(txt('sem nada'), ','), 'sem nada', 'sem vírgula, aspas nem quebra: sem aspas');
  assert.equal(campoCsv(txt('x "y", z'), ','), '"x ""y"", z"');
});

await test('vírgula: número sem formato reconhecido sai como antes (ponto decimal, sem aspas)', async () => {
  const s = await gravarCsv([[num(2.25)]], ',');
  assert.equal(s, '2.25\r\n');
});

await test('ponto e vírgula: a saída continua a mesma (decimal com vírgula, sem aspas no número)', async () => {
  const s = await gravarCsv([[num(0.125, '0.0%'), num(1234.56, '#,##0.00')]], ';');
  assert.equal(s, '12,5%;1.234,56\r\n');
});

await test('ida e volta com vírgula: o campo "1.234,56" entre aspas relê como o mesmo número', async () => {
  // Leitor simples de um campo: tira as aspas e troca o milhar e a vírgula. Só para provar a forma gravada.
  const s = await gravarCsv([[num(1234.56, '#,##0.00')]], ',');
  const campo = s.trim();
  assert.equal(campo, '"1.234,56"');
  assert.equal(Number(campo.slice(1, -1).replace(/\./g, '').replace(',', '.')), 1234.56);
});

console.log(`\nlia-csv-virgula: ${passed} ok, ${failed} falharam`);
if (failed > 0) process.exit(1);

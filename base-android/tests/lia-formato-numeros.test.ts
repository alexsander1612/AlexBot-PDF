// tests/lia-formato-numeros.test.ts : correção do motor (Lia, 11/12/2026), itens 6 e 7 do pedido do Ale.
// Número com formato da planilha sai como aparece: "12,5%", "R$ 1.000,00", "1.234,56" (CSV com ';'); o PDF usa o
// mesmo formato, sem milhar (fixado por convert-planilha.test.ts: "1234,56"). Formato que não entendemos cai no
// texto de antes, sem inventar. A ida e volta relê o mesmo número. Roda com: node tests/lia-formato-numeros.test.ts
import assert from 'node:assert/strict';
import { formatarNumero } from '../src/core/convert/analise/formatar.ts';
import { valorDe } from '../src/core/convert/analise/valores.ts';
import { campoCsv } from '../src/core/convert/escritores/csv.ts';
import { textoDoValor } from '../src/core/convert/adaptar.ts';
import type { Valor } from '../src/core/convert/modelo.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

const PT_MILHAR = { locale: 'pt' as const, milhar: true };
const PT_SEM = { locale: 'pt' as const, milhar: false };

/* ============================== formatador ============================== */

await test('porcentagem: 0,125 com "0.0%" sai "12,5%"; negativo "-3,5%"', () => {
  assert.equal(formatarNumero(0.125, '0.0%', PT_MILHAR), '12,5%');
  assert.equal(formatarNumero(-0.035, '0.0%', PT_MILHAR), '-3,5%');
  assert.equal(formatarNumero(0.5, '0%', PT_MILHAR), '50%');
});

await test('milhar e casas: 1234,56 com "#,##0.00" sai "1.234,56" (CSV) e "1234,56" sem milhar (PDF)', () => {
  assert.equal(formatarNumero(1234.56, '#,##0.00', PT_MILHAR), '1.234,56');
  assert.equal(formatarNumero(1234.56, '#,##0.00', PT_SEM), '1234,56');
  assert.equal(formatarNumero(1234567, '#,##0', PT_MILHAR), '1.234.567');
});

await test('moeda: "R$ "#,##0.00 com 1000 sai "R$ 1.000,00"; negativo "-R$ 150,00"', () => {
  assert.equal(formatarNumero(1000, '"R$ "#,##0.00', PT_MILHAR), 'R$ 1.000,00');
  assert.equal(formatarNumero(-150, '"R$ "#,##0.00', PT_MILHAR), '-R$ 150,00');
  assert.equal(formatarNumero(1000, '[$R$-416] #,##0.00', PT_MILHAR), 'R$ 1.000,00', 'símbolo entre colchetes');
});

await test('casas decimais preservadas: 2,5 com "0.00" sai "2,50"; arredondamento meio para cima', () => {
  assert.equal(formatarNumero(2.5, '0.00', PT_MILHAR), '2,50');
  assert.equal(formatarNumero(0.125, '0.00', PT_MILHAR), '0,13');
  assert.equal(formatarNumero(-0.004, '0.00', PT_MILHAR), '0,00', 'zero não tem sinal');
});

await test('seção do código: só a primeira conta ("#,##0.00;-#,##0.00")', () => {
  assert.equal(formatarNumero(-2, '#,##0.00;-#,##0.00', PT_MILHAR), '-2,00');
});

await test('o que não entendemos fica de fora: data, General, texto, cor com condição, sem formato', () => {
  assert.equal(formatarNumero(45000, 'dd/mm/yyyy', PT_MILHAR), null, 'data');
  assert.equal(formatarNumero(1, 'General', PT_MILHAR), null, 'geral');
  assert.equal(formatarNumero(1, '0.00E+00', PT_MILHAR), null, 'científico');
  assert.equal(formatarNumero(1, undefined, PT_MILHAR), null, 'sem código');
  assert.equal(formatarNumero(NaN, '0.00', PT_MILHAR), null, 'NaN');
});

/* ============================== CSV e PDF ============================== */

const num = (v: number, formato?: string): Valor => (formato === undefined ? { t: 'numero', v } : { t: 'numero', v, formato });

await test('CSV com ";": 12,5% e R$ 1.000,00 e 1.234,56 saem como a planilha mostra', () => {
  assert.equal(campoCsv(num(0.125, '0.0%'), ';'), '12,5%');
  assert.equal(campoCsv(num(1000, '"R$ "#,##0.00'), ';'), 'R$ 1.000,00');
  assert.equal(campoCsv(num(1234.56, '#,##0.00'), ';'), '1.234,56');
});

await test('CSV sem formato continua como antes (número puro, vírgula decimal)', () => {
  assert.equal(campoCsv(num(1.5), ';'), '1,5');
  assert.equal(campoCsv(num(3), ';'), '3');
});

await test('PDF (texto da célula): porcentagem, moeda e milhar com o formato exibido (decisão do coordenador, 11/12/2026)', () => {
  assert.equal(textoDoValor(num(0.125, '0.0%')), '12,5%');
  assert.equal(textoDoValor(num(1234.56, '#,##0.00')), '1.234,56');
  assert.equal(textoDoValor(num(1000, '"R$ "#,##0.00')), 'R$ 1.000,00');
});

await test('ida e volta: o que o CSV escreve o leitor relê como o mesmo número (12,5%, 1.234,56, R$ 1.000,00)', () => {
  const casos: [Valor, number][] = [
    [num(0.125, '0.0%'), 0.125],
    [num(1234.56, '#,##0.00'), 1234.56],
    [num(1000, '"R$ "#,##0.00'), 1000],
    [num(-150, '#,##0.00'), -150],
  ];
  for (const [original, esperado] of casos) {
    const texto = campoCsv(original, ';');
    const lido = valorDe(texto, 'pt');
    assert.ok(lido && lido.t === 'numero', `"${texto}" volta como número`);
    assert.ok(Math.abs((lido as { v: number }).v - esperado) < 1e-9, `"${texto}" volta como ${esperado}`);
  }
});

console.log(`\nlia-formato-numeros: ${passed} ok, ${failed} falharam`);
if (failed > 0) process.exit(1);

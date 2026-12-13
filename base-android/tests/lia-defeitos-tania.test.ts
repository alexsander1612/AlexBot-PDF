// tests/lia-defeitos-tania.test.ts : defeitos achados pela Tânia no PDF malicioso (43/48), corrigidos em 11/12/2026.
// (a) PDF com árvore de páginas circular: vira INVALIDO (PDF danificado), não INTERNO, com a frase padrão.
// (c) COLUNA_AMBIGUA chega ao usuário pelo caminho completo (ctx.aviso → resultado.avisos).
// (d) PDF que se expande além de 512 MB é recusado ANTES do pdf.js, com a frase de bomba; PDF normal grande passa.
// Roda com: node tests/lia-defeitos-tania.test.ts (usa o motor real pelo converterNoNode).
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { converterNoNode } from './convert-ajuda.ts';
import { FRASES } from '../src/core/convert/erros.ts';
import { BOMB_LIMIT, BOMB_MESSAGE } from '../src/core/edit/handlers/bomb.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

const L1 = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, 'latin1'));
const cat = (...a: Uint8Array[]): Uint8Array => Uint8Array.from(Buffer.concat(a.map(x => Buffer.from(x))));

/* (a) Kids circular: a página 2 aponta para o próprio nó de Pages. */
const CIRCULAR = L1(
  '%PDF-1.4\n' +
  '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n' +
  '2 0 obj << /Type /Pages /Kids [2 0 R] /Count 1 >> endobj\n' +
  'trailer << /Root 1 0 R /Size 3 >>\n%%EOF\n',
);

await test('(a) PDF com árvore de páginas circular: INVALIDO com a frase de PDF danificado, não INTERNO', async () => {
  const r = await converterNoNode({ entradas: [{ nome: 'circular.pdf', bytes: CIRCULAR }], para: 'txt' });
  assert.ok(r.erro, 'recusa');
  assert.equal(r.erro?.codigo, 'INVALIDO', 'código de PDF danificado (era INTERNO)');
  assert.equal(r.erro?.mensagem, FRASES.INVALIDO, 'frase clara, sem a mensagem interna do pdf.js');
  assert.match(r.erro?.mensagem ?? '', /danificado/);
});

/* (d) Bomba: um fluxo que se expande para mais de 512 MB (520 MiB de zeros comprimidos, poucos KB). */
await test('(d) PDF que se expande além de 512 MB é recusado com a frase de bomba, antes do pdf.js', async () => {
  const zeros = new Uint8Array(520 * 2 ** 20);
  const comprimido = new Uint8Array(deflateSync(zeros, { level: 9 }));
  const pdf = cat(
    L1('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n' +
      '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >> endobj\n' +
      `4 0 obj << /Length ${comprimido.length} /Filter /FlateDecode >> stream\n`),
    comprimido,
    L1('\nendstream endobj\ntrailer << /Root 1 0 R /Size 5 >>\n%%EOF\n'),
  );
  const r = await converterNoNode({ entradas: [{ nome: 'bomba.pdf', bytes: pdf }], para: 'txt' });
  assert.equal(r.erro?.codigo, 'EXPANDE_DEMAIS', 'recusa como expansão excessiva');
  assert.equal(r.erro?.mensagem, BOMB_MESSAGE, 'frase de bomba do edit (512 MB)');
});

/* (d) PDF normal e grande passa: 300 páginas com texto, gravado pelo próprio pdf-lib. */
await test('(d) PDF normal grande (300 páginas) continua passando pela medida de bomba', async () => {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const fonte = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 300; i++) {
    const p = doc.addPage([595, 842]);
    for (let k = 0; k < 40; k++) p.drawText(`Linha ${k + 1} da página ${i + 1}: texto de teste para o conversor.`, { x: 40, y: 800 - k * 18, size: 10, font: fonte });
  }
  const bytes = await doc.save({ useObjectStreams: false });
  const r = await converterNoNode({ entradas: [{ nome: 'grande.pdf', bytes }], para: 'txt' });
  assert.equal(r.erro, undefined, 'sem erro: ' + (r.erro?.mensagem ?? ''));
  const texto = new TextDecoder().decode(r.arquivos[0]?.bytes ?? new Uint8Array(0));
  assert.ok(texto.includes('página 1:') && texto.includes('página 300:'), 'texto da primeira e da última página no TXT');
});

/* (c) COLUNA_AMBIGUA pelo caminho completo: o aviso chega ao resultado do motor. */
await test('(c) coluna ambígua em CSV chega ao usuário: resultado.avisos traz COLUNA_AMBIGUA', async () => {
  const csv = new TextEncoder().encode('Item,Qtd\nA,"1.234"\nB,"1,234"\n');
  const r = await converterNoNode({ entradas: [{ nome: 'ambigua.csv', bytes: csv }], para: 'xlsx' });
  assert.equal(r.erro, undefined, 'não é erro: ' + (r.erro?.mensagem ?? ''));
  assert.deepEqual(r.resultado.avisos.filter(a => a.codigo === 'COLUNA_AMBIGUA'), [{ codigo: 'COLUNA_AMBIGUA', quantidade: 1 }]);
});

console.log(`\nlia-defeitos-tania: ${passed} ok, ${failed} falharam`);
if (failed > 0) process.exit(1);

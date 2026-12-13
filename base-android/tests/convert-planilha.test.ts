// tests/convert-planilha.test.ts : planilhas da conversão (Fase C, pacote C09, Tito). Roda com: node tests/convert-planilha.test.ts
// Cobre: leitores XLSX, XLS e ODS (SheetJS 0.20.3 de vendor/, com a pré-varredura do ZIP antes dele), leitor CSV próprio
// (separador, aspas, UTF-8/1252, BOM), escritores XLSX, XLS e ODS (células tipadas, sem fórmula, mesclagens, XLS dividido),
// ida e volta nos formatos, PDF → planilha (tabelas com bordas e texto solto, números e datas pt-BR), planilha → PDF
// (aba larga dividida, tetos de abas, células e páginas) e os hostis (ZIP-bomba, DOCTYPE, HTML disfarçado de planilha,
// fórmula com valor em cache, nome de aba `__proto__`, poluição de protótipo, 1 milhão de células).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { zipSync, unzipSync, strFromU8 } from 'fflate';
import * as XLSX from 'xlsx';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { criarCtx } from '../src/core/convert/ctx.ts';
import { ConvertError } from '../src/core/convert/erros.ts';
import { LIMITES } from '../src/core/convert/limites.ts';
import type { Aba, DocModel, Valor, Bloco } from '../src/core/convert/modelo.ts';
import type { Ctx, Saida, ArquivoSaida, PaginaCrua, ItemTexto, Traco, Escritor } from '../src/core/convert/contrato.ts';
import { lerPlanilha, leitorXlsx, leitorOds, leitorXls, BIBLIOTECA_SHEETJS, type BibliotecaPlanilha } from '../src/core/convert/leitores/planilha.ts';
import { leitor as leitorCsv, detectarSeparador, decodificarCsv, registros } from '../src/core/convert/leitores/csv.ts';
import { escritorXlsx, escritorXls, escritorOds, abasDoArquivo } from '../src/core/convert/escritores/planilha.ts';
import { escritor as escritorCsv } from '../src/core/convert/escritores/csv.ts';
import { planilhaParaFluxoPdf, dividirAbas } from '../src/core/convert/compor/tabela.ts';
import { escritor as escritorPdf } from '../src/core/convert/compor/pdf.ts';
import { analisarPlanilha, analisador } from '../src/core/convert/analise/index.ts';
import { abrirZip } from '../src/core/convert/zip/ler.ts';
import { reconhecer } from '../src/core/convert/formatos.ts';
import { colunaDeValores, valorDe } from '../src/core/convert/analise/valores.ts';
import { abaDeTexto } from '../src/core/convert/analise/planilha.ts';

let passed = 0, failed = 0;
const pendentes: Promise<void>[] = [];
function test(nome: string, fn: () => unknown): void {
  pendentes.push((async () => {
    try { await fn(); passed++; console.log('ok  ', nome); }
    catch (e) { failed++; console.log('FALHOU', nome, '\n   ', (e as Error).message); }
  })());
}

const FONTES = new URL('../public/fonts/', import.meta.url);
const lerFonte = async (nome: string) => new Uint8Array(await readFile(new URL(nome, FONTES)));

/** Saída de teste: um arquivo aberto de cada vez; guarda os bytes de cada arquivo. */
interface Arq { nome: string; mime: string; bytes: Uint8Array[] }
function fabricaSaida(): { saida: Saida; arquivos: Arq[] } {
  const arquivos: Arq[] = [];
  const saida: Saida = {
    arquivo(nome: string, mime: string): ArquivoSaida {
      const a: Arq = { nome, mime, bytes: [] };
      arquivos.push(a);
      return {
        async escrever(p: Uint8Array) { a.bytes.push(p.slice(0)); },
        async fechar() { /* fim do arquivo */ },
      };
    },
  };
  return { saida, arquivos };
}
const juntar = (a: Arq): Uint8Array => {
  const total = a.bytes.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of a.bytes) { out.set(p, o); o += p.length; }
  return out;
};

function ctxDe(limites = LIMITES, extra: { conferir?: () => void } = {}): Ctx {
  return criarCtx({
    nomeBase: 'Planilha de teste',
    limites,
    conferir: extra.conferir ?? (() => undefined),
    ceder: async () => undefined,
    progresso: () => undefined,
    imagens: new Map(),
    lerFonte,
  });
}

const docPlanilha = (abas: Aba[]): DocModel => ({ meta: {}, conteudo: { forma: 'planilha', abas }, imagens: new Map(), avisos: [] });
const txt = (v: string): Valor => ({ t: 'texto', v });
const num = (v: number, formato?: string): Valor => (formato ? { t: 'numero', v, formato } : { t: 'numero', v });

/** Escritor de planilha → bytes do arquivo gerado. */
async function gravar(escritor: Escritor, doc: DocModel, ctx = ctxDe()): Promise<Uint8Array> {
  const { saida, arquivos } = fabricaSaida();
  await escritor.escrever(doc, {}, ctx, saida);
  assert.equal(arquivos.length, 1, 'um arquivo por planilha');
  return juntar(arquivos[0]);
}

/** Biblioteca de teste: conta as leituras do SheetJS e repassa à real. Prova a ordem: a pré-varredura vem antes. */
function espiao(): BibliotecaPlanilha & { chamadas: number } {
  const e = { chamadas: 0, read(d: Uint8Array, o: object) { e.chamadas++; return BIBLIOTECA_SHEETJS.read(d, o); }, decodeRange: BIBLIOTECA_SHEETJS.decodeRange, isDate: BIBLIOTECA_SHEETJS.isDate };
  return e;
}

/** Conteúdo de planilha de um DocModel lido (com a asserção de forma). */
function abasDe(doc: DocModel): Aba[] {
  assert.equal(doc.conteudo.forma, 'planilha');
  return doc.conteudo.forma === 'planilha' ? doc.conteudo.abas : [];
}

// ───────── CSV: leitura ─────────
test('CSV: separador ; com aspas, quebra dentro de aspas e "" escapado', async () => {
  const csv = '﻿Nome;Obs\r\n"Silva; Ana";"linha 1\r\nlinha 2"\r\nBia;"ele disse ""oi"""\r\n';
  const bytes = new TextEncoder().encode(csv);
  assert.equal(detectarSeparador(decodificarCsv(bytes)), ';');
  const doc = await leitorCsv.ler(bytes, {}, ctxDe());
  const linhas = abasDe(doc)[0].linhas;
  assert.deepEqual(linhas[0], [txt('Nome'), txt('Obs')]);
  assert.deepEqual(linhas[1], [txt('Silva; Ana'), txt('linha 1\r\nlinha 2')]);
  assert.deepEqual(linhas[2], [txt('Bia'), txt('ele disse "oi"')]);
  assert.equal(linhas.length, 3, 'o BOM não vira célula');
});

test('CSV: separador , e separador TAB detectados pelo número de campos', () => {
  assert.equal(detectarSeparador('a,b,c\n1,2,3\n4,5,6\n'), ',');
  assert.equal(detectarSeparador('a\tb\n1\t2\n'), '\t');
  assert.equal(detectarSeparador('texto sem separador\noutra linha\n'), ';', 'sem candidato, ponto e vírgula');
});

test('CSV: UTF-8 estrito e Windows-1252 de reserva (ç, ã, €)', async () => {
  const utf8 = new TextEncoder().encode('Código;Ação\nção;ok\n');
  assert.equal(abasDe(await leitorCsv.ler(utf8, {}, ctxDe()))[0].linhas[0][0].v, 'Código');
  const cp1252 = new Uint8Array([0x43, 0xf3, 0x64, 0x69, 0x67, 0x6f, 0x3b, 0x80, 0x0a]);   // "Códig;€" em 1252
  assert.deepEqual(abasDe(await leitorCsv.ler(cp1252, {}, ctxDe()))[0].linhas[0], [txt('Código'), txt('€')]);
});

test('CSV pt-BR: 1.234,56 é número, 31/12/2024 é data, 007 e 12abc continuam texto, R$ e % viram número', async () => {
  const csv = 'Item;Valor;Data;Codigo;Obs;Pct;Moeda\n' + [
    'a;1.234,56;31/12/2024;007;12abc;12%;R$ 10,00',
    'b;-5;01/02/2023;0123;x;3,5%;R$ 1.000',
  ].join('\n');
  const linhas = abasDe(await leitorCsv.ler(new TextEncoder().encode(csv), {}, ctxDe()))[0].linhas;
  const [cab, a, b] = linhas;
  assert.deepEqual(cab.map(v => v?.t), ['texto', 'texto', 'texto', 'texto', 'texto', 'texto', 'texto'], 'cabeçalho fica texto');
  assert.deepEqual(a[1], num(1234.56, '#,##0.00'));
  assert.deepEqual(b[1], num(-5));
  assert.equal(a[2]?.t, 'data');
  assert.equal(a[2]?.t === 'data' ? a[2].v : 0, 45657, '31/12/2024 é o serial 45657');
  assert.deepEqual(a[3], txt('007'), 'zero à esquerda fica texto');
  assert.deepEqual(a[4], txt('12abc'));
  assert.deepEqual(a[5], { t: 'numero', v: 0.12, formato: '0%' });
  assert.deepEqual(a[6], { t: 'numero', v: 10, formato: '"R$ "#,##0.00' });
  assert.deepEqual(b[6], { t: 'numero', v: 1000, formato: '"R$ "#,##0.00' });
});

test('CSV: com vírgula como separador, o decimal é ponto (en)', async () => {
  const linhas = abasDe(await leitorCsv.ler(new TextEncoder().encode('a,b\n1234.5,"1,234.5"\n'), {}, ctxDe()))[0].linhas;
  assert.deepEqual(linhas[1], [num(1234.5, '0.0'), num(1234.5, '#,##0.0')]);
});

test('valores: data inexistente e 31/02 ficam texto; ano antes de 1900 não entra', () => {
  assert.equal(valorDe('31/02/2024'), null);
  assert.equal(valorDe('29/02/2023'), null, '2023 não é bissexto');
  assert.equal(valorDe('29/02/2024')?.t, 'data');
  assert.equal(valorDe('01/01/1850'), null);
  assert.equal(valorDe('−5')?.t, 'numero', 'sinal de menos Unicode conta como número');
  assert.equal(valorDe('1.234,5.6'), null);
  assert.equal(valorDe(' 1.234,56 ')?.t, 'numero', 'espaço fino e NBSP são limpos');
  const soUmTexto = colunaDeValores(['abc', '1', '2'], 'pt');
  assert.deepEqual(soUmTexto.map(v => v?.t), ['texto', 'numero', 'numero'], 'cabeçalho não converte: o resto converte');
});

test('CSV: apóstrofo de escape do escritor sai na leitura (ida e volta exata)', async () => {
  const doc = docPlanilha([{ nome: 'T', linhas: [[txt('=1+1'), txt('-x'), txt('normal')], [txt('@SUM(A1)'), num(2), null]] }]);
  const bytes = await gravar(escritorCsv, doc);
  const lido = abasDe(await leitorCsv.ler(bytes, {}, ctxDe()))[0].linhas;
  assert.deepEqual(lido[0], [txt('=1+1'), txt('-x'), txt('normal')]);
  assert.deepEqual(lido[1], [txt('@SUM(A1)'), num(2), null]);
});

test('CSV: célula vazia é null e linha em branco some', async () => {
  const linhas = abasDe(await leitorCsv.ler(new TextEncoder().encode('a;b\n\n1;\n'), {}, ctxDe()))[0].linhas;
  assert.equal(linhas.length, 2);
  assert.deepEqual(linhas[1], [num(1), null]);
});

test('F-2: o teto de células conta o saldo dos registros já lidos (aborta no push, antes de montar o resto)', () => {
  // Teto 10. Registro 1 tem 6 células (saldo 6). Registro 2 tem 6: 6 + 6 > 10, então tem de parar no meio dele.
  // Antes da correção: o teto valia por registro, então os dois saíam e só depois (no lerRegistros) estourava.
  const saiu: string[][] = [];
  assert.throws(() => {
    for (const reg of registros('a,b,c,d,e,f\n1,2,3,4,5,6\n', ',', 10)) saiu.push(reg);
  }, (e: unknown) => e instanceof ConvertError && e.codigo === 'GRANDE_DEMAIS');
  assert.equal(saiu.length, 1, 'só o primeiro registro sai antes do estouro');
});

test('CSV: passa do teto de células do ctx (limites injetados) → GRANDE_DEMAIS', async () => {
  const pequeno = { ...LIMITES, planilha: { celulas: 3, abas: 50, paginasPdf: 2000 } };
  await assert.rejects(leitorCsv.ler(new TextEncoder().encode('a;b\nc;d\n'), {}, ctxDe(pequeno)), (e: unknown) => e instanceof ConvertError && e.codigo === 'GRANDE_DEMAIS');
});

test('CSV: 1 milhão de células + 1 → GRANDE_DEMAIS (teto real, só no CSV)', async () => {
  const bytes = new TextEncoder().encode('1\n'.repeat(LIMITES.planilha.celulas + 1));
  await assert.rejects(leitorCsv.ler(bytes, {}, ctxDe()), (e: unknown) => e instanceof ConvertError && e.codigo === 'GRANDE_DEMAIS');
});

// ───────── XLSX / XLS / ODS: escrita e leitura ─────────
function planilhaCompleta(): DocModel {
  return docPlanilha([
    { nome: 'Vendas', linhas: [
      [txt('Mês'), txt('Total'), txt('Dia'), txt('Pago')],
      [txt('Janeiro'), num(1234.5, '#,##0.00'), { t: 'data', v: 45321, formato: 'dd/mm/yyyy' }, { t: 'logico', v: true }],
      [txt('Fevereiro'), num(-7), null, { t: 'logico', v: false }],
      [txt('Total geral'), null, null, null],
    ], mesclas: [{ l: 3, c: 0, linhas: 1, colunas: 3 }] },
    { nome: 'Notas', linhas: [[txt('Observação com ação e “aspas”')]] },
  ]);
}

test('C15-01: o ODS sai com mimetype como PRIMEIRA entrada, sem compressão e com o MIME do ODS', async () => {
  // Antes: o SheetJS punha META-INF/manifest.xml antes de mimetype (e o ODF exige mimetype primeiro).
  const b = await gravar(escritorOds, planilhaCompleta());
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  assert.equal(dv.getUint32(0, true), 0x04034b50, 'cabeçalho local ZIP');
  assert.equal(dv.getUint16(8, true), 0, 'primeira entrada sem compressão');
  const tam = dv.getUint32(18, true), nomeLen = dv.getUint16(26, true);
  const dec = new TextDecoder();
  assert.equal(dec.decode(b.subarray(30, 30 + nomeLen)), 'mimetype', 'primeira entrada é mimetype');
  assert.equal(dec.decode(b.subarray(30 + nomeLen, 30 + nomeLen + tam)), 'application/vnd.oasis.opendocument.spreadsheet');
});

for (const [nome, escritor, leitor] of [['XLSX', escritorXlsx, leitorXlsx], ['ODS', escritorOds, leitorOds], ['XLS', escritorXls, leitorXls]] as const) {
  test(`${nome}: ida e volta (texto, número, data, lógico, nomes de aba e acentos)`, async () => {
    const bytes = await gravar(escritor, planilhaCompleta());
    const lido = abasDe(await lerPlanilha(bytes, nome.toLowerCase() as 'xlsx' | 'xls' | 'ods', ctxDe()));
    assert.deepEqual(lido.map(a => a.nome), ['Vendas', 'Notas']);
    const v = lido[0].linhas;
    assert.deepEqual(v[0], [txt('Mês'), txt('Total'), txt('Dia'), txt('Pago')]);
    assert.equal(v[1][0]?.t === 'texto' && v[1][0].v, 'Janeiro');
    assert.equal(v[1][1]?.t, 'numero');
    assert.equal(v[1][1]?.t === 'numero' ? v[1][1].v : 0, 1234.5);
    assert.equal(v[1][2]?.t, 'data');
    assert.equal(v[1][3]?.t, 'logico');
    assert.equal(v[2][1]?.t === 'numero' ? v[2][1].v : 0, -7);
    assert.deepEqual(lido[0].mesclas, [{ l: 3, c: 0, linhas: 1, colunas: 3 }]);
    assert.deepEqual(lido[1].linhas[0], [txt('Observação com ação e “aspas”')]);
    assert.ok(leitor.formato === nome.toLowerCase(), 'leitor do formato certo');
  });
}

test('XLSX: fórmula nunca é recalculada nem escrita (texto "=1+1" fica texto; valor em cache é lido)', async () => {
  const doc = docPlanilha([{ nome: 'F', linhas: [[txt('=1+1')], [num(7)]] }]);
  const bytes = await gravar(escritorXlsx, doc);
  const zip = abrirZip(bytes);
  const folha = new TextDecoder().decode(zip.ler('xl/worksheets/sheet1.xml'));
  assert.ok(!/<f[ >]/.test(folha), 'nenhum elemento <f> na planilha escrita');
  const lido = abasDe(await lerPlanilha(bytes, 'xlsx', ctxDe()))[0].linhas;
  assert.deepEqual(lido[0], [txt('=1+1')]);
  // formula com valor em cache: lemos o cache (5), não recalculamos (A1*0+9 daria 9)
  const cel = XLSX.utils.aoa_to_sheet([[5]]);
  cel['A1'] = { t: 'n', f: 'A2*0+9', v: 5 };
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, cel, 'Cache');
  const comFormula = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
  const lidoCache = abasDe(await lerPlanilha(comFormula, 'xlsx', ctxDe()))[0].linhas;
  assert.deepEqual(lidoCache[0], [num(5)]);
});

test('XLS: aba com mais de 65 536 linhas é dividida em abas extras (BIFF8)', async () => {
  const linhas: Valor[][] = [];
  for (let i = 0; i < 65_536 + 10; i++) linhas.push([num(i)]);
  const abas = abasDoArquivo([{ nome: 'Grande', linhas }], 'xls', ctxDe());
  assert.equal(abas.length, 2);
  assert.deepEqual(abas.map(a => a.nome), ['Grande', 'Grande (2)']);
  const bytes = await gravar(escritorXls, docPlanilha([{ nome: 'Grande', linhas }]));
  const lido = abasDe(await lerPlanilha(bytes, 'xls', ctxDe()));
  assert.equal(lido.length, 2);
  assert.equal(lido[1].linhas.length, 10);
});

test('aba larga: larguras do modelo viram caracteres e a mesclagem chega ao arquivo', async () => {
  const aba: Aba = { nome: 'Larga', linhas: [[txt('a'), txt('b')], [txt('c'), txt('d')]], larguras: [120, 60], mesclas: [{ l: 0, c: 0, linhas: 2, colunas: 1 }] };
  const f = abasDoArquivo([aba], 'xlsx', ctxDe())[0].folha as Record<string, unknown> & { '!cols'?: { wch: number }[]; '!merges'?: unknown[] };
  assert.deepEqual(f['!cols']?.map(c => c.wch), [23, 11]);
  assert.equal(f['!merges']?.length, 1);
});

// ───────── recusas antes do SheetJS (hostis) ─────────
test('ZIP-bomba em XLSX (razão 1000:1 declarada) é recusada ANTES do SheetJS', async () => {
  const bomba = zipSync({ 'xl/workbook.xml': new Uint8Array(20 * 1024 * 1024) }, { level: 9 });
  const sp = espiao();
  await assert.rejects(lerPlanilha(bomba, 'xlsx', ctxDe(), sp), (e: unknown) => e instanceof ConvertError && e.codigo === 'EXPANDE_DEMAIS');
  assert.equal(sp.chamadas, 0, 'o SheetJS não foi chamado');
});

test('ZIP que declara pouco e expande mais (tamanho mentiroso) é pego pela pré-varredura, antes do SheetJS', async () => {
  const zip = zipSync({ 'xl/sharedStrings.xml': new TextEncoder().encode('a'.repeat(5000)) }, { level: 9 });
  const mentiroso = zip.slice();
  const dv = new DataView(mentiroso.buffer);
  // registro de tamanho declarado (local e central) reduzido para 100 bytes
  for (let i = 0; i + 4 <= mentiroso.length; i++) {
    if (dv.getUint32(i, true) === 0x04034b50) dv.setUint32(i + 22, 100, true);
    if (dv.getUint32(i, true) === 0x02014b50) dv.setUint32(i + 24, 100, true);
  }
  const sp = espiao();
  await assert.rejects(lerPlanilha(mentiroso, 'xlsx', ctxDe(), sp), (e: unknown) => e instanceof ConvertError && (e.codigo === 'EXPANDE_DEMAIS' || e.codigo === 'INVALIDO'));
  assert.equal(sp.chamadas, 0);
});

test('XLSX com DOCTYPE/ENTITY numa parte XML é recusado antes do SheetJS', async () => {
  const xml = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e "boom">]><workbook/>';
  const zip = zipSync({ 'xl/workbook.xml': new TextEncoder().encode(xml) });
  const sp = espiao();
  await assert.rejects(lerPlanilha(zip, 'xlsx', ctxDe(), sp), (e: unknown) => e instanceof ConvertError && e.codigo === 'INVALIDO');
  assert.equal(sp.chamadas, 0);
});

test('HTML disfarçado de .xlsx ou CSV disfarçado de .xls: recusado pela assinatura, SheetJS não é chamado', async () => {
  const sp = espiao();
  const html = new TextEncoder().encode('<table><tr><td>1</td></tr></table>');
  await assert.rejects(lerPlanilha(html, 'xlsx', ctxDe(), sp), (e: unknown) => e instanceof ConvertError && e.codigo === 'INVALIDO');
  const csv = new TextEncoder().encode('ID;NOME\n1;a\n');
  await assert.rejects(lerPlanilha(csv, 'xls', ctxDe(), sp), (e: unknown) => e instanceof ConvertError && e.codigo === 'INVALIDO');
  assert.equal(sp.chamadas, 0);
});

test('XLSX cifrado (contêiner CFB no lugar do ZIP) → PROTEGIDO, sem ler nada', async () => {
  const cfb = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0, 0, 0, 0, 0]);
  const sp = espiao();
  await assert.rejects(lerPlanilha(cfb, 'xlsx', ctxDe(), sp), (e: unknown) => e instanceof ConvertError && e.codigo === 'PROTEGIDO');
  assert.equal(sp.chamadas, 0);
});

test('o SheetJS é chamado uma vez numa planilha válida (a injeção funciona)', async () => {
  const bytes = await gravar(escritorXlsx, planilhaCompleta());
  const sp = espiao();
  await lerPlanilha(bytes, 'xlsx', ctxDe(), sp);
  assert.equal(sp.chamadas, 1);
});

test('poluição de protótipo: aba `__proto__` e cabeçalho `constructor` não mudam o Object.prototype', async () => {
  // o escritor troca o nome `__proto__` por `_proto_` (o SheetJS não guarda essa aba como propriedade própria)
  const doc = docPlanilha([{ nome: '__proto__', linhas: [[txt('constructor'), txt('__proto__')], [num(1), num(2)]] }]);
  const bytes = await gravar(escritorXlsx, doc);
  const lido = abasDe(await lerPlanilha(bytes, 'xlsx', ctxDe()));
  assert.equal(lido[0].nome, '_proto_');
  assert.deepEqual(lido[0].linhas[0], [txt('constructor'), txt('__proto__')]);
  // arquivo de fora com essa aba: ACEITO (sem falsa recusa), renomeado para `_proto_`; nada é tocado no protótipo
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['x']]), '__proto__');
  const deFora = abasDe(await lerPlanilha(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer), 'xlsx', ctxDe()));
  assert.equal(deFora[0].nome, '_proto_');
  assert.deepEqual(deFora[0].linhas[0], [txt('x')]);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted'), false);
  const csv = abasDe(await leitorCsv.ler(new TextEncoder().encode('__proto__;constructor\n1;2\n'), {}, ctxDe()));
  assert.equal(csv[0].linhas[0][0]?.t === 'texto' && csv[0].linhas[0][0].v, '__proto__');
  assert.equal(({} as Record<string, unknown>).constructor === Object, true);
});

test('leitor reconhece pela assinatura e pela extensão (ODS pelo mimetype, CSV pela extensão)', () => {
  const ods = new Uint8Array(120); ods.set([0x50, 0x4b, 0x03, 0x04], 0);
  ods.set(new TextEncoder().encode('mimetypeapplication/vnd.oasis.opendocument.spreadsheet'), 30);
  assert.equal(reconhecer(ods, 'x.ods'), 'ods');
  assert.equal(reconhecer(new TextEncoder().encode('a;b\n'), 'dados.csv'), 'csv');
  assert.equal(leitorXlsx.reconhece(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), 'a.xlsx'), true);
});

// ───────── PDF → planilha ─────────
/** Página com uma tabela de 3 colunas e 3 linhas (com bordas) e um título solto acima. */
function paginaComTabela(): PaginaCrua {
  const itens: ItemTexto[] = [];
  const txtItem = (t: string, x: number, y: number): ItemTexto => ({ texto: t, x, y, largura: 60, altura: 12, tamanho: 11, fonte: 'Carlito', negrito: false, italico: false, rotacao: 0 });
  itens.push(txtItem('Relatório mensal', 50, 40));
  const xs = [50, 150, 250, 350, 450], ys = [100, 130, 160, 190];
  const celulas = [['Produto', 'Valor', 'Data', 'Código'], ['Caneta', '1.234,56', '31/12/2024', '007'], ['Cola', '50,00', '01/02/2023', '0123']];
  celulas.forEach((linha, r) => linha.forEach((t, c) => itens.push(txtItem(t, xs[c] + 5, ys[r] + 8))));
  const tracos: Traco[] = [];
  for (const y of ys) tracos.push({ x1: xs[0], y1: y, x2: xs[4], y2: y });
  for (const x of xs) tracos.push({ x1: x, y1: ys[0], x2: x, y2: ys[3] });
  return { indice: 0, largura: 595, altura: 842, itens, tracos, imagens: [], links: [] };
}

test('PDF → planilha: tabela com bordas vira aba; número pt-BR, data, código como texto', async () => {
  const conteudo = await analisarPlanilha([paginaComTabela()], ctxDe());
  assert.equal(conteudo.forma, 'planilha');
  const abas = conteudo.forma === 'planilha' ? conteudo.abas : [];
  const tabela = abas.find(a => a.nome === 'Pág. 1 – Tabela 1');
  assert.ok(tabela, 'aba da tabela: ' + abas.map(a => a.nome).join(' | '));
  assert.deepEqual(tabela!.linhas[0], [txt('Produto'), txt('Valor'), txt('Data'), txt('Código')], 'cabeçalho fica texto');
  assert.deepEqual(tabela!.linhas[1][0], txt('Caneta'));
  assert.deepEqual(tabela!.linhas[1][1], num(1234.56, '#,##0.00'), '1.234,56 vira número');
  assert.equal(tabela!.linhas[1][2]?.t, 'data', '31/12/2024 vira data');
  assert.deepEqual(tabela!.linhas[2][1], num(50, '0.00'), '50,00 vira número');
  assert.equal(tabela!.linhas[2][2]?.t, 'data');
  assert.deepEqual(tabela!.linhas[1][3], txt('007'), 'zero à esquerda fica texto');
  assert.deepEqual(tabela!.linhas[2][3], txt('0123'));
  assert.ok(abas.some(a => a.nome === 'Pág. 1 – Texto'), 'título solto vira aba de texto');
});

test('PDF → planilha: textoForaDasTabelas:false deixa de fora o texto solto', async () => {
  const conteudo = await analisarPlanilha([paginaComTabela()], ctxDe(), { textoForaDasTabelas: false });
  const abas = conteudo.forma === 'planilha' ? conteudo.abas : [];
  assert.ok(!abas.some(a => a.nome.endsWith('– Texto')));
});

test('C15-02: PDF só com retângulo (sem texto) não gera tabela vazia; sem tabela, recusa com frase clara', async () => {
  // Antes: a caixa sem texto virava "Pág. 1 – Tabela 1" com uma célula vazia, e o CSV saía só com "\r\n".
  const caixa: PaginaCrua = { indice: 0, largura: 595, altura: 842, itens: [], imagens: [], links: [], tracos: [
    { x1: 50, y1: 100, x2: 300, y2: 100 }, { x1: 300, y1: 100, x2: 300, y2: 200 },
    { x1: 300, y1: 200, x2: 50, y2: 200 }, { x1: 50, y1: 200, x2: 50, y2: 100 },
  ] };
  await assert.rejects(
    () => analisarPlanilha([caixa], ctxDe(), { textoForaDasTabelas: false }),
    (e: unknown) => e instanceof ConvertError && e.codigo === 'NAO_SUPORTADO' && /Não encontrei tabela/.test(e.message),
  );
  await assert.rejects(() => analisarPlanilha([caixa], ctxDe()), (e: unknown) => e instanceof ConvertError && e.codigo === 'NAO_SUPORTADO');
});

test('C15-02: a tabela com texto continua e nenhuma aba sai vazia', async () => {
  const conteudo = await analisarPlanilha([paginaComTabela()], ctxDe());
  const abas = conteudo.forma === 'planilha' ? conteudo.abas : [];
  assert.ok(abas.length > 0 && abas.every(a => a.linhas.length > 0), 'nenhuma aba vazia: ' + abas.map(a => a.nome).join(' | '));
});

test('PDF → planilha: o analisador registrado despacha a forma planilha', async () => {
  const conteudo = await analisador.analisar([paginaComTabela()], 'planilha', {}, ctxDe(), new Map());
  assert.equal(conteudo.forma, 'planilha');
});

test('abaDeTexto: um parágrafo de largura total é uma coluna; partes lado a lado viram colunas', () => {
  const parte = (texto: string, x0: number, x1: number) => ({ texto, x0, x1, top: 0, bottom: 10, tipo: 'linha' as const, base: 0, tamanho: 10, texto2: 0 } as never);
  const linhaUma = { tipo: 'linha', x0: 10, x1: 300, top: 0, bottom: 10, base: 0, tamanho: 10, texto: 'um parágrafo', negrito: false, runs: [], partes: [parte('um parágrafo', 10, 300)] } as never;
  const linhaDuas = { tipo: 'linha', x0: 10, x1: 300, top: 12, bottom: 22, base: 0, tamanho: 10, texto: 'a b', negrito: false, runs: [], partes: [parte('a', 10, 100), parte('b', 200, 300)] } as never;
  const aba = abaDeTexto([linhaUma, linhaDuas], 'T');
  assert.equal(aba.linhas.length, 2);
  assert.equal(aba.linhas[0].length, 1, 'parágrafo: uma coluna');
  const duas = abaDeTexto([
    { ...(linhaDuas as object), top: 0, partes: [parte('a', 10, 100), parte('b', 200, 300)] } as never,
    { ...(linhaDuas as object), top: 12, partes: [parte('c', 10, 100), parte('d', 200, 300)] } as never,
  ], 'T');
  assert.equal(duas.linhas[0].length, 2, 'duas partes em cada linha: duas colunas');
  assert.deepEqual(duas.linhas[1], [txt('c'), txt('d')]);
});

// ───────── planilha → PDF ─────────
test('planilha → PDF: aba larga é dividida em partes com título "parte k de n"', () => {
  const colunas = 30;
  const linha = Array.from({ length: colunas }, (_, c) => txt(`c${c}`));
  const fluxo = planilhaParaFluxoPdf(docPlanilha([{ nome: 'Larga', linhas: [linha, linha] }]));
  assert.equal(fluxo.conteudo.forma, 'fluxo');
  const titulos = fluxo.conteudo.forma === 'fluxo' ? fluxo.conteudo.blocos.filter((b: Bloco) => b.tipo === 'titulo').map((b: Bloco) => (b.tipo === 'titulo' ? b.trechos[0].texto : '')) : [];
  assert.equal(titulos.length, 5, '30 colunas: 6 por parte na largura útil de A4 (453 pt, 72 pt cada): 5 partes');
  assert.equal(titulos[0], 'Larga, parte 1 de 5');
  assert.equal(titulos[4], 'Larga, parte 5 de 5');
});

test('planilha → PDF: a aba cabe inteira quando as colunas cabem (sem divisão)', () => {
  const fluxo = planilhaParaFluxoPdf(docPlanilha([{ nome: 'Curta', linhas: [[txt('a'), txt('b')]] }]));
  const tabelas = fluxo.conteudo.forma === 'fluxo' ? fluxo.conteudo.blocos.filter((b: Bloco) => b.tipo === 'tabela') : [];
  assert.equal(tabelas.length, 1);
});

test('planilha → PDF: 51 abas → GRANDE_DEMAIS; 1 milhão de células + 1 → GRANDE_DEMAIS', () => {
  const muitas = Array.from({ length: LIMITES.planilha.abas + 1 }, (_, i) => ({ nome: `A${i}`, linhas: [[txt('x')]] }));
  assert.throws(() => planilhaParaFluxoPdf(docPlanilha(muitas)), (e: unknown) => e instanceof ConvertError && e.codigo === 'GRANDE_DEMAIS');
  const linhas: Valor[][] = [];
  for (let i = 0; i < LIMITES.planilha.celulas + 1; i++) linhas.push([null]);
  assert.throws(() => planilhaParaFluxoPdf(docPlanilha([{ nome: 'Imensa', linhas }])), (e: unknown) => e instanceof ConvertError && e.codigo === 'GRANDE_DEMAIS');
});

test('planilha → PDF: estimativa de mais de 2 000 páginas → GRANDE_DEMAIS (escolha menos abas)', () => {
  const linhas: Valor[][] = [];
  for (let i = 0; i < 70_000; i++) linhas.push([txt('x'), txt('y')]);
  assert.throws(() => planilhaParaFluxoPdf(docPlanilha([{ nome: 'Longa', linhas }])), (e: unknown) => e instanceof ConvertError && e.codigo === 'GRANDE_DEMAIS');
});

test('dividirAbas: mesclagem que começa antes da parte some; a que fica dentro é recortada', () => {
  // a primeira começa antes da segunda parte (some dela); a outra fica inteira dentro dela
  const aba: Aba = { nome: 'M', linhas: [[txt('a'), txt('b'), txt('c'), txt('d')]], mesclas: [{ l: 0, c: 1, linhas: 1, colunas: 3 }, { l: 0, c: 2, linhas: 1, colunas: 2 }] };
  const partes = dividirAbas([aba], 2);
  assert.equal(partes.length, 2);
  assert.equal(partes[0].mesclas, undefined, 'a mescla que cruza a fronteira não entra na primeira parte');
  assert.deepEqual(partes[1].mesclas, [{ l: 0, c: 0, linhas: 1, colunas: 2 }]);
});

test('planilha → PDF pelo escritor de PDF: a grade vira um PDF que o pdf.js relê, com o texto dos números', async () => {
  const doc = docPlanilha([{ nome: 'Resumo', linhas: [[txt('Item'), txt('Valor')], [txt('Caneta'), num(1234.56, '#,##0.00')]] }]);
  const fluxo = planilhaParaFluxoPdf(doc);
  const bytes = await gravar(escritorPdf as unknown as Escritor, fluxo);
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const pagina = await pdf.getPage(1);
  const texto = (await pagina.getTextContent()).items.map((i: { str?: string }) => i.str ?? '').join(' ');
  assert.ok(texto.includes('Resumo') && texto.includes('Caneta') && texto.includes('1.234,56'), 'texto da grade no PDF (com milhar, como exibido na planilha): ' + texto.slice(0, 120));
});

test('C15-01: ODS com mimetype como PRIMEIRA entrada, sem compressão, e o conteúdo reabre igual', async () => {
  const doc = docPlanilha([{ nome: 'Resumo', linhas: [[txt('Item'), num(3)], [txt('Caneta'), num(10)]] }]);
  const bytes = await gravar(escritorOds, doc);
  // cabeçalho local: nome em 30 (8 bytes), método em 8 (0 = armazenado)
  assert.equal(new TextDecoder().decode(bytes.subarray(30, 38)), 'mimetype');
  assert.equal(bytes[8] | (bytes[9] << 8), 0, 'mimetype sem compressão');
  const entradas = unzipSync(bytes);
  assert.equal(Object.keys(entradas)[0], 'mimetype');
  assert.equal(strFromU8(entradas.mimetype), 'application/vnd.oasis.opendocument.spreadsheet');
  assert.ok(entradas['content.xml'] && entradas['META-INF/manifest.xml'], 'entradas do ODF presentes');
  const lido = abasDe(await lerPlanilha(bytes, 'ods', ctxDe()));
  assert.equal(lido[0].nome, 'Resumo');
  assert.deepEqual(lido[0].linhas[1][0], txt('Caneta'));
});

test('C15-01/F-3: aba `__proto__` sai com o aviso NOME_AJUSTADO (uma vez por aba renomeada)', async () => {
  const ctx = ctxDe();
  await gravar(escritorXlsx, docPlanilha([{ nome: '__proto__', linhas: [[txt('x')]] }]), ctx);
  const avisos = (ctx as unknown as { avisosDoTrabalho(): { codigo: string; quantidade: number }[] }).avisosDoTrabalho();
  assert.deepEqual(avisos, [{ codigo: 'NOME_AJUSTADO', quantidade: 1 }]);
});

// ───────── fim ─────────
Promise.all(pendentes).then(() => {
  console.log(`\n${passed} ok, ${failed} falhas`);
  if (failed > 0) process.exitCode = 1;
});

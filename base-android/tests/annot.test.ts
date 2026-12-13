// node tests/annot.test.ts : grava todas as anotações via applyEditsImpl (pdf-lib) e confere com o pdf.js
// (subtype, conteúdo, autor, rect/quadPoints, contagem), inclusive em página com /Rotate 90 e com CropBox deslocado.
import { PDFDocument, StandardFonts, PDFName, PDFDict, PDFArray, PDFNumber } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import assert from 'node:assert/strict';
import { applyEditsImpl, ptError, loadForEdit } from '../src/core/edit/apply.ts';
import { hexToRgb01 } from '../src/core/edit/color.ts';
import { simplifyPath, wrapText, quadPointsFor, parseAnnotId } from '../src/core/edit/handlers/annot.ts';
import { isWinAnsi, winAnsiSafe } from '../src/core/pdf/winansi.ts';
import type { EditOp } from '../src/core/edit/ops.ts';

/* ---------- PDF de origem: p1 normal, p2 com /Rotate 90, p3 com CropBox deslocado ---------- */
const src = await PDFDocument.create();
const font = await src.embedFont(StandardFonts.Helvetica);
const p1 = src.addPage([595, 842]);
p1.drawText('Contrato de teste: texto para destacar.', { x: 50, y: 760, size: 14, font });
src.addPage([842, 595]).setRotation({ type: 'degrees', angle: 90 } as any);
const p3 = src.addPage([600, 800]);
p3.setCropBox(100, 150, 300, 450); // visível: x 100..400, y 150..600
const bytes = await src.save();

const yellow = hexToRgb01('#ffd400'), blue = hexToRgb01('#1f4fd1');
const ACC = 'Ação çÇãõ';
const ops: EditOp[] = [
  // página 1
  { id: 'hl-1', kind: 'highlight', pageIndex: 0, quads: [[50, 755, 300, 775]], color: yellow, author: 'Ana', contents: ACC },
  { id: 'hl-2', kind: 'highlight', pageIndex: 0, quads: [[50, 700, 200, 715], [50, 680, 120, 695]], color: hexToRgb01('#5fd068') },
  { id: 'ul-1', kind: 'underline', pageIndex: 0, quads: [[50, 640, 250, 655]], color: [1, 0, 0], author: 'Ana' },
  { id: 'st-1', kind: 'strike', pageIndex: 0, quads: [[50, 600, 250, 615], [50, 580, 150, 595]], color: [0, 0, 1] },
  { id: 'ink-1', kind: 'ink', pageIndex: 0, paths: [Array.from({ length: 40 }, (_, i) => [100 + i * 3, 400 + Math.sin(i / 4) * 20] as [number, number]), [[300, 300]]], color: blue, width: 3, opacity: 0.8 },
  { id: 'note-1', kind: 'note', pageIndex: 0, at: [500, 800], text: ACC + ' ≥ 3', color: yellow, author: 'Beto' },
  { id: 'ft-1', kind: 'freeText', pageIndex: 0, rect: [60, 200, 360, 260], text: `${ACC} ≥ texto livre com várias palavras para quebrar a linha`, size: 14, color: [0, 0, 0] },
  // página 2 (/Rotate 90)
  { id: 'hl-r', kind: 'highlight', pageIndex: 1, quads: [[10, 10, 50, 50]], color: [1, 0, 0] },
  { id: 'ul-r', kind: 'underline', pageIndex: 1, quads: [[100, 100, 115, 300]], color: [1, 0, 0] },
  { id: 'note-r', kind: 'note', pageIndex: 1, at: [400, 300], text: 'girada', color: yellow },
  { id: 'ft-r', kind: 'freeText', pageIndex: 1, rect: [200, 100, 260, 400], text: 'Texto em página girada', size: 12, color: [0, 0, 1] },
  { id: 'ink-r', kind: 'ink', pageIndex: 1, paths: [[[300, 100], [320, 140], [340, 100]]], color: blue, width: 2 },
  // página 3 (CropBox deslocado): nota pedida fora da área visível vai para dentro dela
  { id: 'hl-c', kind: 'highlight', pageIndex: 2, quads: [[120, 500, 300, 515]], color: yellow },
  { id: 'note-c', kind: 'note', pageIndex: 2, at: [395, 155], text: 'canto', color: yellow },
  { id: 'note-c2', kind: 'note', pageIndex: 2, at: [20, 20], text: 'fora', color: yellow },
  { id: 'ft-c', kind: 'freeText', pageIndex: 2, rect: [150, 300, 350, 340], text: 'Caixa no CropBox', size: 10, color: [0, 0, 0] },
];
const out = await applyEditsImpl(bytes, ops);

const load = async (b: Uint8Array) => pdfjs.getDocument({ data: b.slice(), isEvalSupported: false }).promise;
const doc = await load(out);
const A = [await (await doc.getPage(1)).getAnnotations(), await (await doc.getPage(2)).getAnnotations(), await (await doc.getPage(3)).getAnnotations()];
assert.deepEqual(A.map(a => a.length), [7, 5, 4], 'contagem por página');
const byNm = (pg: number, sub: string, i = 0) => A[pg].filter((a: any) => a.subtype === sub)[i];
const round = (r: ArrayLike<number>) => Array.from(r).map(Math.round);

// todos: /AP, /NM (pdf.js não expõe NM; conferimos no pdf-lib abaixo), autor, data
for (const a of A.flat()) {
  assert.equal(a.hasAppearance, true, `${a.subtype} sem /AP`);
  assert.ok(a.modificationDate, `${a.subtype} sem /M`);
  assert.ok(a.titleObj?.str, `${a.subtype} sem /T`);
  assert.match(a.id, /^\d+R$/);
}

// página 1
const hl = byNm(0, 'Highlight');
assert.deepEqual(round(hl.rect), [50, 755, 300, 775]);
assert.equal(hl.titleObj.str, 'Ana');
assert.equal(hl.contentsObj.str, ACC, 'acentos voltam iguais');
assert.equal(byNm(0, 'Highlight', 1).quadPoints.length, 16);
const ul = byNm(0, 'Underline');
assert.deepEqual(round(ul.quadPoints), [50, 655, 250, 655, 50, 640, 250, 640]);
assert.equal(byNm(0, 'StrikeOut').quadPoints.length, 16);
const ink = byNm(0, 'Ink');
assert.equal(ink.inkLists.length, 2);
assert.ok(ink.inkLists[0].length / 2 < 40, 'RDP reduziu os pontos');
assert.ok(ink.rect[0] <= 100 - 1.5 && ink.rect[2] >= 300 + 1.5, 'rect do ink cobre os traços e a espessura');
const note = byNm(0, 'Text');
assert.equal(note.contentsObj.str, ACC + ' ≥ 3', '/Contents guarda o texto original, até fora do WinAnsi');
assert.equal(note.titleObj.str, 'Beto');
assert.deepEqual(round(note.rect), [490, 790, 510, 810]);
const ft = byNm(0, 'FreeText');
assert.equal(ft.contentsObj.str, `${ACC} ≥ texto livre com várias palavras para quebrar a linha`);
assert.equal(round(ft.rect)[2], 360);
assert.equal(round(ft.rect)[3], 260, 'a caixa cresce para baixo, o topo fica');

// página 2 (/Rotate 90): quad na ordem visual e linha do sublinhado na base visual (x maior)
const ulr = byNm(1, 'Underline');
assert.deepEqual(round(ulr.rect), [100, 100, 115, 300]);
assert.equal(byNm(1, 'Text').contentsObj.str, 'girada');
assert.deepEqual(round(byNm(1, 'FreeText').rect), [200, 100, 260, 400]);
assert.deepEqual(quadPointsFor([100, 100, 115, 300], 90), [100, 100, 100, 300, 115, 100, 115, 300]);

// página 3 (CropBox deslocado)
assert.deepEqual(round(byNm(2, 'Highlight').rect), [120, 500, 300, 515]);
assert.deepEqual(round(byNm(2, 'Text', 0).rect), [380, 150, 400, 170], 'nota fica dentro do CropBox');
assert.deepEqual(round(byNm(2, 'Text', 1).rect), [100, 150, 120, 170], 'nota fora da área visível volta para dentro');
assert.deepEqual(round(byNm(2, 'FreeText').rect), [150, 300, 350, 340]);

// conferência de baixo nível com o pdf-lib: /NM, /F 4, Matrix girada na página com /Rotate
const lib = await loadForEdit(out);
const dictOf = (id: string) => lib.context.lookup(parseAnnotId(id)!) as PDFDict;
const hlDict = dictOf(hl.id);
assert.equal(hlDict.get(PDFName.of('NM'))?.toString(), '(hl-1)');
assert.equal((hlDict.get(PDFName.of('F')) as PDFNumber).asNumber(), 4);
const apOf = (d: PDFDict) => (lib.context.lookup((d.lookup(PDFName.of('AP')) as PDFDict).get(PDFName.of('N'))!) as any).dict as PDFDict;
const mat = (apOf(dictOf(byNm(1, 'Text').id)).lookup(PDFName.of('Matrix')) as PDFArray).asArray().map(v => (v as PDFNumber).asNumber());
assert.deepEqual(mat, [0, 1, -1, 0, 0, 0], 'nota em pé na página girada');
assert.equal((dictOf(byNm(1, 'FreeText').id).get(PDFName.of('Rotate')) as PDFNumber).asNumber(), 90);
assert.match(dictOf(ft.id).lookup(PDFName.of('DA'))!.toString(), /\/Helv 14 Tf 0 0 0 rg/);

// o que não cabe em WinAnsi vira equivalente ou "?" só na aparência; o /Contents fica intacto
assert.equal(winAnsiSafe('Ação çÇãõ ≥ 5 ✓ 漢'), 'Ação çÇãõ >= 5 v ?');
assert.equal(winAnsiSafe('a\u0303 – “ok” €\u0007'), 'ã – “ok” €');
assert.equal(isWinAnsi('Ação çÇãõ\n€'), true); assert.equal(isWinAnsi('≥'), false);
// texto livre com "≥" usa fonte embutida (subset) no /AP; o que cabe em WinAnsi usa a Helvetica padrão
const fontsOf = (id: string) => Object.keys(Object.fromEntries(((apOf(dictOf(id)).lookup(PDFName.of('Resources')) as PDFDict).lookup(PDFName.of('Font')) as PDFDict).entries().map(([k, v]) => [k.decodeText(), v])));
assert.deepEqual(fontsOf(ft.id), ['F0']);
assert.deepEqual(fontsOf(byNm(1, 'FreeText').id), ['Helv']);
const f0 = lib.context.lookup((((apOf(dictOf(ft.id)).lookup(PDFName.of('Resources')) as PDFDict).lookup(PDFName.of('Font')) as PDFDict).get(PDFName.of('F0')))) as PDFDict;
assert.match(String(f0.get(PDFName.of('BaseFont'))), /Literata/, 'fonte embutida com o glifo ≥ (reserva de símbolos: Literata)');

// ---------- deleteAnnot e setAnnotContents ----------
const del = await applyEditsImpl(out, [
  { id: 'd1', kind: 'deleteAnnot', pageIndex: 0, annotId: ul.id },
  { id: 'd2', kind: 'deleteAnnot', pageIndex: 0, annotId: '99999R' },          // inexistente: ignora
  { id: 'e1', kind: 'setAnnotContents', pageIndex: 0, annotId: note.id, text: 'Revisado: ' + ACC },
  { id: 'e2', kind: 'setAnnotContents', pageIndex: 0, annotId: ft.id, text: 'Novo texto' },
]);
const doc2 = await load(del);
const B = await (await doc2.getPage(1)).getAnnotations();
assert.equal(B.length, 6, 'deleteAnnot reduz a contagem');
assert.ok(!B.some((a: any) => a.subtype === 'Underline'));
assert.equal(B.find((a: any) => a.subtype === 'Text').contentsObj.str, 'Revisado: ' + ACC);
assert.equal(B.find((a: any) => a.subtype === 'FreeText').contentsObj.str, 'Novo texto');
assert.equal(B.find((a: any) => a.subtype === 'FreeText').hasAppearance, true);

// deleteAnnot recusa widget de formulário
const fsrc = await PDFDocument.create();
const fp = fsrc.addPage([300, 300]);
fsrc.getForm().createTextField('nome').addToPage(fp, { x: 10, y: 10, width: 100, height: 20 });
const fbytes = await fsrc.save();
const widgetId = (await (await (await load(fbytes)).getPage(1)).getAnnotations())[0].id;
await assert.rejects(applyEditsImpl(fbytes, [{ id: 'w', kind: 'deleteAnnot', pageIndex: 0, annotId: widgetId }]), /formulário/);

// ---------- utilidades ----------
const line = Array.from({ length: 50 }, (_, i) => [i, i * 2] as [number, number]);
assert.equal(simplifyPath(line, 0.5).length, 2, 'RDP: reta vira 2 pontos');
const lines = wrapText('um dois três quatro cinco', font, 10, 40);
assert.ok(lines.length > 1 && lines.every(l => font.widthOfTextAtSize(l, 10) <= 40));
assert.deepEqual(wrapText('a\n\nb', font, 10, 100), ['a', '', 'b']);

// despacho: seleção vazia e página inexistente dão erro em português
await assert.rejects(applyEditsImpl(bytes, [{ id: 'u', kind: 'underline', pageIndex: 0, quads: [], color: [0, 0, 0] }]), /vazia/);
await assert.rejects(applyEditsImpl(bytes, [{ id: 'x', kind: 'highlight', pageIndex: 9, quads: [[0, 0, 1, 1]], color: [0, 0, 0] }]), /não existe/);
assert.match(ptError(new Error('Input document to `PDFDocument.load` is encrypted')), /protegido/);
// caixa de texto vazia não vira anotação
const empty = await applyEditsImpl(bytes, [{ id: 'f0', kind: 'freeText', pageIndex: 0, rect: [0, 0, 50, 50], text: '   ', size: 12, color: [0, 0, 0] }]);
assert.equal((await (await (await load(empty)).getPage(1)).getAnnotations()).length, 0);

console.log(`OK: ${ops.length} anotações (7 tipos) gravadas e relidas pelo pdf.js, com /Rotate 90 e CropBox deslocado; apagar/editar ok; ${bytes.length} → ${out.length} bytes`);

// node tests/coords.test.ts : conversões tela↔PDF com viewports reais do pdf.js (página normal e /Rotate 90)
import { PDFDocument } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import assert from 'node:assert/strict';
import { clientToPdfPoint, clientRectToPdfRect, pdfRectToLocalBox, pdfToLocalPoint, selectionRectsToQuads } from '../src/core/pdf/coords.ts';

const src = await PDFDocument.create();
src.addPage([600, 800]);
src.addPage([600, 800]).setRotation({ type: 'degrees', angle: 90 } as any);
const doc = await pdfjs.getDocument({ data: await src.save() }).promise;
const vp1 = (await doc.getPage(1)).getViewport({ scale: 0.5 });   // 300 x 400 px
const vp2 = (await doc.getPage(2)).getViewport({ scale: 0.5 });   // girada: 400 x 300 px
assert.equal(vp1.width, 300); assert.equal(vp2.width, 400);

const close = (a: number[], b: number[], eps = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${a} ≠ ${b}`));

// página 1 na tela em (10, 100); canto superior esquerdo = (0, 800) no PDF
const box1 = { left: 10, top: 100, right: 310, bottom: 500 };
close(clientToPdfPoint(10, 100, box1, vp1), [0, 800]);
close(clientToPdfPoint(310, 500, box1, vp1), [600, 0]);
close(clientRectToPdfRect({ left: 60, top: 120, right: 160, bottom: 130 }, box1, vp1), [100, 740, 300, 760]);

// ida e volta
const r: [number, number, number, number] = [50, 700, 250, 720];
for (const vp of [vp1, vp2]) {
  const b = pdfRectToLocalBox(r, vp);
  const back = clientRectToPdfRect({ left: b.left, top: b.top, right: b.left + b.width, bottom: b.top + b.height }, { left: 0, top: 0, right: vp.width, bottom: vp.height }, vp);
  close(back, r);
  const [lx, ly] = pdfToLocalPoint([123, 456], vp);
  close(clientToPdfPoint(lx + 7, ly + 9, { left: 7, top: 9, right: 0, bottom: 0 }, vp), [123, 456]);
}
// girada 90°: um retângulo largo no PDF fica alto na tela
const g = pdfRectToLocalBox(r, vp2);
assert.ok(g.height > g.width, 'na página girada a caixa deve ficar em pé');

// seleção: dois spans na mesma linha viram um quad; um na página 2; um fora de tudo é ignorado
const box2 = { left: 10, top: 520, right: 410, bottom: 820 };
const q = selectionRectsToQuads([
  { left: 60, top: 120, right: 100, bottom: 130 },
  { left: 101, top: 120, right: 160, bottom: 130 },
  { left: 60, top: 140, right: 90, bottom: 150 },
  { left: 100, top: 600, right: 110, bottom: 640 },
  { left: 900, top: 900, right: 950, bottom: 950 },
  { left: 60, top: 160, right: 60.5, bottom: 170 },
], [{ index: 0, box: box1, viewport: vp1 }, { index: 1, box: box2, viewport: vp2 }]);
assert.equal(q.get(0)!.length, 2);
close(q.get(0)![0], [100, 740, 300, 760]);
assert.equal(q.get(1)!.length, 1);
console.log('OK: coords (ponto, retângulo, ida e volta, página girada, seleção → quads)');

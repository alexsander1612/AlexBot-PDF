// node tests/search.test.ts : busca sem acento no texto extraído pelo pdf.js (contador, retângulos, PDF sem texto)
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import assert from 'node:assert/strict';
import { normalizeQuery, buildPageText, findInPage, searchDocument } from '../src/core/pdf/search.ts';

// normalização
assert.equal(normalizeQuery('  AÇÃO   Judicial '), 'acao judicial');
assert.equal(normalizeQuery('ﬁnal'), 'final');
const pt = buildPageText([{ str: 'Prestação de ', transform: [10, 0, 0, 10, 0, 0], width: 60, height: 10 }, { str: 'SERVIÇOS', transform: [10, 0, 0, 10, 60, 0], width: 50, height: 10, hasEOL: true }]);
assert.deepEqual(findInPage(pt, 'servicos'), [[13, 21]]);
assert.deepEqual(findInPage(pt, 'de servicos'), [[10, 21]]);       // atravessa dois itens

// PDF real: 3 páginas com texto e uma sem nada
const src = await PDFDocument.create();
const font = await src.embedFont(StandardFonts.Helvetica);
const p1 = src.addPage([595, 842]);
p1.drawText('Contrato de prestação de serviços', { x: 50, y: 760, size: 14, font });
p1.drawText('A AÇÃO foi proposta.', { x: 50, y: 700, size: 12, font });
const p2 = src.addPage([595, 842]);
p2.drawText('Nenhuma acao aqui? Sim: ação, Ação e acão.', { x: 72, y: 500, size: 12, font });
src.addPage([595, 842]);
const p4 = src.addPage([842, 595]);
p4.setRotation({ type: 'degrees', angle: 90 } as any);
p4.drawText('Fim da ação', { x: 100, y: 100, size: 20, font });
const doc = await pdfjs.getDocument({ data: await src.save() }).promise;

const r = await searchDocument(doc, 'Acao');
assert.equal(r.noText, false);
assert.equal(r.total, 4);
assert.deepEqual(r.hits.map(h => h.pageIndex), [0, 0, 1, 1, 1, 1, 3]);   // contador: 7 ("prestação" também contém "acao")
// retângulo da 2ª ocorrência (a 1ª é "prestação") fica sobre a linha y=700, depois de "A "
const [x0, y0, x1, y1] = r.hits[1].rects[0];
assert.ok(x0 > 50 && x0 < 75 && x1 > x0 + 20 && x1 < 120, `x ${x0}..${x1}`);
assert.ok(y0 < 700 && y1 > 700 && y1 < 715, `y ${y0}..${y1}`);
// texto original da ocorrência
const t2 = (await (await doc.getPage(2)).getTextContent()).items;
const page2 = buildPageText(t2);
assert.deepEqual(r.hits.filter(h => h.pageIndex === 1).map(h => page2.str.slice(h.start, h.end)), ['acao', 'ação', 'Ação', 'acão']);

// frase com espaço e acento no termo
assert.equal((await searchDocument(doc, 'prestacao de  SERVIÇOS')).hits.length, 1);
// sem resultado
assert.equal((await searchDocument(doc, 'inexistente')).hits.length, 0);
// progresso e cancelamento
let calls = 0;
await searchDocument(doc, 'ação', { onProgress: () => calls++ });
assert.equal(calls, 4);
const ac = new AbortController(); ac.abort();
await assert.rejects(searchDocument(doc, 'ação', { signal: ac.signal }), /cancelada/);

// PDF "escaneado" (sem texto): noText
const scan = await PDFDocument.create(); scan.addPage(); scan.addPage();
const sdoc = await pdfjs.getDocument({ data: await scan.save() }).promise;
const s = await searchDocument(sdoc, 'qualquer');
assert.equal(s.noText, true); assert.equal(s.hits.length, 0);

console.log('OK: busca sem acento (7 ocorrências em 4 páginas, página girada, frase entre itens, retângulos, cancelamento, PDF sem texto)');

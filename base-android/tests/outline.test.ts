// node tests/outline.test.ts : sumário com destinos resolvidos e links seguros, relidos pelo pdf.js
import { PDFDocument, PDFName, PDFString, PDFArray, PDFNull, PDFNumber, PDFDict, PDFRef } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import assert from 'node:assert/strict';
import { loadOutline, resolveDest } from '../src/core/pdf/outline.ts';
import { classifyUrl, extractLinks, namedTarget } from '../src/core/pdf/links.ts';

/* ---------- PDF de teste: 4 páginas, sumário com 2 níveis, /Dests nomeado, links variados ---------- */
const src = await PDFDocument.create();
const pages = [0, 1, 2, 3].map(() => src.addPage([600, 800]));
const ctx = src.context;
const xyz = (p: number, top: number) => ctx.obj([pages[p].ref, PDFName.of('XYZ'), PDFNull, PDFNumber.of(top), PDFNull]);
// destino nomeado no catálogo (/Dests)
src.catalog.set(PDFName.of('Dests'), ctx.obj({ cap3: xyz(2, 500) }));

const outlinesRef = ctx.nextRef(), aRef = ctx.nextRef(), a1Ref = ctx.nextRef(), bRef = ctx.nextRef(), cRef = ctx.nextRef();
const item = (title: string, parent: PDFRef, extra: Record<string, unknown>) => {
  const d = ctx.obj({ Title: PDFString.of(title), Parent: parent }) as PDFDict;
  for (const [k, v] of Object.entries(extra)) d.set(PDFName.of(k), v as any);
  return d;
};
ctx.assign(aRef, item('Capítulo 1', outlinesRef, { Dest: xyz(1, 700), Next: bRef, First: a1Ref, Last: a1Ref, Count: PDFNumber.of(1) }));
ctx.assign(a1Ref, item('Seção 1.1', aRef, { Dest: PDFString.of('cap3') }));
ctx.assign(bRef, item('Site', outlinesRef, { Prev: aRef, Next: cRef, A: ctx.obj({ S: 'URI', URI: PDFString.of('https://exemplo.com.br/x') }) }));
ctx.assign(cRef, item('Quebrado', outlinesRef, { Prev: bRef, Dest: PDFString.of('naoexiste') }));
ctx.assign(outlinesRef, ctx.obj({ Type: 'Outlines', First: aRef, Last: cRef, Count: PDFNumber.of(3) }));
src.catalog.set(PDFName.of('Outlines'), outlinesRef);

const link = (rect: number[], extra: Record<string, unknown>) => {
  const d = ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0] }) as PDFDict;
  for (const [k, v] of Object.entries(extra)) d.set(PDFName.of(k), v as any);
  return ctx.register(d);
};
const annots = [
  link([10, 10, 100, 30], { Dest: xyz(3, 400) }),
  link([10, 40, 100, 60], { A: ctx.obj({ S: 'URI', URI: PDFString.of('https://exemplo.com.br/pagina?a=1') }) }),
  link([10, 70, 100, 90], { A: ctx.obj({ S: 'URI', URI: PDFString.of('javascript:alert(1)') }) }),
  link([10, 100, 100, 120], { A: ctx.obj({ S: 'Named', N: 'NextPage' }) }),
  link([10, 130, 100, 150], { A: ctx.obj({ S: 'JavaScript', JS: PDFString.of('app.alert(1)') }) }),
  link([10, 160, 100, 180], { A: ctx.obj({ S: 'URI', URI: PDFString.of('file:///etc/passwd') }) }),
];
pages[0].node.set(PDFName.of('Annots'), ctx.obj(annots) as PDFArray);
const doc = await pdfjs.getDocument({ data: await src.save(), isEvalSupported: false, enableXfa: false }).promise;

/* ---------- sumário ---------- */
const ol = await loadOutline(doc);
assert.equal(ol.length, 3);
assert.equal(ol[0].title, 'Capítulo 1');
assert.deepEqual(ol[0].target, { pageIndex: 1, at: [0, 700] });
assert.equal(ol[0].children[0].title, 'Seção 1.1');
assert.deepEqual(ol[0].children[0].target, { pageIndex: 2, at: [0, 500] });    // nome → /Dests
assert.equal(ol[1].target, null); assert.equal(ol[1].url, 'https://exemplo.com.br/x');
assert.equal(ol[2].target, null);                                                 // destino inexistente
assert.deepEqual(await resolveDest(doc, [3, { name: 'Fit' }]), { pageIndex: 3 }); // página como número
assert.equal(await resolveDest(doc, [99, { name: 'Fit' }]), null);
assert.equal(await resolveDest(doc, 'x'), null);
// PDF sem sumário
const plain = await PDFDocument.create(); plain.addPage();
assert.deepEqual(await loadOutline(await pdfjs.getDocument({ data: await plain.save() }).promise), []);

/* ---------- links ---------- */
const links = extractLinks(await (await doc.getPage(1)).getAnnotations());
const kinds = links.map(l => l.action.kind);
assert.deepEqual(kinds, ['dest', 'url', 'url', 'named', 'url']);   // o de JavaScript some
assert.deepEqual(await resolveDest(doc, (links[0].action as { dest: unknown }).dest), { pageIndex: 3, at: [0, 400] });
assert.deepEqual(links[0].rect, [10, 10, 100, 30]);
const urls = links.filter(l => l.action.kind === 'url').map(l => classifyUrl((l.action as { url: string }).url));
assert.equal(urls[0].ok, true);
assert.equal(urls[1].ok, false);   // javascript:
assert.equal(urls[2].ok, false);   // file:
assert.equal(namedTarget('NextPage', 0, 4), 1);
assert.equal(namedTarget('PrevPage', 0, 4), 0);
assert.equal(namedTarget('LastPage', 0, 4), 3);

/* ---------- classifyUrl ---------- */
for (const bad of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'java\nscript:alert(1)', 'file:///sdcard/a.pdf', 'intent://x#Intent;end',
  'content://com.app/x', 'data:text/html,<b>x</b>', 'tel:123', 'ftp://x.com/a', 'https://user:senha@banco.com', '', 'nada']) {
  assert.equal(classifyUrl(bad).ok, false, bad);
}
const ok1 = classifyUrl('https://exemplo.com/a b');
assert.ok(ok1.ok && ok1.href === 'https://exemplo.com/a%20b' && ok1.host === 'exemplo.com');
const idn = classifyUrl('https://bаnco.com/');           // "а" cirílico: aparece em punycode
assert.ok(idn.ok && idn.host.startsWith('xn--'), JSON.stringify(idn));
const mail = classifyUrl('mailto:ana@exemplo.com?subject=Oi');
assert.ok(mail.ok && mail.scheme === 'mailto' && mail.host === 'ana@exemplo.com');
const www = classifyUrl('www.exemplo.com');
assert.ok(www.ok && www.href === 'https://www.exemplo.com/');

console.log('OK: sumário (2 níveis, /Dests nomeado, URL, destino quebrado) e links seguros (dest, nomeado, URL; javascript/file/intent/content/data bloqueados)');

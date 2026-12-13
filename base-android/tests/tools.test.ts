// node tests/tools.test.ts : ferramentas de páginas (WP4). Tudo é relido com o pdf.js (legacy) ou com o pdf-lib.
import { decodePDFRawStream, PDFDict, PDFDocument, PDFHeader, PDFHexString, PDFName, PDFRawStream, PDFRef, PDFString, StandardFonts, degrees } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import assert from 'node:assert/strict';
import { medir, dentroDoLimite, explica } from './tempo.ts';
import { deflateSync, inflateSync, crc32 } from 'node:zlib';
import { reorganizeImpl, splitImpl } from '../src/core/edit/handlers/pages.ts';
import { applyEditsImpl } from '../src/core/edit/apply.ts';
import { mergeImpl } from '../src/core/edit/handlers/merge.ts';
import { protectImpl, passwordProblem, passwordKind, selfCheck } from '../src/core/edit/handlers/security.ts';
import { passwordTechProblem } from '../src/tools/protect/password.ts';
import { bytesAreClosed, bytesHaveActiveSignal, stripActive } from '../src/core/edit/handlers/sanitize.ts';
import { assessBomb } from '../src/core/edit/handlers/source.ts';
import { boundedXRef, MAX_XREF_ENTRIES } from '../src/core/edit/handlers/bomb.ts';
import { normalizeRotate, rotationOf } from '../src/core/edit/handlers/rotation.ts';
import { compressImpl, compressWith, stripApp1, jpegSize, withinPixelCap, MAX_IMAGE_PIXELS } from '../src/core/edit/handlers/compress.ts';
import { imagesToPdfImpl, jpegOrientation, stripJpegMeta, stripPngMeta } from '../src/core/edit/handlers/images.ts';
import { parseRanges, everyN, partLabel } from '../src/tools/split/ranges.ts';
import { hasRestrictions } from '../src/tools/merge/restrictions.ts';
import * as upngMod from '@pdf-lib/upng';
import fontkit from '@pdf-lib/fontkit';

// Só no node: o pdf-lib importa o UPNG (PNG) pelo "default", mas o node resolve a versão CommonJS, cujo default
// é o objeto de exports. O Vite usa a versão ESM ("module") e não precisa disto. Ajuste local do teste.
const upng = (upngMod as unknown as { default: Record<string, unknown> & { decode?: unknown; default?: object } }).default;
if (upng && !upng.decode && upng.default) Object.assign(upng, upng.default);

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); passed++; console.log('ok -', name); }
  catch (e) { console.error('FALHOU -', name); throw e; }
}
const open = (b: Uint8Array, password?: string) => pdfjs.getDocument({ data: b.slice(), password, isEvalSupported: false }).promise;
async function pageText(pdf: Awaited<ReturnType<typeof open>>, n: number) {
  const t = await (await pdf.getPage(n)).getTextContent();
  return t.items.map(i => ('str' in i ? i.str : '')).join('').trim();
}

/* ---------- fixtures ---------- */
async function makeDoc(n: number, opts: { annotOn?: number; fieldOn?: number; fieldName?: string; linkFrom?: number; linkTo?: number; junkOn?: number; rotate0?: number } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < n; i++) {
    const p = doc.addPage(i % 2 ? [842, 595] : [595, 842]);
    p.drawText(`Página ${i + 1}`, { x: 50, y: 500, size: 24, font });
    if (opts.junkOn === i) for (let k = 0; k < 4000; k++) p.drawText(`lixo ${k} ${Math.sin(k)}`, { x: (k * 7) % 500, y: (k * 13) % 500, size: 6, font });
  }
  const pages = doc.getPages();
  if (opts.rotate0) pages[0].setRotation(degrees(opts.rotate0));
  if (opts.annotOn !== undefined) {
    const pg = pages[opts.annotOn];
    const ref = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [50, 600, 70, 620], Contents: PDFString.of('Nota de teste'), P: pg.ref, NM: PDFString.of('nota-1') }));
    pg.node.addAnnot(ref);
  }
  if (opts.linkFrom !== undefined && opts.linkTo !== undefined) {
    const pg = pages[opts.linkFrom];
    const ref = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [50, 400, 200, 420], Border: [0, 0, 0], Dest: [pages[opts.linkTo].ref, 'Fit'] }));
    pg.node.addAnnot(ref);
  }
  if (opts.fieldOn !== undefined) {
    const f = doc.getForm().createTextField(opts.fieldName ?? 'nome');
    f.setText('Ana');
    f.addToPage(pages[opts.fieldOn], { x: 50, y: 300, width: 200, height: 24 });
  }
  return doc.save({ useObjectStreams: false });
}

function u16be(n: number) { return [(n >> 8) & 0xff, n & 0xff]; }
/** JPEG baseline mínimo em tons de cinza (cor uniforme), com EXIF de orientação e comentário de enchimento opcionais. */
function makeJpeg(w: number, h: number, orientation?: number, padding = 0): Uint8Array {
  const out: number[] = [0xff, 0xd8];
  if (orientation) {
    const tiff = [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
    const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    out.push(0xff, 0xe1, ...u16be(body.length + 2), ...body);
  }
  while (padding > 0) { const n = Math.min(padding, 65000); out.push(0xff, 0xfe, ...u16be(n + 2), ...new Array(n).fill(0x41)); padding -= n; }
  out.push(0xff, 0xdb, 0, 67, 0, ...new Array(64).fill(1));
  out.push(0xff, 0xc0, 0, 11, 8, ...u16be(h), ...u16be(w), 1, 1, 0x11, 0);
  for (const tc of [0x00, 0x10]) out.push(0xff, 0xc4, 0, 20, tc, 1, ...new Array(15).fill(0), 0);
  out.push(0xff, 0xda, 0, 8, 1, 1, 0x00, 0, 63, 0);
  const blocks = Math.ceil(w / 8) * Math.ceil(h / 8);
  const bits = '00'.repeat(blocks); // DC categoria 0 + EOB, por bloco
  const padded = bits + '1'.repeat((8 - (bits.length % 8)) % 8);
  for (let i = 0; i < padded.length; i += 8) out.push(parseInt(padded.slice(i, i + 8), 2));
  out.push(0xff, 0xd9);
  return new Uint8Array(out);
}
/** PNG RGBA 8 bits sem entrelaçamento. */
function makePng(w: number, h: number): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const td = Buffer.concat([Buffer.from(type, 'latin1'), Buffer.from(data)]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1) + 1 + x * 4; raw[o] = 200; raw[o + 1] = 30 * x; raw[o + 2] = 30 * y; raw[o + 3] = 255; }
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))]));
}
const countPageObjects = async (b: Uint8Array) => {
  const d = await PDFDocument.load(b);
  return d.context.enumerateIndirectObjects().filter(([, o]) => (o as { get?: (k: PDFName) => unknown }).get?.(PDFName.of('Type')) === PDFName.of('Page')).length;
};

/* ---------- organizar ---------- */
await test('reorganizar: ordem, giro, apagar, em branco, duplicar; anotação, link e campo', async () => {
  const src = await makeDoc(4, { annotOn: 0, linkFrom: 0, linkTo: 3, fieldOn: 2, rotate0: 90 });
  const out = await reorganizeImpl(src, [{ src: 3, rotate: 90 }, { src: 0, rotate: 90 }, { blank: [595, 842] }, { src: 0 }]);
  const pdf = await open(out);
  assert.equal(pdf.numPages, 4);
  assert.equal(await pageText(pdf, 1), 'Página 4');
  assert.equal(await pageText(pdf, 2), 'Página 1');
  assert.equal(await pageText(pdf, 3), '');
  assert.equal(await pageText(pdf, 4), 'Página 1');
  assert.equal((await pdf.getPage(1)).rotate, 90);
  assert.equal((await pdf.getPage(2)).rotate, 180, 'giro soma ao /Rotate que a página já tinha');
  assert.equal((await pdf.getPage(3)).rotate, 0);
  assert.equal((await pdf.getPage(4)).rotate, 90);
  const a2 = await (await pdf.getPage(2)).getAnnotations();
  const note = a2.find(a => a.subtype === 'Text');
  assert.equal(note?.contentsObj?.str, 'Nota de teste');
  const link = a2.find(a => a.subtype === 'Link');
  assert.ok(Array.isArray(link?.dest), 'link interno preservado');
  assert.equal(await pdf.getPageIndex(link.dest[0]), 0, 'o link aponta para a página 4 original, agora a 1ª');
  const a4 = await (await pdf.getPage(4)).getAnnotations();
  assert.ok(a4.some(a => a.subtype === 'Text'), 'a cópia da página leva a anotação');
  const fields = await pdf.getFieldObjects();
  assert.ok(!fields || !('nome' in fields), 'campo da página apagada saiu do formulário');
  assert.equal(await countPageObjects(out), 4, 'sem páginas órfãs no arquivo');
});

await test('reorganizar: campo da página que fica continua no formulário', async () => {
  const src = await makeDoc(3, { fieldOn: 1 });
  const out = await reorganizeImpl(src, [{ src: 1 }, { src: 0 }]);
  const fields = await (await open(out)).getFieldObjects();
  const w = fields?.nome?.find((f: { value?: unknown }) => f.value !== undefined);
  assert.equal(w?.value, 'Ana');
  assert.equal(w?.page, 0, 'o widget acompanha a página, agora a 1ª');
});

await test('extrair: o arquivo não carrega as páginas descartadas', async () => {
  const src = await makeDoc(3, { junkOn: 2 });
  const out = await reorganizeImpl(src, [{ src: 0 }]);
  assert.ok(out.length < src.length / 4, `extração pequena (${src.length} → ${out.length})`);
  const pdf = await open(out);
  assert.equal(pdf.numPages, 1);
  assert.equal(await pageText(pdf, 1), 'Página 1');
});

await test('reorganizar: recusa 0 páginas e página inexistente', async () => {
  const src = await makeDoc(2);
  await assert.rejects(reorganizeImpl(src, []), /pelo menos uma página/);
  await assert.rejects(reorganizeImpl(src, [{ src: 5 }]), /página 6 não existe/);
  await assert.rejects(reorganizeImpl(src, [{ blank: [0, 10] }]), /em branco inválido/);
  await assert.rejects(reorganizeImpl(new TextEncoder().encode('não é pdf'), [{ src: 0 }]), /não é um PDF válido/);
});

/* ---------- juntar ---------- */
await test('juntar: anotações preservadas, senha por arquivo, campos com nome repetido renomeados', async () => {
  const a = await makeDoc(2, { annotOn: 1, fieldOn: 0, linkFrom: 0, linkTo: 1 });
  const bPlain = await makeDoc(1, { fieldOn: 0 });
  const b = await protectImpl(bPlain, { userPassword: 'abcd' });
  await assert.rejects(mergeImpl([{ bytes: a }, { bytes: b }]), /Arquivo 2: .*senha/);
  await assert.rejects(mergeImpl([{ bytes: a }, { bytes: b, password: 'xxxx' }]), /Arquivo 2: Senha incorreta/);
  await assert.rejects(mergeImpl([{ bytes: a }]), /pelo menos dois/);
  const out = await mergeImpl([{ bytes: a }, { bytes: b, password: 'abcd' }]);
  const pdf = await open(out);
  assert.equal(pdf.numPages, 3);
  assert.equal(await pageText(pdf, 3), 'Página 1');
  const ann = await (await pdf.getPage(2)).getAnnotations();
  assert.equal(ann.find(x => x.subtype === 'Text')?.contentsObj?.str, 'Nota de teste');
  const link = (await (await pdf.getPage(1)).getAnnotations()).find(x => x.subtype === 'Link');
  assert.equal(await pdf.getPageIndex(link.dest[0]), 1, 'link interno aponta para a página copiada');
  const fields = await pdf.getFieldObjects();
  assert.ok(fields?.nome && fields?.nome_2, 'os dois campos existem com nomes distintos');
  assert.equal(await countPageObjects(out), 3, 'sem cópias órfãs de página');
  assert.ok(!Buffer.from(out).toString('latin1').includes('/Encrypt'), 'resultado sem criptografia');
});

/* ---------- dividir ---------- */
await test('intervalos: válidos e inválidos', () => {
  assert.deepEqual(parseRanges('1-3, 5, 8-', 9), { ok: true, parts: [[0, 1, 2], [4], [7, 8]] });
  assert.deepEqual(parseRanges(' -2 ; 4–4 ', 5), { ok: true, parts: [[0, 1], [3]] });
  const bad = (t: string, re: RegExp, total = 5) => { const r = parseRanges(t, total); assert.equal(r.ok, false); assert.match((r as { error: string }).error, re); };
  bad('', /Informe as páginas/);
  bad('1-a', /não é um intervalo válido/);
  bad('2--3', /não é um intervalo válido/);
  bad('-', /não é um intervalo válido/);
  bad('0-2', /começam em 1/);
  bad('4-9', /página 9 não existe: o PDF tem 5 páginas/);
  bad('5-3', /invertido.*3-5/);
  bad('1', /O PDF não tem páginas/, 0);
  assert.deepEqual(everyN(2, 5), { ok: true, parts: [[0, 1], [2, 3], [4]] });
  assert.equal(everyN(5, 5).ok, false);
  assert.equal(everyN(0, 5).ok, false);
  assert.equal(partLabel([2, 3, 4]), '3-5');
  assert.equal(partLabel([6]), '7');
});

await test('dividir: vários PDFs, cada um com as suas páginas', async () => {
  const src = await makeDoc(5);
  const r = parseRanges('1-2, 4-', 5);
  assert.ok(r.ok);
  const outs = await splitImpl(src, r.parts);
  assert.equal(outs.length, 2);
  const p1 = await open(outs[0]); const p2 = await open(outs[1]);
  assert.equal(p1.numPages, 2); assert.equal(p2.numPages, 2);
  assert.equal(await pageText(p1, 2), 'Página 2');
  assert.equal(await pageText(p2, 1), 'Página 4');
  assert.equal(await pageText(p2, 2), 'Página 5');
});

/* ---------- proteger ---------- */
await test('proteger: AES-256 (/V 5, /R 6), abre só com a senha', async () => {
  const src = await makeDoc(2, { annotOn: 0, fieldOn: 1 });
  const out = await protectImpl(src, { userPassword: 'abcd1' });
  const s = Buffer.from(out).toString('latin1');
  assert.match(s, /\/Encrypt \d+ 0 R/);
  assert.match(s, /\/V 5\b/); assert.match(s, /\/R 6\b/); assert.match(s, /\/CFM \/AESV3/);
  assert.doesNotMatch(s, /\/CFM \/V2|\/V [12]\b/, 'nada de RC4');
  assert.doesNotMatch(s, /Página/, 'texto não aparece em claro');
  await assert.rejects(open(out), (e: { name?: string; code?: number }) => e?.name === 'PasswordException' && e.code === 1);
  await assert.rejects(open(out, 'errada'), (e: { name?: string; code?: number }) => e?.name === 'PasswordException' && e.code === 2);
  const pdf = await open(out, 'abcd1');
  assert.equal(pdf.numPages, 2);
  assert.equal(await pageText(pdf, 1), 'Página 1');
  // strings também cifradas (o pdf-lib só cifra streams): nome/valor de campo e texto de nota sobrevivem
  assert.doesNotMatch(s, /Nota de teste|\(Ana\)/, 'strings não aparecem em claro');
  const fv = await pdf.getFieldObjects();
  assert.equal(fv?.nome?.find((f: { value?: unknown }) => f.value !== undefined)?.value, 'Ana');
  assert.equal((await (await pdf.getPage(1)).getAnnotations()).find(a => a.subtype === 'Text')?.contentsObj?.str, 'Nota de teste');
  const own = await protectImpl(src, { userPassword: 'abcd1', ownerPassword: 'dono-123' });
  assert.equal((await open(own, 'dono-123')).numPages, 2, 'a senha do dono também abre');
  // reabrir um protegido (com a senha) e proteger de novo
  const again = await protectImpl(out, { userPassword: 'nova1' }, { password: 'abcd1' });
  assert.equal((await open(again, 'nova1')).numPages, 2);
  await assert.rejects(protectImpl(src, { userPassword: 'abc' }), /pelo menos 4/);
  assert.match(passwordProblem('ação123') ?? '', /sem acento/);
  assert.equal(passwordProblem('Senha forte 9!'), null);
});

/* ---------- D9: protegido continua protegido ---------- */
await test('D9: salvar PDF aberto com senha mantém AES-256 com a mesma senha (applyEdits, reorganizar, comprimir)', async () => {
  const locked = await protectImpl(await makeDoc(2, { fieldOn: 1 }), { userPassword: 'abcd1' });
  const isLocked = async (b: Uint8Array, what: string) => {
    const s = Buffer.from(b).toString('latin1');
    assert.match(s, /\/V 5\b/, `${what}: /V 5`); assert.match(s, /\/R 6\b/, `${what}: /R 6`);
    await assert.rejects(open(b), (e: { name?: string; code?: number }) => e?.name === 'PasswordException' && e.code === 1, `${what}: sem senha não abre`);
    return open(b, 'abcd1');
  };
  // abrir com senha → destacar → salvar
  const edited = await applyEditsImpl(locked, [{ id: 'h1', kind: 'highlight', pageIndex: 0, quads: [[50, 495, 200, 520]], color: [1, 0.8, 0] }], { password: 'abcd1' });
  const pdf = await isLocked(edited, 'applyEdits');
  const ann = await (await pdf.getPage(1)).getAnnotations();
  assert.ok(ann.some(a => a.subtype === 'Highlight'), 'o destaque está no arquivo');
  assert.equal(await pageText(pdf, 1), 'Página 1');
  assert.equal((await pdf.getFieldObjects())?.nome?.find((f: { value?: unknown }) => f.value !== undefined)?.value, 'Ana', 'strings decifradas e recifradas certo');
  // salvar de novo (segunda volta) continua abrindo
  const twice = await applyEditsImpl(edited, [{ id: 'h2', kind: 'highlight', pageIndex: 1, quads: [[50, 495, 200, 520]], color: [0, 1, 0] }], { password: 'abcd1' });
  assert.equal((await isLocked(twice, 'segunda gravação')).numPages, 2);
  // organizar e comprimir também mantêm
  const reo = await reorganizeImpl(locked, [{ src: 1 }, { src: 0, rotate: 90 }], { password: 'abcd1' });
  assert.equal((await isLocked(reo, 'reorganizar')).numPages, 2);
  const parts = await splitImpl(locked, [[0], [1]], { password: 'abcd1' });
  for (const p of parts) assert.equal((await isLocked(p, 'dividir')).numPages, 1);
  const cmp = await compressImpl(locked, 'medium', { password: 'abcd1' });
  assert.ok(cmp.length <= locked.length);
  await isLocked(cmp, 'comprimir');
  // sem senha (arquivo comum) nada muda: sai sem /Encrypt
  const plain = await applyEditsImpl(await makeDoc(1), [{ id: 'h3', kind: 'highlight', pageIndex: 0, quads: [[50, 495, 200, 520]], color: [1, 0.8, 0] }]);
  assert.ok(!Buffer.from(plain).toString('latin1').includes('/Encrypt'));
});

/* ---------- imagens para PDF ---------- */
await test('imagens: JPEG (com EXIF girado) e PNG; tamanhos e margem', async () => {
  const jpg = makeJpeg(16, 8, 6);
  assert.equal(jpegOrientation(jpg), 6);
  assert.equal(jpegOrientation(makeJpeg(16, 8)), 1);
  const png = makePng(4, 3);
  const fit = await imagesToPdfImpl([new Blob([png]), new Blob([jpg])], { pageSize: 'fit' });
  const pdf = await open(fit);
  assert.equal(pdf.numPages, 2);
  const v1 = (await pdf.getPage(1)).view, v2 = (await pdf.getPage(2)).view;
  assert.ok(v1[2] > v1[3], 'PNG deitado → página deitada');
  assert.ok(v2[2] < v2[3], 'JPEG 16×8 com orientação 6 → página em pé');
  for (const n of [1, 2]) {
    const ops = await (await pdf.getPage(n)).getOperatorList();
    assert.ok(ops.fnArray.includes(pdfjs.OPS.paintImageXObject), `página ${n} desenha a imagem`);
  }
  const a4 = await imagesToPdfImpl([new Blob([jpg])], { pageSize: 'a4', margin: 28 });
  const pa = await (await open(a4)).getPage(1);
  assert.deepEqual(pa.view.map(Math.round), [0, 0, 595, 842]);
  const letter = await imagesToPdfImpl([new Blob([png])], { pageSize: 'letter' });
  assert.deepEqual((await (await open(letter)).getPage(1)).view.map(Math.round), [0, 0, 792, 612]);
  await assert.rejects(imagesToPdfImpl([new Blob([new Uint8Array([1, 2, 3])])], { pageSize: 'a4' }), /imagem 1 não pôde ser lida/);
  await assert.rejects(imagesToPdfImpl([], { pageSize: 'a4' }), /pelo menos uma imagem/);
});

/* ---------- comprimir ---------- */
await test('comprimir: nunca aumenta; tira lixo; recodifica JPEG pesado (codec injetado)', async () => {
  // 1) já compacto: sai regravado (A-17) e não cresce de forma relevante
  const small = await (await PDFDocument.create()).save();
  const s1 = await compressImpl(small, 'medium');
  assert.ok(s1.length <= small.length);
  // 2) PDF com objetos soltos e sem object streams: diminui
  const loose = await makeDoc(6);
  const s2 = await compressImpl(loose, 'low');
  assert.ok(s2.length < loose.length, `diminuiu (${loose.length} → ${s2.length})`);
  assert.equal((await open(s2)).numPages, 6);
  // 3) JPEG "pesado" (enchimento) recodificado pelo codec de teste
  const doc = await PDFDocument.create();
  const img = await doc.embedJpg(makeJpeg(16, 8, 1, 120_000));
  doc.addPage([400, 200]).drawImage(img, { x: 0, y: 0, width: 400, height: 200 });
  const heavy = await doc.save();
  const calls: number[][] = [];
  const out = await compressWith(heavy, 'high', {}, async (jpeg, w, h) => { calls.push([w, h]); assert.equal(stripApp1(jpeg)[0], 0xff); return makeJpeg(w, h); });
  assert.deepEqual(calls, [[16, 8]]);
  assert.ok(out.length < heavy.length / 10, `recodificou (${heavy.length} → ${out.length})`);
  const pdf = await open(out);
  const ops = await (await pdf.getPage(1)).getOperatorList();
  assert.ok(ops.fnArray.includes(pdfjs.OPS.paintImageXObject));
  // nível baixo não mexe numa imagem pequena em pixels; e sem codec (node) só reorganiza
  const low = await compressWith(heavy, 'low', {}, async () => { throw new Error('não devia recodificar'); });
  assert.ok(low.length <= heavy.length);
  const none = await compressImpl(heavy, 'high');
  assert.ok(none.length <= heavy.length);
  // EXIF removido antes de decodificar
  assert.equal(jpegOrientation(stripApp1(makeJpeg(16, 8, 6))), 1);
});


/* ---------- Fase A (Tito): D36, D14, T2, D29, D24, G06 ---------- */
/** PDF cifrado pelo pdf-lib. pdfVersion: '1.3' → RC4 40 (R2); '1.4' → RC4 128 (R3); '1.6' → AES-128 (R4); 'R5' → AES-256 R5. */
async function cifrado(kind: '1.3' | '1.4' | '1.6' | 'R5', user: string, owner: string) {
  const d = await PDFDocument.create({ updateMetadata: false });
  const font = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 2; i++) d.addPage([595, 842]).drawText(`Página ${i + 1}`, { x: 50, y: 700, size: 18, font });
  if (kind === 'R5') d.context.header = PDFHeader.forVersion(1, '7ext3' as unknown as number);
  d.encrypt({ userPassword: user, ownerPassword: owner, permissions: { modifying: false }, ...(kind === 'R5' ? {} : { pdfVersion: kind }) } as Parameters<typeof d.encrypt>[0]);
  return d.save({ useObjectStreams: false });
}
const kindOf = async (b: Uint8Array, pw: string) => { try { return await passwordKind(b, pw); } catch { return 'erro'; } };
const encOf = async (b: Uint8Array) => {
  const d = await PDFDocument.load(b, { ignoreEncryption: true, updateMetadata: false } as Parameters<typeof PDFDocument.load>[1]);
  const e = d.context.lookup(d.context.trailerInfo.Encrypt);
  if (!(e instanceof PDFDict)) return null;
  const n = (k: string) => (e.get(PDFName.of(k)) as { asNumber?: () => number } | undefined)?.asNumber?.();
  return { V: n('V'), R: n('R'), P: n('P') };
};
const nota = (t: string) => [{ id: `n-${t}`, kind: 'note' as const, pageIndex: 0, at: [300, 300] as [number, number], text: t, color: [1, 1, 0] as [number, number, number] }];

await test('D36: aberto com a senha de DONO, salvar mantém as DUAS senhas originais (R6, R5, AES-128, RC4 128 e RC4 40)', async () => {
  const fontes: [string, Uint8Array][] = [
    ['R6 do app', await protectImpl(await makeDoc(2), { userPassword: 'usr-1', ownerPassword: 'own-1' })],
    ['AES-256 R5', await cifrado('R5', 'usr-1', 'own-1')],
    ['AES-128', await cifrado('1.6', 'usr-1', 'own-1')],
    ['RC4 128', await cifrado('1.4', 'usr-1', 'own-1')],
    ['RC4 40', await cifrado('1.3', 'usr-1', 'own-1')],
  ];
  for (const [nome, src] of fontes) {
    const out = await applyEditsImpl(src, nota('Olá ação'), { password: 'own-1' });
    const e = await encOf(out);
    assert.equal(e?.V, 5, `${nome}: saída AES-256 (V5), nunca RC4`);
    assert.equal(await kindOf(out, 'usr-1'), 'user', `${nome}: a senha de usuário original abre`);
    assert.equal(await kindOf(out, 'own-1'), 'owner', `${nome}: a senha de dono original continua de dono`);
    for (const pw of ['usr-1', 'own-1']) {
      const pdf = await open(out, pw);
      assert.match(await pageText(pdf, 1), /Página 1/, `${nome}: legível no pdf.js com ${pw}`);
      assert.ok((await (await pdf.getPage(1)).getAnnotations()).some(a => a.subtype === 'Text' && a.contentsObj?.str === 'Olá ação'), `${nome}: a nota está legível`);
    }
    await assert.rejects(open(out), undefined, `${nome}: sem senha não abre`);
    // segunda volta: salvar de novo continua mantendo
    const out2 = await reorganizeImpl(out, [{ src: 1 }, { src: 0 }], { password: 'own-1' });
    assert.equal(await kindOf(out2, 'usr-1'), 'user', `${nome}: 2ª gravação, usuário`);
    assert.equal(await kindOf(out2, 'own-1'), 'owner', `${nome}: 2ª gravação, dono`);
  }
});

await test('D36: aberto com a senha de USUÁRIO: R5/R6 mantêm as duas; R2–R4 mantêm a de usuário (a de dono não é recuperável: vira a de usuário, D9)', async () => {
  for (const [nome, src] of [['R6', await protectImpl(await makeDoc(2), { userPassword: 'usr-1', ownerPassword: 'own-1' })], ['R5', await cifrado('R5', 'usr-1', 'own-1')]] as const) {
    const out = await applyEditsImpl(src, nota('x'), { password: 'usr-1' });
    assert.equal(await kindOf(out, 'usr-1'), 'user', `${nome}: usuário`);
    assert.equal(await kindOf(out, 'own-1'), 'owner', `${nome}: dono`);
  }
  for (const k of ['1.6', '1.4', '1.3'] as const) {
    const out = await applyEditsImpl(await cifrado(k, 'usr-1', 'own-1'), nota('x'), { password: 'usr-1' });
    assert.deepEqual([(await encOf(out))?.V, (await encOf(out))?.R], [5, 6], `${k}: sai AES-256 R6`);
    assert.equal(await kindOf(out, 'usr-1'), 'user', `${k}: a senha de usuário continua abrindo`);
  }
});

await test('D14/G89: PDF só com senha de dono, editado SEM senha: R2–R4 → R6, usuário vazio, dono novo; R5/R6 → mantém a senha de dono; mesmo /P (editar, organizar, dividir, comprimir)', async () => {
  for (const k of ['1.6', '1.4', 'R5'] as const) {
    const own = await cifrado(k, '', 'own-1');
    const P0 = (await encOf(own))!.P;
    const saidas: [string, Uint8Array][] = [
      ['editar', await applyEditsImpl(own, nota('Olá'))],
      ['organizar', await reorganizeImpl(own, [{ src: 1 }, { src: 0 }])],
      ['dividir', (await splitImpl(own, [[0], [1]]))[1]],
      ['comprimir', await compressWith(own, 'high', {}, async () => null)],
    ];
    for (const [quem, out] of saidas) {
      const e = await encOf(out);
      // G89 (DB-7): R5/R6 de origem vai pelo 'keep' (mesmo R, mesma senha de dono); R2–R4 vira R6 com dono novo (D14)
      const keep = k === 'R5';
      assert.deepEqual([e?.V, e?.R, e?.P], [5, keep ? 5 : 6, P0], `${k} ${quem}: V5/R${keep ? 5 : 6} com o mesmo /P`);
      assert.equal(await kindOf(out, ''), 'user', `${k} ${quem}: abre sem senha`);
      if (keep) assert.equal(await kindOf(out, 'own-1'), 'owner', `${k} ${quem}: G89: a senha de dono original continua de dono`);
      else assert.notEqual(await kindOf(out, 'own-1'), 'owner', `${k} ${quem}: a senha de dono antiga não vale mais como dono`);
      assert.match(await pageText(await open(out), 1), /Página/, `${k} ${quem}: legível no pdf.js sem senha`);
    }
  }
});

await test('T2/D20: senha de usuário exigida → recusa em português; passwordKind none/user/owner', async () => {
  const both = await cifrado('1.6', 'usr-1', 'own-1');
  await assert.rejects(applyEditsImpl(both, nota('x')), /protegido por senha/);
  await assert.rejects(applyEditsImpl(both, nota('x'), { password: 'errada' }), /Senha incorreta/);
  await assert.rejects(reorganizeImpl(both, [{ src: 0 }]), /protegido por senha/);
  assert.equal(await passwordKind(await makeDoc(1), 'qualquer'), 'none');
  assert.equal(await kindOf(both, 'usr-1'), 'user');
  assert.equal(await kindOf(both, 'own-1'), 'owner');
  assert.equal(await kindOf(both, ''), 'erro');
});

/** Documento com JS/ações ativas em vários lugares e conteúdo legítimo. */
async function jsEmTudo() {
  const doc = await PDFDocument.load(await makeDoc(2, { fieldOn: 0 }));
  const ctx = doc.context;
  const p1 = doc.getPage(0);
  const js = ctx.register(ctx.obj({ S: 'JavaScript', JS: PDFString.of('app.alert(1)') }));
  const launch = ctx.obj({ S: 'Launch', F: PDFString.of('calc.exe') });
  const submit = ctx.register(ctx.obj({ S: 'SubmitForm', F: PDFString.of('https://exemplo.invalid/') }));
  const goTo = ctx.obj({ S: 'GoTo', D: [doc.getPage(1).ref, 'Fit'], Next: [js, ctx.obj({ S: 'URI', URI: PDFString.of('https://exemplo.org/') })] });
  doc.catalog.set(PDFName.of('OpenAction'), js);
  doc.catalog.set(PDFName.of('AA'), ctx.obj({ WC: js }));
  doc.catalog.set(PDFName.of('Names'), ctx.obj({ JavaScript: ctx.obj({ Names: [PDFString.of('a'), js] }) }));
  p1.node.set(PDFName.of('AA'), ctx.obj({ O: js }));
  const links = [
    ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 10, 10], A: launch }),
    ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 20, 10, 30], A: submit }),
    ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 40, 10, 50], A: goTo }),
    ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 60, 10, 70], A: { S: 'URI', URI: PDFString.of('https://exemplo.org/ok') } }),
  ].map(l => ctx.register(l));
  for (const l of links) p1.node.addAnnot(l);
  return doc.save({ useObjectStreams: true });
}
const ativos = (s: string) => /\/JavaScript|\/JS\b|\/AA\b|\/Launch|\/SubmitForm|\/ImportData/.test(s);

await test('D29: toda saída sai sem JavaScript, /AA, Launch, SubmitForm, ImportData; URI, GoTo e campos ficam', async () => {
  const src = await jsEmTudo();
  const d0 = await PDFDocument.load(src);
  assert.ok(stripActive(d0) >= 6, 'stripActive achou os pontos ativos');
  assert.equal(stripActive(d0), 0, 'idempotente');
  const saidas: [string, Uint8Array, string?][] = [
    ['editar', await applyEditsImpl(src, nota('n'))],
    ['organizar', await reorganizeImpl(src, [{ src: 0 }])],
    ['dividir', (await splitImpl(src, [[0]]))[0]],
    ['juntar', await mergeImpl([{ bytes: src }, { bytes: src }])],
    ['comprimir', await compressWith(src, 'high', {}, async () => null)],
    ['proteger', await protectImpl(src, { userPassword: 'abcd1' }), 'abcd1'],
  ];
  for (const [quem, out, pw] of saidas) {
    const d = await PDFDocument.load(out, { password: pw, updateMetadata: false } as Parameters<typeof PDFDocument.load>[1]);
    const txt: string[] = [];
    for (const [, o] of d.context.enumerateIndirectObjects()) txt.push(o.toString());
    assert.ok(!ativos(txt.join('\n')), `${quem}: sobrou ação ativa`);
    const pdf = await open(out, pw);
    const an = await (await pdf.getPage(1)).getAnnotations();
    assert.ok(an.some(a => a.url === 'https://exemplo.org/ok'), `${quem}: link URI preservado`);
    assert.ok(!(await pdf.getJSActions()), `${quem}: o pdf.js não vê scripts`);
  }
});

await test('D24: assessBomb mede Flate em streaming; PDF comum passa', async () => {
  const doc = await makeDoc(3);
  const r = await assessBomb(doc);
  assert.equal(r.over, false);
  assert.ok(r.inflated > 0, 'mediu algo');
  assert.equal((await assessBomb(doc, 10)).over, true, 'teto baixo recusa');
});

/* ---------- CV5/I2/A-04 (rodada 2): medida pelo parser, cadeia inteira, decifrado, teto global ---------- */
{
  const { montarCru } = await import('./malicioso/gerar.ts');
  const { rc4: rc4Src } = await import('../src/core/edit/handlers/cipher.ts');
  const { createHash, createCipheriv, randomBytes } = await import('node:crypto');
  const { openSrc } = await import('../src/core/edit/handlers/source.ts');
  const L1 = (s: string) => Uint8Array.from(Buffer.from(s, 'latin1'));
  const cat2 = (...a: Uint8Array[]) => Uint8Array.from(Buffer.concat(a));
  const MB = 2 ** 20, TETO = 1 * MB;
  /** corpo de ObjStm de `mb` MiB: "6 0 << /Tito true >>" e espaços (o objeto 6 só existe se o pdf-lib descomprimiu) */
  const corpo = (mb: number) => { const c = new Uint8Array(mb * MB).fill(0x20); c.set(L1('6 0 << /Tito true >>')); return c; };
  const fl = (b: Uint8Array) => new Uint8Array(deflateSync(b, { level: 9 }));
  const base = (): [number, Uint8Array][] => [
    [1, L1('<< /Type /Catalog /Pages 2 0 R >>')], [2, L1('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')],
    [3, L1('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>')],
  ];
  const strm = (dict: string, data: Uint8Array) => cat2(L1(`<< ${dict} >>\nstream\n`), data, L1('\nendstream'));
  const objStm = (filtro: string, data: Uint8Array, len = `/Length ${data.length}`) => strm(`/Type /ObjStm /N 1 /First 4 ${filtro} ${len}`, data);
  /** LZW (EarlyChange 1) com "clear" a cada ~240 entradas: códigos sempre de 9 bits */
  const lzwEnc = (data: Uint8Array) => {
    const out: number[] = []; let acc = 0, nb = 0;
    const put = (c: number) => { acc = (acc << 9) | c; nb += 9; while (nb >= 8) { nb -= 8; out.push((acc >>> nb) & 255); } acc &= (1 << nb) - 1; };
    let dict = new Map<number, number>(), next = 258; put(256);
    let w = data[0];
    for (let i = 1; i < data.length; i++) {
      const k = (w << 8) | data[i]; const hit = dict.get(k);
      if (hit !== undefined) { w = hit; continue; }
      put(w); dict.set(k, next++); w = data[i];
      if (next >= 500) { put(256); dict = new Map(); next = 258; }
    }
    put(w); put(257); if (nb) out.push((acc << (8 - nb)) & 255);
    return Uint8Array.from(out);
  };
  const recusa = async (nome: string, pdf: Uint8Array) => {
    const a = await assessBomb(pdf, TETO);
    assert.equal(a.over, true, `${nome}: o assessBomb tem de recusar (mediu ${a.inflated} bytes)`);
    assert.match(a.message ?? '', /se expande para mais de 1 MB/, `${nome}: mensagem em português`);
  };

  await test('CV5/I2: /Length indireto (12 0 R) e /Filter indireto são medidos', async () => {
    const d = fl(corpo(4));
    await recusa('/Length 12 0 R', montarCru([...base(), [7, objStm('/Filter /FlateDecode', d, '/Length 12 0 R')], [12, L1(String(d.length))]]));
    await recusa('/Filter 9 0 R (definido antes)', montarCru([...base(), [9, L1('/FlateDecode')], [7, objStm('/Filter 9 0 R', d)]]));
    await recusa('/Filter 9 0 R (definido depois)', montarCru([...base(), [7, objStm('/Filter 9 0 R', d)], [9, L1('/FlateDecode')]]));
    await recusa('/Filter [9 0 R]', montarCru([...base(), [7, objStm('/Filter [9 0 R]', d)], [9, L1('/FlateDecode')]]));
  });

  await test('CV5/A-04: cadeias inteiras e LZW: [/LZW], [/A85 /Fl], [/Fl /Fl], [/AHx /LZW], /DecodeParms indireto', async () => {
    const z = corpo(4);
    await recusa('LZW', montarCru([...base(), [7, objStm('/Filter /LZWDecode', lzwEnc(z))]]));
    const a85 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 4) { let t = 0; const n = Math.min(4, b.length - i); for (let j = 0; j < 4; j++) t = t * 256 + (b[i + j] ?? 0); if (t === 0 && n === 4) { s += 'z'; continue; } const g: string[] = []; for (let j = 0; j < 5; j++) { g.unshift(String.fromCharCode(33 + (t % 85))); t = Math.floor(t / 85); } s += g.join('').slice(0, n + 1); } return L1(s + '~>'); };
    await recusa('[/A85 /Fl]', montarCru([...base(), [7, objStm('/Filter [/ASCII85Decode /FlateDecode]', a85(fl(z)))]]));
    await recusa('[/Fl /Fl]', montarCru([...base(), [7, objStm('/Filter [/FlateDecode /FlateDecode]', fl(fl(z)))]]));
    await recusa('[/AHx /LZW]', montarCru([...base(), [7, objStm('/Filter [/ASCIIHexDecode /LZWDecode]', L1(Buffer.from(lzwEnc(z)).toString('hex') + '>'))]]));
    await recusa('DecodeParms 9 0 R', montarCru([...base(), [7, objStm('/Filter [/LZWDecode] /DecodeParms 9 0 R', lzwEnc(z))], [9, L1('[<< /EarlyChange 1 >>]')]]));
  });

  // AES-128 (V4/AESV2, R4) com senha de usuário VAZIA: abre sem pedir senha, então a bomba precisa ser decifrada
  const md5 = (...a: Uint8Array[]) => new Uint8Array(createHash('md5').update(Buffer.concat(a)).digest());
  const PAD = Uint8Array.from(Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex'));
  const padPw = (s: string) => cat2(L1(s).subarray(0, 32), PAD.subarray(0, 32 - Math.min(32, s.length)));
  const xorK = (k: Uint8Array, i: number) => k.map(b => b ^ i);
  function cifraAesV2(objs: [number, { dict: string; data: Uint8Array } | string][]): Uint8Array {
    const id = md5(L1('tito-id')), P = -4;
    let h = md5(padPw('tito-dono')); for (let i = 0; i < 50; i++) h = md5(h);
    let O = rc4Src(h, padPw('')); for (let i = 1; i <= 19; i++) O = rc4Src(xorK(h, i), O);
    const p4 = new Uint8Array(4); new DataView(p4.buffer).setInt32(0, P, true);
    let k = md5(padPw(''), O, p4, id); for (let i = 0; i < 50; i++) k = md5(k.subarray(0, 16));
    k = k.subarray(0, 16);
    let U = rc4Src(k, md5(PAD, id)); for (let i = 1; i <= 19; i++) U = rc4Src(xorK(k, i), U);
    U = cat2(U, new Uint8Array(16));
    const objKey = (n: number) => md5(k, Uint8Array.from([n & 255, (n >> 8) & 255, (n >> 16) & 255, 0, 0, 0x73, 0x41, 0x6c, 0x54]));
    const aes = (n: number, d: Uint8Array) => { const iv = randomBytes(16); const c = createCipheriv('aes-128-cbc', objKey(n), iv); return cat2(iv, c.update(d), c.final()); };
    const crus: [number, Uint8Array][] = objs.map(([n, o]) => { if (typeof o === 'string') return [n, L1(o)]; const e = aes(n, o.data); return [n, strm(`${o.dict} /Length ${e.length}`, e)]; });
    const hx = (b: Uint8Array) => Buffer.from(b).toString('hex');
    crus.push([99, L1(`<< /Filter /Standard /V 4 /R 4 /Length 128 /CF << /StdCF << /CFM /AESV2 /AuthEvent /DocOpen /Length 16 >> >> /StmF /StdCF /StrF /StdCF /P ${P} /O <${hx(O)}> /U <${hx(U)}> >>`)]);
    return montarCru(crus, `/Encrypt 99 0 R /ID [<${hx(id)}> <${hx(id)}>]`);
  }
  const objsAes = (bomba: Uint8Array): [number, { dict: string; data: Uint8Array } | string][] => [
    [1, '<< /Type /Catalog /Pages 2 0 R >>'], [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
    [3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>'],
    [4, { dict: '/Filter /FlateDecode', data: fl(L1('BT ET')) }],
    [7, { dict: '/Type /ObjStm /N 1 /First 4 /Filter /FlateDecode', data: bomba }],
  ];

  await test('A-04: PDF cifrado AES-128 "só dono" (senha vazia): o object stream é decifrado e medido', async () => {
    const pdf = cifraAesV2(objsAes(fl(corpo(4))));
    await recusa('AESV2 só dono', pdf);
    // controle: o mesmo arquivo com um object stream pequeno abre no app e o objeto 6 existe (decifrou e descomprimiu)
    const ok = cifraAesV2(objsAes(fl(L1('6 0 << /Tito true >>'))));
    assert.equal((await assessBomb(ok, TETO)).over, false, 'arquivo pequeno passa');
    const d = await openSrc(ok);
    assert.ok(d.context.lookup(PDFRef.of(6)) instanceof PDFDict, 'o objeto 6 veio do object stream decifrado');
  });

  await test('CV5: rede de proteção: o PDFDocument.load do pdf-lib também passa pelo medidor (object streams legítimos abrem)', async () => {
    const src = await PDFDocument.create();
    for (let i = 0; i < 3; i++) src.addPage([300, 300]).drawText(`Página ${i + 1}`, { x: 20, y: 150, size: 12 });
    const comObjStm = await src.save({ useObjectStreams: true });
    assert.ok(Buffer.from(comObjStm).includes('/ObjStm'), 'a fixture tem object stream');
    const viaLib = await PDFDocument.load(comObjStm, { updateMetadata: false });
    assert.equal(viaLib.getPageCount(), 3, 'pdf-lib abre o object stream pelos decodificadores medidos');
    const viaApp = await openSrc(comObjStm);
    assert.equal(viaApp.getPageCount(), 3, 'openSrc abre');
    const out = await reorganizeImpl(comObjStm, [{ src: 2 }, { src: 0 }]);
    assert.equal((await open(out)).numPages, 2, 'organizar com object streams relido no pdf.js');
  });

  await test('CV5: filtros de imagem e desconhecidos não quebram PDF legítimo; desconhecido no ObjStm não é expandido', async () => {
    // imagem DCT "gigante" (dados crus) e [/Fl /DCT]: conta só o que entra no DCT
    const jpgFalso = new Uint8Array(3 * MB).fill(0xab);
    const img = montarCru([...base(), [8, strm('/Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter /DCTDecode /Length ' + jpgFalso.length, jpgFalso)],
      [9, strm('/Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter [/FlateDecode /DCTDecode] /Length 0', fl(new Uint8Array(1000)))]]);
    const a = await assessBomb(img, TETO);
    assert.equal(a.over, false, 'DCT não conta como expansão');
    assert.equal(a.inflated, 1000, 'conta o Flate antes do DCT');
    // filtro desconhecido no ObjStm: o pdf-lib não decodifica (objeto inválido), então não há bomba nem objeto 6
    const desc = montarCru([...base(), [7, objStm('/Filter /TitoDecode', fl(corpo(4)))]]);
    assert.equal((await assessBomb(desc, TETO)).over, false);
    const d = await openSrc(desc);
    assert.equal(d.context.lookup(PDFRef.of(6)), undefined, 'nada foi expandido');
  });

  await test('A-09: streams comuns medidos pela cadeia síncrona: contagem exata em toda cadeia; 20 mil streams em poucos segundos', async () => {
    const z = new Uint8Array(300_000); for (let i = 0; i < z.length; i++) z[i] = (i * 7) & 0x3f; // pouco compressível
    const a85 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 4) { let t = 0; const n = Math.min(4, b.length - i); for (let j = 0; j < 4; j++) t = t * 256 + (b[i + j] ?? 0); if (t === 0 && n === 4) { s += 'z'; continue; } const g: string[] = []; for (let j = 0; j < 5; j++) { g.unshift(String.fromCharCode(33 + (t % 85))); t = Math.floor(t / 85); } s += g.join('').slice(0, n + 1); } return L1(s + '~>'); };
    const rl = (b: Uint8Array) => { const o: number[] = []; for (let i = 0; i < b.length; i += 128) { const c = b.subarray(i, i + 128); o.push(c.length - 1, ...c); } o.push(128); return Uint8Array.from(o); };
    const casos: [string, Uint8Array][] = [
      ['/FlateDecode', fl(z)], ['[/ASCII85Decode /FlateDecode]', a85(fl(z))], ['[/ASCIIHexDecode /LZWDecode]', L1(Buffer.from(lzwEnc(z)).toString('hex') + '>')],
      ['/RunLengthDecode', rl(z)], ['[/Fl /Fl]', fl(fl(z))], ['/LZWDecode', lzwEnc(z)],
    ];
    for (const [f, data] of casos) {
      const pdf = montarCru([...base(), [8, strm(`/Filter ${f} /Length ${data.length}`, data)]]);
      assert.equal((await assessBomb(pdf, 64 * MB)).inflated, z.length, `${f}: contou exatamente o descomprimido`);
    }
    // teto vale também na cadeia síncrona (bomba [/Fl /Fl] num stream de conteúdo)
    const bomba = fl(fl(new Uint8Array(8 * MB)));
    const r = await assessBomb(montarCru([...base(), [8, strm(`/Filter [/FlateDecode /FlateDecode] /Length ${bomba.length}`, bomba)]]), TETO);
    assert.equal(r.over, true, 'bomba num stream comum recusada');
    assert.ok(r.inflated <= TETO + 64 * 1024, `parou no bloco que passou do teto (${r.inflated})`);
    // A-09: 20 mil streams Flate pequenos (antes: 9–15 s neste celular, só na medida)
    const conteudo = L1('q 1 0 0 1 0 0 cm BT /F1 12 Tf (ola) Tj ET Q'), d = fl(conteudo);
    const muitos: [number, Uint8Array][] = [...base()];
    for (let i = 0; i < 20_000; i++) muitos.push([10 + i, strm(`/Filter /FlateDecode /Length ${d.length}`, d)]);
    // D70 (Teo): teto de 6 s pelo tempo de CPU (não falha só porque outros agentes ocupam a máquina); relógio até 18 s
    const pdfMuitos = montarCru(muitos);
    const med = await medir(() => assessBomb(pdfMuitos));
    assert.equal(med.valor.inflated, 20_000 * conteudo.length, 'contou todos');
    assert.ok(dentroDoLimite(med, 6000), `20 mil streams: ${explica(med, 6000)}`);
    console.log(`   (A-09: 20 mil streams medidos: ${explica(med, 6000)})`);
  });

  await test('A-10: teto próprio de 64 MB para ObjStm/XRef, com mensagem em pt-BR; o teto global continua valendo', async () => {
    const { STRUCT_LIMIT, STRUCT_MESSAGE } = await import('../src/core/edit/handlers/bomb.ts');
    assert.equal(STRUCT_LIMIT, 64 * MB);
    const grande = montarCru([...base(), [7, objStm('/Filter /FlateDecode', fl(corpo(65)))]]);
    const a = await assessBomb(grande); // teto global de 512 MB: quem recusa é o da estrutura
    assert.equal(a.over, true, 'ObjStm de 65 MB recusado');
    assert.equal(a.message, STRUCT_MESSAGE);
    assert.match(a.message ?? '', /^Este PDF se expande para mais de 64 MB só na estrutura interna/);
    await assert.rejects(openSrc(grande), (e: Error) => e.message === STRUCT_MESSAGE, 'openSrc recusa com a mensagem da estrutura');
    await assert.rejects(PDFDocument.load(grande, { updateMetadata: false }), (e: Error) => e.message === STRUCT_MESSAGE, 'o PDFDocument.load também (rede de proteção)');
    // dois ObjStm de 40 MB: cada um cabe, a soma não
    const dois = montarCru([...base(), [7, objStm('/Filter /FlateDecode', fl(corpo(40)))], [8, objStm('/Filter /FlateDecode', fl(corpo(40)))]]);
    assert.equal((await assessBomb(dois)).message, STRUCT_MESSAGE, 'a soma dos ObjStm conta');
    // abaixo do teto da estrutura abre, e o objeto 6 existe (decodificado direto no buffer medido)
    const ok = montarCru([...base(), [7, objStm('/Filter /FlateDecode', fl(corpo(3)))]]);
    assert.equal((await assessBomb(ok)).over, false);
    assert.ok((await openSrc(ok)).context.lookup(PDFRef.of(6)) instanceof PDFDict, 'ObjStm de 3 MB decodificado');
    // teto global menor que o da estrutura: vale a mensagem do teto global
    assert.match((await assessBomb(ok, TETO)).message ?? '', /se expande para mais de 1 MB quando/);
  });

  await test('D24: teto GLOBAL soma vários streams (cada um abaixo do teto)', async () => {
    const meio = fl(new Uint8Array(0.6 * MB));
    const pdf = montarCru([...base(), [8, strm(`/Filter /FlateDecode /Length ${meio.length}`, meio)], [9, strm(`/Filter /FlateDecode /Length ${meio.length}`, meio)]]);
    assert.equal((await assessBomb(pdf, TETO)).over, true, '0,6 + 0,6 MB > 1 MB');
    assert.equal((await assessBomb(pdf, 2 * MB)).over, false, 'cabe em 2 MB');
  });
}

await test('M5: ptError traduz só erros do parser; bug nosso vira mensagem genérica com o original em cause', async () => {
  const { ptError, toUserError } = await import('../src/core/edit/apply.ts');
  const { MissingPDFHeaderError, UnexpectedObjectTypeError } = await import('@cantoo/pdf-lib');
  const bug = new TypeError("Cannot read properties of undefined (reading 'x')");
  assert.match(ptError(bug), /erro interno do app/);
  assert.doesNotMatch(ptError(bug), /não é um PDF válido|Cannot read/);
  assert.equal((toUserError(bug) as Error & { cause?: unknown }).cause, bug, 'erro original em cause');
  assert.match(ptError(new RangeError('Invalid array length')), /erro interno/);
  assert.match(ptError(new MissingPDFHeaderError({ line: 0, column: 0, offset: 0 })), /não é um PDF válido/);
  assert.match(ptError(new UnexpectedObjectTypeError(PDFDict, PDFName.of('X'))), /não é um PDF válido/);
  assert.match(ptError(new Error('Bad encoding in flate stream')), /não é um PDF válido/);
  assert.equal(ptError(new Error('Senha incorreta.')), 'Senha incorreta.', 'mensagem nossa passa');
  assert.equal(ptError(new Error('Escolha pelo menos uma imagem.')), 'Escolha pelo menos uma imagem.');
  assert.match(ptError(new Error('something odd happened')), /erro interno/, 'erro em inglês desconhecido não aparece cru');
  assert.match(ptError(new Error('Input document to `PDFDocument.load` is encrypted')), /protegido/);
});

await test('G06: stripJpegMeta tira APP1/APP13/COM e mantém APP0/APP2/APP14', async () => {
  const seg = (m: number, body: string) => [0xff, m, 0, body.length + 2, ...Buffer.from(body, 'latin1')];
  const jpg = new Uint8Array([0xff, 0xd8, ...seg(0xe0, 'JFIF\0'), ...seg(0xe1, 'Exif\0\0GPS'), ...seg(0xe2, 'ICC_PROFILE\0'), ...seg(0xed, 'Photoshop IPTC'), ...seg(0xee, 'Adobe'), ...seg(0xfe, 'comentario'), 0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9]);
  const s = Buffer.from(stripJpegMeta(jpg)).toString('latin1');
  for (const fora of ['GPS', 'IPTC', 'comentario']) assert.ok(!s.includes(fora), `${fora} removido`);
  for (const fica of ['JFIF', 'ICC_PROFILE', 'Adobe']) assert.ok(s.includes(fica), `${fica} mantido`);
});


/* ---------- Correções do parecer da Fase A (Sentinela): A-01, A-02, A-03, A-05, G53 ---------- */
await test('A-01: senha com acento em RC4 40/128 e AES-128 → R6 abre no pdf.js e no app com as duas senhas', async () => {
  const U = 'ação1', O = 'dôno-ç2';
  for (const k of ['1.3', '1.4', '1.6'] as const) {
    const src = await cifrado(k, U, O);
    assert.equal(await kindOf(src, U), 'user', `${k}: a origem abre com a senha acentuada`);
    // aberto com a senha de USUÁRIO: a de dono não é recuperável e vira a de usuário (D9/A-06)
    const pelaU = await applyEditsImpl(src, nota('Olá'), { password: U });
    assert.deepEqual([(await encOf(pelaU))?.V, (await encOf(pelaU))?.R], [5, 6], `${k}: sai AES-256 R6`);
    assert.equal(await kindOf(pelaU, U), 'user', `${k}: app abre com ${U}`);
    assert.match(await pageText(await open(pelaU, U), 1), /Página 1/, `${k}: pdf.js abre com ${U}`);
    // aberto com a senha de DONO: as duas continuam valendo, com o mesmo papel
    const pelaO = await applyEditsImpl(src, nota('Olá'), { password: O });
    assert.equal(await kindOf(pelaO, U), 'user', `${k}: app, usuário`);
    assert.equal(await kindOf(pelaO, O), 'owner', `${k}: app, dono`);
    for (const pw of [U, O]) assert.match(await pageText(await open(pelaO, pw), 1), /Página 1/, `${k}: pdf.js abre com ${pw}`);
    await assert.rejects(open(pelaO, 'acao1'), undefined, `${k}: sem o acento não abre`);
    // R6 com senha acentuada, salvo de novo (modo keep): continua abrindo com as duas
    const r6 = await reorganizeImpl(pelaO, [{ src: 1 }, { src: 0 }], { password: U });
    assert.equal(await kindOf(r6, U), 'user', `${k}: R6 regravado, usuário`);
    assert.equal(await kindOf(r6, O), 'owner', `${k}: R6 regravado, dono`);
    for (const pw of [U, O]) assert.match(await pageText(await open(r6, pw), 1), /Página 2/, `${k}: R6 regravado no pdf.js com ${pw}`);
  }
});

await test('A-01: autoverificação recusa saída que não abre com a senha esperada (nenhum byte devolvido)', async () => {
  const out = await protectImpl(await makeDoc(1), { userPassword: 'usr-1', ownerPassword: 'own-1' });
  const d = await PDFDocument.load(out, { ignoreEncryption: true, updateMetadata: false } as Parameters<typeof PDFDocument.load>[1]);
  assert.ok(d.context.lookup(d.context.trailerInfo.Encrypt) instanceof PDFDict);
  const key = new Uint8Array(32); // chave errada de propósito
  await assert.rejects(selfCheck(out, [{ pw: 'usr-1', kind: 'user' }], key, 6), /Nada foi salvo/);
  await assert.rejects(selfCheck(out, [{ pw: 'outra', kind: 'user' }], key, 6), /Nada foi salvo/);
  await assert.rejects(selfCheck(await makeDoc(1), [{ pw: '', kind: 'user' }], key, 6), /Nada foi salvo/, 'sem /Encrypt também falha');
});

/** Bytes do arquivo + todos os streams decodificados (Flate), para procurar texto que a compressão esconderia. */
async function tudoDecodificado(b: Uint8Array): Promise<string> {
  const d = await PDFDocument.load(b, { updateMetadata: false });
  let s = Buffer.from(b).toString('latin1');
  for (const [, o] of d.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFRawStream)) continue;
    const f = o.dict.get(PDFName.of('Filter'))?.toString() ?? '';
    const c = o.getContents();
    s += Buffer.from(f.includes('FlateDecode') ? inflateSync(c) : c).toString('latin1');
  }
  return s;
}

await test('A-02: Imagens→PDF corta tudo depois do EOI do JPEG (2ª imagem MPF/EXIF, vídeo, trailer)', async () => {
  const base = makeJpeg(16, 16);
  const segIcc = [0xff, 0xe2, 0, 2 + 16, ...Buffer.from('ICC_PROFILE\0', 'latin1'), 0xff, 0xd9, 0xff, 0x00]; // FFD9 DENTRO de segmento não é EOI
  const segMpf = [0xff, 0xe2, 0, 2 + 8, ...Buffer.from('MPF\0', 'latin1'), 1, 2, 3, 4];
  const head = Array.from(base.subarray(0, 2));
  const anexo = Buffer.from('\xff\xd8\xff\xe1\x00\x20Exif\0\0GPSLatitude 23.5S\0\0\0\0\0\0\0\0\0\xff\xd9MotionPhoto_Data SEFT', 'latin1');
  const jpg = new Uint8Array([...head, ...segIcc, ...segMpf, ...base.subarray(2), ...anexo]);
  const limpo = stripJpegMeta(jpg);
  const t = Buffer.from(limpo).toString('latin1');
  for (const fora of ['GPSLatitude', 'MotionPhoto', 'SEFT', 'MPF']) assert.ok(!t.includes(fora), `${fora} removido`);
  assert.ok(t.includes('ICC_PROFILE'), 'perfil ICC mantido');
  assert.deepEqual([limpo[limpo.length - 2], limpo[limpo.length - 1]], [0xff, 0xd9], 'termina no EOI');
  assert.equal(limpo.length, base.length + segIcc.length, 'imagem principal inteira, nada a mais');
  // dados codificados com FF00 e RST: o FFD9 do fim é o primeiro fora de segmento
  const comRst = new Uint8Array([...base.subarray(0, base.length - 2), 0xff, 0x00, 0xff, 0xd0, 0x12, 0xff, 0xd9, ...anexo]);
  const r = stripJpegMeta(comRst);
  assert.equal(r.length, base.length + 5, 'FF00, RST0 e o byte de dados ficam; o anexo sai');
  // truncado depois do SOS (sem EOI): fecha com EOI; antes do SOS: recusa
  const trunc = stripJpegMeta(base.subarray(0, base.length - 2));
  assert.deepEqual(Array.from(trunc.subarray(-2)), [0xff, 0xd9]);
  assert.throws(() => stripJpegMeta(base.subarray(0, 30)), /inválida/);
  // pelo caminho real (imagesToPdf): o PDF não contém o marcador e abre no pdf.js
  const pdfOut = await imagesToPdfImpl([new Blob([jpg])], { pageSize: 'fit' });
  assert.ok(!(await tudoDecodificado(pdfOut)).includes('GPSLatitude'), 'GPSLatitude fora do PDF');
  assert.equal((await open(pdfOut)).numPages, 1);
});

await test('A-02: PNG só com chunks críticos e de cor; eXIf/tEXt/iTXt/zTXt/tIME e o que vem depois do IEND saem', async () => {
  const png = Buffer.from(makePng(4, 4));
  const chunk = (type: string, data: Buffer) => {
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdrEnd = 8 + 12 + 13;
  const extra = Buffer.concat([
    chunk('gAMA', Buffer.from([0, 0, 0xb1, 0x8f])),
    chunk('eXIf', Buffer.from('MM\0*GPSLatitude-exif', 'latin1')),
    chunk('tEXt', Buffer.from('Comment\0GPSLatitude-text', 'latin1')),
    chunk('iTXt', Buffer.from('XML:com.adobe.xmp\0\0\0\0\0GPSLatitude-itxt', 'latin1')),
    chunk('zTXt', Buffer.concat([Buffer.from('Raw\0\0', 'latin1'), deflateSync(Buffer.from('GPSLatitude-ztxt'))])),
    chunk('tIME', Buffer.from([7, 0xea, 11, 26, 12, 0, 0])),
  ]);
  const sujo = new Uint8Array(Buffer.concat([png.subarray(0, ihdrEnd), extra, png.subarray(ihdrEnd), Buffer.from('GPSLatitude-depois-do-IEND')]));
  const limpo = Buffer.from(stripPngMeta(sujo)).toString('latin1');
  for (const t of ['GPSLatitude', 'eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']) assert.ok(!limpo.includes(t), `${t} removido`);
  for (const t of ['IHDR', 'IDAT', 'IEND', 'gAMA']) assert.ok(limpo.includes(t), `${t} mantido`);
  assert.ok(limpo.endsWith('IEND\xaeB`\x82'), 'termina no IEND');
  const pdfOut = await imagesToPdfImpl([new Blob([sujo])], { pageSize: 'a4' });
  assert.ok(!(await tudoDecodificado(pdfOut)).includes('GPSLatitude'), 'GPSLatitude fora do PDF');
  assert.equal((await open(pdfOut)).numPages, 1);
  assert.throws(() => stripPngMeta(new Uint8Array(png.subarray(0, png.length - 12))), /inválida/, 'sem IEND: recusa');
});

await test('A-03: /S indireto (/OpenAction, /Next, /A) também é ação ativa e sai', async () => {
  const doc = await PDFDocument.load(await makeDoc(2));
  const ctx = doc.context;
  const launch = ctx.register(PDFName.of('Launch'));
  const submit = ctx.register(PDFName.of('SubmitForm'));
  const esc = ctx.register(ctx.obj({ S: PDFName.of('Java#53cript'), JS: PDFString.of('x') })); // nome com escape
  const goTo = ctx.obj({ S: 'GoTo', D: [doc.getPage(1).ref, 'Fit'], Next: ctx.register(ctx.obj({ S: submit, F: PDFString.of('https://exemplo.invalid/') })) });
  doc.catalog.set(PDFName.of('OpenAction'), ctx.register(ctx.obj({ S: launch, F: PDFString.of('calc.exe') })));
  const link = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 10, 10], A: goTo }));
  const link2 = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 20, 10, 30], A: esc }));
  doc.getPage(0).node.addAnnot(link); doc.getPage(0).node.addAnnot(link2);
  const src = await doc.save({ useObjectStreams: false });
  const out = await reorganizeImpl(src, [{ src: 0 }, { src: 1 }]);
  const d = await PDFDocument.load(out);
  assert.equal(d.catalog.get(PDFName.of('OpenAction')), undefined, '/OpenAction com /S indireto saiu');
  for (const [, o] of d.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFDict)) continue;
    const sv = o.get(PDFName.of('S'));
    const s = (sv instanceof PDFRef ? d.context.lookup(sv) : sv) as PDFName | undefined;
    assert.ok(!s || !['Launch', 'SubmitForm', 'JavaScript'].includes(s.decodeText?.() ?? ''), `ação ativa sobrou: ${s}`);
  }
  // o GoTo legítimo continua, sem o /Next ativo
  const annots = (await (await open(out)).getPage(1)).getAnnotations();
  assert.ok((await annots).some(a => a.subtype === 'Link'), 'link GoTo fica');
});

await test('A-05: AES com IV novo por string (duas strings iguais no mesmo objeto não se repetem)', async () => {
  const doc = await PDFDocument.load(await makeDoc(1));
  const igual = 'mesmo começo de 16 bytes ou mais';
  doc.setTitle(igual); doc.setSubject(igual);
  const out = await protectImpl(await doc.save(), { userPassword: 'usr-1' });
  const raw = await PDFDocument.load(out, { ignoreEncryption: true, updateMetadata: false } as Parameters<typeof PDFDocument.load>[1]);
  const info = raw.context.lookup(raw.context.trailerInfo.Info) as PDFDict;
  const t = (info.get(PDFName.of('Title')) as PDFHexString).asBytes(), su = (info.get(PDFName.of('Subject')) as PDFHexString).asBytes();
  assert.notDeepEqual(Array.from(t.subarray(0, 16)), Array.from(su.subarray(0, 16)), 'IVs diferentes');
  assert.notDeepEqual(Array.from(t.subarray(16, 32)), Array.from(su.subarray(16, 32)), '1º bloco cifrado diferente');
  const meta = (await (await open(out, 'usr-1')).getMetadata()).info as { Title?: string; Subject?: string };
  assert.equal(meta.Title, igual); assert.equal(meta.Subject, igual);
});

await test('G53: produtor neutro (leitorpdf) em TODAS as saídas; nada de pdf-lib', async () => {
  const src = await makeDoc(2); // criado pelo pdf-lib: Producer "pdf-lib (...)"
  const locked = await protectImpl(src, { userPassword: 'usr-1' });
  const saidas: [string, Uint8Array, string?][] = [
    ['editar', await applyEditsImpl(src, nota('x'))],
    ['organizar', await reorganizeImpl(src, [{ src: 1 }])],
    ['dividir', (await splitImpl(src, [[0], [1]]))[0]],
    ['juntar', await mergeImpl([{ bytes: src }, { bytes: await makeDoc(1) }])],
    ['comprimir', await compressWith(await makeDoc(2, { junkOn: 0 }), 'high', {}, async () => null)],
    ['proteger', locked, 'usr-1'],
    ['editar cifrado', await applyEditsImpl(locked, nota('y'), { password: 'usr-1' }), 'usr-1'],
    ['imagens', await imagesToPdfImpl([new Blob([makeJpeg(8, 8)])], { pageSize: 'a4' })],
  ];
  for (const [quem, out, pw] of saidas) {
    const info = (await (await open(out, pw)).getMetadata()).info as { Producer?: string; Creator?: string };
    assert.equal(info.Producer, 'leitorpdf', `${quem}: Producer`);
    assert.ok(!/pdf-lib/i.test(info.Creator ?? ''), `${quem}: Creator sem pdf-lib (${info.Creator})`);
    if (!pw) assert.ok(!/pdf-lib/i.test(await tudoDecodificado(out)), `${quem}: sem "pdf-lib" no arquivo`); // cifrado: o Info já foi conferido acima
  }
  const merged = await PDFDocument.load(saidas[3][1], { updateMetadata: false });
  assert.equal(merged.getModificationDate(), undefined, 'juntar: sem ModDate');
});

await test('A-08: objeto que o pdf-lib não lê (PDFInvalidObject) com ação ativa vira null em toda saída; lixo inofensivo fica', async () => {
  const { montarCru } = await import('./malicioso/gerar.ts');
  const L1 = (s: string) => Uint8Array.from(Buffer.from(s, 'latin1'));
  const base = (cat: string, extra: [number, Uint8Array][]) => montarCru([
    [1, L1(`<< /Type /Catalog /Pages 2 0 R ${cat} >>`)], [2, L1('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')],
    [3, L1('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [8 0 R] >>')],
    [8, L1('<< /Type /Annot /Subtype /Link /Rect [0 0 50 50] /A 9 0 R >>')], ...extra,
  ]);
  // prova do parecer (seção 8.3): o "]" solto faz o pdf-lib guardar o objeto cru; o pdf.js o lê
  const variantes: [string, Uint8Array][] = [
    ['JS no /OpenAction', base('/OpenAction 5 0 R', [[5, L1('<< /S /JavaScript /JS (app.alert\\(1\\)) ] >>')], [9, L1('<< /S /GoTo /D [3 0 R /Fit] >>')]])],
    ['nome com #xx minúsculo', base('/OpenAction 5 0 R', [[5, L1('<< /S /#4aava#53cript /#4aS (app.alert\\(2\\)) ] >>')], [9, L1('<< /S /GoTo /D [3 0 R /Fit] >>')]])],
    ['/S indireto num objeto ilegível', base('', [[9, L1('<< /S 10 0 R /F (calc.exe) >>')], [10, L1('/Launch ]')]])],
    ['/AA ilegível no link', base('', [[9, L1('<< /S /GoTo /D [3 0 R /Fit] /Next 11 0 R >>')], [11, L1('<< /S /JavaScript /JS (app.alert\\(3\\)) %(]\n] >>')]])],
  ];
  for (const [nome, src] of variantes) {
    const saidas: [string, Uint8Array][] = [
      ['editar', await applyEditsImpl(src, nota('n'))],
      ['organizar', await reorganizeImpl(src, [{ src: 0 }])],
      ['comprimir', await compressWith(src, 'high', {}, async () => null)],
    ];
    for (const [quem, out] of saidas) {
      assert.equal(await (await open(out)).getJSActions(), null, `${nome} / ${quem}: o pdf.js não vê scripts`);
      const cru = Buffer.from(out).toString('latin1');
      assert.ok(!/app\.alert|calc\.exe/.test(cru), `${nome} / ${quem}: nada ativo nos bytes crus`); // um /Launch solto, sem /S apontando para ele, é inofensivo
      assert.notEqual(out, src, `${quem}: não devolveu o original`);
    }
  }
  // lixo inofensivo: objeto ilegível sem sinal de ação (ex.: dicionário de fonte com um "]" solto) fica como veio
  const inofensivo = base('', [[9, L1('<< /S /GoTo /D [3 0 R /Fit] >>')], [12, L1('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ] >>')]]);
  const d = await PDFDocument.load(inofensivo, { updateMetadata: false });
  assert.equal(stripActive(d), 0, 'nada a neutralizar');
  assert.ok(Buffer.from(await d.save()).toString('latin1').includes('/BaseFont /Helvetica ]'), 'o objeto inofensivo foi regravado como veio');
});

await test('A-12: NUL e os outros espaços/delimitadores do PDF terminam o nome no invalidIsActive (também em #xx); prova do parecer 9.3', async () => {
  const { montarCru } = await import('./malicioso/gerar.ts');
  const L1 = (s: string) => Uint8Array.from(Buffer.from(s, 'latin1'));
  // unidade: espaço em branco do PDF (00 09 0A 0C 0D 20) e delimitadores ( ) < > [ ] { } / % terminam o nome
  for (const sep of ['\x00', '\t', '\n', '\f', '\r', ' ', '(', ')', '<', '>', '[', ']', '{', '}', '/', '%']) {
    assert.ok(bytesHaveActiveSignal(L1(`<< /S /JavaScript${sep}`)), `/JavaScript seguido de ${JSON.stringify(sep)}`);
    assert.ok(bytesHaveActiveSignal(L1(`/JS${sep}x`)), `/JS seguido de ${JSON.stringify(sep)}`);
  }
  assert.ok(bytesHaveActiveSignal(L1('/#4Aava#53cript\x00')), '#xx decodificado e NUL depois');
  assert.ok(bytesHaveActiveSignal(L1('/J#53#00 (x)')), '#00 decodificado na ponta (comparado sem ele)');
  assert.ok(bytesHaveActiveSignal(L1('<< /S\x009%c\n0\x00R >>')), '/S + referência com NUL e comentário no meio');
  assert.ok(!bytesHaveActiveSignal(L1('<< /JavaScriptX /JSON /S /GoTo /D [3 0 R /Fit] /Subtype /Type1 >>')), 'nomes parecidos não contam');
  // ponta a ponta: a prova do Sentinela (NUL depois dos dois nomes) e as variantes com um NUL só
  const base = (corpo: string) => montarCru([
    [1, L1('<< /Type /Catalog /Pages 2 0 R /OpenAction 5 0 R >>')], [2, L1('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')],
    [3, L1('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>')], [5, L1(corpo)],
  ]);
  for (const corpo of [
    '<< /S /JavaScript\x00/JS\x00(app.alert\\(1\\)) ] >>', '<< /S /JavaScript\x00 /JS (app.alert\\(1\\)) ] >>',
    '<< /S /JavaScript /JS\x00(app.alert\\(1\\)) ] >>', '<< /S /JavaScript\f/JS\t(app.alert\\(1\\)) ] >>',
  ]) {
    const src = base(corpo);
    assert.deepEqual(await (await open(src)).getJSActions(), { OpenAction: ['app.alert(1)'] }, 'fixture: o pdf.js vê o script');
    for (const [quem, out] of [
      ['editar', await applyEditsImpl(src, nota('n'))], ['organizar', await reorganizeImpl(src, [{ src: 0 }])],
      ['comprimir', await compressWith(src, 'high', {}, async () => null)],
    ] as [string, Uint8Array][]) {
      assert.equal(await (await open(out)).getJSActions(), null, `${JSON.stringify(corpo)} / ${quem}: o pdf.js não vê scripts`);
      assert.ok(!/app\.alert/.test(Buffer.from(out).toString('latin1')), `${quem}: nada nos bytes crus`);
    }
  }
});

await test('CV6/CV7: objeto ilegível aberto (string, hex, dicionário, lista) vira null; objeto duplicado não faz o comprimir devolver o original', async () => {
  const { montarCru } = await import('./malicioso/gerar.ts');
  const L1 = (s: string) => Uint8Array.from(Buffer.from(s, 'latin1'));
  // unidade
  assert.ok(!bytesAreClosed(L1('<< /D 1 ] /X (')), 'string aberta');
  assert.ok(!bytesAreClosed(L1('<< /D 1 ] /X (a(b)')), 'string com parênteses aninhados sem fechar');
  assert.ok(!bytesAreClosed(L1('<< /D 1 ] /X <41')), 'string hex aberta');
  assert.ok(!bytesAreClosed(L1('<< /D 1 ] /X 1')), 'dicionário aberto');
  assert.ok(!bytesAreClosed(L1('<< /D [ 1 >>')), 'lista aberta (">>" não fecha "[")');
  assert.ok(bytesAreClosed(L1('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ] >>')), 'fechador solto é ignorado');
  assert.ok(bytesAreClosed(L1('<< /X (a\\)b(c)) /Y <41 42> %( comentário\n >>')), 'escape, aninhamento, hex e comentário');
  assert.ok(bytesAreClosed(L1('<< /Length 3 ] >>\nstream\n(((\nendstream')), 'depois de "stream" é conteúdo (qualquer byte)');
  // ponta a ponta: o stream seguinte fecha a string e traz a ação (o conteúdo de stream não passa pelo saneamento)
  const comStream = (aberto: string, dados: string) => montarCru([
    [1, L1('<< /Type /Catalog /Pages 2 0 R /OpenAction 5 0 R >>')], [2, L1('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')],
    [3, L1('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /X 6 0 R >>')], [5, L1(aberto)],
    [6, L1(`<< /Length ${dados.length} >>\nstream\n${dados}\nendstream`)],
  ]);
  for (const src of [comStream('<< /D 1 ] /X (', ') /S /JavaScript /JS (app.alert\\(1\\)) >>'), comStream('<< /D 1 ] /X <41', '> /S /JavaScript /JS (app.alert\\(1\\)) >>')]) {
    assert.deepEqual(await (await open(src)).getJSActions(), { OpenAction: ['app.alert(1)'] }, 'fixture: o pdf.js atravessa o objeto');
    for (const [quem, out] of [
      ['editar', await applyEditsImpl(src, nota('n'))], ['organizar', await reorganizeImpl(src, [{ src: 0 }])],
      ['comprimir', await compressWith(src, 'high', {}, async () => null)],
    ] as [string, Uint8Array][]) assert.equal(await (await open(out)).getJSActions(), null, `${quem}: o pdf.js não vê scripts`);
  }
  // CV7: a xref aponta para a 1ª definição do objeto 5 (ativa); o pdf-lib fica com a 2ª (inerte) e conta 0 pontos
  const s = Buffer.from(montarCru([
    [1, L1('<< /Type /Catalog /Pages 2 0 R /OpenAction 5 0 R >>')], [2, L1('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')],
    [3, L1('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>')], [5, L1('<< /S /JavaScript /JS (app.alert\\(1\\)) >>')],
  ])).toString('latin1');
  const i = s.lastIndexOf('xref\n'), extra = '5 0 obj\n<< /S /GoTo /D [3 0 R /Fit] >>\nendobj\n';
  const dup = L1(s.slice(0, i) + extra + s.slice(i).replace(/startxref\n(\d+)/, (_, n: string) => `startxref\n${Number(n) + extra.length}`));
  assert.deepEqual(await (await open(dup)).getJSActions(), { OpenAction: ['app.alert(1)'] }, 'fixture CV7');
  const c = await compressWith(dup, 'high', {}, async () => null);
  assert.notDeepEqual(c, dup, 'não devolveu o original');
  assert.equal(await (await open(c)).getJSActions(), null, 'comprimir: o pdf.js não vê scripts');
  // nome solto de ação ativa (alvo de /S indireto) também sai
  const nomeSolto = await PDFDocument.load(montarCru([
    [1, L1('<< /Type /Catalog /Pages 2 0 R >>')], [2, L1('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')],
    [3, L1('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>')], [7, L1('/JavaScript')],
  ]), { updateMetadata: false });
  assert.equal(stripActive(nomeSolto), 1, 'nome solto /JavaScript neutralizado');
  assert.ok(!Buffer.from(await nomeSolto.save({ useObjectStreams: false })).toString('latin1').includes('/JavaScript'), 'sem /JavaScript nos bytes');
});

/* ---------- Fase B (Tito, OS-B1) ---------- */
/** JPEG pesado (enchimento) cujo SOF declara `sw`×`sh`; no dicionário do PDF vai `dw`×`dh`. */
async function pdfComJpeg(sw: number, sh: number, dw = sw, dh = sh, pagina = 14400): Promise<Uint8Array> {
  const jpeg = makeJpeg(16, 8, undefined, 120_000);
  const sof = jpeg.findIndex((b, i) => b === 0xff && jpeg[i + 1] === 0xc0);
  jpeg.set([...u16be(sh), ...u16be(sw)], sof + 5);
  const doc = await PDFDocument.create();
  const img = await doc.embedJpg(makeJpeg(16, 8, undefined, 120_000));
  doc.addPage([pagina, pagina]).drawImage(img, { x: 0, y: 0, width: pagina, height: pagina });
  await img.embed();
  const d = doc.context.obj({ Type: 'XObject', Subtype: 'Image', Width: dw, Height: dh, BitsPerComponent: 8, ColorSpace: 'DeviceGray', Filter: 'DCTDecode' }) as PDFDict;
  doc.context.assign(img.ref, PDFRawStream.of(d, jpeg));
  return doc.save();
}

await test('G11: teto de 40 MP por imagem no comprimir (dicionário e SOF); abaixo dele recodifica normalmente', async () => {
  assert.equal(MAX_IMAGE_PIXELS, 40_000_000);
  assert.deepEqual(jpegSize(makeJpeg(16, 8, 6, 70_000)), { w: 16, h: 8 }, 'SOF depois de APP1 e de comentário grande');
  assert.equal(jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), null);
  assert.equal(jpegSize(new Uint8Array([1, 2, 3])), null);
  assert.ok(withinPixelCap(8000, 5000, makeJpeg(16, 8)));
  assert.ok(!withinPixelCap(8000, 5001, makeJpeg(16, 8)));
  assert.ok(!withinPixelCap(NaN, 10, makeJpeg(16, 8)), 'NaN não passa');
  const pedidos: number[][] = [];
  const codec = async (_j: Uint8Array, w: number, h: number) => { pedidos.push([w, h]); return makeJpeg(w, h); };
  for (const [nome, b] of [
    ['dicionário 60000×60000 (caso do Corvo)', await pdfComJpeg(60000, 60000)],
    ['dicionário pequeno, SOF 60000×60000', await pdfComJpeg(60000, 60000, 1600, 1200)],
    ['dicionário 60000×60000, SOF pequeno', await pdfComJpeg(1600, 1200, 60000, 60000)],
  ] as const) {
    pedidos.length = 0;
    const out = await compressWith(b, 'high', {}, codec);
    assert.deepEqual(pedidos, [], `${nome}: nada pedido ao codec`);
    assert.equal((await open(out)).numPages, 1, `${nome}: saída abre`);
  }
  // no teto (dicionário e SOF 8000×5000, página de 600 pt) continua indo ao codec
  pedidos.length = 0;
  await compressWith(await pdfComJpeg(8000, 5000, 8000, 5000, 400), 'high', {}, codec);
  assert.equal(pedidos.length, 1, '40 MP exatos: recodifica');
  assert.ok(pedidos[0][0] * pedidos[0][1] <= MAX_IMAGE_PIXELS);
});

await test('G10: xref stream com /Size e /Index maiores que os dados é cortado ao que cabe (sem 2³¹ entradas)', async () => {
  const ctx = (await PDFDocument.create()).context;
  const xr = (dict: Record<string, unknown>, n: number) => PDFRawStream.of(ctx.obj({ Type: 'XRef', ...dict } as never) as PDFDict, new Uint8Array(n));
  const idx = (s: PDFRawStream) => (s.dict.lookup(PDFName.of('Index')) as unknown as { asArray(): { asNumber(): number }[] }).asArray().map(x => x.asNumber());
  assert.deepEqual(idx(boundedXRef(xr({ Size: 2147483647, Index: [0, 2147483647], W: [4, 4, 4] }, 12))), [0, 1], 'caso do Corvo: 1 linha de 12 bytes');
  assert.deepEqual(idx(boundedXRef(xr({ Size: 2147483647, W: [1, 2, 1] }, 40))), [0, 10], 'sem /Index: /Size cortado');
  assert.deepEqual(idx(boundedXRef(xr({ Index: [0, 5, 10, 2147483647], W: [1, 2, 1] }, 24))), [0, 5, 10, 1], 'subseções somadas');
  assert.deepEqual(idx(boundedXRef(xr({ Index: [0, 3, -1, 2], W: [1, 2, 1] }, 400))), [0, 3], 'número negativo encerra a lista');
  assert.deepEqual(idx(boundedXRef(xr({ Size: 9, W: [0, 0, 0] }, 400))), [0, 0], 'linha de 0 byte: nada a ler');
  assert.deepEqual(idx(boundedXRef(xr({ Size: 9, W: [-4, 2.5, 1] }, 400))), [0, 9], 'larguras inválidas viram 0');
  assert.deepEqual(idx(boundedXRef(xr({ Size: 2 ** 30, W: [0, 1, 0] }, MAX_XREF_ENTRIES + 10))), [0, MAX_XREF_ENTRIES], 'teto de 1 milhão');
  // xref stream legítimo (pdf-lib com object streams) continua abrindo igual
  const legit = await (await PDFDocument.load(await makeDoc(3))).save({ useObjectStreams: true });
  assert.equal((await PDFDocument.load(legit)).getPageCount(), 3);
  assert.equal((await reorganizeImpl(legit, [{ src: 2 }, { src: 0 }])).length > 0, true);
});

await test('G39: normalizeRotate segue o pdf.js; rotationOf herda e resiste a ciclo; organizar não arredonda 45°', async () => {
  for (const [v, r] of [[0, 0], [90, 90], [180, 180], [270, 270], [360, 0], [450, 90], [-90, 270], [-450, 270], [720, 0],
    [45, 0], [89.5, 0], [135, 0], [NaN, 0], [Infinity, 0], ['90', 0], [null, 0], [undefined, 0]] as [unknown, number][]) {
    assert.equal(normalizeRotate(v), r, `normalizeRotate(${String(v)})`);
  }
  const doc = await PDFDocument.create();
  for (let i = 0; i < 6; i++) doc.addPage([200, 300]);
  const pg = doc.getPages();
  pg[0].node.set(PDFName.of('Rotate'), doc.context.obj(45));
  pg[1].node.set(PDFName.of('Rotate'), doc.context.obj(450));
  pg[2].node.set(PDFName.of('Rotate'), doc.context.obj(-90));
  pg[3].node.set(PDFName.of('Rotate'), PDFName.of('Noventa'));
  pg[4].node.set(PDFName.of('Rotate'), doc.context.register(doc.context.obj(180))); // indireto
  doc.catalog.Pages().set(PDFName.of('Rotate'), doc.context.obj(270)); // pg[5] herda da raiz
  assert.deepEqual(pg.map(rotationOf), [0, 90, 270, 0, 180, 270]);
  const bytes = await doc.save({ useObjectStreams: false });
  const vis = async (b: Uint8Array) => { const p = await open(b); const out: number[] = []; for (let i = 1; i <= p.numPages; i++) out.push((await p.getPage(i)).rotate); return out; };
  assert.deepEqual(await vis(bytes), [0, 90, 270, 0, 180, 270], 'pdf.js vê o mesmo que rotationOf');
  const out = await reorganizeImpl(bytes, pg.map((_, src) => ({ src, rotate: 90 })));
  assert.deepEqual(await vis(out), [90, 180, 0, 90, 270, 0], 'girar +90: 45° conta como 0 (antes virava 180)');
  // ciclo de /Parent: não trava, vale 0
  const c = await PDFDocument.create(); const p = c.addPage();
  const a = c.context.register(c.context.obj({})), b = c.context.register(c.context.obj({ Parent: a }));
  (c.context.lookup(a) as PDFDict).set(PDFName.of('Parent'), b);
  const leaf = c.context.obj({ Type: 'Page', Parent: b }) as PDFDict;
  assert.equal(rotationOf({ node: leaf, doc: c } as never), 0);
  assert.equal(rotationOf(p), 0);
});

await test('G39/D68: /Rotate escrito como string do PDF segue o pdf.js (coage para número)', async () => {
  for (const [v, r] of [[PDFString.of('90'), 90], [PDFHexString.of('313830'), 180], [PDFHexString.fromText('180'), 0], [PDFString.of('450'), 90], [PDFString.of('-90'), 270],
    [PDFString.of('45'), 0], [PDFString.of(''), 0], [PDFString.of('abc'), 0], [PDFString.of('1e400'), 0]] as [unknown, number][]) {
    assert.equal(normalizeRotate(v), r, `normalizeRotate(${String(v)})`);
  }
  const doc = await PDFDocument.create();
  const vals = [PDFString.of('90'), PDFHexString.of('323730'), PDFString.of('-90'), PDFString.of('45'), PDFString.of('x'), PDFHexString.fromText('90')];
  vals.forEach(v => doc.addPage([200, 300]).node.set(PDFName.of('Rotate'), v));
  assert.deepEqual(doc.getPages().map(rotationOf), [90, 270, 270, 0, 0, 0]); // UTF-16 com BOM: pdf.js não decodifica → 0
  const p = await open(await doc.save({ useObjectStreams: false })); const vis: number[] = [];
  for (let i = 1; i <= p.numPages; i++) vis.push(Number((await p.getPage(i)).rotate));
  assert.deepEqual(vis, [90, 270, 270, 0, 0, 0], 'pdf.js vê o mesmo que rotationOf');
});

await test('G89: R5/R6 "só dono" (usuário vazio) aberto sem senha mantém a senha de dono original em toda saída', async () => {
  const d = await PDFDocument.create({ updateMetadata: false });
  const font = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 2; i++) d.addPage([595, 842]).drawText(`Página ${i + 1}`, { x: 50, y: 700, size: 18, font });
  d.context.header = PDFHeader.forVersion(1, '7ext3' as unknown as number);
  d.encrypt({ userPassword: '', ownerPassword: 'autor-dono-9', permissions: { modifying: false } } as Parameters<typeof d.encrypt>[0]);
  const src = await d.save({ useObjectStreams: false });
  const P0 = (await encOf(src))!.P;
  for (const [quem, out] of [
    ['editar', await applyEditsImpl(src, nota('Olá'))],
    ['organizar', await reorganizeImpl(src, [{ src: 1 }, { src: 0 }])],
    ['comprimir', await compressWith(src, 'high', {}, async () => null)],
  ] as const) {
    assert.equal((await encOf(out))?.P, P0, `${quem}: mesmo /P`);
    assert.equal(await kindOf(out, ''), 'user', `${quem}: abre sem senha`);
    assert.equal(await kindOf(out, 'autor-dono-9'), 'owner', `${quem}: a senha de dono do autor continua valendo`);
    assert.match(await pageText(await open(out, 'autor-dono-9'), 1), /Página/, `${quem}: legível com a senha de dono`);
  }
});

await test('G45: senha de proteção com no mínimo 6 caracteres e não só espaços (tela); núcleo mantém a regra técnica', async () => {
  assert.match(passwordProblem('abcde') ?? '', /pelo menos 6/);
  assert.equal(passwordProblem('abcdef'), null);
  assert.match(passwordProblem('      ') ?? '', /só espaços/);
  assert.match(passwordProblem('        ') ?? '', /só espaços/);
  assert.equal(passwordProblem(' a b c '), null, 'espaços com letras valem');
  assert.match(passwordProblem('ação123') ?? '', /sem acento/);
  assert.match(passwordProblem('a'.repeat(128)) ?? '', /no máximo 127/);
  assert.equal(passwordTechProblem('abcd'), null, 'núcleo: 4 caracteres ainda passam (a política é da tela)');
  assert.match(passwordTechProblem('abc') ?? '', /pelo menos 4/);
});

await test('G90: Juntar reconhece PDF "só dono" com restrições pelo getPermissions do pdf.js', async () => {
  assert.equal(hasRestrictions(null), false, 'sem cifra');
  assert.equal(hasRestrictions([0x04, 0x08, 0x10, 0x20, 0x100, 0x200, 0x400, 0x800]), false, 'tudo permitido');
  assert.equal(hasRestrictions([0x04, 0x10, 0x20, 0x100, 0x200, 0x400, 0x800]), true, 'sem alterar');
  // fixture real: só dono, sem permissão de alterar; o pdf.js abre sem senha e informa a restrição
  const own = await cifrado('1.6', '', 'own-1');
  const pdf = await open(own);
  assert.equal(hasRestrictions(await pdf.getPermissions()), true);
  assert.equal(hasRestrictions(await (await open(await makeDoc(1))).getPermissions()), false);
});

await test('A-17: comprimir devolve SEMPRE a saída regravada; ação ativa num ObjStm com cópia inerte solta não sobrevive', async () => {
  const d = await PDFDocument.create({ updateMetadata: false });
  d.addPage([200, 200]);
  const js = d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFString.of('app.alert(17)') }));
  d.catalog.set(PDFName.of('OpenAction'), js);
  const base = Buffer.from(await d.save({ useObjectStreams: true })).toString('latin1');
  assert.ok(!base.includes('app.alert'), 'fixture: o JS está só dentro do ObjStm comprimido');
  // definição inerte do MESMO objeto, solta, antes do startxref: o pdf-lib (lê em sequência) fica com ela; o pdf.js
  // (segue a xref stream) fica com a ativa, no ObjStm
  const i = base.lastIndexOf('startxref');
  const hostil = Buffer.from(base.slice(0, i) + `${js.objectNumber} 0 obj\n<< /S /GoTo /D [0 /Fit] >>\nendobj\n` + base.slice(i), 'latin1');
  const src = new Uint8Array(hostil);
  assert.deepEqual(await (await open(src)).getJSActions(), { OpenAction: ['app.alert(17)'] }, 'fixture: o pdf.js vê o script');
  const out = await compressWith(src, 'high', {}, async () => null);
  assert.notEqual(out, src, 'não devolveu o original');
  assert.equal(await (await open(out)).getJSActions(), null, 'saída sem script no pdf.js');
  assert.ok(!(await tudoDecodificado(out)).includes('app.alert'), 'nem nos bytes decodificados');
  // arquivo já compacto: sai regravado mesmo que não diminua (a tela é que não oferece salvar)
  const small = await (await PDFDocument.create()).save();
  const s1 = await compressImpl(small, 'medium');
  assert.notEqual(s1, small);
  assert.equal((await open(s1)).numPages, 1);
});

await test('etapa 2 (D88): símbolos ≥ ≤ ≠ → ← ↑ ↓ ≈ ∞ (campo, texto livre, carimbo) embutem a Literata como TrueType estática e sobrevivem a girar, juntar, comprimir e proteger', async () => {
  const SIM = '≥ ≤ ≠ → ← ↑ ↓ ≈ ∞';
  const d = await PDFDocument.create(); const pg = d.addPage([595, 842]);
  d.getForm().createTextField('obs').addToPage(pg, { x: 50, y: 700, width: 400, height: 24 });
  const id = (k: string) => `sim-${k}`;
  const out = await applyEditsImpl(await d.save(), [
    { id: id('f'), pageIndex: -1, kind: 'formValue', field: 'obs', value: `Campo ${SIM}` },
    { id: id('t'), pageIndex: 0, kind: 'freeText', rect: [50, 600, 545, 630], text: `Livre ${SIM}`, size: 12, color: [0, 0, 0] },
    { id: id('c'), pageIndex: 0, kind: 'stamp', glyph: 'text', rect: [50, 500, 400, 525], text: `Carimbo ${SIM}` },
  ], { flattenForms: true });
  // a fonte embutida: subset da Literata sem as tabelas de variação, com contorno para cada símbolo
  const doc = await PDFDocument.load(out);
  const files = [...doc.context.enumerateIndirectObjects()].map(([, o]) => (o instanceof PDFDict ? o.get(PDFName.of('FontFile2')) : undefined)).filter(Boolean);
  assert.equal(files.length, 1, 'uma só fonte embutida (Literata)');
  const sub = fontkit.create(Buffer.from(decodePDFRawStream(doc.context.lookup(files[0]!) as PDFRawStream).decode())) as unknown as
    { directory: { tables: Record<string, unknown> }; numGlyphs: number; getGlyph(g: number): { path: { commands: unknown[] }; advanceWidth: number } };
  for (const t of ['fvar', 'gvar', 'HVAR', 'avar']) assert.ok(!(t in sub.directory.tables), `subset sem a tabela ${t}`);
  let desenhados = 0;
  for (let g = 1; g < sub.numGlyphs; g++) { const gl = sub.getGlyph(g); if (gl.path.commands.length) { desenhados++; assert.ok(gl.advanceWidth > 0); } }
  assert.ok(desenhados >= 9, `glifos com contorno no subset: ${desenhados}`);
  assert.match(Buffer.from(out).toString('latin1'), /\/BaseFont \/\S*Literata/);
  const conferir = async (b: Uint8Array, quem: string, pw?: string) => {
    const pdf = await pdfjs.getDocument({ data: b.slice(), password: pw, isEvalSupported: false,
      standardFontDataUrl: new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname }).promise;
    for (let n = 1; n <= pdf.numPages; n++) {
      const pagina = await pdf.getPage(n);
      const txt = (await pagina.getTextContent()).items.map(i => ('str' in i ? i.str : '')).join(' ');
      if (!txt.includes('Carimbo')) continue;
      for (const k of ['Campo', 'Carimbo']) assert.ok(txt.includes(`${k} ${SIM}`), `${quem}: "${k}" relido com os símbolos (${txt})`);
      // glifos que existem na fonte embutida (isInFont; uma fonte sem as setas, como a Atkinson, falha aqui)
      const ops = await pagina.getOperatorList();
      const vistos = new Set<string>();
      ops.fnArray.forEach((fn, i) => { if (fn === pdfjs.OPS.showText) for (const g of ops.argsArray[i][0]) if (g?.unicode && g.isInFont) vistos.add(g.unicode); });
      for (const c of SIM.replace(/ /g, '')) assert.ok(vistos.has(c), `${quem}: glifo ${c} desenhado`);
      return;
    }
    assert.fail(`${quem}: página com o carimbo não encontrada`);
  };
  await conferir(out, 'editado');
  await conferir(await reorganizeImpl(out, [{ src: 0, rotate: 90 }]), 'girado');
  await conferir(await mergeImpl([{ bytes: await makeDoc(1) }, { bytes: out }]), 'juntado');
  await conferir(await compressWith(out, 'high', {}, async () => null), 'comprimido');
  await conferir(await protectImpl(out, { userPassword: 'senha-1' }), 'protegido', 'senha-1');
});

console.log(`OK: ${passed} testes de ferramentas (WP4).`);

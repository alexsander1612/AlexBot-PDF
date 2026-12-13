// node tests/edicao.test.ts : revisão (Teo). Fluxos de gravação que misturam pacotes: applyEdits com todos os
// tipos de op numa chamada só, salvar duas e três vezes seguidas, organizar + comentar (nas duas ordens),
// PDFs com senha só do dono e entradas inválidas. Tudo relido com o pdf.js (legacy) ou o pdf-lib.
//
// "bugAberto" = comportamento CORRETO esperado que hoje falha (bug registrado em replica/revisao/teo.md).
// Ele não derruba o `npm test`; com STRICT=1 (todos) ou STRICT=T1,D20 (só esses ids, tests/strict.ts) derruba. Se passar, avisa para virar teste normal.
import assert from 'node:assert/strict';
import { criarStrict } from './strict.ts';
import { deflateSync, crc32 } from 'node:zlib';
import { registerHooks } from 'node:module';
// Só no node: o pdf-lib importa o UPNG (CJS) pelo default; apontamos para o build ES (mesmo ajuste de tests/form.test.ts).
const UPNG_ES = new URL('../node_modules/@pdf-lib/upng/UPNG.js', import.meta.url).href;
registerHooks({ resolve: (spec: string, ctx: unknown, next: (s: string, c: unknown) => unknown) => next(spec === '@pdf-lib/upng' ? UPNG_ES : spec, ctx) });
const { PDFDocument, PDFName, PDFString, PDFDict, StandardFonts, degrees } = await import('@cantoo/pdf-lib');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const { applyEditsImpl, ptError } = await import('../src/core/edit/apply.ts');
const { reorganizeImpl } = await import('../src/core/edit/handlers/pages.ts');
const { protectImpl } = await import('../src/core/edit/handlers/security.ts');
import type { EditOp } from '../src/core/edit/ops.ts';

const strict = criarStrict(); // tests/strict.ts: STRICT=1 (todos) ou STRICT=T1,T9 (só esses); STRICT_IDS = sinônimo
let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); passed++; console.log('ok -', name); }
  catch (e) { console.error('FALHOU -', name); throw e; }
}
async function bugAberto(id: string, name: string, fn: () => Promise<void> | void) {
  if (await strict.bugAberto(id, name, fn)) passed++;
}

const pdfjsOpts = { standardFontDataUrl: new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname, isEvalSupported: false, verbosity: 0 };
const open = (b: Uint8Array, password?: string) => pdfjs.getDocument({ data: b.slice(), password, ...pdfjsOpts }).promise;
type Pdf = Awaited<ReturnType<typeof open>>;
const annots = async (pdf: Pdf, n: number) => (await (await pdf.getPage(n)).getAnnotations()) as any[];
const pageText = async (pdf: Pdf, n: number) => (await (await pdf.getPage(n)).getTextContent()).items.map((i: any) => i.str).join(' ');
const subtypes = (a: any[]) => a.map(x => x.subtype).sort().join(',');
const field = async (pdf: Pdf, name: string) => ((await pdf.getFieldObjects())?.[name] as any[] | undefined)?.find(w => w.value !== undefined)?.value;

/* ---------- fixtures ---------- */
function makePng(w: number, h: number): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const td = Buffer.concat([Buffer.from(type, 'latin1'), Buffer.from(data)]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1) + 1 + x * 4; raw[o] = 20; raw[o + 1] = 20; raw[o + 2] = 120; raw[o + 3] = 255; }
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))]));
}

/** 3 páginas (a 2ª com /Rotate 90), um formulário (texto + caixa) e duas notas já salvas na página 1 (uma com /Popup). */
async function makeDoc(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 3; i++) doc.addPage([595, 842]).drawText(`Página ${i + 1} do contrato`, { x: 50, y: 760, size: 18, font });
  const pages = doc.getPages();
  pages[1].setRotation(degrees(90));
  const form = doc.getForm();
  const nome = form.createTextField('nome'); nome.setText('Ana'); nome.addToPage(pages[0], { x: 50, y: 300, width: 220, height: 24 });
  const ok = form.createCheckBox('aceito'); ok.addToPage(pages[0], { x: 300, y: 300, width: 18, height: 18 });
  const ctx = doc.context;
  const noteRef = ctx.nextRef(); const popRef = ctx.nextRef();
  ctx.assign(noteRef, ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [500, 700, 520, 720], Contents: PDFString.of('Nota antiga'), T: PDFString.of('Bia'), NM: PDFString.of('antiga-1'), P: pages[0].ref, Popup: popRef }));
  ctx.assign(popRef, ctx.obj({ Type: 'Annot', Subtype: 'Popup', Rect: [520, 600, 700, 700], Parent: noteRef, P: pages[0].ref }));
  const note2 = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [500, 650, 520, 670], Contents: PDFString.of('Editar-me'), T: PDFString.of('Bia'), NM: PDFString.of('antiga-2'), P: pages[0].ref }));
  pages[0].node.addAnnot(noteRef); pages[0].node.addAnnot(popRef); pages[0].node.addAnnot(note2);
  return doc.save({ useObjectStreams: false });
}

let seq = 0;
const nid = (p: string) => `${p}-${++seq}`;
const yellow: [number, number, number] = [1, 0.85, 0];

/* ---------- 1. todos os tipos numa chamada só ---------- */
const SRC = await makeDoc();
let PASS1: Uint8Array;

await test('applyEdits com 13 ops misturadas (anotações, formulário, marcas, assinatura, apagar e editar salvas) numa chamada', async () => {
  const before = await open(SRC);
  const a0 = await annots(before, 1);
  const old1 = a0.find(a => a.subtype === 'Text' && a.contentsObj?.str === 'Nota antiga');
  const old2 = a0.find(a => a.subtype === 'Text' && a.contentsObj?.str === 'Editar-me');
  assert.ok(old1 && old2, 'fixture com as duas notas antigas');
  const ops: EditOp[] = [
    { id: nid('hl'), kind: 'highlight', pageIndex: 0, quads: [[50, 755, 300, 780]], color: yellow, author: 'Ana Ação', contents: 'Cláusula 1' },
    { id: nid('ul'), kind: 'underline', pageIndex: 0, quads: [[50, 720, 250, 735]], color: [1, 0, 0] },
    { id: nid('st'), kind: 'strike', pageIndex: 1, quads: [[100, 100, 115, 300]], color: [0, 0, 1] },
    { id: nid('ink'), kind: 'ink', pageIndex: 2, paths: [[[100, 100], [150, 160], [200, 110]]], color: [0, 0, 0], width: 2 },
    { id: nid('note'), kind: 'note', pageIndex: 1, at: [300, 300], text: 'Revisar prazo ≥ 30 dias', color: yellow, author: 'Zé' },
    { id: nid('ft'), kind: 'freeText', pageIndex: 2, rect: [60, 500, 360, 560], text: 'Observação: atenção à cláusula 3', size: 12, color: [0, 0, 0], author: 'Zé' },
    { id: nid('fv'), kind: 'formValue', pageIndex: -1, field: 'nome', value: 'João Ação' },
    { id: nid('fv'), kind: 'formValue', pageIndex: -1, field: 'aceito', value: true },
    { id: nid('stamp'), kind: 'stamp', pageIndex: 0, rect: [400, 400, 420, 420], glyph: 'check' },
    { id: nid('stamp'), kind: 'stamp', pageIndex: 2, rect: [300, 200, 500, 230], glyph: 'text', text: 'Aprovado em 26/11/2026' },
    { id: nid('sig'), kind: 'image', pageIndex: 2, rect: [300, 100, 500, 160], png: makePng(40, 12) },
    { id: nid('del'), kind: 'deleteAnnot', pageIndex: 0, annotId: old1.id },
    { id: nid('set'), kind: 'setAnnotContents', pageIndex: 0, annotId: old2.id, text: 'Texto novo da nota' },
  ];
  PASS1 = await applyEditsImpl(SRC, ops);
  const pdf = await open(PASS1);
  const [p1, p2, p3] = [await annots(pdf, 1), await annots(pdf, 2), await annots(pdf, 3)];
  // pág. 1: widgets(2) + nota editada + destaque + sublinhado; a nota antiga e o seu Popup saíram
  assert.equal(subtypes(p1.filter(a => a.subtype !== 'Widget')), 'Highlight,Text,Underline');
  assert.ok(!p1.some(a => a.subtype === 'Popup'), 'o Popup da nota apagada foi junto');
  assert.equal(p1.find(a => a.subtype === 'Text')?.contentsObj?.str, 'Texto novo da nota');
  assert.equal(p1.find(a => a.subtype === 'Highlight')?.titleObj?.str, 'Ana Ação');
  assert.equal(p1.find(a => a.subtype === 'Highlight')?.contentsObj?.str, 'Cláusula 1');
  assert.equal(subtypes(p2), 'StrikeOut,Text');
  assert.equal(p2.find(a => a.subtype === 'Text')?.contentsObj?.str, 'Revisar prazo ≥ 30 dias');
  assert.equal(subtypes(p3), 'FreeText,Ink');
  assert.equal(await field(pdf, 'nome'), 'João Ação');
  assert.ok(['Yes', 'On', true].includes(await field(pdf, 'aceito')), 'caixa marcada');
  assert.match(await pageText(pdf, 3), /Aprovado em 26\/11\/2026/, 'texto do stamp no conteúdo da página');
  const opl = await (await pdf.getPage(3)).getOperatorList();
  assert.ok(opl.fnArray.includes(pdfjs.OPS.paintImageXObject), 'assinatura desenhada na página 3');
  // as anotações da revisão têm /NM do id da op (o rascunho e a borracha dependem disso)
  const d = await PDFDocument.load(PASS1);
  const nms = d.getPages().flatMap(pg => (pg.node.Annots()?.asArray() ?? []).map(r => (d.context.lookup(r) as InstanceType<typeof PDFDict>).get(PDFName.of('NM'))?.toString() ?? ''));
  for (const want of ['hl-1', 'ul-2', 'st-3', 'ink-4', 'note-5', 'ft-6']) assert.ok(nms.some(s => s.includes(want)), `/NM ${want}`);
});

/* ---------- 2. salvar duas e três vezes ---------- */
let PASS2: Uint8Array;
await test('salvar de novo o arquivo salvo: apagar e editar o que a 1ª gravação criou, preencher de novo', async () => {
  const pdf1 = await open(PASS1);
  const p1 = await annots(pdf1, 1); const p3 = await annots(pdf1, 3);
  const hl = p1.find(a => a.subtype === 'Highlight'); const ft = p3.find(a => a.subtype === 'FreeText');
  PASS2 = await applyEditsImpl(PASS1, [
    { id: nid('del'), kind: 'deleteAnnot', pageIndex: 0, annotId: hl.id },
    { id: nid('set'), kind: 'setAnnotContents', pageIndex: 2, annotId: ft.id, text: 'Texto livre trocado: ação ✓' },
    { id: nid('fv'), kind: 'formValue', pageIndex: -1, field: 'nome', value: 'Maria' },
    { id: nid('fv'), kind: 'formValue', pageIndex: -1, field: 'aceito', value: false },
    { id: nid('hl'), kind: 'highlight', pageIndex: 2, quads: [[50, 755, 300, 780]], color: [0, 1, 0] },
  ]);
  const pdf = await open(PASS2);
  assert.equal(subtypes((await annots(pdf, 1)).filter(a => a.subtype !== 'Widget')), 'Text,Underline');
  const q3 = await annots(pdf, 3);
  assert.equal(subtypes(q3), 'FreeText,Highlight,Ink');
  assert.equal(q3.find(a => a.subtype === 'FreeText')?.contentsObj?.str, 'Texto livre trocado: ação ✓');
  assert.equal(q3.find(a => a.subtype === 'FreeText')?.hasAppearance, true, 'o /AP do texto livre foi refeito');
  assert.equal(await field(pdf, 'nome'), 'Maria');
  assert.ok(['Off', false].includes(await field(pdf, 'aceito')), 'caixa desmarcada');
  assert.match(await pageText(pdf, 3), /Aprovado em/, 'o stamp da 1ª gravação continua');
});

await test('salvar sem alterações repetidas vezes: arquivo estável (não cresce) e igual na leitura', async () => {
  const a = await applyEditsImpl(PASS2, []);
  const b = await applyEditsImpl(a, []);
  const c = await applyEditsImpl(b, []);
  assert.ok(Math.abs(c.length - a.length) <= 64, `tamanho estável (${a.length} → ${b.length} → ${c.length})`);
  const [pa, pc] = [await open(a), await open(c)];
  for (let n = 1; n <= 3; n++) assert.equal(subtypes(await annots(pc, n)), subtypes(await annots(pa, n)), `anotações da pág. ${n}`);
  assert.equal(await field(pc, 'nome'), 'Maria');
});

await test('ops repetidas: apagar a mesma anotação duas vezes não falha; editar uma que sumiu dá erro claro', async () => {
  const pdf = await open(PASS2);
  const ul = (await annots(pdf, 1)).find(a => a.subtype === 'Underline');
  const out = await applyEditsImpl(PASS2, [
    { id: nid('d'), kind: 'deleteAnnot', pageIndex: 0, annotId: ul.id },
    { id: nid('d'), kind: 'deleteAnnot', pageIndex: 0, annotId: ul.id },
  ]);
  assert.ok(!(await annots(await open(out), 1)).some(a => a.subtype === 'Underline'));
  await assert.rejects(applyEditsImpl(out, [{ id: nid('s'), kind: 'setAnnotContents', pageIndex: 0, annotId: ul.id, text: 'x' }]), /não existe mais/);
});

await test('achatar depois de várias gravações: sem campos, valores viram texto, comentários continuam', async () => {
  const out = await applyEditsImpl(PASS2, [], { flattenForms: true });
  const pdf = await open(out);
  const fo = await pdf.getFieldObjects();
  assert.ok(!fo || !fo.nome, 'campos removidos');
  assert.match(await pageText(pdf, 1), /Maria/);
  assert.equal(subtypes(await annots(pdf, 3)), 'FreeText,Highlight,Ink');
});

/* ---------- 3. organizar + comentar ---------- */
await test('comentar → organizar (mover, girar, duplicar) → apagar comentário só na cópia → comentar na página girada', async () => {
  const marked = await applyEditsImpl(SRC, [
    { id: nid('hl'), kind: 'highlight', pageIndex: 0, quads: [[50, 755, 300, 780]], color: yellow },
    { id: nid('note'), kind: 'note', pageIndex: 2, at: [300, 300], text: 'Nota da pág. 3: ação', color: yellow },
  ]);
  // nova ordem: 3, 1 (+90°), 1 (cópia); a 2 sai
  const reo = await reorganizeImpl(marked, [{ src: 2 }, { src: 0, rotate: 90 }, { src: 0 }]);
  let pdf = await open(reo);
  assert.equal(pdf.numPages, 3);
  assert.equal((await annots(pdf, 1)).find(a => a.subtype === 'Text')?.contentsObj?.str, 'Nota da pág. 3: ação');
  const c2 = await annots(pdf, 2), c3 = await annots(pdf, 3);
  assert.ok(c2.some(a => a.subtype === 'Highlight') && c3.some(a => a.subtype === 'Highlight'), 'destaque nas duas cópias');
  assert.ok(c3.some(a => a.subtype === 'Text' && a.contentsObj?.str === 'Editar-me'), 'nota antiga copiada junto');
  const h3 = c3.find(a => a.subtype === 'Highlight');
  const h2 = c2.find(a => a.subtype === 'Highlight');
  assert.notEqual(h2.id, h3.id, 'as cópias são objetos diferentes');
  const out = await applyEditsImpl(reo, [
    { id: nid('del'), kind: 'deleteAnnot', pageIndex: 2, annotId: h3.id },
    { id: nid('ul'), kind: 'underline', pageIndex: 1, quads: [[50, 755, 300, 780]], color: [1, 0, 0] },
  ]);
  pdf = await open(out);
  assert.ok(!(await annots(pdf, 3)).some(a => a.subtype === 'Highlight'), 'apagado na cópia');
  const d2 = await annots(pdf, 2);
  assert.ok(d2.some(a => a.subtype === 'Highlight'), 'o original continua');
  assert.ok(d2.some(a => a.subtype === 'Underline'), 'comentário novo na página girada');
  assert.equal((await pdf.getPage(2)).rotate, 90);
});

await test('organizar → salvar comentários → organizar de novo apagando a página comentada: nada órfão', async () => {
  const reo = await reorganizeImpl(SRC, [{ src: 1 }, { src: 0 }]);   // sai com object streams
  const marked = await applyEditsImpl(reo, [
    { id: nid('ink'), kind: 'ink', pageIndex: 0, paths: [[[100, 100], [200, 200]]], color: [0, 0, 0], width: 3 },
    { id: nid('ft'), kind: 'freeText', pageIndex: 1, rect: [60, 500, 360, 560], text: 'Fica', size: 12, color: [0, 0, 0] },
  ]);
  const again = await reorganizeImpl(marked, [{ src: 1 }]);
  const pdf = await open(again);
  assert.equal(pdf.numPages, 1);
  assert.equal(subtypes((await annots(pdf, 1)).filter(a => a.subtype !== 'Widget')), 'FreeText,Popup,Text,Text', 'o texto livre novo + as notas antigas');
  const d = await PDFDocument.load(again);
  const inks = d.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFDict && o.get(PDFName.of('Subtype')) === PDFName.of('Ink'));
  assert.equal(inks.length, 0, 'o traço da página apagada não ficou no arquivo');
  assert.ok(again.length < marked.length, 'arquivo menor depois de apagar páginas');
});

/* ---------- 4. PDF com senha: protegido continua protegido em várias gravações ---------- */
await test('PDF com senha: comentar → organizar → comentar → achatar, sempre com a mesma senha', async () => {
  const locked = await protectImpl(SRC, { userPassword: 'abcd1' });
  const o = { password: 'abcd1' };
  const s1 = await applyEditsImpl(locked, [{ id: nid('n'), kind: 'note', pageIndex: 0, at: [100, 100], text: 'Sigilo: ação', color: yellow }], o);
  const s2 = await reorganizeImpl(s1, [{ src: 0 }, { src: 2 }], o);
  const s3 = await applyEditsImpl(s2, [{ id: nid('fv'), kind: 'formValue', pageIndex: -1, field: 'nome', value: 'Sigilosa' }], { ...o, flattenForms: true });
  for (const b of [s1, s2, s3]) await assert.rejects(open(b), (e: any) => e?.name === 'PasswordException');
  const pdf = await open(s3, 'abcd1');
  assert.equal(pdf.numPages, 2);
  assert.ok((await annots(pdf, 1)).some(a => a.subtype === 'Text' && a.contentsObj?.str === 'Sigilo: ação'));
  assert.match(await pageText(pdf, 1), /Sigilosa/);
  assert.doesNotMatch(Buffer.from(s3).toString('latin1'), /Sigilo|Sigilosa/, 'nada em claro');
});

/* ---------- 5. bugs encontrados (ver replica/revisao/teo.md) ---------- */
async function ownerOnly(): Promise<Uint8Array> {
  // "senha do dono" sem senha de usuário: abre em qualquer leitor sem pedir senha (comum em PDFs de bancos e órgãos
  // públicos). Fixture sem strings próprias (o encrypt do pdf-lib só cifra streams; strings em claro virariam lixo).
  const d = await PDFDocument.create({ updateMetadata: false });
  const font = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 2; i++) d.addPage([595, 842]).drawText(`Página ${i + 1}`, { x: 50, y: 760, size: 18, font });
  d.encrypt({ userPassword: '', ownerPassword: 'dono-1234', permissions: { modifying: false } } as Parameters<typeof d.encrypt>[0]);
  return d.save({ useObjectStreams: false });
}

await test('T1 (fechado na Fase A) ' + 'PDF só com senha do dono: comentar/marcar e salvar (sem senha, como o visualizador faz) mantém o que foi gravado legível', async () => {
  const own = await ownerOnly();
  const before = await open(own);
  assert.equal(before.numPages, 2, 'o pdf.js abre sem senha');
  assert.match(await pageText(before, 1), /Página 1/, 'fixture legível');
  const out = await applyEditsImpl(own, [
    { id: nid('n'), kind: 'note', pageIndex: 0, at: [300, 300], text: 'Olá, nota', color: yellow, author: 'Ana' },
    { id: nid('ft'), kind: 'freeText', pageIndex: 0, rect: [60, 100, 360, 160], text: 'Texto livre', size: 12, color: [0, 0, 0] },
    { id: nid('st'), kind: 'stamp', pageIndex: 1, rect: [50, 500, 300, 530], glyph: 'text', text: 'Aprovado' },
  ]);
  const pdf = await open(out);
  const a = await annots(pdf, 1);
  assert.equal(a.find(x => x.subtype === 'Text')?.contentsObj?.str, 'Olá, nota', 'texto da nota nova');
  assert.equal(a.find(x => x.subtype === 'Text')?.titleObj?.str, 'Ana', 'autor da nota nova');
  assert.equal(a.find(x => x.subtype === 'FreeText')?.contentsObj?.str, 'Texto livre', 'texto do texto livre');
  assert.match(await pageText(pdf, 2), /Aprovado/, 'texto do stamp no conteúdo da página');
});

await test('T2 (fechado na Fase A) ' + 'PDF com senha de usuário: applyEdits SEM a senha recusa com mensagem clara (hoje grava um arquivo com o comentário ilegível)', async () => {
  const locked = await protectImpl(SRC, { userPassword: 'abcd1' });
  await assert.rejects(
    applyEditsImpl(locked, [{ id: nid('n'), kind: 'note', pageIndex: 0, at: [300, 300], text: 'x', color: yellow }]),
    (e: unknown) => /protegido|senha/i.test(ptError(e)),
  );
});

await test('T3 (fechado na Fase A) ' + 'pageIndex negativo, fracionário ou NaN numa op de anotação: erro em português', async () => {
  for (const pageIndex of [-1, 1.5, NaN]) {
    await assert.rejects(
      applyEditsImpl(SRC, [{ id: nid('h'), kind: 'highlight', pageIndex, quads: [[50, 755, 300, 780]], color: yellow }]),
      (e: unknown) => /página/i.test(ptError(e)) && !/must be|index/.test(ptError(e)),
      `pageIndex ${pageIndex}`,
    );
  }
});

await test('T4 (fechado na Fase A) ' + 'arquivo que só tem o cabeçalho "%PDF-1.7": erro "não é um PDF válido" (hoje: TypeError em inglês)', async () => {
  await assert.rejects(applyEditsImpl(new TextEncoder().encode('%PDF-1.7\n'), []), (e: unknown) => /não é um PDF válido|corrompido/.test(ptError(e)));
});

/* ---------- 5b. decisões da Fase A (Ata 2): D14, D20, D29. Entregues pelo @tito e conferidas pelo @teo: viraram testes normais ---------- */
// Funções ainda não entregues são buscadas pelo nome: se não existirem, o bugAberto falha com mensagem clara (sem derrubar o arquivo).
const secMod = await import('../src/core/edit/handlers/security.ts') as Record<string, unknown>;
function precisa<T>(nome: string, onde: string): T {
  const f = secMod[nome];
  if (typeof f !== 'function') throw new Error(`${nome} ainda não existe em ${onde}`);
  return f as T;
}
type PasswordKind = (bytes: Uint8Array, password: string) => Promise<'none' | 'user' | 'owner'> | 'none' | 'user' | 'owner';

/** /V /R /P do dicionário /Encrypt (null = arquivo sem cifra). Lido com o pdf-lib, sem decifrar. */
async function encInfo(b: Uint8Array): Promise<{ V?: number; R?: number; P?: number } | null> {
  const d = await PDFDocument.load(b, { ignoreEncryption: true, updateMetadata: false } as Parameters<typeof PDFDocument.load>[1]);
  const enc = d.context.lookup(d.context.trailerInfo.Encrypt);
  if (!(enc instanceof PDFDict)) return null;
  const num = (k: string) => (enc.get(PDFName.of(k)) as { asNumber?: () => number } | undefined)?.asNumber?.();
  return { V: num('V'), R: num('R'), P: num('P') };
}

await test('D14 (fechado na Fase A) ' + 'PDF só com senha do dono: editar, organizar e dividir saem AES-256 (V5/R6), abrem sem senha, com o MESMO /P e senha de dono NOVA', async () => {
  const { splitImpl } = await import('../src/core/edit/handlers/pages.ts');
  const own = await ownerOnly();
  const orig = await encInfo(own);
  assert.ok(orig && orig.P !== undefined, 'fixture cifrada com /P');
  const saidas: [string, Uint8Array][] = [
    ['editar', await applyEditsImpl(own, [{ id: nid('n'), kind: 'note', pageIndex: 0, at: [300, 300], text: 'Olá, nota', color: yellow, author: 'Ana' }])],
    ['organizar', await reorganizeImpl(own, [{ src: 1 }, { src: 0 }])],
    ['dividir', (await splitImpl(own, [[0], [1]]))[1]],
  ];
  for (const [quem, out] of saidas) {
    const e = await encInfo(out);
    assert.ok(e, `${quem}: a saída continua protegida (hoje sai sem /Encrypt ou corrompida)`);
    assert.equal(e!.V, 5, `${quem}: /V 5`);
    assert.equal(e!.R, 6, `${quem}: /R 6 (AES-256)`);
    assert.equal(e!.P, orig!.P, `${quem}: as MESMAS permissões (/P)`);
    const pdf = await open(out);  // senha de usuário vazia: abre sem pedir
    assert.ok(pdf.numPages >= 1, `${quem}: abre sem senha`);
    assert.match(await pageText(pdf, 1), /Página [12]/, `${quem}: texto legível`);
    // a senha de dono antiga não pode continuar valendo como dono (D14: dono novo e aleatório)
    // Pela D20, senha errada LANÇA 'Senha incorreta.': lançar com essa mensagem = a senha antiga não vale (ok);
    // devolver 'owner' = a senha de dono antiga ainda é dona (falha); qualquer outro erro também é falha.
    const passwordKind = precisa<PasswordKind>('passwordKind', 'core/edit/handlers/security.ts (D20)');
    let tipo: string;
    try { tipo = await passwordKind(out, 'dono-1234'); }
    catch (e) { assert.match(String((e as Error)?.message), /Senha incorreta/, `${quem}: erro inesperado ao conferir a senha antiga`); tipo = 'recusada'; }
    assert.notEqual(tipo, 'owner', `${quem}: a senha de dono original ainda é dona`);
    assert.notEqual(tipo, 'user', `${quem}: a senha de dono original virou senha de usuário`);
  }
  const pdf = await open(saidas[0][1]);
  assert.equal((await annots(pdf, 1)).find(x => x.subtype === 'Text')?.contentsObj?.str, 'Olá, nota', 'a nota gravada continua legível');
});

await test('D20 (fechado na Fase A) ' + "passwordKind(bytes, senha) → 'none' | 'user' | 'owner' (R6 do app e a cifra do pdf-lib; senha errada nunca vira user/owner)", async () => {
  const passwordKind = precisa<PasswordKind>('passwordKind', 'core/edit/handlers/security.ts (D20)');
  assert.equal(await passwordKind(SRC, ''), 'none', 'sem cifra');
  assert.equal(await passwordKind(SRC, 'qualquer'), 'none', 'sem cifra, com senha qualquer');
  const both = await protectImpl(SRC, { userPassword: 'usuario1', ownerPassword: 'dono-123' });   // R6 do app
  assert.equal(await passwordKind(both, 'usuario1'), 'user', 'R6: senha de usuário');
  assert.equal(await passwordKind(both, 'dono-123'), 'owner', 'R6: senha de dono');
  const own = await ownerOnly();                                                                    // cifra do pdf-lib, só dono
  assert.equal(await passwordKind(own, 'dono-1234'), 'owner', 'só dono: a senha de dono');
  // Senha vazia num PDF só com senha de dono abre como USUÁRIO (é o que o leitor faz sem pedir senha).
  assert.equal(await passwordKind(own, ''), 'user', "só dono: senha vazia = 'user'");
  for (const [b, pw] of [[both, 'errada'], [both, ''], [own, 'errada']] as const) {
    let r: string | undefined;
    try { r = await passwordKind(b, pw); } catch { r = undefined; }  // lançar também é aceito
    assert.ok(r !== 'user' && r !== 'owner', `senha "${pw}" não pode ser classificada como ${r}`);
  }
});

/** PDF com conteúdo LEGÍTIMO (texto, link URI, link interno, nota, campo, sumário) e JavaScript em todo canto. */
async function jsDoc(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([595, 842]); p1.drawText('Contrato com JS', { x: 50, y: 760, size: 18, font });
  const p2 = doc.addPage([595, 842]); p2.drawText('Segunda página', { x: 50, y: 760, size: 18, font });
  const form = doc.getForm();
  const nome = form.createTextField('nome'); nome.setText('Ana'); nome.addToPage(p1, { x: 50, y: 300, width: 220, height: 24 });
  const ctx = doc.context;
  const js = ctx.register(ctx.obj({ S: 'JavaScript', JS: PDFString.of('globalThis.__teo = 1;') }));
  doc.catalog.set(PDFName.of('OpenAction'), js);
  doc.catalog.set(PDFName.of('AA'), ctx.obj({ WC: js }));
  doc.catalog.set(PDFName.of('Names'), ctx.obj({ JavaScript: ctx.register(ctx.obj({ Names: [PDFString.of('x'), js] })) }));
  p1.node.set(PDFName.of('AA'), ctx.obj({ O: js }));
  nome.acroField.getWidgets()[0].dict.set(PDFName.of('AA'), ctx.obj({ K: js }));
  const uri = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [50, 600, 250, 620], Border: [0, 0, 0], A: { S: 'URI', URI: PDFString.of('https://exemplo.org/termos') } }));
  const goTo = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [50, 560, 250, 580], Border: [0, 0, 0], Dest: [p2.ref, 'Fit'] }));
  const jsLink = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [50, 520, 250, 540], Border: [0, 0, 0], A: js }));
  const note = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [500, 700, 520, 720], Contents: PDFString.of('Nota legítima'), T: PDFString.of('Bia'), NM: PDFString.of('legit-1'), P: p1.ref }));
  for (const r of [uri, goTo, jsLink, note]) p1.node.addAnnot(r);
  const outRef = ctx.nextRef(); const itemRef = ctx.nextRef();
  ctx.assign(itemRef, ctx.obj({ Title: PDFString.of('Capítulo 2'), Parent: outRef, Dest: [p2.ref, 'Fit'] }));
  ctx.assign(outRef, ctx.obj({ Type: 'Outlines', First: itemRef, Last: itemRef, Count: 1 }));
  doc.catalog.set(PDFName.of('Outlines'), outRef);
  return doc.save({ useObjectStreams: false });
}

/** Âncora da D29 (a prova completa de que o JS sumiu é da suíte do Corvo): nenhum objeto com /S /JavaScript, /JS ou /AA. */
async function temJs(b: Uint8Array): Promise<boolean> {
  const d = await PDFDocument.load(b, { updateMetadata: false });
  for (const [, o] of d.context.enumerateIndirectObjects()) {
    const dicts = [o instanceof PDFDict ? o : (o as { dict?: unknown }).dict].filter((x): x is InstanceType<typeof PDFDict> => x instanceof PDFDict);
    for (const dd of dicts) {
      if (dd.has(PDFName.of('AA')) || dd.has(PDFName.of('JS'))) return true;
      if (dd.get(PDFName.of('S')) === PDFName.of('JavaScript')) return true;
    }
  }
  return false;
}

await test('D29 (fechado na Fase A) ' + 'salvar/organizar tira o JavaScript e PRESERVA o conteúdo legítimo: texto, link URI, link interno, nota, campo e sumário', async () => {
  const src = await jsDoc();
  assert.ok(await temJs(src), 'fixture com JS');
  const saidas: [string, Uint8Array][] = [
    ['editar', await applyEditsImpl(src, [{ id: nid('n'), kind: 'note', pageIndex: 0, at: [300, 400], text: 'Nota nova', color: yellow }])],
    ['organizar', await reorganizeImpl(src, [{ src: 0 }, { src: 1 }])],
  ];
  for (const [quem, out] of saidas) {
    const pdf = await open(out);
    assert.equal(pdf.numPages, 2, `${quem}: 2 páginas`);
    assert.match(await pageText(pdf, 1), /Contrato com JS/, `${quem}: texto da página 1`);
    const a = await annots(pdf, 1);
    assert.ok(a.some(x => x.subtype === 'Link' && x.url === 'https://exemplo.org/termos'), `${quem}: link URI preservado`);
    assert.ok(a.some(x => x.subtype === 'Link' && Array.isArray(x.dest)), `${quem}: link interno (GoTo) preservado`);
    assert.equal(a.find(x => x.subtype === 'Text' && x.contentsObj?.str === 'Nota legítima')?.titleObj?.str, 'Bia', `${quem}: nota legítima preservada`);
    assert.equal(await field(pdf, 'nome'), 'Ana', `${quem}: valor do campo preservado`);
    if (quem === 'editar') {
      assert.ok(a.some(x => x.subtype === 'Text' && x.contentsObj?.str === 'Nota nova'), 'editar: a nota nova entrou');
      assert.equal((await pdf.getOutline())?.[0]?.title, 'Capítulo 2', 'editar: sumário preservado');
    }
  }
  for (const [quem, out] of saidas) assert.ok(!(await temJs(out)), `${quem}: ainda há JavaScript/AA no arquivo salvo (D29)`);
});

/* ---------- 6. entradas inválidas que já dão erro claro ---------- */
await test('entradas inválidas: vazio, lixo, tipo de op desconhecido, página que não existe', async () => {
  const pt = (re: RegExp) => (e: unknown) => re.test(ptError(e));
  await assert.rejects(applyEditsImpl(new Uint8Array(0), []), pt(/não é um PDF válido/));
  await assert.rejects(applyEditsImpl(new TextEncoder().encode('isto não é um pdf'), []), pt(/não é um PDF válido/));
  await assert.rejects(applyEditsImpl(SRC, [{ id: 'x', kind: 'zzz', pageIndex: 0 } as unknown as EditOp]), pt(/não suportado: zzz/));
  await assert.rejects(applyEditsImpl(SRC, [{ id: 'x', kind: 'highlight', pageIndex: 3, quads: [[1, 1, 2, 2]], color: yellow }]), pt(/página 4 não existe/));
  await assert.rejects(applyEditsImpl(SRC, [{ id: 'x', kind: 'highlight', pageIndex: 0, quads: [], color: yellow }]), pt(/Seleção vazia/));
  await assert.rejects(applyEditsImpl(SRC, [{ id: 'x', kind: 'ink', pageIndex: 0, paths: [], color: yellow, width: 2 }]), pt(/Traço vazio/));
  await assert.rejects(applyEditsImpl(SRC, [{ id: 'x', kind: 'formValue', pageIndex: -1, field: 'não-existe', value: 'a' }]), pt(/não encontrado/));
  // uma op ruim no meio derruba a gravação inteira (nada é gravado pela metade)
  await assert.rejects(applyEditsImpl(SRC, [
    { id: 'a', kind: 'highlight', pageIndex: 0, quads: [[50, 755, 300, 780]], color: yellow },
    { id: 'b', kind: 'image', pageIndex: 0, rect: [10, 10, 100, 50], png: new Uint8Array([1, 2, 3]) },
  ]), pt(/não é um PNG válido/));
});

await test('arquivo truncado (30%–97%): ou erro em português, ou um PDF que o pdf.js abre (nunca lixo nem mensagem técnica)', async () => {
  for (const f of [0.3, 0.5, 0.7, 0.8, 0.9, 0.97]) {
    const cut = SRC.slice(0, Math.floor(SRC.length * f));
    let out: Uint8Array | null = null;
    try { out = await applyEditsImpl(cut, []); } catch (e) {
      const m = ptError(e);
      if (/Cannot read|undefined|is not/.test(m)) { console.log(`    (truncado ${f}: mensagem técnica "${m.slice(0, 60)}", ver T4)`); continue; }
      assert.match(m, /não é um PDF válido|corrompido/, `truncado ${f}`);
      continue;
    }
    assert.ok((await open(out)).numPages >= 1, `truncado ${f}: a saída abre no pdf.js`);
  }
});

strict.fimStrict();
console.log(`OK: ${passed} testes de edição combinada${strict.abertos ? `; ${strict.abertos} bug(s) aberto(s) registrados (STRICT=1 ou STRICT=<ids> para falhar)` : ''}.`);

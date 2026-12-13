// node tests/robustez.test.ts : revisão (Teo). Caminhos de erro e limites das ferramentas e da edição:
// senha em CADA ferramenta (sem senha, errada, certa), acentos e emojis (campos, autores, textos, títulos),
// arquivos vazios/só cabeçalho/lixo em cada ferramenta e limites (tamanho de página, senha, intervalos, muitas páginas).
//
// "bugAberto" = comportamento correto esperado que hoje falha (registrado em replica/revisao/teo.md). Não derruba o
// `npm test`; com STRICT=1 (todos) ou STRICT=T8,T9 (só esses ids, tests/strict.ts) derruba. Se passar, avisa para virar teste normal.
import assert from 'node:assert/strict';
import { criarStrict } from './strict.ts';
import { deflateSync, crc32 } from 'node:zlib';
import { registerHooks } from 'node:module';
const UPNG_ES = new URL('../node_modules/@pdf-lib/upng/UPNG.js', import.meta.url).href;
registerHooks({ resolve: (spec: string, ctx: unknown, next: (s: string, c: unknown) => unknown) => next(spec === '@pdf-lib/upng' ? UPNG_ES : spec, ctx) });
const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const { applyEditsImpl, ptError } = await import('../src/core/edit/apply.ts');
const { reorganizeImpl, splitImpl } = await import('../src/core/edit/handlers/pages.ts');
const { mergeImpl } = await import('../src/core/edit/handlers/merge.ts');
const { compressImpl } = await import('../src/core/edit/handlers/compress.ts');
const { protectImpl, passwordProblem } = await import('../src/core/edit/handlers/security.ts');
const { imagesToPdfImpl } = await import('../src/core/edit/handlers/images.ts');
const { parseRanges, everyN } = await import('../src/tools/split/ranges.ts');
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
const pt = (re: RegExp) => (e: unknown) => { const m = ptError(e); assert.match(m, re); assert.doesNotMatch(m, /Cannot read|undefined|is not a function|must be/); return true; };
const locked = (b: Uint8Array) => Buffer.from(b).toString('latin1').includes('/Encrypt');

async function makeDoc(n: number, title?: string, fieldName?: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < n; i++) doc.addPage([595, 842]).drawText(`Pagina ${i + 1}`, { x: 50, y: 760, size: 18, font });
  if (title) doc.setTitle(title);
  if (fieldName) { const f = doc.getForm().createTextField(fieldName); f.setText('valor'); f.addToPage(doc.getPage(0), { x: 50, y: 300, width: 200, height: 24 }); }
  return doc.save({ useObjectStreams: false });
}
function makePng(w: number, h: number): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const td = Buffer.concat([Buffer.from(type, 'latin1'), Buffer.from(data)]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h, 0x80);
  for (let y = 0; y < h; y++) raw[y * (w * 4 + 1)] = 0;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))]));
}
/** Só o cabeçalho de um JPEG (SOI + SOF0 com as dimensões), sem dados: o pdf-lib lê as dimensões e embute como está. */
function jpegHeader(w: number, h: number): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0, 0xff, 0xd9]);
}
async function maxLenForm(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  const f = doc.getForm().createTextField('curto'); f.setMaxLength(3); f.addToPage(doc.getPage(0), { x: 50, y: 300, width: 200, height: 24 });
  return doc.save();
}
const hl = (pageIndex = 0): EditOp => ({ id: `h${Math.random()}`, kind: 'highlight', pageIndex, quads: [[50, 755, 300, 780]], color: [1, 0.8, 0] });

const PLAIN = await makeDoc(3, 'Relatório anual ✓ 2026');
const LOCKED = await protectImpl(PLAIN, { userPassword: 'abcd1' });

/* ---------- 1. senha em cada ferramenta ---------- */
await test('senha: cada ferramenta sem senha e com senha errada dá erro em português; com a certa, mantém a proteção', async () => {
  const tools: [string, (pw?: string) => Promise<Uint8Array | Uint8Array[]>][] = [
    ['organizar', pw => reorganizeImpl(LOCKED, [{ src: 2 }, { src: 0 }], { password: pw })],
    ['dividir', pw => splitImpl(LOCKED, [[0], [1, 2]], { password: pw })],
    ['comprimir', pw => compressImpl(LOCKED, 'high', { password: pw })],
    ['proteger de novo', pw => protectImpl(LOCKED, { userPassword: 'nova1' }, { password: pw })],
  ];
  for (const [name, run] of tools) {
    await assert.rejects(run(undefined), pt(/protegido por senha/), `${name} sem senha`);
    await assert.rejects(run('errada'), pt(/Senha incorreta/), `${name} com senha errada`);
    const out = await run('abcd1');
    for (const b of Array.isArray(out) ? out : [out]) {
      assert.ok(locked(b), `${name}: resultado continua cifrado`);
      await assert.rejects(open(b), (e: any) => e?.name === 'PasswordException', `${name}: o pdf.js pede senha`);
    }
  }
  // applyEdits: senha errada → mensagem clara
  await assert.rejects(applyEditsImpl(LOCKED, [hl()], { password: 'errada' }), pt(/Senha incorreta/));
  // juntar: pede a senha do arquivo certo e o resultado sai sem senha (decisão do WP4: a tela avisa)
  await assert.rejects(mergeImpl([{ bytes: PLAIN }, { bytes: LOCKED }]), pt(/Arquivo 2: .*senha/));
  const merged = await mergeImpl([{ bytes: LOCKED, password: 'abcd1' }, { bytes: PLAIN }]);
  assert.equal((await open(merged)).numPages, 6);
  // reproteger com a senha nova: a antiga não abre mais
  const re = await protectImpl(LOCKED, { userPassword: 'nova1' }, { password: 'abcd1' });
  await assert.rejects(open(re, 'abcd1'), (e: any) => e?.code === 2);
  assert.equal((await open(re, 'nova1')).numPages, 3);
});

await test('senha: título com acento e símbolo sobrevive à cifra (strings UTF-16 cifradas e decifradas)', async () => {
  const pdf = await open(LOCKED, 'abcd1');
  const { info } = await pdf.getMetadata() as { info: { Title?: string } };
  assert.equal(info.Title, 'Relatório anual ✓ 2026');
  assert.doesNotMatch(Buffer.from(LOCKED).toString('latin1'), /Relat/, 'título não fica em claro');
  const reo = await reorganizeImpl(LOCKED, [{ src: 0 }], { password: 'abcd1' });
  assert.equal(((await (await open(reo, 'abcd1')).getMetadata()).info as { Title?: string }).Title, 'Relatório anual ✓ 2026');
});

await test('senha: limites da regra da tela (G45: 6 a 127 ASCII imprimíveis, não só espaços; núcleo segue 4 a 127)', async () => {
  assert.match(passwordProblem('abc') ?? '', /pelo menos 6/);
  assert.match(passwordProblem('abcde') ?? '', /pelo menos 6/, '5 caracteres recusado na tela');
  assert.equal(passwordProblem('abcdef'), null, '6 caracteres aceito');
  assert.equal(passwordProblem('a'.repeat(127)), null);
  assert.match(passwordProblem('a'.repeat(128)) ?? '', /no máximo 127/);
  assert.match(passwordProblem('senha😀1') ?? '', /sem acento/);
  assert.match(passwordProblem('abcdef\n') ?? '', /sem acento/, 'quebra de linha recusada');
  assert.match(passwordProblem('      ') ?? '', /só espaços/, 'só espaços (6) recusada na tela');
  assert.match(passwordProblem(' '.repeat(127)) ?? '', /só espaços/, 'só espaços (127) recusada na tela');
  assert.equal(passwordProblem(' abc  '), null, 'espaços com outros caracteres continuam valendo');
  // núcleo (protectImpl) ainda aceita 5 caracteres: a política de 6 é só da tela
  const five = await protectImpl(PLAIN, { userPassword: 'abcde' });
  assert.equal((await open(five, 'abcde')).numPages, 3, 'núcleo aceita senha de 5');
  await assert.rejects(protectImpl(PLAIN, { userPassword: 'abc' }), /pelo menos 4/, 'núcleo recusa senha de 3');
  const long = 'Z'.repeat(127);
  const out = await protectImpl(PLAIN, { userPassword: long });
  assert.equal((await open(out, long)).numPages, 3, 'senha de 127 caracteres abre no pdf.js');
  await assert.rejects(protectImpl(PLAIN, { userPassword: 'abcd1', ownerPassword: 'dono-çç' }), /Senha do dono: .*sem acento/);
});

/* ---------- 2. acentos e emojis ---------- */
await test('acentos e emojis: autor, nota, texto livre e marcação guardam o texto exato no /Contents e /T', async () => {
  const txt = 'Ação ✓ 😀 日本 — “aspas” ≥ 3';
  const out = await applyEditsImpl(PLAIN, [
    { id: 'n', kind: 'note', pageIndex: 0, at: [300, 300], text: txt, color: [1, 1, 0], author: 'Zé 😀' },
    { id: 'f', kind: 'freeText', pageIndex: 1, rect: [50, 400, 400, 480], text: txt, size: 12, color: [0, 0, 0], author: 'Zé 😀' },
    { id: 'h', kind: 'highlight', pageIndex: 2, quads: [[50, 755, 300, 780]], color: [1, 1, 0], contents: txt, author: 'Zé 😀' },
  ]);
  const pdf = await open(out);
  for (const [n, sub] of [[1, 'Text'], [2, 'FreeText'], [3, 'Highlight']] as const) {
    const a = (await annots(pdf, n)).find(x => x.subtype === sub);
    assert.equal(a?.contentsObj?.str, txt, `${sub}: /Contents`);
    assert.equal(a?.titleObj?.str, 'Zé 😀', `${sub}: /T`);
    assert.equal(a?.hasAppearance, true, `${sub}: tem /AP mesmo com emoji`);
  }
});

await test('acentos e emojis: campo com nome acentuado; juntar dois PDFs com o mesmo nome acentuado renomeia sem misturar', async () => {
  const a = await makeDoc(1, undefined, 'Endereço');
  const b = await makeDoc(1, undefined, 'Endereço');
  const filled = await applyEditsImpl(a, [{ id: 'v', kind: 'formValue', pageIndex: -1, field: 'Endereço', value: 'Rua São João, 10 – apto 2' }]);
  const pdfA = await open(filled);
  assert.equal(((await pdfA.getFieldObjects())?.['Endereço'] as any[])?.find(w => w.value !== undefined)?.value, 'Rua São João, 10 – apto 2');
  const merged = await mergeImpl([{ bytes: filled }, { bytes: b }]);
  const fo = await (await open(merged)).getFieldObjects() ?? {};
  assert.ok('Endereço' in fo && 'Endereço_2' in fo, `nomes: ${Object.keys(fo).join(', ')}`);
  assert.equal((fo['Endereço'] as any[]).find(w => w.value !== undefined)?.value, 'Rua São João, 10 – apto 2');
  assert.equal((fo['Endereço_2'] as any[]).find(w => w.value !== undefined)?.value, 'valor');
});

await test('acentos: valor de campo acentuado no limite de caracteres; acima do limite, erro em português', async () => {
  const src = await maxLenForm();
  const out = await applyEditsImpl(src, [{ id: 'v', kind: 'formValue', pageIndex: -1, field: 'curto', value: 'ãéç' }]);
  assert.equal(((await (await open(out)).getFieldObjects())?.curto as any[]).find(w => w.value !== undefined)?.value, 'ãéç');
  await assert.rejects(applyEditsImpl(src, [{ id: 'v', kind: 'formValue', pageIndex: -1, field: 'curto', value: 'abcd' }]), /no máximo 3/);
});

await bugAberto('T6', 'campo com limite de 3 caracteres aceita "ãé😀" (3 caracteres: a validação conta assim, o pdf-lib conta UTF-16 e estoura em inglês)', async () => {
  const src = await maxLenForm();
  const out = await applyEditsImpl(src, [{ id: 'v', kind: 'formValue', pageIndex: -1, field: 'curto', value: 'ãé😀' }]);
  assert.equal(((await (await open(out)).getFieldObjects())?.curto as any[]).find(w => w.value !== undefined)?.value, 'ãé😀');
});

await test('stamp de texto com emoji: grava (o emoji sem glifo não derruba a gravação) e o resto do texto sai certo', async () => {
  const out = await applyEditsImpl(PLAIN, [{ id: 's', kind: 'stamp', pageIndex: 0, rect: [50, 100, 300, 130], glyph: 'text', text: 'OK 😀 Ação' }]);
  assert.match(await pageText(await open(out), 1), /Ação/);
});

/* ---------- 3. arquivos vazios, lixo e só cabeçalho em cada ferramenta ---------- */
await test('entradas ruins (vazio, lixo, truncado no início) em cada ferramenta: erro claro em português', async () => {
  const bad: [string, Uint8Array][] = [
    ['vazio', new Uint8Array(0)],
    ['lixo', new TextEncoder().encode('GIF89a não é PDF')],
    ['truncado 20%', PLAIN.slice(0, Math.floor(PLAIN.length * 0.2))],
  ];
  for (const [what, b] of bad) {
    await assert.rejects(reorganizeImpl(b, [{ src: 0 }]), pt(/não é um PDF válido/), `organizar ${what}`);
    await assert.rejects(splitImpl(b, [[0]]), pt(/não é um PDF válido/), `dividir ${what}`);
    await assert.rejects(compressImpl(b, 'medium'), pt(/não é um PDF válido/), `comprimir ${what}`);
    await assert.rejects(protectImpl(b, { userPassword: 'abcd1' }), pt(/não é um PDF válido/), `proteger ${what}`);
    await assert.rejects(mergeImpl([{ bytes: PLAIN }, { bytes: b }]), pt(/Arquivo 2: .*não é um PDF válido/), `juntar ${what}`);
    await assert.rejects(applyEditsImpl(b, [hl()]), pt(/não é um PDF válido/), `editar ${what}`);
  }
});

await test('T4 (fechado na Fase A) ' + 'arquivo só com "%PDF-1.7" em organizar/comprimir/proteger/juntar: erro "não é um PDF válido" (hoje TypeError em inglês)', async () => {
  const b = new TextEncoder().encode('%PDF-1.7\n%%EOF\n');
  await assert.rejects(reorganizeImpl(b, [{ src: 0 }]), pt(/não é um PDF válido|corrompido/), 'organizar');
  await assert.rejects(compressImpl(b, 'low'), pt(/não é um PDF válido|corrompido/), 'comprimir');
  await assert.rejects(protectImpl(b, { userPassword: 'abcd1' }), pt(/não é um PDF válido|corrompido/), 'proteger');
  await assert.rejects(mergeImpl([{ bytes: PLAIN }, { bytes: b }]), pt(/não é um PDF válido|corrompido/), 'juntar');
});

await test('imagens ruins: vazia, PNG/JPEG truncados, formato desconhecido → "A imagem N não pôde ser lida"', async () => {
  const png = makePng(8, 8);
  const cases: [string, Uint8Array][] = [
    ['vazia', new Uint8Array(0)],
    ['PNG truncado', png.slice(0, 20)],
    ['JPEG só com SOI', new Uint8Array([0xff, 0xd8])],
    ['GIF', new TextEncoder().encode('GIF89a......')],
  ];
  for (const [what, b] of cases) {
    await assert.rejects(imagesToPdfImpl([new Blob([png]), new Blob([b])], { pageSize: 'a4' }), /A imagem 2 não pôde ser lida/, what);
  }
  await assert.rejects(imagesToPdfImpl([new Blob([png])], { pageSize: 'tabloide' as 'a4' }), /Tamanho de página inválido/);
});

/* ---------- 4. limites ---------- */
await test('limites: página em branco 3–14400 pt; giro fora de 90° normalizado; 0 páginas recusado', async () => {
  const ok = await reorganizeImpl(PLAIN, [{ blank: [14400, 14400] }, { blank: [3, 3] }]);
  const pdf = await open(ok);
  assert.deepEqual((await pdf.getPage(1)).view.map(Math.round), [0, 0, 14400, 14400]);
  for (const blank of [[14401, 100], [2.9, 100], [NaN, 100], [-5, 100]] as [number, number][]) {
    await assert.rejects(reorganizeImpl(PLAIN, [{ blank }]), /em branco inválido/, String(blank));
  }
  await assert.rejects(reorganizeImpl(PLAIN, [{ src: 1.5 } as { src: number }]), /não existe/);
  await assert.rejects(splitImpl(PLAIN, []), /Nenhuma parte/);
  await assert.rejects(splitImpl(PLAIN, [[]]), /pelo menos uma página/);
  const r = await reorganizeImpl(PLAIN, [{ src: 0, rotate: 270 }, { src: 1, rotate: 180 }]);
  const p = await open(r);
  assert.equal((await p.getPage(1)).rotate, 270);
  assert.equal((await p.getPage(2)).rotate, 180);
});

await test('limites: imagem "gigante" (20000×10000 px) no modo ajustar não passa de 14400 pt; foto minúscula fica ≥ 1 pol.', async () => {
  const big = await imagesToPdfImpl([new Blob([jpegHeader(20000, 10000)])], { pageSize: 'fit', margin: 36 });
  const v = (await (await open(big)).getPage(1)).view;
  assert.ok(v[2] <= 14400.5 && v[3] <= 14400.5, `página ${v}`);
  assert.ok(Math.abs(v[2] / v[3] - (20000 + 0) / 10000) < 0.05 || v[2] > v[3], 'proporção deitada');
  const tiny = await imagesToPdfImpl([new Blob([makePng(2, 2)])], { pageSize: 'fit' });
  const t = (await (await open(tiny)).getPage(1)).view;
  assert.ok(Math.max(t[2], t[3]) >= 71.5, `foto minúscula ampliada até 1 polegada (${t})`);
});

await test('limites: intervalos e "a cada N" em PDF grande (10 000 páginas, sem carregar o PDF)', () => {
  const r = parseRanges('1-10000', 10000);
  assert.ok(r.ok && r.parts[0].length === 10000);
  const e = everyN(1, 10000);
  assert.ok(e.ok && e.parts.length === 10000);
  assert.equal(parseRanges('10001', 10000).ok, false);
  const many = parseRanges(Array.from({ length: 500 }, (_, i) => String(i + 1)).join(','), 500);
  assert.ok(many.ok && many.parts.length === 500);
});

await test('desempenho: organizar 300 páginas (inverter + duplicar 50) e juntar 5 arquivos em tempo aceitável', async () => {
  const big = await makeDoc(300);
  let t = Date.now();
  const spec = [...Array.from({ length: 300 }, (_, i) => ({ src: 299 - i })), ...Array.from({ length: 50 }, (_, i) => ({ src: i }))];
  const out = await reorganizeImpl(big, spec);
  const tReo = Date.now() - t;
  const pdf = await open(out);
  assert.equal(pdf.numPages, 350);
  assert.match(await pageText(pdf, 1), /Pagina 300/);
  t = Date.now();
  const merged = await mergeImpl(Array.from({ length: 5 }, () => ({ bytes: big })));
  const tMerge = Date.now() - t;
  assert.equal((await open(merged)).numPages, 1500);
  console.log(`    (organizar 300→350 págs: ${tReo} ms; juntar 5×300: ${tMerge} ms, no node do proot)`);
  assert.ok(tReo < 20_000 && tMerge < 40_000, 'dentro do tempo (o worker tem teto de 120 s)');
});

await test('comentário muito longo (10 000 caracteres) e caneta com 5 000 pontos gravam e relêem', async () => {
  const long = 'Texto longo com acentuação. '.repeat(360);
  const pts = Array.from({ length: 5000 }, (_, i) => [50 + (i % 500), 100 + Math.floor(i / 500) * 30 + Math.sin(i) * 5] as [number, number]);
  const out = await applyEditsImpl(PLAIN, [
    { id: 'n', kind: 'note', pageIndex: 0, at: [300, 300], text: long, color: [1, 1, 0] },
    { id: 'f', kind: 'freeText', pageIndex: 1, rect: [50, 100, 545, 800], text: long, size: 10, color: [0, 0, 0] },
    { id: 'i', kind: 'ink', pageIndex: 2, paths: [pts], color: [0, 0, 0], width: 2 },
  ]);
  const pdf = await open(out);
  assert.equal((await annots(pdf, 1)).find(a => a.subtype === 'Text')?.contentsObj?.str, long);
  assert.equal((await annots(pdf, 2)).find(a => a.subtype === 'FreeText')?.contentsObj?.str, long);
  const ink = (await annots(pdf, 3)).find(a => a.subtype === 'Ink');
  assert.ok(ink?.inkLists?.[0]?.length >= 4, 'traço gravado (simplificado)');
});

/* ---------- pedidos da revisão (Radar N3/Lume L1, Otto) ---------- */
/** JPEG mínimo válido (cinza 8×8) com um APP1 Exif que carrega um marcador de GPS reconhecível. */
function jpegWithExif(marker: string): Uint8Array {
  const u16 = (n: number) => [(n >> 8) & 255, n & 255];
  const payload = [...Buffer.from('Exif\0\0MM\0*\0\0\0\x08\0\0', 'latin1'), ...Buffer.from(marker, 'latin1')];
  const out = [0xff, 0xd8, 0xff, 0xe1, ...u16(payload.length + 2), ...payload];
  out.push(0xff, 0xdb, 0, 67, 0, ...new Array(64).fill(1));
  out.push(0xff, 0xc0, 0, 11, 8, 0, 8, 0, 8, 1, 1, 0x11, 0);
  for (const tc of [0x00, 0x10]) out.push(0xff, 0xc4, 0, 20, tc, 1, ...new Array(15).fill(0), 0);
  out.push(0xff, 0xda, 0, 8, 1, 1, 0x00, 0, 63, 0, 0x3f, 0xff, 0xd9);
  return new Uint8Array(out);
}
await test('T8 (fechado na Fase A) ' + 'Imagens→PDF não leva o EXIF (GPS, aparelho) da foto para dentro do PDF (images.ts:93; Radar N3 / Lume L1)', async () => {
  const marker = 'GPSLatitude=-22.9068;GPSLongitude=-43.1729;Model=TESTE';
  const out = await imagesToPdfImpl([new Blob([jpegWithExif(marker)])], { pageSize: 'a4' });
  assert.equal((await open(out)).numPages, 1, 'a foto entrou');
  assert.ok(!Buffer.from(out).includes(Buffer.from('GPSLatitude', 'latin1')), 'o EXIF com GPS foi parar dentro do PDF');
});

await test('T9 (fechado na Fase A) ' + 'aberto com a senha do DONO, salvar mantém a senha de USUÁRIO original (hoje ela deixa de abrir; Otto)', async () => {
  const both = await protectImpl(PLAIN, { userPassword: 'usuario1', ownerPassword: 'dono-123' });
  assert.equal((await open(both, 'dono-123')).numPages, 3, 'a senha do dono abre');
  const saved = await applyEditsImpl(both, [hl()], { password: 'dono-123' });
  assert.equal((await open(saved, 'usuario1')).numPages, 3, 'quem só tem a senha de usuário ainda abre');
});

// T9b (D38): era o caminho de RESERVA da D15 (cópia com senha de usuário nova). A D36 fechou (Tito, 11-26): salvar
// com a senha de DONO preserva as DUAS senhas originais, então a reserva NÃO é necessária (D42). O T9b agora prova
// isso: o arquivo salvo por cima continua com a MESMA senha de usuário e a MESMA de dono, sem cópia e sem senha nova.
// As outras cifras (R5, AES-128, RC4 128/40) estão no teste 'D36' de tests/tools.test.ts (Tito).
await test('T9b (D36/D42): a reserva da D15 não é necessária: salvo com a senha de DONO, as duas senhas originais continuam valendo', async () => {
  const { passwordKind } = await import('../src/core/edit/handlers/security.ts');
  const both = await protectImpl(PLAIN, { userPassword: 'usuario1', ownerPassword: 'dono-123' });
  assert.equal(await passwordKind(both, 'dono-123'), 'owner', 'aberto com a senha de dono');
  const salvo = await applyEditsImpl(both, [hl()], { password: 'dono-123' });
  assert.equal(await passwordKind(salvo, 'usuario1'), 'user', 'a senha de usuário original continua sendo a de usuário');
  assert.equal(await passwordKind(salvo, 'dono-123'), 'owner', 'a senha de dono original continua sendo a de dono');
  await assert.rejects(Promise.resolve().then(() => passwordKind(salvo, 'nova-senha1')), /Senha incorreta/, 'nenhuma senha nova foi criada');
  await assert.rejects(Promise.resolve().then(() => passwordKind(salvo, '')), /protegido por senha/, 'continua pedindo senha para abrir');
  const pdf = await open(salvo, 'usuario1');
  assert.equal(pdf.numPages, 3, 'abre com a senha de usuário original');
  assert.ok((await annots(pdf, 1)).some(a => a.subtype === 'Highlight'), 'a marcação foi gravada no próprio arquivo');
});

strict.fimStrict();
console.log(`OK: ${passed} testes de robustez${strict.abertos ? `; ${strict.abertos} bug(s) aberto(s) registrados (STRICT=1 ou STRICT=<ids> para falhar)` : ''}.`);

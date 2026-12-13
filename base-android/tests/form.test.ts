// node tests/form.test.ts : WP3. Preenche AcroForm, marcas e assinatura via applyEditsImpl e relê com o pdf.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { registerHooks } from 'node:module';
// No node, o build ES do pdf-lib importa o default do @pdf-lib/upng (CJS com __esModule) e recebe o objeto `exports`:
// embedPng quebra ("UPNG.decode is not a function"). No app o Vite faz a interop. Aqui apontamos para o build ES do upng.
const UPNG_ES = new URL('../node_modules/@pdf-lib/upng/UPNG.js', import.meta.url).href;
registerHooks({ resolve: (spec: string, ctx: unknown, next: (s: string, c: unknown) => unknown) => next(spec === '@pdf-lib/upng' ? UPNG_ES : spec, ctx) });
const { PDFDocument, PDFName, StandardFonts } = await import('@cantoo/pdf-lib');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const { applyEditsImpl } = await import('../src/core/edit/apply.ts');
const { isWinAnsi, setFontBytes, fontFor } = await import('../src/core/edit/fonts.ts');
const { uprightMatrix, dataBR } = await import('../src/core/edit/handlers/form.ts');
import type { EditOp, Rect } from '../src/core/edit/ops.ts';

const pdfjsOpts = { standardFontDataUrl: new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname, isEvalSupported: false };
const open = (b: Uint8Array) => pdfjs.getDocument({ data: b.slice(), ...pdfjsOpts }).promise;
const textOf = async (b: Uint8Array, page = 1) => (await (await (await open(b)).getPage(page)).getTextContent()).items.map((i: any) => i.str).join(' ');
/** Widgets (com tipo) de um campo, no formato do getFieldObjects (o 1º item pode ser o pai, sem tipo). */
const W = (f: any, name: string) => (f[name] as any[]).filter(w => w.type);
let n = 0; const ok = (msg: string) => console.log(`  ok ${++n} ${msg}`);
const id = () => Math.random().toString(36).slice(2);

/* ---------- PDF de teste com AcroForm ---------- */
async function makeForm(): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const page = d.addPage([595, 842]);
  const helv = await d.embedFont(StandardFonts.Helvetica);
  page.drawText('Ficha de cadastro', { x: 50, y: 790, size: 18, font: helv });
  const form = d.getForm();
  const nome = form.createTextField('nome'); nome.addToPage(page, { x: 50, y: 700, width: 300, height: 24 });
  const cpf = form.createTextField('cpf'); cpf.setMaxLength(5); cpf.addToPage(page, { x: 50, y: 660, width: 120, height: 24 });
  const aceito = form.createCheckBox('aceito'); aceito.addToPage(page, { x: 50, y: 620, width: 18, height: 18 });
  const sexo = form.createRadioGroup('sexo');
  sexo.addOptionToPage('F', page, { x: 50, y: 580, width: 16, height: 16 });
  sexo.addOptionToPage('M', page, { x: 90, y: 580, width: 16, height: 16 });
  const uf = form.createDropdown('uf'); uf.addOptions(['SP', 'RJ', 'MG']); uf.addToPage(page, { x: 50, y: 540, width: 80, height: 24 });
  const lista = form.createOptionList('cor'); lista.addOptions(['Azul', 'Verde']); lista.addToPage(page, { x: 200, y: 500, width: 100, height: 50 });
  const ro = form.createTextField('fixo'); ro.setText('não mexa'); ro.enableReadOnly(); ro.addToPage(page, { x: 300, y: 660, width: 100, height: 24 });
  form.updateFieldAppearances(helv);
  d.addPage([842, 595]).setRotation({ type: 'degrees', angle: 90 } as any);   // página 2 com /Rotate 90
  return d.save();
}

/* ---------- PNG RGBA mínimo, gerado aqui ---------- */
function crc32(buf: Uint8Array) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
function png(w: number, h: number, px: (x: number, y: number) => [number, number, number, number]): Uint8Array {
  const raw = new Uint8Array(h * (1 + w * 4));
  for (let y = 0; y < h; y++) { raw[y * (1 + w * 4)] = 0; for (let x = 0; x < w; x++) raw.set(px(x, y), y * (1 + w * 4) + 1 + x * 4); }
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length); const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length); out.set(Buffer.from(type, 'latin1'), 4); out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length))); return out;
  };
  const ihdr = new Uint8Array(13); const dv = new DataView(ihdr.buffer); dv.setUint32(0, w); dv.setUint32(4, h); ihdr.set([8, 6, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())]));
}

const src = await makeForm();
console.log('form.test');

/* 1. isWinAnsi */
assert.equal(isWinAnsi('João Ação çÇãõ – “ok” €'), true);
assert.equal(isWinAnsi('Ação çÇãõ ≥'), false);
assert.equal(isWinAnsi('✓'), false);
ok('isWinAnsi separa português (WinAnsi) de ≥ e ✓');

/* 2. formValue: texto "João Ação", checkbox, rádio, combo, lista; relidos pelo getFieldObjects */
const fill: EditOp[] = [
  { id: id(), pageIndex: -1, kind: 'formValue', field: 'nome', value: 'João Ação' },
  { id: id(), pageIndex: -1, kind: 'formValue', field: 'aceito', value: true },
  { id: id(), pageIndex: -1, kind: 'formValue', field: 'sexo', value: 'M' },
  { id: id(), pageIndex: -1, kind: 'formValue', field: 'uf', value: 'RJ' },
  { id: id(), pageIndex: -1, kind: 'formValue', field: 'cor', value: 'Verde' },
];
const filled = await applyEditsImpl(src, fill);
{
  const doc = await open(filled);
  const f = (await doc.getFieldObjects())!;
  assert.equal(W(f, 'nome')[0].value, 'João Ação');
  assert.equal(W(f, 'aceito')[0].value, W(f, 'aceito')[0].exportValues);   // marcado = valor de exportação
  // rádio com /Opt: o pdf.js mostra o estado "ligado" do widget ("0", "1"); o 2º widget é o "M"
  const sexo = W(f, 'sexo');
  assert.equal(sexo[0].value, sexo[1].exportValues); assert.equal(sexo[1].exportValues, '1');
  assert.equal(W(f, 'uf')[0].value, 'RJ');
  assert.deepEqual([].concat(W(f, 'cor')[0].value), ['Verde']);
  const annots = await (await doc.getPage(1)).getAnnotations();
  const nome = annots.find((a: any) => a.fieldName === 'nome');
  assert.equal(nome.fieldValue, 'João Ação');
  assert.equal(nome.hasAppearance, true);
  assert.equal(annots.find((a: any) => a.fieldName === 'aceito').fieldValue, 'Yes');
  // reabre no pdf-lib: valor legível e aparência sem NotoSans (cabe em WinAnsi)
  const back = await PDFDocument.load(filled);
  assert.equal(back.getForm().getTextField('nome').getText(), 'João Ação');
  assert.ok(!Buffer.from(filled).includes('NotoSans'), 'não devia embutir NotoSans para WinAnsi');
}
ok('formValue "João Ação" + checkbox + rádio + combo + lista relidos pelo pdf.js (getFieldObjects/getAnnotations)');

/* 3. desmarcar e limpar */
{
  const out = await applyEditsImpl(filled, [
    { id: id(), pageIndex: -1, kind: 'formValue', field: 'aceito', value: false },
    { id: id(), pageIndex: -1, kind: 'formValue', field: 'nome', value: '' },
  ]);
  const f = (await (await open(out)).getFieldObjects())!;
  assert.equal(W(f, 'aceito')[0].value, 'Off');
  assert.equal(W(f, 'nome')[0].value, '');
}
ok('checkbox desmarcada e texto limpo');

/* 3b. rádio pelo nome do estado que o pdf.js informa (o que a interface envia) */
{
  const out = await applyEditsImpl(src, [{ id: id(), pageIndex: -1, kind: 'formValue', field: 'sexo', value: '0' }]);
  const sexo = W((await (await open(out)).getFieldObjects())!, 'sexo');
  assert.equal(sexo[0].value, '0');
  assert.equal((await PDFDocument.load(out)).getForm().getRadioGroup('sexo').getSelected(), 'F');
}
ok('rádio aceita o valor de exportação (/Opt) e o estado do widget do pdf.js');

/* 4. valores inválidos rejeitados em português */
const bad = (field: string, value: string | boolean) => applyEditsImpl(src, [{ id: id(), pageIndex: -1, kind: 'formValue', field, value }]);
await assert.rejects(bad('uf', 'BA'), /Opção inválida para “uf”: “BA”\. Opções: SP, RJ, MG/);
await assert.rejects(bad('sexo', 'X'), /Opção inválida para “sexo”/);
await assert.rejects(bad('cor', 'Roxo'), /Opção inválida/);
await assert.rejects(bad('aceito', 'sim'), /caixa de marcar/);
await assert.rejects(bad('nome', true), /espera um texto/);
await assert.rejects(bad('cpf', '123456'), /no máximo 5 caracteres/);
await assert.rejects(bad('fixo', 'x'), /somente leitura/);
await assert.rejects(bad('naoexiste', 'x'), /Campo “naoexiste” não encontrado/);
{
  const plain = await PDFDocument.create(); plain.addPage();
  await assert.rejects(applyEditsImpl(await plain.save(), [{ id: id(), pageIndex: -1, kind: 'formValue', field: 'a', value: 'b' }]), /não tem campos/);
}
ok('valores inválidos rejeitados com mensagens em português');

/* 5. fora do WinAnsi: embute NotoSans (subset); os símbolos que a Noto Sans não tem (≥ ≤ ≠ → ← ↑ ↓ ≈ ∞) caem na Literata; o texto sai certo */
const SIMBOLOS = '≥ ≤ ≠ → ← ↑ ↓ ≈ ∞';
for (const [value, family] of [['Ação çÇãõ Ωж', 'NotoSans'], ['Ação çÇãõ ≥', 'Literata'], [`Ação ${SIMBOLOS}`, 'Literata']] as const) {
  const out = await applyEditsImpl(src, [{ id: id(), pageIndex: -1, kind: 'formValue', field: 'nome', value }]);
  const s = Buffer.from(out).toString('latin1');
  assert.match(s, new RegExp(`/BaseFont /\\S*${family}`), `${family} embutida`);
  assert.match(s, /\/FontFile2/);
  assert.ok(out.length < src.length + 120_000, `subset grande demais: ${out.length - src.length} bytes`);
  const f = (await (await open(out)).getFieldObjects())!;
  assert.equal(W(f, 'nome')[0].value, value);
  // achatado, o texto da aparência vira texto da página: prova que os glifos e o ToUnicode estão certos
  const flat = await applyEditsImpl(out, [], { flattenForms: true });
  assert.ok((await textOf(flat)).includes(value), `texto achatado: ${await textOf(flat)}`);
}
ok('fora do WinAnsi: NotoSans com subset ("Ação çÇãõ Ωж"); "≥" e os demais símbolos usam a Literata; todos relidos certos');

/* 5b. carimbo de texto e texto livre com os símbolos, na mesma gravação: Literata embutida (subset estático), relida no pdf.js */
{
  const out = await applyEditsImpl(src, [
    { id: id(), pageIndex: 0, kind: 'stamp', glyph: 'text', rect: [50, 400, 400, 425], text: `Carimbo ${SIMBOLOS}` },
    { id: id(), pageIndex: 0, kind: 'freeText', rect: [50, 300, 545, 330], text: `Obs.: ${SIMBOLOS}`, size: 12, color: [0, 0, 0] },
  ]);
  const s = Buffer.from(out).toString('latin1');
  assert.match(s, /\/BaseFont \/\S*Literata/, 'Literata embutida');
  assert.ok(out.length < src.length + 60_000, `subset grande demais: ${out.length - src.length} bytes`);
  assert.ok((await textOf(out)).includes(`Carimbo ${SIMBOLOS}`), `texto do carimbo: ${await textOf(out)}`);
  const ft = (await (await (await open(out)).getPage(1)).getAnnotations()).find((a: any) => a.subtype === 'FreeText');
  assert.equal(ft?.contentsObj?.str, `Obs.: ${SIMBOLOS}`);
  const flat = await applyEditsImpl(out, [], { flattenForms: true });
  assert.ok((await textOf(flat)).includes(`Carimbo ${SIMBOLOS}`), 'reabre e regrava');
}
ok('carimbo e texto livre com ≥ ≤ ≠ → ← ↑ ↓ ≈ ∞: Literata embutida, texto relido certo');

/* 6. flatten: campos somem, o texto fica na página */
{
  const flat = await applyEditsImpl(src, fill, { flattenForms: true });
  const doc = await open(flat);
  assert.equal(await doc.getFieldObjects(), null);
  const annots = await (await doc.getPage(1)).getAnnotations();
  assert.equal(annots.filter((a: any) => a.subtype === 'Widget').length, 0);
  const t = await textOf(flat);
  assert.match(t, /João Ação/); assert.match(t, /RJ/);
}
ok('achatar: sem campos, "João Ação" e "RJ" viram texto da página');

/* 7. stamp: marcas e data no conteúdo da página (inclusive página com /Rotate 90) */
{
  const glyphs = ['check', 'cross', 'dot', 'line'] as const;
  const ops: EditOp[] = glyphs.map((g, i) => ({ id: id(), pageIndex: 0, kind: 'stamp', glyph: g, rect: [50 + i * 30, 400, 70 + i * 30, 420] as Rect }));
  ops.push({ id: id(), pageIndex: 0, kind: 'stamp', glyph: 'date', rect: [50, 350, 200, 370] });
  ops.push({ id: id(), pageIndex: 0, kind: 'stamp', glyph: 'date', rect: [50, 300, 300, 330], text: 'Recebi em mãos\nSão Paulo ≥ 2' });
  ops.push({ id: id(), pageIndex: 1, kind: 'stamp', glyph: 'date', rect: [100, 100, 130, 300], text: 'Girada' });
  const before = (await PDFDocument.load(src)).getPage(0).node.Annots()?.size() ?? 0;
  const out = await applyEditsImpl(src, ops);
  const t = await textOf(out);
  assert.match(t, new RegExp(dataBR(new Date()).replace(/\//g, '\\/')));
  assert.match(t, /Recebi em mãos/); assert.match(t, /São Paulo ≥ 2/);
  assert.match(await textOf(out, 2), /Girada/);
  const after = (await PDFDocument.load(out)).getPage(0).node.Annots()?.size() ?? 0;
  assert.equal(after, before, 'marcas não viram anotação');
  // o texto da página girada sai "em pé" para o leitor: no viewport do pdf.js a linha é horizontal
  const p2 = await (await open(out)).getPage(2);
  const item = (await p2.getTextContent()).items.find((i: any) => i.str === 'Girada') as any;
  const vp = p2.getViewport({ scale: 1 });
  const [a, b] = pdfjs.Util.transform(vp.transform, item.transform);
  assert.ok(Math.abs(b) < 1e-6 && a > 0, `texto girado errado: ${a},${b}`);
  await assert.rejects(applyEditsImpl(src, [{ id: id(), pageIndex: 0, kind: 'stamp', glyph: 'date', rect: [0, 0, 0.2, 10] }]), /pequeno demais/);
}
ok('stamp ✓ ✕ • — data e texto livre (com ≥) no conteúdo; em pé na página girada');

/* 8. uprightMatrix confere com o viewport do pdf.js nas 4 rotações */
{
  for (const rot of [0, 90, 180, 270] as const) {
    const d = await PDFDocument.create(); d.addPage([400, 600]).setRotation({ type: 'degrees', angle: rot } as any);
    const page = await (await open(await d.save())).getPage(1);
    const vp = page.getViewport({ scale: 1 });
    const rect: Rect = [100, 200, 160, 240];
    const { m, w, h } = uprightMatrix(rect, rot);
    const ap = (x: number, y: number) => vp.convertToViewportPoint(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
    const [ox, oy] = ap(0, 0), [rx, ry] = ap(w, 0), [ux, uy] = ap(0, h);
    assert.ok(rx - ox > 0 && Math.abs(ry - oy) < 1e-6, `rot ${rot}: x visual não aponta para a direita`);
    assert.ok(uy - oy < 0 && Math.abs(ux - ox) < 1e-6, `rot ${rot}: y visual não aponta para cima`);
    const box = vp.convertToViewportRectangle(rect);
    assert.ok(Math.abs(Math.abs(box[2] - box[0]) - w) < 1e-6 && Math.abs(Math.abs(box[3] - box[1]) - h) < 1e-6);
  }
}
ok('uprightMatrix: caixa em pé nas rotações 0/90/180/270 (conferido com o viewport do pdf.js)');

/* 9. image: PNG gerado no teste, embutido no rect, sem distorcer; também na página girada */
{
  const sig = png(40, 10, (x, y) => (Math.abs(y - 5 - Math.round(3 * Math.sin(x / 4))) < 2 ? [10, 20, 90, 255] : [0, 0, 0, 0]));
  const out = await applyEditsImpl(src, [
    { id: id(), pageIndex: 0, kind: 'image', rect: [300, 100, 500, 150], png: sig },
    { id: id(), pageIndex: 1, kind: 'image', rect: [200, 200, 250, 400], png: sig },
  ]);
  const doc = await open(out);
  const ol = await (await doc.getPage(1)).getOperatorList();
  const paint = pdfjs.OPS.paintImageXObject;
  assert.ok(ol.fnArray.includes(paint), 'imagem desenhada na página 1');
  // matriz de desenho da imagem: largura 200 (o rect inteiro) × altura 50 (40:10 = 4:1), centralizada
  const tIdx = ol.fnArray.lastIndexOf(pdfjs.OPS.transform, ol.fnArray.indexOf(paint));
  const [a, , , d, e, f] = ol.argsArray[tIdx];
  assert.deepEqual([a, d, e, f].map(v => Math.round(v)), [200, 50, 0, 0]);
  const ol2 = await (await doc.getPage(2)).getOperatorList();
  assert.ok(ol2.fnArray.includes(paint), 'imagem desenhada na página girada');
  const back = await PDFDocument.load(out);
  const xo = back.getPage(0).node.Resources()!.lookup(PDFName.of('XObject')) as any;
  assert.ok(xo.keys().some((k: any) => /Sig/.test(k.asString())));
  await assert.rejects(applyEditsImpl(src, [{ id: id(), pageIndex: 0, kind: 'image', rect: [0, 0, 50, 50], png: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]) }]), /PNG válido/);
}
ok('image: PNG da assinatura embutido no rect (contido, centralizado), também com /Rotate 90');

/* 10. tudo junto + flatten + reabrir de novo (fluxo F04) */
{
  const sig = png(8, 8, () => [0, 0, 0, 255]);
  const out = await applyEditsImpl(src, [...fill,
    { id: id(), pageIndex: 0, kind: 'stamp', glyph: 'check', rect: [400, 400, 420, 420] },
    { id: id(), pageIndex: 0, kind: 'image', rect: [400, 300, 450, 350], png: sig },
    // texto livre do modo Preencher e assinar = op freeText (handler do WP2) na mesma gravação
    { id: id(), pageIndex: 0, kind: 'freeText', rect: [300, 200, 500, 220], text: 'Obs.: ação ≥ 2', size: 12, color: [0, 0, 0] }], { flattenForms: true });
  const ft = (await (await (await open(out)).getPage(1)).getAnnotations()).find((a: any) => a.subtype === 'FreeText');
  assert.equal(ft?.contentsObj?.str, 'Obs.: ação ≥ 2');
  const again = await applyEditsImpl(out, [{ id: id(), pageIndex: 0, kind: 'stamp', glyph: 'date', rect: [50, 50, 200, 70], text: 'ok' }]);
  assert.match(await textOf(again), /João Ação[\s\S]*ok|ok[\s\S]*João Ação/);
}
ok('fluxo completo: preencher + marcar + assinar + texto livre (freeText) + achatar, e editar de novo');

/* 11. injeção dos bytes da fonte (como o app faz por fetch) e escolha por cobertura */
{
  setFontBytes(new Uint8Array(readFileSync(new URL('../public/fonts/NotoSans-Regular.ttf', import.meta.url))));
  const d = await PDFDocument.create();
  assert.match((await fontFor(d, 'Привет')).name, /NotoSans/);
  assert.match((await fontFor(d, '≥')).name, /Literata/);
  assert.equal(await fontFor(d, '→ ∞'), await fontFor(d, '≈'), 'uma só Literata por documento');
  assert.equal((await fontFor(d, 'Ação')).name, 'Helvetica');
  assert.equal(await fontFor(d, 'ж'), await fontFor(d, 'Ω'), 'uma só NotoSans por documento');
  setFontBytes(null);
}
ok('fontFor: Helvetica para WinAnsi, NotoSans (injetada) para o resto, Literata para ≥ → ∞ ≈');

/* ---------- G37/D53: limite de caracteres conta o que o usuário vê (emoji = 1) ---------- */
{
  const src = await makeForm();   // cpf: MaxLen 5
  const v = 'ãé😀😀ç';            // 5 caracteres, 7 unidades UTF-16
  const out = await applyEditsImpl(src, [{ id: id(), kind: 'formValue', pageIndex: -1, field: 'cpf', value: v }]);
  const f = await (await open(out)).getFieldObjects() as any;
  assert.equal(W(f, 'cpf')[0].value, v);
  await assert.rejects(applyEditsImpl(src, [{ id: id(), kind: 'formValue', pageIndex: -1, field: 'cpf', value: v + 'x' }]),
    /aceita no máximo 5 caracteres/);
  // campo pente (comb): uma casa por caractere; a aparência é gerada e o valor volta intacto
  const d = await PDFDocument.create(); const pg = d.addPage([595, 842]);
  const c = d.getForm().createTextField('casas'); c.setMaxLength(3); c.enableCombing(); c.addToPage(pg, { x: 50, y: 300, width: 90, height: 24 });
  const out2 = await applyEditsImpl(await d.save(), [{ id: id(), kind: 'formValue', pageIndex: -1, field: 'casas', value: 'ãé😀' }]);
  const f2 = await (await open(out2)).getFieldObjects() as any;
  assert.equal(W(f2, 'casas')[0].value, 'ãé😀');
  const back = await PDFDocument.load(out2);
  assert.equal(back.getForm().getTextField('casas').getMaxLength(), 3, 'o /MaxLen do arquivo continua 3');
  assert.ok(back.getForm().getTextField('casas').acroField.getWidgets()[0].getNormalAppearance(), 'aparência gerada');
}
ok('G37: MaxLen conta caracteres visíveis (emoji = 1), também no campo pente; o 6º caractere é recusado em português');

/* ---------- G21: contar e apagar assinaturas guardadas (para Configurações) ---------- */
{
  // O Dexie não existe no node: db.ts vira um banco em memória só com a tabela de assinaturas.
  const DB = new URL('../src/core/db.ts', import.meta.url).href;
  const FAKE = `
    const rows = new Map();
    const q = pred => ({ async count() { return [...rows.values()].filter(pred).length; },
      async delete() { for (const [k, r] of [...rows]) if (pred(r)) rows.delete(k); },
      async toArray() { return [...rows.values()].filter(pred); } });
    export const db = { signatures: {
      async add(r) { rows.set(r.id, r); }, async delete(k) { rows.delete(k); }, async clear() { rows.clear(); },
      async count() { return rows.size; }, where(f) { return { equals: v => q(r => r[f] === v) }; },
    }, async transaction(_m, ...a) { return a[a.length - 1](); } };`;
  registerHooks({
    resolve: (spec: string, ctx: any, next: any) => (spec === '../../../core/db' && ctx.parentURL?.includes('/fillsign/') ? next('../../../core/db.ts', ctx) : next(spec, ctx)),
    load: (url: string, ctx: unknown, next: any) => (url === DB ? { format: 'module', source: FAKE, shortCircuit: true } : next(url, ctx)),
  });
  const sigs = await import('../src/viewer/modes/fillsign/signatures.ts');
  const img = { png: new Uint8Array([1]), dataUrl: 'data:image/png;base64,AQ==', width: 1, height: 1, paths: [] };
  assert.equal(await sigs.countSignatures(), 0);
  assert.equal(await sigs.clearSignatures(), 0);
  await sigs.saveSignature('signature', img); await sigs.saveSignature('signature', img); await sigs.saveSignature('initials', img);
  assert.equal(await sigs.countSignatures(), 3);
  assert.equal(await sigs.countSignatures('signature'), 2);
  assert.equal(await sigs.countSignatures('initials'), 1);
  assert.equal(await sigs.clearSignatures('initials'), 1);
  assert.equal(await sigs.countSignatures('initials'), 0);
  assert.equal(await sigs.countSignatures('signature'), 2, 'apagar rubricas não mexe nas assinaturas');
  await sigs.saveSignature('initials', img);
  assert.equal(await sigs.clearSignatures(), 3);
  assert.equal(await sigs.countSignatures(), 0);
  // G21: a caixa "Guardar" começa desmarcada
  assert.match(readFileSync(new URL('../src/viewer/modes/fillsign/SignaturePad.tsx', import.meta.url), 'utf8'), /const \[save, setSave\] = useState\(false\)/);
}
ok('G21: countSignatures/clearSignatures (por tipo e todas) e "Guardar assinatura" desmarcado de início');

/* ---------- D69/D70: digitação de um campo = um passo de desfazer ---------- */
{
  // Reproduz o caminho do FormLayer (commit: push na 1ª gravação e update depois, todos com a chave da passagem) sobre o
  // coalesceStep real do useDocument (a mesma regra: junta só se a última mudança teve a mesma chave e nada mudou).
  const { coalesceStep } = await import('../src/viewer/saveLogic.ts');
  type H = { ops: EditOp[]; past: EditOp[][]; future: EditOp[][] };
  let h: H = { ops: [], past: [], future: [] };
  let last: { key: string; ops: EditOp[] } | null = null;
  const change = (fn: (o: EditOp[]) => EditOp[], key?: string) => {
    h = coalesceStep(h, fn(h.ops), key, last) as H;
    last = key ? { key, ops: h.ops } : null;
  };
  const setVal = (opId: string, value: string, key: string) => change(cur => cur.map(o => (o.id === opId ? { ...o, value } as EditOp : o)), key);
  change(cur => [...cur, { id: 'f1', kind: 'formValue', pageIndex: -1, field: 'nome', value: 'J' }], 'campo:nome:1');   // 1ª pausa: cria a op
  for (const v of ['Jo', 'João', 'João A', 'João Ação']) setVal('f1', v, 'campo:nome:1');           // pausas seguintes
  assert.equal(h.past.length, 1, 'campo novo: criar + digitar = 1 passo');
  for (const v of ['João Ação S', 'João Ação Silva']) setVal('f1', v, 'campo:nome:2');               // reentrou no campo
  assert.equal(h.past.length, 2, 'nova passagem pelo campo = mais UM passo');
  h = { ops: h.past[h.past.length - 1], past: h.past.slice(0, -1), future: [] }; last = null;           // desfazer
  assert.equal((h.ops[0] as any).value, 'João Ação', 'desfazer volta ao fim da passagem anterior');
  // as duas camadas passam a chave
  const src = (f: string) => readFileSync(new URL(`../src/viewer/modes/fillsign/${f}`, import.meta.url), 'utf8');
  assert.match(src('FormLayer.tsx'), /ctx\.update\(pend\.id, \{ value \} as Partial<EditOp>, coalesce \? \{ coalesce \} : undefined\)/);
  assert.match(src('FormLayer.tsx'), /ctx\.push\(op, \{ coalesce \}\)/);
  assert.match(src('ItemsLayer.tsx'), /\{ coalesce: live\.current\.key \}/);
  assert.match(src('ItemsLayer.tsx'), /!op\.text \? newItemKey\(op\.id\)/);
  assert.match(src('FillSignOverlay.tsx'), /ctx\.push\(op, \{ coalesce: newItemKey\(opId\) \}\)/);
}
ok('D69/D70: cada passagem pela digitação de um campo vira um passo de desfazer (campo novo e texto livre novo: criar + digitar = 1)');

console.log(`OK: ${n} verificações de formulário, marcas e assinatura`);

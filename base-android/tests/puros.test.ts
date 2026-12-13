// node tests/puros.test.ts : revisão (Teo). Lógica pura que não tinha teste: geometria dos modos Comentar e
// Preencher/assinar, leitura das anotações salvas (saved.ts), configurações e pastas ignoradas (settings.ts),
// guarda de leitura e nomes de arquivo (core/files), limite de assinaturas salvas, WinAnsi e idFor.
//
// O Dexie (IndexedDB) não existe no node: um hook de carga troca src/core/db.ts por um banco em memória com a
// mesma superfície usada por esses módulos (o idFor continua sendo o REAL). Os módulos do app importam sem ".ts":
// um hook de resolução tenta "<caminho>.ts". Nada disso muda o código de produção.
//
// "bugAberto" = comportamento correto esperado que hoje falha (registrado em replica/revisao/teo.md).
// Helper em tests/strict.ts: STRICT=1 derruba todos; STRICT=T7b só esse. T7a (autor, luna) foi corrigido e virou teste normal; T7b = nome (vigia).
import assert from 'node:assert/strict';
import { criarStrict } from './strict.ts';
import { registerHooks } from 'node:module';

const DB_REAL = new URL('../src/core/db.ts', import.meta.url).href;
const FAKE_DB = `
export { idFor } from ${JSON.stringify(DB_REAL + '?real')};
// nomes de tipos que alguns módulos importam sem "import type" (só existem no TypeScript)
export const DocumentRow = undefined, RootRow = undefined, SignatureRow = undefined, DraftRow = undefined, SettingRow = undefined;
class Table {
  constructor(key) { this.key = key; this.rows = new Map(); }
  async get(k) { const r = this.rows.get(k); return r && structuredClone(r); }
  async put(r) { this.rows.set(r[this.key], structuredClone(r)); }
  async add(r) { if (this.rows.has(r[this.key])) throw new Error('ConstraintError'); this.rows.set(r[this.key], structuredClone(r)); }
  async delete(k) { this.rows.delete(k); }
  async update(k, patch) { const r = this.rows.get(k); if (!r) return 0; Object.assign(r, patch); return 1; }
  async clear() { this.rows.clear(); }
  async toArray() { return [...this.rows.values()].map(r => structuredClone(r)); }
  where(field) {
    const t = this;
    return { equals(v) {
      let pred = r => r[field] === v;
      const q = {
        and(fn) { const p = pred; pred = r => p(r) && fn(r); return q; },
        async first() { return [...t.rows.values()].find(pred); },
        async count() { return [...t.rows.values()].filter(pred).length; },
        async toArray() { return [...t.rows.values()].filter(pred).map(r => structuredClone(r)); },
        async sortBy(k) { return (await q.toArray()).sort((a, b) => String(a[k]).localeCompare(String(b[k]))); },
        async delete() { for (const [k, r] of [...t.rows]) if (pred(r)) t.rows.delete(k); },
      };
      return q;
    } };
  }
}
export const db = {
  documents: new Table('id'), drafts: new Table('id'), signatures: new Table('id'),
  scanRuns: new Table('id'), roots: new Table('id'), settings: new Table('key'),
  async transaction(_mode, ...args) { return args[args.length - 1](); },
};
`;
registerHooks({
  resolve(spec: string, ctx: { parentURL?: string }, next: (s: string, c: unknown) => { url: string }) {
    try { return next(spec, ctx); } catch (e) {
      if (/^\.\.?\//.test(spec) && ctx.parentURL?.includes('/src/')) return next(spec + '.ts', ctx);
      throw e;
    }
  },
  load(url: string, ctx: unknown, next: (u: string, c: unknown) => unknown) {
    if (url === DB_REAL) return { format: 'module', source: FAKE_DB, shortCircuit: true };
    const r = next(url, ctx) as { source?: unknown };
    // o db.ts real importa `Table` (só tipo) sem `import type`: o node não acha o export. Só para carregar o idFor.
    if (url === DB_REAL + '?real') return { ...r, source: String(r.source).replace(/import Dexie, \{ Table \} from 'dexie';/, "import Dexie from 'dexie';") };
    // idem para a interface PluginListenerHandle do Capacitor (CJS no node)
    if (url.includes('/src/core/files/')) return { ...r, source: String(r.source).replace(/, PluginListenerHandle \}/, ' }') };
    return r;
  },
});

// DOM mínimo: só o que files/index.ts (download no navegador) e fillsign/geom.ts (medida de texto) tocam.
const clicks: { download: string; href: string }[] = [];
(globalThis as any).document = {
  baseURI: 'http://localhost/',
  documentElement: { classList: { toggle() { /* tema */ } } },
  createElement(tag: string) {
    if (tag === 'canvas') return { getContext: () => null };
    const el: any = { click() { clicks.push({ download: el.download, href: el.href }); } };
    return el;
  },
};

const { PDFDocument, StandardFonts, degrees } = await import('@cantoo/pdf-lib');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const { db, idFor } = await import('../src/core/db.ts') as any;
const settings = await import('../src/core/settings.ts');
const files = await import('../src/core/files/index.ts');
const sigs = await import('../src/viewer/modes/fillsign/signatures.ts');
const cgeom = await import('../src/viewer/modes/comment/geom.ts');
const fgeom = await import('../src/viewer/modes/fillsign/geom.ts');
const saved = await import('../src/viewer/modes/comment/saved.ts');
const { isWinAnsi, winAnsiSafe } = await import('../src/core/pdf/winansi.ts');
const { applyEditsImpl } = await import('../src/core/edit/apply.ts');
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
const hasLoneSurrogate = (s: string) => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s);

/* ---------- configurações ---------- */
await test('settings: padrões, valores corrompidos no banco viram o padrão, autor aparado e limitado', async () => {
  assert.equal(await settings.getSetting('reduzirAnimacoes'), 'sistema');
  assert.equal(await settings.getSetting('author'), 'Eu');
  assert.equal(await settings.getSetting('defaultView'), 'continuous');
  assert.equal(await settings.getSetting('night'), false);
  await db.settings.put({ key: 'reduzirAnimacoes', value: 'roxo' });
  await db.settings.put({ key: 'author', value: { nome: 'x' } });
  await db.settings.put({ key: 'defaultView', value: 'reading' });
  await db.settings.put({ key: 'night', value: 'true' });
  assert.equal(await settings.getSetting('reduzirAnimacoes'), 'sistema');
  assert.equal(await settings.getSetting('author'), 'Eu');
  assert.equal(await settings.getSetting('defaultView'), 'continuous');
  assert.equal(await settings.getSetting('night'), false, 'string "true" não liga o noturno');
  await settings.setSetting('author', '   Ana Ação   ');
  assert.equal(await settings.getSetting('author'), 'Ana Ação');
  await settings.setSetting('author', 'x'.repeat(200));
  assert.equal((await settings.getSetting('author')).length, settings.AUTHOR_MAX);
  await settings.setSetting('author', '   ');
  assert.equal(await settings.getSetting('author'), 'Eu', 'autor em branco volta ao padrão');
  await settings.setSetting('reduzirAnimacoes', 'sempre');
  assert.equal((await db.settings.get('reduzirAnimacoes'))?.value, 'sempre');
  await settings.setSetting('reduzirAnimacoes', 'sistema');
  assert.equal((await db.settings.get('reduzirAnimacoes'))?.value, 'sistema');
});

await test('T7a (corrigido pela luna): autor com emoji na posição 64 não fica com metade do emoji (corte por ponto de código)', async () => {
  await settings.setSetting('author', 'a'.repeat(63) + '😀');
  const a = await settings.getSetting('author');
  assert.ok(!hasLoneSurrogate(a), `autor termina com surrogate solto: ${JSON.stringify(a.slice(-2))}`);
});

await test('pastas ignoradas: só absolutas, normaliza a barra final, idempotente, "dentro de" sem falso prefixo', async () => {
  await assert.rejects(settings.ignoreFolder('/'), /não pode ser ignorada/);
  await assert.rejects(settings.ignoreFolder('Download'), /não pode ser ignorada/);
  await assert.rejects(settings.ignoreFolder(''), /não pode ser ignorada/);
  await settings.ignoreFolder('/storage/emulated/0/WhatsApp/');
  await settings.ignoreFolder('/storage/emulated/0/WhatsApp');
  const rows = await db.roots.where('kind').equals('ignored').toArray();
  assert.deepEqual(rows.map((r: { path: string }) => r.path), ['/storage/emulated/0/WhatsApp']);
  // uma raiz já cadastrada com outro tipo vira "ignored" (sem duplicar o caminho, que é único no índice)
  await db.roots.put({ id: 'dev:1', path: '/storage/emulated/0/Música', kind: 'device' });
  await settings.ignoreFolder('/storage/emulated/0/Música');
  assert.equal((await db.roots.get('dev:1'))?.kind, 'ignored');
  const ign = ['/storage/emulated/0/WhatsApp'];
  assert.equal(settings.isUnderIgnored('/storage/emulated/0/WhatsApp/Media', ign), true);
  assert.equal(settings.isUnderIgnored('/storage/emulated/0/WhatsApp', ign), true);
  assert.equal(settings.isUnderIgnored('/storage/emulated/0/WhatsApp Business', ign), false, 'prefixo sem barra não conta');
  await settings.unignoreFolder('/storage/emulated/0/WhatsApp');
  assert.equal((await db.roots.where('kind').equals('ignored').toArray()).length, 1);
});

/* ---------- arquivos ---------- */
await test('files.readBytes (A3): recusa caminho fora da lista; codifica acentos, espaço, # e ? no caminho; 403/404 em português', async () => {
  await assert.rejects(files.readBytes('/storage/emulated/0/Download/segredo.pdf'), /não está na sua lista/);
  await assert.rejects(files.readBytes('mem:sumiu.pdf:1:1'), /não está mais disponível/);
  const path = '/storage/emulated/0/Download/Relatório #1 ? 50%.pdf';
  await db.documents.put({ id: idFor(path), uri: path, name: 'Relatório #1 ? 50%.pdf', folder: '/storage/emulated/0/Download', sizeBytes: 3, modifiedAt: 0, favorite: 0, tags: [], source: 'scan', missing: false });
  const seen: string[] = [];
  const realFetch = globalThis.fetch;
  try {
    (globalThis as any).fetch = async (u: string) => { seen.push(u); return new Response(new Uint8Array([37, 80, 68]), { status: 200 }); };
    const b = await files.readBytes(path);
    assert.deepEqual([...b], [37, 80, 68]);
    assert.equal(seen[0], '/storage/emulated/0/Download/Relat%C3%B3rio%20%231%20%3F%2050%25.pdf');
    (globalThis as any).fetch = async () => new Response('', { status: 403 });
    await assert.rejects(files.readBytes(path), /Arquivo não encontrado/);
    (globalThis as any).fetch = async () => new Response('', { status: 500 });
    await assert.rejects(files.readBytes(path), /Erro 500/);
  } finally { globalThis.fetch = realFetch; }
});

await test('files.saveNew (web): nome limpo (barras, controles, "..", sem extensão dupla), pasta Criados, linha no banco', async () => {
  const cases: [string, string][] = [
    ['Relatório 😀 final.PDF', 'Relatório 😀 final.pdf'],
    ['../../etc/passwd', '._._etc_passwd.pdf'],
    ['a\u0000b\nc', 'a_b_c.pdf'],
    ['   ', 'Documento.pdf'],
    ['contrato.pdf.pdf', 'contrato.pdf.pdf'],
  ];
  for (const [input, want] of cases) {
    const row = await files.saveNew(input, new Uint8Array([37, 80, 68, 70]));
    assert.equal(row.name, want, JSON.stringify(input));
    assert.equal(row.folder, 'Criados');
    assert.equal(row.source, 'created');
    assert.equal(clicks.at(-1)?.download, want, 'o download usa o nome limpo');
    assert.ok(await db.documents.get(row.id));
  }
  const long = await files.saveNew('n'.repeat(300), new Uint8Array([1]));
  assert.equal(long.name.length, 124, '120 caracteres + ".pdf"');
});

await bugAberto('T7b', 'saveNew (web) com emoji na posição 120 não grava nome com metade do emoji (files/index.ts:145)', async () => {
  const row = await files.saveNew('n'.repeat(119) + '😀 resto', new Uint8Array([1]));
  assert.ok(!hasLoneSurrogate(row.name), `nome com surrogate solto: ${JSON.stringify(row.name.slice(-6))}`);
});

await test('files: fmtSize, shortFolder', () => {
  assert.equal(files.fmtSize(0), '0 B');
  assert.equal(files.fmtSize(1023), '1023 B');
  assert.equal(files.fmtSize(1536), '2 KB');
  assert.equal(files.fmtSize(5.25 * 1024 * 1024), '5,3 MB');
  assert.equal(files.shortFolder('/storage/emulated/0/Download'), 'Download');
  assert.equal(files.shortFolder('/storage/emulated/0'), 'Armazenamento interno');
  assert.equal(files.shortFolder('/storage/emulated/0/Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Documents'), 'WhatsApp/WhatsApp Documents');
});

await test('idFor: estável, distingue acentos e normalização; sem colisão em 20 000 caminhos parecidos', () => {
  assert.equal(idFor('/a/b.pdf'), idFor('/a/b.pdf'));
  assert.notEqual(idFor('/a/relatorio.pdf'), idFor('/a/relatório.pdf'));
  assert.notEqual(idFor('/a/relatório.pdf'), idFor('/a/relatório.pdf'), 'NFC × NFD são caminhos diferentes no disco');
  const ids = new Set<string>();
  for (let i = 0; i < 20000; i++) ids.add(idFor(`/storage/emulated/0/Download/Documento (${i}).pdf`));
  assert.equal(ids.size, 20000);
});

/* ---------- assinaturas salvas ---------- */
await test('assinaturas: no máximo 3 de cada tipo (a 4ª é recusada com mensagem), rubricas contam à parte; data URL → bytes', async () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const img = { png: new Uint8Array(), dataUrl: png, width: 1, height: 1, paths: [] };
  for (let i = 0; i < 3; i++) await sigs.saveSignature('signature', img);
  await assert.rejects(sigs.saveSignature('signature', img), /já tem 3 assinaturas/);
  await sigs.saveSignature('initials', img);
  assert.equal((await sigs.listSignatures('signature')).length, 3);
  assert.equal((await sigs.listSignatures('initials')).length, 1);
  assert.deepEqual([...sigs.dataUrlToBytes(png)].slice(0, 4), [0x89, 0x50, 0x4e, 0x47]);
});

/* ---------- geometria do modo Comentar (borracha) ---------- */
await test('comentar/geom: caixa das ops e acerto da borracha (tolerância, espessura da caneta, ponto isolado)', () => {
  const hl = { id: 'a', kind: 'highlight', pageIndex: 0, quads: [[10, 10, 50, 20], [10, 30, 30, 40]], color: [1, 1, 0] } as EditOp;
  assert.deepEqual(cgeom.opBox(hl), [10, 10, 50, 40]);
  assert.equal(cgeom.hitsOp(hl, [40, 35], 0), false, 'vão entre as linhas não conta');
  assert.equal(cgeom.hitsOp(hl, [20, 35], 0), true);
  const ink = { id: 'b', kind: 'ink', pageIndex: 0, paths: [[[0, 0], [100, 0]], [[200, 200]]], color: [0, 0, 0], width: 10 } as EditOp;
  assert.equal(cgeom.hitsOp(ink, [50, 4], 0), true, 'dentro da metade da espessura');
  assert.equal(cgeom.hitsOp(ink, [50, 6], 0), false);
  assert.equal(cgeom.hitsOp(ink, [203, 200], 0), true, 'ponto isolado (toque)');
  assert.equal(cgeom.opBox({ id: 'c', kind: 'ink', pageIndex: 0, paths: [], color: [0, 0, 0], width: 1 } as EditOp), null);
  assert.equal(cgeom.opBox({ id: 'd', kind: 'highlight', pageIndex: 0, quads: [], color: [0, 0, 0] } as EditOp), null);
  assert.equal(cgeom.opBox({ id: 'e', kind: 'deleteAnnot', pageIndex: 0, annotId: '1R' } as EditOp), null);
  assert.deepEqual(cgeom.opBox({ id: 'f', kind: 'note', pageIndex: 0, at: [100, 100], text: '', color: [0, 0, 0] } as EditOp), [90, 90, 110, 110]);
  const savedInk = { id: '9R', pageIndex: 0, subtype: 'Ink', rect: [0, 0, 100, 100], quads: [], inkPaths: [[[0, 0], [100, 100]]], author: '', contents: '' } as any;
  assert.equal(cgeom.hitsSaved(savedInk, [50, 50], 1), true);
  assert.equal(cgeom.hitsSaved(savedInk, [90, 10], 1), false, 'dentro do rect mas longe do traço');
  assert.equal(cgeom.hitsSaved({ ...savedInk, inkPaths: [] }, [90, 10], 1), true, 'nota/caixa: o rect basta');
});

/* ---------- geometria do Preencher e assinar ---------- */
const g = await PDFDocument.create();
g.addPage([600, 800]);
g.addPage([600, 800]).setRotation(degrees(90));
const gpdf = await pdfjs.getDocument({ data: await g.save(), isEvalSupported: false, verbosity: 0 }).promise;
await test('fillsign/geom: caixa presa dentro da página; ida e volta caixa↔rect em página normal e girada', async () => {
  for (const n of [1, 2]) {
    const vp = (await gpdf.getPage(n)).getViewport({ scale: 1.5 });
    const c = fgeom.clampBox({ left: -50, top: vp.height - 10, width: 100, height: 40 }, vp);
    assert.deepEqual([c.left, c.top + c.height <= vp.height], [0, true]);
    const huge = fgeom.clampBox({ left: 10, top: 10, width: vp.width * 3, height: 5 }, vp);
    assert.equal(huge.width, vp.width);
    const box = { left: 30, top: 60, width: 150, height: 45 };
    const back = fgeom.rectToBox(fgeom.boxToRect(box, vp), vp);
    for (const k of ['left', 'top', 'width', 'height'] as const) assert.ok(Math.abs(back[k] - box[k]) < 1e-6, `${k} pág. ${n}`);
    const r = fgeom.rectAt(vp, [vp.width - 1, vp.height - 1], 100, 20);
    const rb = fgeom.rectToBox(r, vp);
    assert.ok(rb.left + rb.width <= vp.width + 1e-6 && rb.top + rb.height <= vp.height + 1e-6, 'item no canto não sai da página');
  }
  assert.ok(fgeom.fitTextSize('Texto', 100, 20) >= 1);
  assert.equal(fgeom.fitTextSize('', 100, 0), 1, 'nunca menor que 1');
  assert.equal(fgeom.hojeBR(new Date(2026, 0, 5)), '05/01/2026');
});

/* ---------- anotações salvas (lista e borracha) ---------- */
await test('saved: datas do PDF (fuso, Z, só ano, lixo) e leitura das anotações do arquivo (widget fica de fora), texto marcado, cache', async () => {
  assert.equal(saved.pdfDate("D:20261126103000-03'00'")?.toISOString(), '2026-11-26T13:30:00.000Z');
  assert.equal(saved.pdfDate('D:20261126103000Z')?.toISOString(), '2026-11-26T10:30:00.000Z');
  assert.equal(saved.pdfDate("D:20261126103000+05'30'")?.toISOString(), '2026-11-26T05:00:00.000Z');
  assert.equal(saved.pdfDate('D:2026')?.toISOString(), '2026-01-01T00:00:00.000Z');
  assert.equal(saved.pdfDate('ontem'), undefined);
  assert.equal(saved.pdfDate(42), undefined);
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  d.addPage([595, 842]).drawText('Texto marcado aqui', { x: 50, y: 700, size: 20, font: f });
  const form = d.getForm(); const tf = form.createTextField('campo'); tf.addToPage(d.getPage(0), { x: 50, y: 300, width: 100, height: 20 });
  const out = await applyEditsImpl(await d.save(), [
    { id: 'h', kind: 'highlight', pageIndex: 0, quads: [[50, 695, 400, 720]], color: [1, 1, 0], author: 'Ana' },
    { id: 'i', kind: 'ink', pageIndex: 0, paths: [[[10, 10], [60, 60], [110, 10]]], color: [0, 0, 0], width: 2 },
    { id: 'n', kind: 'note', pageIndex: 0, at: [400, 400], text: 'Olá', color: [1, 1, 0], author: 'Bia' },
  ]);
  const pdf = await pdfjs.getDocument({ data: out, isEvalSupported: false, verbosity: 0 }).promise;
  const list = await saved.loadSaved(pdf as any, 0);
  assert.deepEqual(list.map(a => a.subtype).sort(), ['Highlight', 'Ink', 'Text'], 'widget fora da lista');
  const h = list.find(a => a.subtype === 'Highlight')!;
  assert.equal(h.author, 'Ana');
  assert.equal(h.quads.length, 1);
  assert.ok(h.modified instanceof Date && !Number.isNaN(h.modified.getTime()));
  assert.equal(list.find(a => a.subtype === 'Ink')!.inkPaths.length, 1);
  assert.equal(list.find(a => a.subtype === 'Text')!.contents, 'Olá');
  assert.equal(await saved.markedText(pdf as any, h), 'Texto marcado aqui');
  assert.strictEqual(saved.loadSaved(pdf as any, 0), saved.loadSaved(pdf as any, 0), 'cache por documento');
});

/* ---------- WinAnsi (fonte única, D1/D5) ---------- */
await test('winansi: emoji vira UM "?" (não dois), acento decomposto vira composto, controles somem, € e “” cabem', () => {
  assert.equal(winAnsiSafe('a😀b'), 'a?b');
  assert.equal(winAnsiSafe('ão'), 'ão');
  assert.equal(winAnsiSafe('x\u0000\u0007​﻿y'), 'xy');
  assert.equal(winAnsiSafe('linha 1\nlinha\t2'), 'linha 1\nlinha\t2');
  assert.equal(winAnsiSafe('€ “aspas” — ok'), '€ “aspas” — ok');
  assert.equal(winAnsiSafe('≥ ≤ → ✓'), '>= <= -> v');
  assert.equal(winAnsiSafe('日本', '_'), '__');
  assert.equal(isWinAnsi('Ação € “x”'), true);
  assert.equal(isWinAnsi('\u0080'), false, 'controle C1 não é texto');
  assert.equal(isWinAnsi('😀'), false);
  assert.equal(isWinAnsi(''), true);
});

/* ---------- protocolo do worker de edição e cliente (core/edit/index.ts) ---------- */
await test('edit.worker: responde pelo id, transfere o resultado, erro vira mensagem em português; função desconhecida recusada', async () => {
  const posted: { m: any; t?: unknown[] }[] = [];
  (globalThis as any).self = { onmessage: null, postMessage: (m: unknown, t?: unknown[]) => posted.push({ m, t }) };
  await import('../src/core/edit/edit.worker.ts');
  const onmessage = (globalThis as any).self.onmessage as (e: { data: unknown }) => Promise<void>;
  const d = await PDFDocument.create(); d.addPage([100, 100]); const bytes = await d.save();
  await onmessage({ data: { id: 7, fn: 'reorganize', args: [bytes, [{ src: 0 }, { blank: [100, 100] }]] } });
  assert.equal(posted[0].m.id, 7); assert.equal(posted[0].m.ok, true);
  assert.equal(posted[0].t?.[0], posted[0].m.out.buffer, 'resultado transferido (sem cópia)');
  await onmessage({ data: { id: 8, fn: 'applyEdits', args: [new TextEncoder().encode('lixo'), []] } });
  assert.deepEqual(posted[1].m, { id: 8, ok: false, error: 'Este arquivo não é um PDF válido ou está corrompido.' });
  await onmessage({ data: { id: 9, fn: 'rm -rf', args: [] } });
  assert.equal(posted[2].m.ok, false); assert.match(posted[2].m.error, /Função desconhecida/);
});

await test('cliente do worker: os bytes de quem chama ficam intactos (cópia transferida); respostas casam pelo id; splitPdf informa o progresso', async () => {
  const sent: { msg: any; transfer: ArrayBuffer[] }[] = [];
  class FakeWorker {
    onmessage: ((e: { data: unknown }) => void) | null = null; onerror = null; onmessageerror = null;
    postMessage(msg: any, transfer: ArrayBuffer[]) {
      sent.push({ msg, transfer });
      // responde fora de ordem: o pedido mais novo primeiro
      setTimeout(() => this.onmessage?.({ data: { id: msg.id, ok: true, out: new Uint8Array([msg.id]) } }), 50 - msg.id);
    }
    terminate() { /* nada */ }
  }
  (globalThis as any).Worker = FakeWorker;
  const edit = await import('../src/core/edit/index.ts');
  const mine = new Uint8Array([1, 2, 3]);
  const [a, b] = await Promise.all([edit.applyEdits(mine, []), edit.compressPdf(mine, 'low')]);
  assert.deepEqual([...mine], [1, 2, 3], 'o buffer de quem chamou não foi transferido');
  assert.notEqual(sent[0].transfer[0], mine.buffer);
  assert.deepEqual([a[0], b[0]], [sent[0].msg.id, sent[1].msg.id], 'cada promessa recebe a sua resposta');
  const progress: string[] = [];
  const parts = await edit.splitPdf(mine, [[0], [1], [2]], undefined, (done, total) => progress.push(`${done}/${total}`));
  assert.equal(parts.length, 3);
  assert.deepEqual(progress, ['1/3', '2/3', '3/3']);
});

strict.fimStrict();
console.log(`OK: ${passed} testes de lógica pura${strict.abertos ? `; ${strict.abertos} bug(s) aberto(s) registrados (STRICT=1 ou STRICT=<ids> para falhar)` : ''}.`);

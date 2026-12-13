// tests/settings-luna.test.ts : OS-B6 (Luna). Migração das ids v2 (D28/G26), SHA-256, autor com emoji (G75/T7a),
// unignoreFolder normalizado (G76), thumbsAuto (F1/DB-3), fila e posição do toast global (G84).
// Roda com: node tests/settings-luna.test.ts
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const DB_REAL = new URL('../src/core/db.ts', import.meta.url).href;
// O settings.ts usa o db: aqui ele recebe um banco falso em memória (só roots/settings), e o resto do db.ts é o real.
const FAKE_DB = `
export { idFor, sha256Hex, migrateIdsV2, upgradeV2, splitThumbsV3, upgradeV3, removeDocumentIn } from ${JSON.stringify(DB_REAL + '?real')};
class Table {
  constructor(key) { this.key = key; this.rows = new Map(); }
  async get(k) { const r = this.rows.get(k); return r && structuredClone(r); }
  async put(r) { this.rows.set(r[this.key], structuredClone(r)); }
  async delete(k) { this.rows.delete(k); }
  async update(k, patch) { const r = this.rows.get(k); if (!r) return 0; Object.assign(r, patch); return 1; }
  async toArray() { return [...this.rows.values()].map(r => structuredClone(r)); }
  where(field) {
    const t = this;
    return { equals(v) {
      let pred = r => r[field] === v;
      const q = {
        and(fn) { const p = pred; pred = r => p(r) && fn(r); return q; },
        async first() { return [...t.rows.values()].find(pred); },
        async toArray() { return [...t.rows.values()].filter(pred).map(r => structuredClone(r)); },
        async delete() { for (const [k, r] of [...t.rows]) if (pred(r)) t.rows.delete(k); },
      };
      return q;
    } };
  }
}
export const db = { roots: new Table('id'), settings: new Table('key') };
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
    return next(url, ctx);
  },
});

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

const dbm = await import('../src/core/db.ts') as typeof import('../src/core/db.ts');
const settings = await import('../src/core/settings.ts') as typeof import('../src/core/settings.ts');
const tq = await import('../src/app/toastQueue.ts') as typeof import('../src/app/toastQueue.ts');
const fakeDb = (await import('../src/core/db.ts') as any).db;
const st = await import('../src/app/startup.ts') as typeof import('../src/app/startup.ts');

/* ---------- SHA-256 e idFor (D28) ---------- */
await test('sha256Hex confere com os vetores da norma e com o node:crypto (ASCII, acentos, emoji, tamanhos de borda)', () => {
  assert.equal(dbm.sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(dbm.sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const casos = ['/storage/emulated/0/Download/relatório.pdf', 'relatório', '😀 nome 📄', 'x'.repeat(10_000)];
  for (let n = 50; n <= 130; n++) casos.push('a'.repeat(n));   // passa pelas bordas de 55/56/64/119/120/128 bytes
  for (const c of casos) assert.equal(dbm.sha256Hex(c), createHash('sha256').update(c, 'utf8').digest('hex'), `diferente para ${c.slice(0, 20)}… (${c.length})`);
});

await test('idFor: síncrono, 32 hex, igual ao começo do SHA-256; distingue NFC×NFD; sem colisão em 50 000 caminhos', () => {
  const p = '/storage/emulated/0/Download/a.pdf';
  const id = dbm.idFor(p);
  assert.equal(typeof id, 'string');
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.equal(id, createHash('sha256').update(p).digest('hex').slice(0, 32));
  assert.notEqual(dbm.idFor('/a/relatório.pdf'), dbm.idFor('/a/relatório.pdf'.normalize('NFD')));
  const ids = new Set<string>();
  for (let i = 0; i < 50_000; i++) ids.add(dbm.idFor(`/storage/emulated/0/Download/Documento (${i}).pdf`));
  assert.equal(ids.size, 50_000);
});

/* ---------- migração v2 ---------- */
// id antigo (FNV-1a 32 + tamanho), como a v1 gravava
const fnv = (uri: string) => { let h = 0x811c9dc5; for (let i = 0; i < uri.length; i++) { h ^= uri.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0') + uri.length.toString(16); };
const docV1 = (uri: string, extra: Record<string, unknown> = {}) => ({ id: fnv(uri), uri, name: uri.split('/').pop()!, folder: '/x', sizeBytes: 10, modifiedAt: 1, favorite: 0 as 0 | 1, tags: [] as string[], source: 'scan' as const, missing: false, ...extra });

await test('migrateIdsV2: preserva favorito, miniatura, thumbState, última página e rascunho (id e documentId novos); órfão fica', () => {
  const a = docV1('/storage/emulated/0/Download/contrato.pdf', { favorite: 1, thumbDataUrl: 'data:image/png;base64,AAAA', thumbState: 'falhou', lastPage: 7, lastZoom: 1.5, tags: ['trabalho'] });
  const b = docV1('/storage/emulated/0/Documents/PDF/nota.pdf');
  const drafts = [
    { id: a.id, documentId: a.id, updatedAt: 5, ops: [{ kind: 'x' }] },
    { id: 'orfao', documentId: 'sumiu', updatedAt: 6, ops: [] },
  ];
  const r = dbm.migrateIdsV2([a, b], drafts);
  assert.equal(r.changed, true);
  assert.equal(r.orphanDrafts, 1);
  const na = r.documents.find(d => d.uri === a.uri)!;
  assert.equal(na.id, dbm.idFor(a.uri));
  assert.equal(na.favorite, 1);
  assert.equal(na.thumbDataUrl, 'data:image/png;base64,AAAA');
  assert.equal(na.thumbState, 'falhou');
  assert.equal(na.lastPage, 7); assert.equal(na.lastZoom, 1.5); assert.deepEqual(na.tags, ['trabalho']);
  const d = r.drafts.find(x => x.documentId === na.id)!;
  assert.ok(d, 'rascunho foi para o id novo');
  assert.equal(d.id, na.id, 'a chave do rascunho segue o documento (useDocument usa db.drafts.get(doc.id))');
  assert.deepEqual(d.ops, [{ kind: 'x' }]);
  assert.deepEqual(r.drafts.find(x => x.id === 'orfao'), drafts[1], 'órfão fica como estava (D53)');
  assert.equal(new Set(r.documents.map(x => x.id)).size, 2);
  // a entrada não é alterada
  assert.equal(a.id, fnv(a.uri));
});

await test('migrateIdsV2: idempotente (rodar de novo não muda nada) e banco vazio não muda nada', () => {
  const r1 = dbm.migrateIdsV2([docV1('/a.pdf'), docV1('/b.pdf')], [{ id: fnv('/a.pdf'), documentId: fnv('/a.pdf'), updatedAt: 1, ops: [] }]);
  const r2 = dbm.migrateIdsV2(r1.documents, r1.drafts);
  assert.equal(r2.changed, false);
  assert.deepEqual(r2.documents, r1.documents);
  assert.deepEqual(r2.drafts, r1.drafts);
  assert.equal(dbm.migrateIdsV2([], []).changed, false);
});

await test('upgradeV2: regrava as tabelas pela transação (limpa e readiciona); sem mudança não escreve nada', async () => {
  const mk = (rows: unknown[]) => { const t = { rows: [...rows], writes: 0,
    async toArray() { return structuredClone(t.rows); }, async clear() { t.writes++; t.rows = []; }, async bulkAdd(r: unknown[]) { t.writes++; t.rows.push(...structuredClone(r)); } }; return t; };
  const a = docV1('/storage/emulated/0/x.pdf', { favorite: 1 });
  const docs = mk([a]), drafts = mk([{ id: a.id, documentId: a.id, updatedAt: 1, ops: [] }]);
  const tx = { table: (n: 'documents' | 'drafts') => (n === 'documents' ? docs : drafts) };
  await dbm.upgradeV2(tx);
  assert.equal((docs.rows[0] as any).id, dbm.idFor(a.uri));
  assert.equal((docs.rows[0] as any).favorite, 1);
  assert.equal((drafts.rows[0] as any).documentId, dbm.idFor(a.uri));
  const w = docs.writes + drafts.writes;
  await dbm.upgradeV2(tx);
  assert.equal(docs.writes + drafts.writes, w, 'segunda vez: nada escrito');
});

/* ---------- I-1: miniaturas na tabela thumbs (v3) ---------- */
await test('splitThumbsV3/upgradeV3 (I-1): miniaturas vão para a tabela thumbs; documentos ficam sem o campo; idempotente', async () => {
  const docs = [
    { ...docV1('/a.pdf'), id: 'a', thumbDataUrl: 'data:image/jpeg;base64,AAA', favorite: 1 },
    { ...docV1('/b.pdf'), id: 'b' },
    { ...docV1('/c.pdf'), id: 'c', thumbDataUrl: 'javascript:alert(1)' },
  ];
  const r = dbm.splitThumbsV3(docs as any);
  assert.equal(r.changed, true);
  assert.deepEqual(r.thumbs, [{ id: 'a', url: 'data:image/jpeg;base64,AAA' }], 'só data:image/ vai junto');
  assert.ok(r.documents.every(d => !('thumbDataUrl' in d)));
  assert.equal((r.documents[0] as any).favorite, 1);
  assert.equal(dbm.splitThumbsV3(r.documents).changed, false);
  const t = (rows: any[]) => { const o = { rows: [...rows], async toArray() { return structuredClone(o.rows); },
    async bulkPut(rs: any[]) { for (const x of rs) { const i = o.rows.findIndex((y: any) => y.id === x.id); if (i >= 0) o.rows[i] = structuredClone(x); else o.rows.push(structuredClone(x)); } } }; return o; };
  const D = t(docs), T = t([]);
  await dbm.upgradeV3({ table: (n: 'documents' | 'thumbs') => (n === 'documents' ? D : T) } as any);
  assert.deepEqual(T.rows, [{ id: 'a', url: 'data:image/jpeg;base64,AAA' }]);
  assert.ok(D.rows.every((d: any) => !('thumbDataUrl' in d)));
});

await test('removeDocumentIn (R-1): apaga documento, miniatura e rascunhos numa transação; nada fica órfão; outros intactos', async () => {
  const mk = () => { const rows = new Map<string, any>(); return { rows,
    async get(k: string) { return rows.get(k); }, async delete(k: string) { rows.delete(k); },
    where(_i: string) { return { equals(v: string) { return { async delete() { for (const [k, r] of [...rows]) if (r.documentId === v) rows.delete(k); } }; } }; } }; };
  let emTransacao = 0, transacoes = 0;
  const d = { documents: mk(), thumbs: mk(), drafts: mk(),
    async transaction(_m: string, ...args: any[]) { transacoes++; assert.equal(args.length, 4, 'documents, thumbs e drafts no mesmo escopo'); emTransacao++; try { return await args[3](); } finally { emTransacao--; } } };
  for (const id of ['a', 'b']) { d.documents.rows.set(id, { id }); d.thumbs.rows.set(id, { id, url: 'data:image/png;base64,A' }); d.drafts.rows.set(id, { id, documentId: id }); }
  d.drafts.rows.set('extra', { id: 'extra', documentId: 'a' });
  assert.equal(await dbm.removeDocumentIn(d as any, 'a'), true);
  assert.equal(transacoes, 1);
  assert.equal(d.documents.rows.has('a'), false);
  assert.equal(d.thumbs.rows.has('a'), false, 'miniatura (imagem da 1ª página) não fica órfã');
  assert.ok(![...d.drafts.rows.values()].some(r => r.documentId === 'a' || r.id === 'a'), 'rascunhos não ficam órfãos');
  assert.ok(d.documents.rows.has('b') && d.thumbs.rows.has('b') && d.drafts.rows.has('b'), 'o outro documento fica inteiro');
  assert.equal(await dbm.removeDocumentIn(d as any, 'nao-existe'), false);
});

await test('R-1: nenhuma tela apaga documento por fora de removeDocument (varredura do código-fonte)', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url'); // PDF PC: caminho válido no Windows (antes: URL.pathname, só Linux)
  const root = fileURLToPath(new URL('../src/', import.meta.url));
  const achados: string[] = [];
  const andar = (dir: string) => { for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) andar(p);
    else if (/\.(ts|tsx)$/.test(n) && !p.replace(/\\/g, '/').endsWith('core/db.ts')) { const t = readFileSync(p, 'utf8'); if (/documents\s*\.\s*(delete|bulkDelete|clear)\s*\(|documents\s*\.\s*where\([^)]*\)[^;]*\.delete\(/.test(t)) achados.push(p.slice(root.length)); } } };
  andar(root);
  assert.deepEqual(achados, [], 'use removeDocument(id) de core/db.ts');
});

/* ---------- configurações ---------- */
await test('autor (G75/T7a): emoji no limite não fica pela metade; nunca passa de 64 caracteres visíveis', async () => {
  const lone = (s: string) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
  await settings.setSetting('author', 'a'.repeat(63) + '😀');
  const a = await settings.getSetting('author');
  assert.equal(a, 'a'.repeat(63) + '😀');
  await settings.setSetting('author', 'b'.repeat(64) + '😀');
  assert.equal(await settings.getSetting('author'), 'b'.repeat(64));
  const fam = '👨‍👩‍👧';   // um grafema, vários pontos de código
  const c = settings.clipText('c'.repeat(63) + fam + 'zz', 64);
  assert.equal(c, 'c'.repeat(63) + fam);
  assert.equal(lone(settings.clipText('😀'.repeat(100), 64)), false);
  await settings.setSetting('author', '   ');
  assert.equal(await settings.getSetting('author'), 'Eu');
});

await test('unignoreFolder (G76): aceita o caminho com barra no fim, como o ignoreFolder', async () => {
  await settings.ignoreFolder('/storage/emulated/0/WhatsApp/');
  assert.equal((await fakeDb.roots.where('kind').equals('ignored').toArray()).length, 1);
  await settings.unignoreFolder('/storage/emulated/0/WhatsApp//');
  assert.equal((await fakeDb.roots.where('kind').equals('ignored').toArray()).length, 0);
});

await test('thumbsAuto (F1/DB-3): padrão ligado; só false desliga; lixo vira ligado', async () => {
  assert.equal(await settings.getSetting('thumbsAuto'), true);
  await settings.setSetting('thumbsAuto', false);
  assert.equal(await settings.getSetting('thumbsAuto'), false);
  await fakeDb.settings.put({ key: 'thumbsAuto', value: 'talvez' });
  assert.equal(await settings.getSetting('thumbsAuto'), true);
});

await test('filesView (spec F2 §3): padrão lista; só "grade" troca; lixo vira lista', async () => {
  assert.equal(await settings.getSetting('filesView'), 'lista');
  await settings.setSetting('filesView', 'grade');
  assert.equal(await settings.getSetting('filesView'), 'grade');
  await fakeDb.settings.put({ key: 'filesView', value: 'mosaico' });
  assert.equal(await settings.getSetting('filesView'), 'lista');
});

/* ---------- toast global (G84) ---------- */
function relogio() {
  let now = 0; const pend: { at: number; fn: () => void; id: number }[] = []; let seq = 0;
  return {
    timers: { set: (fn: () => void, ms: number) => { const id = ++seq; pend.push({ at: now + ms, fn, id }); return id; }, clear: (h: unknown) => { const i = pend.findIndex(p => p.id === h); if (i >= 0) pend.splice(i, 1); } },
    avanca(ms: number) { const fim = now + ms; for (;;) { pend.sort((x, y) => x.at - y.at); const p = pend[0]; if (!p || p.at > fim) break; pend.shift(); now = p.at; p.fn(); } now = fim; },
  };
}

await test('toast: um por vez na ordem; 4 s info/sucesso, 6 s erro, 8 s com ação; avisa quem assina', () => {
  const r = relogio(); const q = tq.createToastQueue(r.timers);
  let avisos = 0; const off = q.subscribe(() => avisos++);
  q.show({ text: 'Primeiro' }); q.show({ text: 'Falhou', tone: 'error' }); q.show({ text: 'Com ação', action: 'Desfazer' });
  assert.equal(q.current()?.text, 'Primeiro'); assert.equal(q.pending(), 2);
  r.avanca(3999); assert.equal(q.current()?.text, 'Primeiro');
  r.avanca(1); assert.equal(q.current()?.text, 'Falhou'); assert.equal(q.current()?.tone, 'error');
  r.avanca(5999); assert.equal(q.current()?.text, 'Falhou');
  r.avanca(1); assert.equal(q.current()?.text, 'Com ação'); assert.equal(q.current()?.durationMs, 8000);
  r.avanca(8000); assert.equal(q.current(), null);
  assert.ok(avisos >= 4); off();
});

await test('toast: repetido em seguida não acumula (renova o tempo); texto vazio é ignorado; fila limitada a 3', () => {
  const r = relogio(); const q = tq.createToastQueue(r.timers);
  q.show({ text: 'Salvo.', tone: 'success' }); r.avanca(3000);
  q.show({ text: 'Salvo.', tone: 'success' }); assert.equal(q.pending(), 0);
  r.avanca(3000); assert.equal(q.current()?.text, 'Salvo.', 'tempo renovado');
  assert.equal(q.show({ text: '   ' }), -1);
  for (const t of ['a', 'b', 'c', 'd', 'e']) q.show({ text: t });
  assert.equal(q.pending(), 3);
  q.dismiss(); assert.equal(q.current()?.text, 'c', 'os mais antigos da espera saíram');
});

await test('toast: dismiss por id tira da fila sem mexer no da tela; tom desconhecido vira info', () => {
  const r = relogio(); const q = tq.createToastQueue(r.timers);
  q.show({ text: 'Tela' }); const id = q.show({ text: 'Espera' });
  q.dismiss(id); assert.equal(q.pending(), 0); assert.equal(q.current()?.text, 'Tela');
  q.dismiss(q.current()!.id); assert.equal(q.current(), null);
  q.show({ text: 'x', tone: 'qualquer' as any }); assert.equal(q.current()?.tone, 'info');
});

await test('normalizeToastBottom (D69): px inteiro >= 0; null/NaN/infinito = padrão da rota', () => {
  assert.equal(tq.normalizeToastBottom(150.6), 151);
  assert.equal(tq.normalizeToastBottom(-20), 0);
  assert.equal(tq.normalizeToastBottom(0), 0);
  assert.equal(tq.normalizeToastBottom(null), null);
  assert.equal(tq.normalizeToastBottom(undefined), null);
  assert.equal(tq.normalizeToastBottom(NaN), null);
  assert.equal(tq.normalizeToastBottom(Infinity), null);
  assert.equal(tq.normalizeToastBottom('80' as any), null);
});

await test('toast: posição = layout.toast-bottom (80) nas abas e 16 nas outras telas (spec F2 §7)', () => {
  const tok = JSON.parse(readFileSync(new URL('../src/styles/tokens.gen.json', import.meta.url), 'utf8'));
  assert.equal(tq.TOAST_BOTTOM_PX, tok.layout['toast-bottom']);
  assert.equal(tq.toastBottomFor('/inicio'), 80); assert.equal(tq.toastBottomFor('/arquivos/'), 80);
  assert.equal(tq.toastBottomFor('/favoritos'), 80); assert.equal(tq.toastBottomFor('/ferramentas'), 80);
  assert.equal(tq.toastBottomFor('/ver/abc'), 16); assert.equal(tq.toastBottomFor('/config'), 16);
  assert.equal(tq.toastBottomFor('/ferramentas/dividir/1'), 16);
});


/* ---------- M-1: upgrade v2 nunca trava o banco ---------- */
await test('migrateIdsV2 (M-1): linha sem uri mantém o id antigo; id/caminho repetido é pulado e contado; rascunhos sem chave repetida', () => {
  const ok = docV1('/storage/emulated/0/a.pdf', { favorite: 1 });
  const semUri1 = { ...docV1('/x'), id: 'velho1', uri: undefined as unknown as string };
  const semUri2 = { ...docV1('/y'), id: 'velho2', uri: 42 as unknown as string };
  const dupUri = { ...docV1('/storage/emulated/0/a.pdf'), id: 'outro-id-mesmo-caminho' };
  const dupId = { ...docV1('/storage/emulated/0/b.pdf'), id: 'velho1' };
  const r = dbm.migrateIdsV2([ok, semUri1, semUri2, dupUri, dupId, null as any], [
    { id: ok.id, documentId: ok.id, updatedAt: 1, ops: [] },
    { id: 'outro-id-mesmo-caminho', documentId: 'outro-id-mesmo-caminho', updatedAt: 2, ops: [] },
    { id: 'velho1', documentId: 'velho1', updatedAt: 3, ops: [] },
  ]);
  const ids = r.documents.map(d => d.id);
  assert.equal(new Set(ids).size, ids.length, 'ids únicos');
  assert.ok(ids.includes('velho1') && ids.includes('velho2'), 'sem uri: id antigo');
  assert.equal(r.documents.find(d => d.id === dbm.idFor(ok.uri))?.favorite, 1, 'a 1ª ocorrência do caminho fica');
  assert.equal(r.skippedDocs, 2, 'caminho repetido e linha nula');
  assert.ok(ids.includes(dbm.idFor(dupId.uri)), 'id antigo repetido mas com caminho próprio: entra com o id novo');
  assert.equal(r.drafts.find(d => d.id === 'velho1')?.documentId, 'velho1', 'rascunho do id antigo repetido fica com a 1ª linha');
  const dids = r.drafts.map(d => d.id);
  assert.equal(new Set(dids).size, dids.length, 'rascunhos sem chave repetida');
  assert.equal(r.skippedDrafts, 1, 'o rascunho do caminho repetido colide com o da 1ª ocorrência e sai');
  const again = dbm.migrateIdsV2(r.documents, r.drafts);
  assert.equal(again.changed, false, 'idempotente também com linhas sem uri');
});

await test('upgradeV2 (M-1): com linha sem uri e caminho repetido, o bulkAdd (que recusa chave repetida) não falha', async () => {
  const mk = (rows: any[]) => { const t = { rows: [...rows],
    async toArray() { return structuredClone(t.rows); }, async clear() { t.rows = []; },
    async bulkAdd(r: any[]) { const seen = new Set(t.rows.map((x: any) => x.id)); for (const x of r) { if (seen.has(x.id)) throw new Error('ConstraintError'); seen.add(x.id); } t.rows.push(...structuredClone(r)); } }; return t; };
  const a = docV1('/storage/emulated/0/z.pdf');
  const docs = mk([a, { ...docV1('/q'), id: 'sem', uri: undefined }, { ...docV1('/r'), id: 'sem2', uri: '' }, { ...a, id: 'dup' }]);
  const drafts = mk([{ id: a.id, documentId: a.id, updatedAt: 1, ops: [] }, { id: 'dup', documentId: 'dup', updatedAt: 1, ops: [] }]);
  const warn = console.warn; console.warn = () => {};
  try { await dbm.upgradeV2({ table: (n: 'documents' | 'drafts') => (n === 'documents' ? docs : drafts) }); }
  finally { console.warn = warn; }
  assert.equal(docs.rows.length, 3);
  assert.equal(drafts.rows.length, 1);
});

/* ---------- I-3/D61: varredura na 1ª abertura depois da atualização ---------- */
function deps(o: { seen?: unknown; access?: string; last?: number; scanFails?: boolean; now?: number } = {}) {
  const log: string[] = [];
  let seen = o.seen;
  const d = {
    version: '0.3.0',
    getSeen: async () => seen,
    setSeen: async (v: string) => { seen = v; log.push('marca:' + v); },
    access: async () => o.access ?? 'granted',
    lastScanAt: async () => o.last,
    scan: async () => { log.push('varre'); if (o.scanFails) throw new Error('x'); },
    now: () => o.now ?? 100 * 60_000,
  };
  return { d, log, seen: () => seen };
}
await test('firstOpenScan (D61): varre uma vez na 1ª abertura da versão nova e grava a marca; na 2ª não varre', async () => {
  const x = deps({ seen: '0.2.0' });
  assert.equal(await st.firstOpenScan(x.d), 'varrido');
  assert.deepEqual(x.log, ['varre', 'marca:0.3.0']);
  assert.equal(await st.firstOpenScan(x.d), 'mesma-versao');
  assert.deepEqual(x.log, ['varre', 'marca:0.3.0']);
});
await test('firstOpenScan (D61): sem permissão não varre (marca e deixa para a aba Arquivos); varredura recente não repete; falha tenta de novo depois', async () => {
  const a = deps({ access: 'denied' });
  assert.equal(await st.firstOpenScan(a.d), 'sem-permissao'); assert.deepEqual(a.log, ['marca:0.3.0']);
  const b = deps({ seen: '0.2.0', last: 100 * 60_000 - 60_000 });
  assert.equal(await st.firstOpenScan(b.d), 'recente'); assert.deepEqual(b.log, ['marca:0.3.0']);
  const c = deps({ seen: '0.2.0', last: 100 * 60_000 - st.RECENT_SCAN_MS - 1 });
  assert.equal(await st.firstOpenScan(c.d), 'varrido');
  const f = deps({ seen: '0.2.0', scanFails: true });
  assert.equal(await st.firstOpenScan(f.d), 'falhou'); assert.equal(f.seen(), '0.2.0', 'sem marca: tenta na próxima abertura');
  assert.match(st.DB_OPEN_ERROR, /PDFs continuam no PC/);
});

await test('scanIsRecent (L-2): < 10 min é recente; 10 min ou mais, sem varredura ou relógio para trás = antiga (re-varre)', () => {
  const now = 1_000_000_000;
  assert.equal(st.scanIsRecent(now - 60_000, now), true);
  assert.equal(st.scanIsRecent(now, now), true);
  assert.equal(st.scanIsRecent(now - st.RECENT_SCAN_MS, now), false);
  assert.equal(st.scanIsRecent(undefined, now), false);
  assert.equal(st.scanIsRecent(NaN, now), false);
  assert.equal(st.scanIsRecent(now + 5_000, now), false, 'relógio voltou: conta como antiga');
});
await test('firstOpenScan (L-2): relógio para trás varre de novo', async () => {
  const x = deps({ seen: '0.2.0', last: 100 * 60_000 + 3_600_000 });
  assert.equal(await st.firstOpenScan(x.d), 'varrido');
});

/* ---------- M-4: toast ---------- */
await test('toast (M-4): erro nunca é descartado da fila; o que sai é o aviso comum mais antigo', () => {
  const r = relogio(); const q = tq.createToastQueue(r.timers);
  q.show({ text: 'tela' });
  q.show({ text: 'erro 1', tone: 'error' }); q.show({ text: 'a' }); q.show({ text: 'b' }); q.show({ text: 'erro 2', tone: 'error' });
  assert.equal(q.pending(), 3);
  const vistos: string[] = [];
  for (let i = 0; i < 4; i++) { q.dismiss(); if (q.current()) vistos.push(q.current()!.text); }
  assert.deepEqual(vistos, ['erro 1', 'b', 'erro 2']);
  for (let i = 0; i < 5; i++) q.show({ text: 'e' + i, tone: 'error' });
  assert.ok(q.pending() >= 4, 'só erros: nenhum sai');
});
await test('toast (M-4): pausado (diálogo modal) some da tela e o tempo para; ao voltar, tempo cheio', () => {
  const r = relogio(); const q = tq.createToastQueue(r.timers);
  q.show({ text: 'Salvo.' }); r.avanca(3000);
  q.pause(); assert.equal(q.visible(), null); assert.equal(q.current()?.text, 'Salvo.');
  r.avanca(60_000); assert.equal(q.current()?.text, 'Salvo.', 'não expira com o diálogo aberto');
  q.show({ text: 'Outro' }); assert.equal(q.visible(), null, 'novo aviso também espera');
  q.resume(); assert.equal(q.visible()?.text, 'Salvo.');
  r.avanca(3999); assert.equal(q.current()?.text, 'Salvo.');
  r.avanca(1); assert.equal(q.visible()?.text, 'Outro');
});

/* ---------- Teo (Onda 2b, D70): toast global, casos que faltavam ---------- */
await test('Teo toast: ação = 8 s mesmo em erro; onAction guardado; mesmo texto com outro tom NÃO é juntado', () => {
  const r = relogio(); const q = tq.createToastQueue(r.timers);
  let tocou = 0;
  q.show({ text: 'Não salvou', tone: 'error', action: 'Tentar de novo', onAction: () => tocou++ });
  assert.equal(q.current()?.durationMs, tq.TOAST_MS.withAction);
  q.current()!.onAction!(); assert.equal(tocou, 1);
  q.show({ text: 'Não salvou', tone: 'info' });
  assert.equal(q.pending(), 1, 'tom diferente = outro aviso');
  r.avanca(7999); assert.equal(q.current()?.tone, 'error');
  r.avanca(1); assert.equal(q.current()?.tone, 'info');
});

await test('Teo toast: igual ao da tela com fila esperando entra na fila (não renova o da tela); igual ao último da fila = mesmo id', () => {
  const r = relogio(); const q = tq.createToastQueue(r.timers);
  q.show({ text: 'A' }); q.show({ text: 'B' });
  const id = q.show({ text: 'A' });
  assert.equal(q.pending(), 2, 'A volta depois de B (ordem preservada)');
  assert.equal(q.show({ text: 'A' }), id, 'repetido no fim da fila não duplica');
  assert.equal(q.pending(), 2);
  r.avanca(4000); assert.equal(q.current()?.text, 'B');
  r.avanca(4000); assert.equal(q.current()?.text, 'A');
});

await test('Teo toast: dismiss sem aviso e de id desconhecido não avisam ninguém; pause/resume repetidos avisam uma vez', () => {
  const r = relogio(); const q = tq.createToastQueue(r.timers);
  let avisos = 0; const off = q.subscribe(() => avisos++);
  q.dismiss(); q.dismiss(42);
  assert.equal(avisos, 0);
  q.show({ text: 'x' }); avisos = 0;
  q.dismiss(999); assert.equal(avisos, 0, 'id que não existe');
  q.pause(); q.pause(); assert.equal(avisos, 1);
  q.resume(); q.resume(); assert.equal(avisos, 2);
  off(); q.dismiss(); assert.equal(avisos, 2, 'quem saiu da assinatura não recebe mais');
});

await test('Teo toast: pausado com a fila VAZIA: o 1º aviso espera escondido e o tempo só corre depois do resume', () => {
  const r = relogio(); const q = tq.createToastQueue(r.timers);
  q.pause();
  q.show({ text: 'Rascunho guardado.' });
  assert.equal(q.visible(), null); assert.equal(q.current()?.text, 'Rascunho guardado.');
  r.avanca(30_000); assert.equal(q.current()?.text, 'Rascunho guardado.');
  q.resume(); r.avanca(3999); assert.equal(q.visible()?.text, 'Rascunho guardado.');
  r.avanca(1); assert.equal(q.current(), null);
});

await test('Teo toast: dismiss do aviso da tela enquanto pausado passa ao próximo sem tempo correr; clear zera tudo', () => {
  const r = relogio(); const q = tq.createToastQueue(r.timers);
  q.show({ text: '1' }); q.show({ text: '2' });
  q.pause(); q.dismiss();
  assert.equal(q.current()?.text, '2'); assert.equal(q.visible(), null);
  r.avanca(60_000); assert.equal(q.current()?.text, '2');
  q.clear(); assert.equal(q.current(), null); assert.equal(q.pending(), 0);
  q.resume(); r.avanca(10_000); assert.equal(q.current(), null);
  // texto com espaços nas pontas é aparado; não-string vira texto
  q.show({ text: '  Salvo.  ' }); assert.equal(q.current()?.text, 'Salvo.');
  assert.equal(q.show({ text: undefined as any }), -1);
});

await test('Teo toast: posição: rota vazia, raiz e /inicio com várias barras; /arquivos2 não é aba', () => {
  assert.equal(tq.toastBottomFor(''), tq.TOAST_BOTTOM_BARE_PX);
  assert.equal(tq.toastBottomFor('/'), tq.TOAST_BOTTOM_BARE_PX);
  assert.equal(tq.toastBottomFor('/inicio///'), tq.TOAST_BOTTOM_PX);
  assert.equal(tq.toastBottomFor('/arquivos2'), tq.TOAST_BOTTOM_BARE_PX);
  assert.equal(tq.toastBottomFor('/INICIO'), tq.TOAST_BOTTOM_BARE_PX, 'rotas do HashRouter são minúsculas');
});

/* ---------- Teo: D61 (firstOpenScan) bordas ---------- */
await test('Teo D61: getSeen/access/lastScanAt com erro rejeitam (runStartupTasks trata como falhou) e NÃO gravam a marca', async () => {
  for (const quebra of ['getSeen', 'access', 'lastScanAt'] as const) {
    const x = deps({ seen: '0.2.0' });
    (x.d as any)[quebra] = async () => { throw new Error('Dexie fora'); };
    await assert.rejects(st.firstOpenScan(x.d), /Dexie fora/, quebra);
    assert.equal(x.seen(), '0.2.0', `${quebra}: sem marca, tenta na próxima abertura`);
    assert.ok(!x.log.includes('varre'), `${quebra}: não varre`);
  }
});

await test('Teo D61: primeira instalação (sem marca) varre; marca de lixo conta como versão antiga; varredura "no futuro" (relógio voltou) não bloqueia para sempre', async () => {
  const a = deps({});
  assert.equal(await st.firstOpenScan(a.d), 'varrido');
  const b = deps({ seen: { v: '0.3.0' } as any });
  assert.equal(await st.firstOpenScan(b.d), 'varrido');
  // relógio do aparelho voltou: a última varredura parece no futuro → conta como ANTIGA e varre (L-2, Onda 2b; antes era 'recente')
  const c = deps({ seen: '0.2.0', last: 100 * 60_000 + 3600_000 });
  assert.equal(await st.firstOpenScan(c.d), 'varrido', 'L-2: relógio para trás re-varre');
  assert.equal(st.STARTUP_SCAN_DELAY_MS >= 1000, true, 'não disputa a 1ª tela');
});

console.log(`\n${passed} ok, ${failed} falha(s)`);
process.exit(failed ? 1 : 0);

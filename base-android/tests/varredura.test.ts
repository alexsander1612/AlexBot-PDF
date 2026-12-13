// tests/varredura.test.ts : varredura única do core/files (scanInFlight, D61/Onda 2) e as chamadas nativas com
// confirmação (S-B1), com um plugin nativo FALSO. Teo, Onda 2b (D70). Roda com: node tests/varredura.test.ts
//
// Como funciona: um hook troca '@capacitor/core' por um módulo falso (plataforma 'android'; registerPlugin devolve um
// objeto que repassa cada chamada para globalThis.__nativo[nome do plugin]) e troca src/core/db.ts por um banco em
// memória com a superfície que files/index.ts usa (o idFor é o REAL). Nada disso muda o código do app.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const DB_REAL = new URL('../src/core/db.ts', import.meta.url).href;
const CAP_FAKE = 'data:text/javascript,' + encodeURIComponent(`
export const Capacitor = { getPlatform: () => 'android', isNativePlatform: () => true, convertFileSrc: s => s };
export const PluginListenerHandle = undefined;
export function registerPlugin(nome) {
  return new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : (...a) => {
    const p = globalThis.__nativo?.[nome];
    if (!p || typeof p[k] !== 'function') return Promise.reject(new Error('nativo falso sem ' + nome + '.' + String(k)));
    return p[k](...a);
  }) });
}
`);
const FAKE_DB = `
export { idFor } from ${JSON.stringify(DB_REAL + '?real')};
export const DocumentRow = undefined;
class Table {
  constructor(key) { this.key = key; this.rows = new Map(); this.falharPut = false; }
  async get(k) { const r = this.rows.get(k); return r && structuredClone(r); }
  async put(r) { if (this.falharPut) throw new Error('QuotaExceededError'); this.rows.set(r[this.key], structuredClone(r)); }
  async update(k, patch) { const r = this.rows.get(k); if (!r) return 0; Object.assign(r, patch); return 1; }
  async delete(k) { this.rows.delete(k); }
  async toArray() { return [...this.rows.values()].map(r => structuredClone(r)); }
  filter(fn) {
    const t = this;
    return {
      async toArray() { return [...t.rows.values()].filter(fn).map(r => structuredClone(r)); },
      async modify(patch) { let n = 0; for (const r of t.rows.values()) if (fn(r)) { Object.assign(r, patch); n++; } return n; },
    };
  }
  where(field) {
    const t = this;
    return { equals(v) { return {
      async toArray() { return [...t.rows.values()].filter(r => r[field] === v).map(r => structuredClone(r)); },
      async count() { return [...t.rows.values()].filter(r => r[field] === v).length; },
    }; } };
  }
}
export const db = {
  documents: new Table('id'), roots: new Table('id'), scanRuns: new Table('id'), thumbs: new Table('id'),   // thumbs: v3 (I-1)
  async transaction(_modo, ...args) { return args[args.length - 1](); },
};
`;
registerHooks({
  resolve(spec: string, ctx: { parentURL?: string }, next: (s: string, c: unknown) => { url: string }) {
    if (spec === '@capacitor/core') return { url: CAP_FAKE, shortCircuit: true } as { url: string };
    try { return next(spec, ctx); } catch (e) {
      if (/^\.\.?\//.test(spec) && ctx.parentURL?.includes('/src/')) return next(spec + '.ts', ctx);
      throw e;
    }
  },
  load(url: string, ctx: unknown, next: (u: string, c: unknown) => unknown) {
    if (url === DB_REAL) return { format: 'module', source: FAKE_DB, shortCircuit: true };
    const r = next(url, ctx) as { source?: unknown };
    if (url === DB_REAL + '?real') return { ...r, source: String(r.source).replace(/import Dexie, \{ Table \} from 'dexie';/, "import Dexie from 'dexie';") };
    return r;
  },
});

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).stack?.split('\n').slice(0, 3).join('\n    ')); }
}

interface Found { path: string; name: string; folder: string; size: number; mtime: number }
type ScanRes = { files: Found[]; found: number; durationMs: number; cancelled: boolean; roots: string[] };

/** Plugin PdfLocator falso: a varredura só termina quando o teste manda (liberar/falhar). */
function nativo() {
  const n = {
    scans: 0, ignores: [] as string[][], listeners: new Set<(d: { found: number }) => void>(), removidos: 0,
    pendente: null as null | { ok: (r: ScanRes) => void; erro: (e: unknown) => void },
    resultado: { files: [], found: 0, durationMs: 5, cancelled: false, roots: ['/storage/emulated/0'] } as ScanRes,
    stat: new Map<string, boolean | 'erro'>(),
    respostas: {} as Record<string, () => Promise<unknown>>,
    chamadas: [] as string[],
    scan(o: { ignore?: string[] }) {
      n.scans++; n.ignores.push(o.ignore ?? []);
      return new Promise<ScanRes>((ok, erro) => { n.pendente = { ok, erro }; });
    },
    async addListener(_ev: string, fn: (d: { found: number }) => void) {
      n.listeners.add(fn);
      return { remove: async () => { if (n.listeners.delete(fn)) n.removidos++; } };
    },
    progresso(found: number) { for (const l of [...n.listeners]) l({ found }); },
    liberar(r: Partial<ScanRes> = {}) { const p = n.pendente!; n.pendente = null; p.ok({ ...n.resultado, ...r }); },
    falhar(e: unknown) { const p = n.pendente!; n.pendente = null; p.erro(e); },
    async stat_(path: string) { const s = n.stat.get(path); if (s === 'erro') throw new Error('stat'); return { exists: s !== false, size: 1, mtime: 1, writable: true }; },
  };
  const plugin: Record<string, unknown> = {
    scan: n.scan, addListener: n.addListener, stat: (o: { path: string }) => n.stat_(o.path),
  };
  for (const k of ['clearBackups', 'wipeAppData', 'deleteProtectedOriginal', 'countBackups']) {
    plugin[k] = (...a: unknown[]) => { n.chamadas.push(k + (a.length ? ':' + JSON.stringify(a[0]) : '')); return n.respostas[k]?.() ?? Promise.resolve({}); };
  }
  (globalThis as Record<string, unknown>).__nativo = { PdfLocator: plugin, OpenWith: {} };
  return n;
}

const tick = () => new Promise(r => setTimeout(r, 0));
const files = await import('../src/core/files/index.ts');
const { db, idFor } = await import('../src/core/db.ts') as any;
const st = await import('../src/app/startup.ts') as typeof import('../src/app/startup.ts');
const F = (path: string, size = 100, mtime = 1): Found => ({ path, name: path.split('/').pop()!, folder: path.slice(0, path.lastIndexOf('/')), size, mtime });
const limpar = () => { db.documents.rows.clear(); db.roots.rows.clear(); db.scanRuns.rows.clear(); db.documents.falharPut = false; };

assert.equal(files.isAndroid, true, 'o Capacitor falso diz android');

/* ---------- varredura única (scanInFlight) ---------- */
await test('scanInFlight: duas chamadas ao mesmo tempo = UMA varredura nativa; as duas recebem o mesmo resultado', async () => {
  limpar(); const n = nativo();
  const progA: number[] = [], progB: number[] = [];
  const a = files.scanDevice(f => progA.push(f));
  const b = files.scanDevice(f => progB.push(f));
  await tick(); await tick();
  assert.equal(n.scans, 1, 'o nativo varreu uma vez só');
  n.progresso(7);
  assert.deepEqual(progA, [7]); assert.deepEqual(progB, [7], 'quem chegou depois também vê o progresso');
  n.liberar({ files: [F('/storage/emulated/0/Download/a.pdf')], found: 1 });
  const [ra, rb] = await Promise.all([a, b]);
  assert.deepEqual(ra, { found: 1, durationMs: 5 }); assert.deepEqual(rb, ra);
  assert.equal(n.listeners.size, 0, 'os dois ouvintes de progresso foram tirados');
  assert.equal(db.scanRuns.rows.size, 1, 'um registro de varredura, não dois');
});

await test('scanInFlight: terminada a varredura, a próxima chamada ("Procurar de novo") varre de novo', async () => {
  limpar(); const n = nativo();
  const a = files.scanDevice(); await tick(); n.liberar(); await a;
  const b = files.scanDevice(); await tick();
  assert.equal(n.scans, 2);
  n.liberar(); await b;
});

await test('scanInFlight: falha do nativo chega aos dois que esperavam e NÃO trava as próximas (finally limpa)', async () => {
  limpar(); const n = nativo();
  const a = files.scanDevice(() => undefined), b = files.scanDevice(() => undefined);
  await tick(); await tick();
  n.falhar(Object.assign(new Error('Permissão negada'), { code: 'DENIED' }));
  await assert.rejects(a, /Permissão negada/); await assert.rejects(b, /Permissão negada/);
  assert.equal(n.listeners.size, 0, 'ouvintes tirados também na falha');
  const c = files.scanDevice(); await tick();
  assert.equal(n.scans, 2, 'depois da falha, varre de novo');
  n.liberar(); await c;
});

await test('scanInFlight: banco falha ao gravar o resultado → rejeita para todos e libera a próxima', async () => {
  limpar(); const n = nativo();
  db.documents.falharPut = true;
  const a = files.scanDevice(); await tick();
  n.liberar({ files: [F('/storage/emulated/0/x.pdf')], found: 1 });
  await assert.rejects(a, /QuotaExceeded/);
  db.documents.falharPut = false;
  const b = files.scanDevice(); await tick();
  assert.equal(n.scans, 2); n.liberar(); await b;
});

await test('D61 × aba Arquivos: a varredura da 1ª abertura e a da tela ao mesmo tempo = uma só no nativo', async () => {
  limpar(); const n = nativo();
  let seen: unknown = '0.1.0';
  const abertura = st.firstOpenScan({
    version: '0.2.0', getSeen: async () => seen, setSeen: async v => { seen = v; },
    access: async () => 'granted', lastScanAt: async () => undefined, scan: () => files.scanDevice(), now: () => Date.now(),
  });
  await tick();
  const tela = files.scanDevice(() => undefined);
  await tick(); await tick();
  assert.equal(n.scans, 1);
  n.liberar();
  assert.equal(await abertura, 'varrido'); await tela;
  assert.equal(seen, '0.2.0');
});

/* ---------- o que a varredura grava ---------- */
await test('runScan: favorito e miniatura preservados; arquivo mudado perde a miniatura; sumido marcado; outras origens intactas', async () => {
  limpar(); const n = nativo();
  const P = '/storage/emulated/0/Download/';
  const put = (path: string, extra: Record<string, unknown>) => db.documents.rows.set(idFor(path), { id: idFor(path), uri: path, name: 'x', folder: P, sizeBytes: 100, modifiedAt: 1, favorite: 0, tags: [], source: 'scan', missing: false, ...extra });
  put(P + 'fav.pdf', { favorite: 1, thumbState: undefined });
  put(P + 'mudou.pdf', { thumbState: 'falhou' });
  // v3 (I-1, Luna): a miniatura mora na tabela thumbs
  db.thumbs.rows.set(idFor(P + 'fav.pdf'), { id: idFor(P + 'fav.pdf'), url: 'data:t' });
  db.thumbs.rows.set(idFor(P + 'mudou.pdf'), { id: idFor(P + 'mudou.pdf'), url: 'data:velha' });
  put(P + 'sumiu.pdf', { favorite: 1 });
  put(P + 'voltou.pdf', { missing: true });
  put(P + 'recebido.pdf', { source: 'openWith' });
  put(P + 'escolhido.pdf', { source: 'picker' });
  await db.roots.put({ id: 'i1', path: '/storage/emulated/0/WhatsApp', kind: 'ignored' });
  await db.roots.put({ id: 'd1', path: '/storage/emulated/0', kind: 'device' });
  const p = files.scanDevice(); await tick();
  assert.deepEqual(n.ignores.at(-1), ['/storage/emulated/0/WhatsApp'], 'só as pastas ignoradas vão para o nativo');
  n.liberar({ files: [F(P + 'fav.pdf'), F(P + 'mudou.pdf', 200, 2), F(P + 'voltou.pdf'), F(P + 'novo ção.pdf', 5, 9)], found: 4 });
  await p;
  const g = (path: string) => db.documents.rows.get(idFor(path));
  assert.equal(g(P + 'fav.pdf').favorite, 1); assert.equal(db.thumbs.rows.get(idFor(P + 'fav.pdf'))?.url, 'data:t', 'sem mudança: miniatura fica');
  assert.equal(db.thumbs.rows.get(idFor(P + 'mudou.pdf')), undefined, 'tamanho/data mudou: refaz miniatura');
  assert.equal(g(P + 'mudou.pdf').thumbState, undefined, 'e a marca "falhou" antiga sai (o arquivo é outro)');
  assert.equal(g(P + 'mudou.pdf').sizeBytes, 200);
  assert.equal(g(P + 'sumiu.pdf').missing, true); assert.equal(g(P + 'sumiu.pdf').favorite, 1, 'sumido não é apagado (favorito fica)');
  assert.equal(g(P + 'voltou.pdf').missing, false, 'reapareceu: deixa de ser sumido');
  assert.equal(g(P + 'recebido.pdf').missing, false, 'recebido (Abrir com) não é da varredura');
  assert.equal(g(P + 'escolhido.pdf').missing, false);
  const novo = g(P + 'novo ção.pdf');
  assert.equal(novo.source, 'scan'); assert.equal(novo.favorite, 0); assert.deepEqual(novo.tags, []);
  assert.equal(novo.id, idFor(P + 'novo ção.pdf'));
});

await test('runScan: varredura CANCELADA grava o que achou mas não marca nada como sumido', async () => {
  limpar(); const n = nativo();
  const P = '/storage/emulated/0/Documents/';
  db.documents.rows.set(idFor(P + 'a.pdf'), { id: idFor(P + 'a.pdf'), uri: P + 'a.pdf', name: 'a.pdf', folder: P, sizeBytes: 1, modifiedAt: 1, favorite: 0, tags: [], source: 'scan', missing: false });
  const p = files.scanDevice(); await tick();
  n.liberar({ files: [F(P + 'b.pdf')], found: 1, cancelled: true });
  await p;
  assert.equal(db.documents.rows.get(idFor(P + 'a.pdf')).missing, false);
  assert.ok(db.documents.rows.get(idFor(P + 'b.pdf')));
});

/* ---------- S-B1: confirmação nativa ---------- */
await test('S-B1: clearBackups/wipeAppData: CANCELLED do diálogo nativo = null; outro erro sobe; sucesso devolve o número', async () => {
  const n = nativo();
  const cancel = () => Promise.reject(Object.assign(new Error('Cancelado'), { code: 'CANCELLED' }));
  n.respostas.clearBackups = cancel; n.respostas.wipeAppData = cancel;
  assert.equal(await files.clearBackups(), null);
  assert.equal(await files.wipeAppData(), null, 'null = a tela NÃO apaga o Dexie');
  n.respostas.wipeAppData = () => Promise.reject(Object.assign(new Error('Não deu para apagar.'), { code: 'WIPE_FAILED' }));
  await assert.rejects(files.wipeAppData(), (e: { code?: string }) => e.code === 'WIPE_FAILED');
  n.respostas.clearBackups = () => Promise.reject(new Error('CANCELLED'));   // texto não basta: só o code
  await assert.rejects(files.clearBackups(), /CANCELLED/);
  n.respostas.clearBackups = async () => ({ removed: 3, bytes: 4096 });
  assert.deepEqual(await files.clearBackups(), { removed: 3, bytes: 4096 });
});

await test('F5: deleteProtectedOriginal: arquivo da sessão web (mem:) nunca chama o nativo; cancelar = null; sucesso só backupsRemoved', async () => {
  const n = nativo();
  const doc = (uri: string) => ({ id: 'x', uri, name: 'a.pdf', folder: '', sizeBytes: 1, modifiedAt: 1, favorite: 0 as const, tags: [], source: 'scan' as const, missing: false });
  assert.equal(await files.deleteProtectedOriginal(doc('mem:a.pdf:1:1') as any), null);
  assert.equal(n.chamadas.length, 0);
  n.respostas.deleteProtectedOriginal = () => Promise.reject(Object.assign(new Error('x'), { code: 'CANCELLED' }));
  assert.equal(await files.deleteProtectedOriginal(doc('/storage/emulated/0/a.pdf') as any), null);
  n.respostas.deleteProtectedOriginal = async () => ({ removed: true, backupsRemoved: 2 });
  assert.deepEqual(await files.deleteProtectedOriginal(doc('/storage/emulated/0/a.pdf') as any), { backupsRemoved: 2 });
  assert.deepEqual(n.chamadas.at(-1), 'deleteProtectedOriginal:{"path":"/storage/emulated/0/a.pdf"}');
});

await test('D47: markMissingReceived marca só recebidos cujo arquivo sumiu; erro do stat não esconde (na dúvida, fica)', async () => {
  limpar(); const n = nativo();
  const put = (uri: string, source: string, missing = false) => db.documents.rows.set(uri, { id: uri, uri, source, missing });
  put('/r/sumiu.pdf', 'openWith'); put('/r/existe.pdf', 'openWith'); put('/r/erro.pdf', 'openWith');
  put('/r/ja.pdf', 'openWith', true); put('/s/scan.pdf', 'scan');
  n.stat.set('/r/sumiu.pdf', false); n.stat.set('/r/erro.pdf', 'erro'); n.stat.set('/s/scan.pdf', false);
  assert.equal(await files.markMissingReceived(), 1);
  assert.equal(db.documents.rows.get('/r/sumiu.pdf').missing, true);
  assert.equal(db.documents.rows.get('/r/existe.pdf').missing, false);
  assert.equal(db.documents.rows.get('/r/erro.pdf').missing, false);
  assert.equal(db.documents.rows.get('/s/scan.pdf').missing, false, 'só os recebidos');
});

console.log(`\n${passed} ok, ${failed} falha(s)`);
process.exit(failed ? 1 : 0);

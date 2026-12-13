// tests/ajustes-fase-c.test.ts : Fase C, onda 1 (Luna). Só tema escuro (D118): a antiga chave `theme` é ignorada e
// apagada na abertura. "Reduzir animações" (D119): padrão, validação, gravação e o atributo no <html>.
// Roda com: node tests/ajustes-fase-c.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const DB_REAL = new URL('../src/core/db.ts', import.meta.url).href;
// O settings.ts usa o db: aqui ele recebe um banco falso em memória (só roots/settings).
const FAKE_DB = `
class Table {
  constructor(key) { this.key = key; this.rows = new Map(); this.quebrado = false; }
  async get(k) { if (this.quebrado) throw new Error('banco fechado'); const r = this.rows.get(k); return r && structuredClone(r); }
  async put(r) { if (this.quebrado) throw new Error('banco fechado'); this.rows.set(r[this.key], structuredClone(r)); }
  async delete(k) { if (this.quebrado) throw new Error('banco fechado'); this.rows.delete(k); }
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

const settings = await import('../src/core/settings.ts') as typeof import('../src/core/settings.ts');
const st = await import('../src/app/startup.ts') as typeof import('../src/app/startup.ts');
const fakeDb = (await import('../src/core/db.ts') as any).db;

/** <html> de mentira: guarda só os atributos. */
function raizFalsa() {
  const attrs = new Map<string, string>();
  return { attrs, setAttribute: (k: string, v: string) => { attrs.set(k, v); }, removeAttribute: (k: string) => { attrs.delete(k); } };
}

/* ---------- tema antigo (D118) ---------- */
await test('tema: a chave não existe mais nas configurações', () => {
  assert.equal('theme' in settings.DEFAULTS, false);
  assert.equal((settings as Record<string, unknown>).applyTheme, undefined);
});

for (const antigo of ['light', 'dark', 'system', 'roxo', 42, null, { x: 1 }]) {
  await test(`tema: valor antigo ${JSON.stringify(antigo)} salvo no aparelho não atrapalha as outras configurações`, async () => {
    fakeDb.settings.rows.clear();
    await fakeDb.settings.put({ key: 'theme', value: antigo });
    await fakeDb.settings.put({ key: 'author', value: 'Ana' });
    assert.equal(await settings.getSetting('author'), 'Ana');
    assert.equal(await settings.getSetting('reduzirAnimacoes'), 'sistema');
    assert.equal(await settings.getSetting('defaultView'), 'continuous');
    assert.equal(await st.limparTemaAntigo(fakeDb.settings), true, 'apagou');
    assert.equal(await fakeDb.settings.get('theme'), undefined);
    assert.equal(await settings.getSetting('author'), 'Ana', 'as outras chaves ficam');
  });
}

await test('tema: sem a chave antiga, a limpeza não faz nada (e pode repetir)', async () => {
  fakeDb.settings.rows.clear();
  await fakeDb.settings.put({ key: 'night', value: true });
  assert.equal(await st.limparTemaAntigo(fakeDb.settings), false);
  assert.equal(await st.limparTemaAntigo(fakeDb.settings), false);
  assert.equal(await settings.getSetting('night'), true);
});

await test('tema: banco com defeito não derruba a abertura', async () => {
  fakeDb.settings.quebrado = true;
  try { assert.equal(await st.limparTemaAntigo(fakeDb.settings), false); }
  finally { fakeDb.settings.quebrado = false; }
});

await test('tema: nenhum arquivo do pacote mexe na classe dark nem no prefers-color-scheme', () => {
  for (const f of ['src/main.tsx', 'src/core/settings.ts', 'src/app/startup.ts', 'src/settings/SettingsPage.tsx']) {
    const src = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.equal(/classList[^\n]*['"]dark['"]/.test(src), false, f + ' mexe na classe dark');
    assert.equal(src.includes('prefers-color-scheme'), false, f + ' lê o tema do sistema');
    assert.equal(/applyTheme|useSetting\('theme'\)/.test(src), false, f + ' ainda usa o tema');
  }
});

/* ---------- reduzir animações (D119) ---------- */
await test('reduzir animações: padrão segue o sistema; valor estranho no banco vira o padrão', async () => {
  fakeDb.settings.rows.clear();
  assert.equal(settings.DEFAULTS.reduzirAnimacoes, 'sistema');
  assert.equal(await settings.getSetting('reduzirAnimacoes'), 'sistema');
  for (const ruim of [true, 1, 'Sempre', 'nunca', '', null, { v: 'sempre' }]) {
    await fakeDb.settings.put({ key: 'reduzirAnimacoes', value: ruim });
    assert.equal(await settings.getSetting('reduzirAnimacoes'), 'sistema', JSON.stringify(ruim));
  }
});

await test('reduzir animações: grava e relê os dois valores', async () => {
  fakeDb.settings.rows.clear();
  await settings.setSetting('reduzirAnimacoes', 'sempre');
  assert.equal((await fakeDb.settings.get('reduzirAnimacoes'))?.value, 'sempre');
  assert.equal(await settings.getSetting('reduzirAnimacoes'), 'sempre');
  await settings.setSetting('reduzirAnimacoes', 'sistema');
  assert.equal(await settings.getSetting('reduzirAnimacoes'), 'sistema');
  await settings.setSetting('reduzirAnimacoes', 'qualquer' as never);
  assert.equal((await fakeDb.settings.get('reduzirAnimacoes'))?.value, 'sistema', 'valor inválido não vai para o banco');
});

await test('reduzir animações: o sinal é data-reduzir-animacoes="1" no <html>, só com "sempre"', () => {
  assert.equal(settings.REDUZIR_ATTR, 'data-reduzir-animacoes');
  const raiz = raizFalsa();
  settings.applyReduzirAnimacoes('sempre', raiz);
  assert.deepEqual([...raiz.attrs], [['data-reduzir-animacoes', '1']]);
  settings.applyReduzirAnimacoes('sistema', raiz);
  assert.equal(raiz.attrs.size, 0, 'seguir o sistema = atributo ausente');
  settings.applyReduzirAnimacoes('sempre', raiz);
  settings.applyReduzirAnimacoes('lixo', raiz);
  assert.equal(raiz.attrs.size, 0, 'valor estranho = seguir o sistema');
  settings.applyReduzirAnimacoes('sempre', null);   // sem documento (teste, worker): não quebra
});

await test('reduzir animações: fora do navegador (sem document), gravar e iniciar não quebram', async () => {
  assert.equal(typeof document, 'undefined');
  await settings.setSetting('reduzirAnimacoes', 'sempre');
  await settings.iniciarReduzirAnimacoes();
  fakeDb.settings.quebrado = true;
  try { await settings.iniciarReduzirAnimacoes(); } finally { fakeDb.settings.quebrado = false; }
});

await test('reduzir animações: com document, gravar e iniciar aplicam o atributo no <html>', async () => {
  const raiz = raizFalsa();
  (globalThis as any).document = { documentElement: raiz };
  try {
    await settings.setSetting('reduzirAnimacoes', 'sempre');
    assert.equal(raiz.attrs.get('data-reduzir-animacoes'), '1');
    await settings.setSetting('reduzirAnimacoes', 'sistema');
    assert.equal(raiz.attrs.has('data-reduzir-animacoes'), false);
    await fakeDb.settings.put({ key: 'reduzirAnimacoes', value: 'sempre' });
    await settings.iniciarReduzirAnimacoes();
    assert.equal(raiz.attrs.get('data-reduzir-animacoes'), '1', 'abertura do app com a preferência salva');
    fakeDb.settings.rows.clear();   // "Apagar todos os dados"
    await settings.iniciarReduzirAnimacoes();
    assert.equal(raiz.attrs.has('data-reduzir-animacoes'), false);
  } finally { delete (globalThis as any).document; }
});

await test('reduzir animações: regra completa (interruptor OU sistema)', () => {
  assert.equal(settings.deveReduzirAnimacoes('sistema', false), false);
  assert.equal(settings.deveReduzirAnimacoes('sistema', true), true);
  assert.equal(settings.deveReduzirAnimacoes('sempre', false), true);
  assert.equal(settings.deveReduzirAnimacoes('sempre', true), true);
});

console.log(`\n${passed} ok, ${failed} falha(s)`);
process.exit(failed ? 1 : 0);

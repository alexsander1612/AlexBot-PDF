// tests/convert-tiff-subifd.test.ts : TIFF com SubIFD malicioso (Fase C, pacote C10/F-1, Tito). Roda com: node tests/convert-tiff-subifd.test.ts
// O UTIF (utif2) segue as tags 330 (SubIFD), 34665 (Exif) e 34853 (GPS) sem limite de profundidade e sem conjunto de
// visitados. conferirCadeiaDeIfds (leitores/tiff.ts) confere isso ANTES do UTIF: laço de SubIFD, IFD apontada duas
// vezes (crescimento exponencial), profundidade, quantidade, tipo de ponteiro e ponteiro fora do arquivo.
import assert from 'node:assert/strict';
import { conferirCadeiaDeIfds, leitor } from '../src/core/convert/leitores/tiff.ts';
import { criarCtx } from '../src/core/convert/ctx.ts';
import { ConvertError } from '../src/core/convert/erros.ts';
import { LIMITES } from '../src/core/convert/limites.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

// ───────── montador mínimo de TIFF little-endian: cada IFD tem rótulo; ponteiros usam rótulos ─────────
interface Ponteiro { tag: number; tipo: number; de: string[] }
interface Ifd { ponteiros?: Ponteiro[]; proxima?: string }

/** Monta o arquivo: cabeçalho, IFDs em sequência e, depois de cada IFD, os vetores de ponteiros com mais de 1 item. */
function montar(ifds: Record<string, Ifd>, primeira: string): ArrayBuffer {
  const nomes = Object.keys(ifds);
  const pos: Record<string, number> = {};
  let off = 8;
  for (const nome of nomes) {
    const ifd = ifds[nome];
    const ps = [{ tag: 256, tipo: 3, de: ['1'] }, { tag: 257, tipo: 3, de: ['1'] }, ...(ifd.ponteiros ?? [])];
    pos[nome] = off;
    off += 2 + ps.length * 12 + 4;
    for (const p of ps) if (p.de.length > 1) off += 4 * p.de.length;
  }
  const buf = new ArrayBuffer(off + 16);
  const dv = new DataView(buf);
  dv.setUint8(0, 0x49); dv.setUint8(1, 0x49); dv.setUint16(2, 42, true); dv.setUint32(4, pos[primeira], true);
  for (const nome of nomes) {
    const ifd = ifds[nome];
    const ps: { tag: number; tipo: number; de: string[] }[] = [{ tag: 256, tipo: 3, de: ['1'] }, { tag: 257, tipo: 3, de: ['1'] }, ...(ifd.ponteiros ?? [])];
    let base = pos[nome];
    dv.setUint16(base, ps.length, true);
    let extra = base + 2 + ps.length * 12 + 4;
    ps.forEach((p, i) => {
      const e = base + 2 + i * 12;
      dv.setUint16(e, p.tag, true); dv.setUint16(e + 2, p.tipo, true); dv.setUint32(e + 4, p.de.length, true);
      const valores = p.de.map(r => (/^\d+$/.test(r) ? Number(r) : pos[r]));
      if (p.de.length <= 1) {
        dv.setUint32(e + 8, valores[0] ?? 0, true);
      } else {
        dv.setUint32(e + 8, extra, true);
        valores.forEach((v, k) => dv.setUint32(extra + 4 * k, v ?? 0, true));
        extra += 4 * p.de.length;
      }
    });
    const prox = ifd.proxima ? pos[ifd.proxima] : 0;
    dv.setUint32(base + 2 + ps.length * 12, prox, true);
  }
  return buf;
}

const ptr = (tag: number, de: string[], tipo = 13): Ponteiro => ({ tag, tipo, de });
const SUB = 330;

// ───────── casos ─────────
await test('TIFF simples (sem filhas) passa na conferência', () => {
  conferirCadeiaDeIfds(montar({ a: {} }, 'a'));
});

await test('SubIFD válida (a filha não aponta de volta) passa', () => {
  conferirCadeiaDeIfds(montar({ a: { ponteiros: [ptr(SUB, ['b'])] }, b: {} }, 'a'));
});

await test('cadeia principal de 3 páginas passa', () => {
  conferirCadeiaDeIfds(montar({ a: { proxima: 'b' }, b: { proxima: 'c' }, c: {} }, 'a'));
});

await test('SubIFD em laço (a filha aponta para si mesma) é INVALIDO', () => {
  const b = montar({ a: { ponteiros: [ptr(SUB, ['a'])] } }, 'a');
  assert.throws(() => conferirCadeiaDeIfds(b), (e: unknown) => e instanceof ConvertError && e.codigo === 'INVALIDO');
});

await test('laço de SubIFD entre duas filhas é INVALIDO', () => {
  const b = montar({ a: { ponteiros: [ptr(SUB, ['b'])] }, b: { ponteiros: [ptr(SUB, ['a'])] } }, 'a');
  assert.throws(() => conferirCadeiaDeIfds(b), (e: unknown) => e instanceof ConvertError && e.codigo === 'INVALIDO');
});

await test('IFD apontada várias vezes pela mesma filha (crescimento exponencial no UTIF) é INVALIDO', () => {
  const b = montar({ a: { ponteiros: [ptr(SUB, ['b', 'b', 'b'])] }, b: { ponteiros: [ptr(SUB, ['c', 'c', 'c'])] }, c: {} }, 'a');
  assert.throws(() => conferirCadeiaDeIfds(b), (e: unknown) => e instanceof ConvertError && e.codigo === 'INVALIDO');
});

await test('SubIFD com 2000 ponteiros passa do teto de filhas: INVALIDO', () => {
  const alvos = Array.from({ length: 2000 }, () => 'b');
  const b = montar({ a: { ponteiros: [ptr(SUB, alvos)] }, b: {} }, 'a');
  assert.throws(() => conferirCadeiaDeIfds(b), (e: unknown) => e instanceof ConvertError && e.codigo === 'INVALIDO');
});

await test('SubIFD aninhada além da profundidade (10 níveis) é INVALIDO', () => {
  const ifds: Record<string, Ifd> = {};
  for (let i = 0; i < 10; i++) ifds[`n${i}`] = i < 9 ? { ponteiros: [ptr(SUB, [`n${i + 1}`])] } : {};
  assert.throws(() => conferirCadeiaDeIfds(montar(ifds, 'n0')), (e: unknown) => e instanceof ConvertError && e.codigo === 'INVALIDO');
});

await test('SubIFD aninhada dentro do limite (3 níveis) passa', () => {
  const ifds: Record<string, Ifd> = { n0: { ponteiros: [ptr(SUB, ['n1'])] }, n1: { ponteiros: [ptr(SUB, ['n2'])] }, n2: {} };
  conferirCadeiaDeIfds(montar(ifds, 'n0'));
});

await test('ponteiro de SubIFD com tipo que não é IFD nem LONG é INVALIDO', () => {
  const b = montar({ a: { ponteiros: [ptr(SUB, ['b'], 3)] }, b: {} }, 'a');
  assert.throws(() => conferirCadeiaDeIfds(b), (e: unknown) => e instanceof ConvertError && e.codigo === 'INVALIDO');
});

await test('ponteiro de Exif apontando para si mesmo é INVALIDO (tag 34665)', () => {
  const b = montar({ a: { ponteiros: [ptr(34665, ['a'], 4)] } }, 'a');
  assert.throws(() => conferirCadeiaDeIfds(b), (e: unknown) => e instanceof ConvertError && e.codigo === 'INVALIDO');
});

await test('laço na cadeia principal continua INVALIDO (regressão F-1)', () => {
  const b = montar({ a: { proxima: 'b' }, b: { proxima: 'a' } }, 'a');
  assert.throws(() => conferirCadeiaDeIfds(b), (e: unknown) => e instanceof ConvertError && e.codigo === 'INVALIDO');
});

await test('leitor com TIFF de SubIFD em laço recusa rápido, sem chamar o UTIF', async () => {
  const bytes = new Uint8Array(montar({ a: { ponteiros: [ptr(SUB, ['a'])] } }, 'a'));
  const ctx = criarCtx({ nomeBase: 'teste', limites: LIMITES, conferir: () => undefined, ceder: async () => undefined, progresso: () => undefined, imagens: new Map(), lerFonte: async () => new Uint8Array() } as never);
  const t0 = Date.now();
  await assert.rejects(leitor.ler(bytes, {}, ctx), (e: unknown) => e instanceof ConvertError && e.codigo === 'INVALIDO');
  assert.ok(Date.now() - t0 < 2000, 'deveria recusar em menos de 2 s');
});

console.log(`\n${passed} ok, ${failed} falharam`);
if (failed > 0) process.exit(1);

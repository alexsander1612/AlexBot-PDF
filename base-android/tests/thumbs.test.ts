// node tests/thumbs.test.ts : motor das miniaturas automáticas (F1, travas da DB-3/D58), tetos do canvas da miniatura
// (CV8) e o orçamento total de canvas do visualizador (G14). O motor é testado com banco/arquivo/renderizador falsos;
// a detecção de senha e o 'só dono' usam o pdf.js de verdade (legacy) pelo openIsolated do engine.ts.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const raiz = new URL('../', import.meta.url);
const legacy = new URL('node_modules/pdfjs-dist/legacy/build/pdf.mjs', raiz).href;
const legacyWorker = new URL('node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', raiz).href;
registerHooks({
  resolve: (spec: string, ctx: unknown, next: (s: string, c: unknown) => unknown) => {
    if (spec === 'pdfjs-dist') return next(legacy, ctx);
    if (spec === 'pdfjs-dist/build/pdf.worker.min.mjs?url') return { url: `data:text/javascript,export default ${JSON.stringify(legacyWorker)}`, shortCircuit: true };
    // imports sem extensão do código do app (estilo Vite): tenta .ts
    if (/^\.\.?\//.test(spec) && !/\.[cm]?[jt]sx?$/.test(spec)) { try { return next(spec + '.ts', ctx); } catch { /* segue */ } }
    return next(spec, ctx);
  },
  load: (url: string, ctx: unknown, next: (u: string, c: unknown) => { source?: string | Uint8Array; format?: string }) => {
    const r = next(url, ctx);
    // o node (strip-types) não aceita "parameter properties": reescreve só a classe do erro de senha
    if (url.endsWith('/src/core/pdf/engine.ts') && r.source) {
      const src = typeof r.source === 'string' ? r.source : new TextDecoder().decode(r.source);
      return { ...r, source: src.replace(/constructor\(public wrong: boolean\) \{ super\(([^;]*)\); \}/, 'wrong: boolean; constructor(wrong: boolean) { super($1); this.wrong = wrong; }') };
    }
    return r;
  },
});
(globalThis as Record<string, unknown>).document = { baseURI: pathToFileURL(new URL('public/', raiz).pathname).href };
const log0 = console.log;
console.log = (...a: unknown[]) => { if (typeof a[0] === 'string' && /^Warning:/.test(a[0])) return; log0(...a); };

const { createThumbEngine, isAbort, THUMB_MAX_BYTES } = await import('../src/core/pdf/thumbQueue.ts');
const { thumbCanvasSize, ThumbSizeError, THUMB_MAX_AREA } = await import('../src/core/pdf/thumbs.ts');
const { pagePixelBudget, canvasDpr, needsRedraw, TOTAL_CANVAS_PIXELS, PAGE_CANVAS_PIXELS } = await import('../src/viewer/useViewport.ts');
const { openIsolated, NeedPasswordError } = await import('../src/core/pdf/engine.ts');
const { protectImpl } = await import('../src/core/edit/handlers/security.ts');
const { PDFDocument } = await import('@cantoo/pdf-lib');
import type { ThumbDeps, ThumbDoc } from '../src/core/pdf/thumbQueue.ts';

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); passed++; console.log('ok -', name); }
  catch (e) { console.error('FALHOU -', name); throw e; }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const MB = 1024 * 1024;

/** Banco/arquivos/renderizador falsos. render: comportamento por uri. */
function fake(docs: ThumbDoc[], o: { enabled?: boolean; timeoutMs?: number; render?: (uri: string, signal: AbortSignal, pages: number) => Promise<string[] | 'senha'> } = {}) {
  const db = new Map(docs.map(d => [d.id, { ...d }]));
  const log: string[] = [];
  const renders: string[] = [];
  let enabled = o.enabled ?? true;
  const deps: ThumbDeps = {
    getDoc: async id => { const d = db.get(id); return d && { ...d }; },
    update: async (id, patch) => {
      const d = db.get(id)!;
      for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete (d as Record<string, unknown>)[k]; else (d as Record<string, unknown>)[k] = v; }
      log.push(`${id}:${patch.thumbState ?? (patch.thumbDataUrl ? 'url' : 'limpa')}`);
    },
    interrupted: async () => [...db.values()].filter(d => d.thumbState === 'tentando').map(d => d.id),
    enabled: async () => enabled,
    readBytes: async (uri, ro) => {
      if (uri.includes('grande-real')) return new Uint8Array(THUMB_MAX_BYTES + 1);
      // S-B10: arquivo que cresceu depois da varredura: a leitura confere o tamanho real e recusa acima do teto
      if (uri.includes('cresceu')) { assert.equal(ro.maxBytes, THUMB_MAX_BYTES); throw Object.assign(new Error('grande'), { name: 'TooBigError' }); }
      return new TextEncoder().encode(uri);
    },
    render: async (bytes, _w, pages, signal) => {
      const uri = new TextDecoder().decode(bytes);
      renders.push(uri);
      if (o.render) return o.render(uri, signal, pages);
      return Array.from({ length: pages }, (_, i) => `data:image/jpeg;base64,${uri}-${i}`);
    },
    timeoutMs: o.timeoutMs ?? 300,
  };
  return { db, log, renders, deps, setEnabled: (v: boolean) => { enabled = v; } };
}
const doc = (id: string, extra: Partial<ThumbDoc> = {}): ThumbDoc => ({ id, uri: id, sizeBytes: 1000, ...extra });

/* ---------- CV8: tetos do canvas da miniatura ---------- */
await test('CV8: canvas da miniatura com altura ≤ 2× largura, área ≤ 1 MP; tamanho inválido não desenha', () => {
  assert.deepEqual((({ w, h }) => ({ w, h }))(thumbCanvasSize(595, 842, 160)), { w: 160, h: 226 });
  assert.equal(thumbCanvasSize(100, 10000, 160).h, 320, 'página alta: só o topo (2× a largura)');
  const big = thumbCanvasSize(595, 842, 5000);
  assert.ok(big.w <= 512 && big.w * big.h <= THUMB_MAX_AREA);
  for (const [w, h] of [[0.01, 14400], [0, 842], [595, 0], [NaN, 842], [Infinity, 842], [1e38, 1e38], [-5, 842]])
    assert.throws(() => thumbCanvasSize(w, h, 160), ThumbSizeError, `${w}×${h}`);
});

/* ---------- G14: orçamento total de canvas ---------- */
await test('G14: orçamento por página divide o teto total (com folga para o redesenho) e nunca passa de 16 Mpx', () => {
  assert.equal(pagePixelBudget(1), PAGE_CANVAS_PIXELS);
  for (const n of [1, 2, 3, 5, 10, 40]) assert.ok(pagePixelBudget(n) * n * 2 <= TOTAL_CANVAS_PIXELS + 1, `n=${n}`);
  assert.equal(pagePixelBudget(NaN), PAGE_CANVAS_PIXELS);
  // zoom 5× numa tela de 400 px (2000×2828 CSS) com dpr 3 e 4 páginas montadas: cabe no orçamento
  const b = pagePixelBudget(4), dpr = canvasDpr(2000, 2828, 3, b);
  assert.ok(2000 * dpr * 2828 * dpr <= b + 1 && dpr < 3);
  assert.equal(canvasDpr(400, 566, 2, PAGE_CANVAS_PIXELS), 2, 'página pequena: nitidez do aparelho');
  assert.equal(canvasDpr(0, 566, 2, b), 1);
  assert.equal(canvasDpr(400, Infinity, 2, b), 1);
});

await test('M-6: página borrada pelo orçamento volta nítida quando sobra orçamento; sem vai-e-volta na rolagem', () => {
  const B4 = pagePixelBudget(4), B1 = pagePixelBudget(1);
  assert.equal(needsRedraw(B1, B4, false), true, 'passou do orçamento novo: redesenha menor');
  assert.equal(needsRedraw(B4, B1, true), true, 'estava limitada e o orçamento cresceu 1,5× ou mais: redesenha nítida');
  assert.equal(needsRedraw(B4, B1, false), false, 'não estava limitada (já na nitidez do aparelho): não redesenha');
  assert.equal(needsRedraw(B4, B4 * 1.2, true), false, 'folga: pequena variação não redesenha');
  assert.equal(needsRedraw(B4, B4 * 1.04, false), false);
  assert.equal(needsRedraw(0, B1, true), false, 'nada desenhado ainda');
});

/* ---------- F1: motor ---------- */
await test('F1: gera, grava em thumbDataUrl e limpa a marca; a 2ª vez vem do banco sem desenhar', async () => {
  const f = fake([doc('a')]);
  const e = createThumbEngine(f.deps);
  const r = await e.pedirMiniatura('a');
  assert.equal(r.tipo, 'ok');
  assert.equal(f.db.get('a')!.thumbDataUrl, 'data:image/jpeg;base64,a-0');
  assert.equal(f.db.get('a')!.thumbState, undefined);
  assert.deepEqual(f.log, ['a:tentando', 'a:url'], 'a marca "tentando" é gravada ANTES de abrir');
  await e.pedirMiniatura('a');
  assert.equal(f.renders.length, 1);
});

await test('F1: um por vez e o pedido mais recente (item na tela) primeiro', async () => {
  let ativos = 0, pico = 0;
  const f = fake([doc('a'), doc('b'), doc('c')], { render: async uri => { ativos++; pico = Math.max(pico, ativos); await sleep(20); ativos--; return [`data:image/jpeg;base64,${uri}`]; } });
  const e = createThumbEngine(f.deps);
  await Promise.all([e.pedirMiniatura('a'), e.pedirMiniatura('b'), e.pedirMiniatura('c')]);
  assert.equal(pico, 1, 'nunca dois arquivos ao mesmo tempo');
  assert.deepEqual(f.renders, ['a', 'c', 'b'], 'o 1º já começou; dos que esperavam, o mais recente vai antes');
});

await test('F1: cancelar tira da fila (AbortError) sem marcar falha; cancelar o que desenha destrói e não marca', async () => {
  const abortados: string[] = [];
  const f = fake([doc('a'), doc('b')], { render: (uri, signal) => new Promise((res, rej) => {
    const t = setTimeout(() => res([`data:image/jpeg;base64,${uri}`]), 100);
    signal.addEventListener('abort', () => { clearTimeout(t); abortados.push(uri); rej(new DOMException('x', 'AbortError')); });
  }) });
  const e = createThumbEngine(f.deps);
  const ca = new AbortController(), cb = new AbortController();
  const pa = e.pedirMiniatura('a', { signal: ca.signal });
  const pb = e.pedirMiniatura('b', { signal: cb.signal });
  await sleep(30);                       // a (o 1º) está desenhando; b espera na fila
  ca.abort(); cb.abort();
  await assert.rejects(pa, (x: unknown) => isAbort(x));
  await assert.rejects(pb, (x: unknown) => isAbort(x));
  await sleep(10);
  assert.deepEqual(abortados, ['a'], 'o render em andamento recebeu o abort (destroy do worker)');
  assert.equal(f.db.get('a')!.thumbState, undefined, 'cancelado não é falha');
  assert.equal(f.db.get('b')!.thumbState, undefined);
  assert.equal(f.renders.includes('b'), false, 'o da fila nem chegou a abrir');
  assert.equal(e._estado.fila, 0);
});

await test('F1: dois itens pedindo o mesmo documento = uma tentativa; só cancela quando os dois cancelam', async () => {
  const f = fake([doc('a')], { render: async uri => { await sleep(40); return [`data:image/jpeg;base64,${uri}`]; } });
  const e = createThumbEngine(f.deps);
  const c1 = new AbortController();
  const p1 = e.pedirMiniatura('a', { signal: c1.signal });
  const p2 = e.pedirMiniatura('a', { signal: new AbortController().signal });
  c1.abort();
  await assert.rejects(p1, (x: unknown) => isAbort(x));
  assert.equal((await p2).tipo, 'ok');
  assert.equal(f.renders.length, 1);
});

await test('I-1: item sai da tela (cancelou) e volta logo: o pedido novo NÃO herda a tentativa cancelada', async () => {
  const f = fake([doc('a')], { render: (uri, signal) => new Promise((res, rej) => {
    const t = setTimeout(() => res([`data:image/jpeg;base64,${uri}`]), 40);
    signal.addEventListener('abort', () => { clearTimeout(t); rej(new DOMException('x', 'AbortError')); });
  }) });
  const e = createThumbEngine(f.deps);
  const c1 = new AbortController();
  const p1 = e.pedirMiniatura('a', { signal: c1.signal });
  await sleep(10);
  c1.abort();                                            // último que esperava: a tentativa é cancelada
  const p2 = e.pedirMiniatura('a', { signal: new AbortController().signal });   // voltou para a tela na hora
  await assert.rejects(p1, (x: unknown) => isAbort(x));
  const r2 = await p2;
  assert.equal(r2.tipo, 'ok', 'o pedido novo tem a miniatura, não um AbortError');
  assert.equal(f.db.get('a')!.thumbState, undefined);
});

await test('M-5: banco falha ao gravar "tentando" → não abre o arquivo, devolve "falhou" e a fila segue', async () => {
  const f = fake([doc('x'), doc('y')]);
  const upd = f.deps.update;
  f.deps.update = async (id, patch) => { if (id === 'x' && patch.thumbState === 'tentando') throw new Error('Dexie fora'); return upd(id, patch); };
  const e = createThumbEngine(f.deps);
  assert.equal((await e.pedirMiniatura('x')).tipo, 'falhou');
  assert.equal(f.renders.includes('x'), false, 'sem a marca, o arquivo não é aberto');
  assert.equal((await e.pedirMiniatura('y')).tipo, 'ok');
  assert.equal(e._estado.fila, 0);
});

await test('F1: teto de 50 MB (pelo tamanho da lista e pelos bytes lidos) = "grande", sem desenhar', async () => {
  const f = fake([doc('g', { sizeBytes: THUMB_MAX_BYTES + 1 }), doc('grande-real', { sizeBytes: 10 })]);
  const e = createThumbEngine(f.deps);
  assert.equal((await e.pedirMiniatura('g')).tipo, 'grande');
  assert.equal(f.log.length, 0, 'nem marcou nem leu');
  assert.equal((await e.pedirMiniatura('grande-real')).tipo, 'grande');
  assert.equal(f.db.get('grande-real')!.thumbState, 'grande');
  assert.equal(f.renders.length, 0);
});

await test('F1: tempo-limite marca "falhou" e destrói; falha fica memorizada e nunca é tentada de novo', async () => {
  let abortado = false;
  const f = fake([doc('lento'), doc('erro')], { timeoutMs: 50, render: (uri, signal) => uri === 'erro' ? Promise.reject(new Error('quebrado')) : new Promise((_, rej) => {
    signal.addEventListener('abort', () => { abortado = true; rej(new DOMException('x', 'AbortError')); });
  }) });
  const e = createThumbEngine(f.deps);
  assert.equal((await e.pedirMiniatura('lento')).tipo, 'falhou');
  assert.ok(abortado, 'o tempo-limite abortou o render (destroy do worker)');
  assert.equal(f.db.get('lento')!.thumbState, 'falhou');
  assert.equal((await e.pedirMiniatura('erro')).tipo, 'falhou');
  const antes = f.renders.length;
  assert.equal((await e.pedirMiniatura('lento')).tipo, 'falhou');
  assert.equal((await e.pedirMiniatura('erro')).tipo, 'falhou');
  assert.equal((await e.previaPaginas('erro')).tipo, 'falhou', 'a prévia respeita a falha memorizada');
  assert.equal(f.renders.length, antes, 'nada foi tentado de novo');
});

await test('F1: o app caiu desenhando (marca "tentando" sobrou) → na volta vira "falhou" e não é tentado', async () => {
  const f = fake([doc('queda', { thumbState: 'tentando' }), doc('ok')]);
  const e = createThumbEngine(f.deps);   // nova sessão do app
  assert.equal((await e.pedirMiniatura('queda')).tipo, 'falhou');
  assert.equal(f.db.get('queda')!.thumbState, 'falhou');
  assert.equal((await e.pedirMiniatura('ok')).tipo, 'desligado', 'S-B3b: depois da queda as automáticas param nesta sessão');
  assert.deepEqual(f.renders, []);
});

await test('F1: senha = cadeado ("senha" memorizado, sem miniatura); desligado em Ajustes não lê nada', async () => {
  const f = fake([doc('s'), doc('d'), doc('tem', { thumbDataUrl: 'data:image/jpeg;base64,velha' })], { render: async (uri, _s, pages) => (uri === 's' ? 'senha' : Array.from({ length: pages }, (_, i) => `data:image/jpeg;base64,${uri}${i}`)) });
  const e = createThumbEngine(f.deps);
  assert.equal((await e.pedirMiniatura('s')).tipo, 'senha');
  assert.equal(f.db.get('s')!.thumbState, 'senha');
  assert.equal(f.db.get('s')!.thumbDataUrl, undefined);
  assert.equal((await e.pedirMiniatura('s')).tipo, 'senha');
  assert.equal(f.renders.filter(x => x === 's').length, 1);
  f.setEnabled(false);
  assert.equal((await e.pedirMiniatura('d')).tipo, 'desligado');
  assert.equal((await e.pedirMiniatura('tem')).tipo, 'ok', 'a miniatura que já existe continua aparecendo');
  assert.equal(f.renders.includes('d'), false);
  // a prévia é pedida pelo usuário: não depende do ajuste, mas respeita as travas
  const p = await e.previaPaginas('d', { pages: 9 });
  assert.equal(p.tipo, 'ok');
  assert.equal(p.tipo === 'ok' && p.urls.length, 3, 'no máximo 3 páginas');
  assert.equal((await e.previaPaginas('s')).tipo, 'senha');
});

await test('F1: arquivo sumido ou fora da lista = "falhou" sem gravar marca; cancelarMiniaturas esvazia a fila', async () => {
  const f = fake([doc('m', { missing: true }), doc('x'), doc('y')], { render: async uri => { await sleep(30); return [`data:image/jpeg;base64,${uri}`]; } });
  const e = createThumbEngine(f.deps);
  assert.equal((await e.pedirMiniatura('m')).tipo, 'indisponivel');   // Lia 12/12: sumido = "não encontrado" na tela, não "falhou"
  assert.equal((await e.pedirMiniatura('nao-existe')).tipo, 'falhou');
  assert.equal(f.db.get('m')!.thumbState, undefined);
  const px = e.pedirMiniatura('x'), py = e.pedirMiniatura('y');
  await sleep(5);
  e.cancelarMiniaturas();
  await Promise.all([assert.rejects(px, (x: unknown) => isAbort(x)), assert.rejects(py, (x: unknown) => isAbort(x))]);
});

await test('S-B3b: depois de uma queda as automáticas param na sessão; 2ª queda em 7 dias = paradas até retomar', async () => {
  let reg: { n: number; at: number } | null = null;
  let t = 1_000_000;
  const breaker = { read: () => reg, write: (r: { n: number; at: number }) => { reg = r; } };
  // sessão 1: sobrou 'tentando' (o app caiu desenhando 'h1')
  const f1 = fake([doc('h1', { thumbState: 'tentando' }), doc('h2'), doc('ja', { thumbDataUrl: 'data:image/jpeg;base64,j' })]);
  const e1 = createThumbEngine({ ...f1.deps, breaker, now: () => t });
  assert.equal((await e1.pedirMiniatura('h2')).tipo, 'desligado', 'pausado nesta sessão (a tela distingue com miniaturasPausadas)');
  assert.equal(await e1.miniaturasPausadas(), true);
  assert.equal((await e1.pedirMiniatura('ja')).tipo, 'ok', 'a que já existe continua aparecendo');
  assert.equal(f1.db.get('h1')!.thumbState, 'falhou');
  assert.equal(f1.renders.length, 0, 'nada foi aberto');
  assert.equal((await e1.previaPaginas('h2')).tipo, 'ok', 'a prévia (pedida pelo usuário) continua');
  assert.deepEqual(reg, { n: 1, at: t });
  // sessão 2 (um dia depois): sem queda nova, volta a gerar
  t += 24 * 3600 * 1000;
  const f2 = fake([doc('h2'), doc('h3', { thumbState: 'tentando' })].slice(0, 1));
  const e2 = createThumbEngine({ ...f2.deps, breaker, now: () => t });
  assert.equal((await e2.pedirMiniatura('h2')).tipo, 'ok');
  // sessão 3: caiu de novo (2ª queda em 7 dias) → paradas até o usuário retomar, também na sessão 4
  const f3 = fake([doc('h3', { thumbState: 'tentando' }), doc('h4')]);
  const e3 = createThumbEngine({ ...f3.deps, breaker, now: () => t });
  assert.equal((await e3.pedirMiniatura('h4')).tipo, 'desligado');
  const f4 = fake([doc('h4')]);
  const e4 = createThumbEngine({ ...f4.deps, breaker, now: () => t + 1000 });
  assert.equal(await e4.miniaturasPausadas(), true, 'continua parado na abertura seguinte');
  assert.deepEqual(await e4.retomarMiniaturas(), { ok: true });
  assert.equal(await e4.miniaturasPausadas(), false);
  assert.equal((await e4.pedirMiniatura('h4')).tipo, 'ok');
  // banco não responde ao procurar as marcas: fica parado (só retoma com o 'tentando' resolvido)
  const f5 = fake([doc('h5')]);
  const e5 = createThumbEngine({ ...f5.deps, interrupted: async () => { throw new Error('Dexie fora'); } });
  assert.equal((await e5.pedirMiniatura('h5')).tipo, 'desligado');
  const r5 = await e5.retomarMiniaturas();
  assert.equal(r5.ok, false, 'O-5: recusado...');
  assert.match(!r5.ok ? r5.motivo : '', /Tente de novo/, '...com motivo em pt-BR para a tela avisar');
  assert.equal(await e5.miniaturasPausadas(), true);
});

/* ---------- Teo (Onda 2b, D70): disjuntor S-B3b, bordas ---------- */
await test('Teo S-B3b: duas quedas com MAIS de 7 dias entre elas = só pausa de sessão (a conta recomeça em 1)', async () => {
  let reg: { n: number; at: number } | null = null;
  const breaker = { read: () => reg, write: (r: { n: number; at: number }) => { reg = r; } };
  let t = 5_000_000;
  const e1 = createThumbEngine({ ...fake([doc('a', { thumbState: 'tentando' })]).deps, breaker, now: () => t });
  assert.equal(await e1.miniaturasPausadas(), true);
  t += 8 * 24 * 3600 * 1000;                      // 8 dias depois, nova queda
  const e2 = createThumbEngine({ ...fake([doc('b', { thumbState: 'tentando' }), doc('c')]).deps, breaker, now: () => t });
  assert.equal(await e2.miniaturasPausadas(), true, 'pausa nesta sessão');
  assert.deepEqual(reg, { n: 1, at: t }, 'a queda antiga venceu: conta 1, não 2');
  const e3 = createThumbEngine({ ...fake([doc('c')]).deps, breaker, now: () => t + 1000 });
  assert.equal(await e3.miniaturasPausadas(), false, 'próxima abertura sem queda nova: volta a gerar');
  assert.equal((await e3.pedirMiniatura('c')).tipo, 'ok');
});

await test('Teo S-B3b: registro de 2 quedas mais velho que 7 dias não pausa; registro corrompido/ilegível = sem registro', async () => {
  const t = 50 * 24 * 3600 * 1000;
  const velho = { read: () => ({ n: 5, at: t - 8 * 24 * 3600 * 1000 }), write: () => undefined };
  const e1 = createThumbEngine({ ...fake([doc('a')]).deps, breaker: velho, now: () => t });
  assert.equal(await e1.miniaturasPausadas(), false);
  const quebrado = { read: () => { throw new SyntaxError('JSON inválido'); }, write: () => { throw new Error('quota'); } };
  const f2 = fake([doc('a')]);
  const e2 = createThumbEngine({ ...f2.deps, breaker: quebrado, now: () => t });
  assert.equal((await e2.pedirMiniatura('a')).tipo, 'ok', 'localStorage quebrado não para as miniaturas');
  // queda + registro que não grava: pausa só nesta sessão, sem exceção
  const f3 = fake([doc('x', { thumbState: 'tentando' }), doc('y')]);
  const e3 = createThumbEngine({ ...f3.deps, breaker: quebrado, now: () => t });
  assert.equal((await e3.pedirMiniatura('y')).tipo, 'desligado');
  assert.equal(f3.db.get('x')!.thumbState, 'falhou');
});

await test('Teo S-B3b: pausado, pedidos com signal já abortado não ficam pendurados; retomar libera a fila na mesma sessão', async () => {
  const f = fake([doc('h1', { thumbState: 'tentando' }), doc('h2'), doc('h3'), doc('h4')]);
  let reg: { n: number; at: number } | null = null;
  const e = createThumbEngine({ ...f.deps, breaker: { read: () => reg, write: r => { reg = r; } }, now: () => 1 });
  assert.equal((await e.pedirMiniatura('h2')).tipo, 'desligado');
  await e.retomarMiniaturas();
  assert.equal(await e.miniaturasPausadas(), false, "a marca 'tentando' já virou 'falhou': pode retomar");
  assert.deepEqual(reg, { n: 0, at: 0 });
  const [r2, r3] = await Promise.all([e.pedirMiniatura('h2'), e.pedirMiniatura('h3')]);
  assert.equal(r2.tipo, 'ok'); assert.equal(r3.tipo, 'ok');
  assert.equal((await e.pedirMiniatura('h1')).tipo, 'falhou', 'o arquivo que derrubou o app nunca é tentado de novo');
  const c = new AbortController(); c.abort();
  await assert.rejects(e.pedirMiniatura('h4', { signal: c.signal }), (x: unknown) => isAbort(x), 'já cancelado: AbortError, sem abrir o arquivo');
  assert.ok(!f.renders.includes('h4'));
});

await test('S-B10: tamanho real acima do teto na hora de ler (varredura velha) = "grande"; tempo-limite PARA a leitura antes do próximo', async () => {
  const f = fake([doc('cresceu', { sizeBytes: 1000 })]);
  const e = createThumbEngine(f.deps);
  assert.equal((await e.pedirMiniatura('cresceu')).tipo, 'grande');
  assert.equal(f.db.get('cresceu')!.thumbState, 'grande');
  assert.equal(f.renders.length, 0);

  // leitura lenta que só para quando recebe o abort; a fila não começa outra antes de ela parar
  let lendo = 0, pico = 0;
  const parou: string[] = [];
  const g = fake([doc('lenta1'), doc('lenta2')], { timeoutMs: 40 });
  g.deps.readBytes = (uri, ro) => new Promise((res, rej) => {
    lendo++; pico = Math.max(pico, lendo);
    ro.signal.addEventListener('abort', () => setTimeout(() => { lendo--; parou.push(uri); rej(new DOMException('x', 'AbortError')); }, 30));
    void res;
  });
  const eg = createThumbEngine(g.deps);
  const [r1, r2] = await Promise.all([eg.pedirMiniatura('lenta1'), eg.pedirMiniatura('lenta2')]);
  assert.equal(r1.tipo, 'falhou'); assert.equal(r2.tipo, 'falhou');
  assert.equal(pico, 1, 'nunca duas leituras ao mesmo tempo, mesmo com a leitura demorando a parar');
  assert.deepEqual(parou.sort(), ['lenta1', 'lenta2'], 'o tempo-limite chegou à leitura (signal)');
});

/* ---------- pdf.js de verdade: senha de usuário × só dono (D58) ---------- */
await test('pdf.js real: senha de usuário = NeedPasswordError sem tentar senha; "só dono" abre (ganha miniatura)', async () => {
  const d = await PDFDocument.create(); d.addPage([200, 300]);
  const plain = await d.save();
  const comSenha = await protectImpl(plain, { userPassword: 'Teste-Lia-2026' });
  const { MINIATURA_VARIANTES } = await import('./malicioso/gerar.ts');   // RC4 só dono do corpus do Corvo (só leitura)
  const soDono = await MINIATURA_VARIANTES['só dono (senha de usuário vazia)']();
  const h1 = await openIsolated(comSenha.slice());
  await assert.rejects(h1.promise, (x: unknown) => x instanceof NeedPasswordError && !(x as InstanceType<typeof NeedPasswordError>).wrong);
  await h1.destroy();
  const h2 = await openIsolated(soDono.slice());
  const pdf = await h2.promise;
  assert.equal(pdf.numPages, 1);
  await h2.destroy();
});

console.log(`thumbs: ${passed} testes ok (teto ${THUMB_MAX_BYTES / MB} MB)`);

// tests/telas-luna.test.ts : lógica pura das telas Início/Arquivos (OS da Onda 2, Luna; spec F2 da Dália).
// Roda com: node tests/telas-luna.test.ts
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(spec: string, ctx: { parentURL?: string }, next: (s: string, c: unknown) => { url: string }) {
    try { return next(spec, ctx); } catch (e) {
      if (/^\.\.?\//.test(spec) && ctx.parentURL?.includes('/src/')) return next(spec + '.ts', ctx);
      throw e;
    }
  },
});

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

const L = await import('../src/pages/docs/logic.ts') as typeof import('../src/pages/docs/logic.ts');
const E = await import('../src/settings/errors.ts') as typeof import('../src/settings/errors.ts');

await test('initialThumb: sumido > senha > grande > falhou > miniatura guardada; nada ou "tentando" = pedir ao motor (C-1)', () => {
  assert.deepEqual(L.initialThumb({ missing: true, url: 'x' }), { view: 'nao-encontrado' });
  assert.deepEqual(L.initialThumb({ thumbState: 'senha', url: 'data:x' }), { view: 'senha' }, 'senha nunca mostra imagem (G07)');
  assert.deepEqual(L.initialThumb({ thumbState: 'grande' }), { view: 'grande' });
  assert.deepEqual(L.initialThumb({ thumbState: 'falhou' }), { view: 'falhou' });
  assert.equal(L.initialThumb({ thumbState: 'tentando' }), null, "C-1: 'tentando' (marca do próprio pedido) nunca vira 'falhou' na tela");
  assert.deepEqual(L.initialThumb({ url: 'data:a' }), { view: 'ok', url: 'data:a' });
  assert.equal(L.initialThumb({}), null);
});

await test("thumbTrigger (C-1): 'tentando' e sem estado dão o mesmo gatilho; só muda no que a tela mostra", () => {
  assert.equal(L.thumbTrigger({}), L.thumbTrigger({ thumbState: 'tentando' }));
  assert.equal(L.thumbTrigger({ thumbState: 'tentando' }), 'pedir');
  assert.equal(L.thumbTrigger({ url: 'data:a', thumbState: 'tentando' }), 'ok');
  for (const s of ['senha', 'grande', 'falhou'] as const) assert.equal(L.thumbTrigger({ thumbState: s }), s);
  assert.equal(L.thumbTrigger({ missing: true, thumbState: 'tentando' }), 'nao-encontrado');
});

/**
 * Simulação do useThumb com um motor falso que grava no "banco" como o thumbQueue de verdade:
 * 'tentando' antes de abrir; no cancelamento, thumbState: undefined; no fim, a miniatura (ou 'falhou').
 * O efeito roda de novo SEMPRE que o gatilho muda, e a limpeza do efeito anterior cancela o pedido (como o React).
 * Prova que não há laço: o número de pedidos é 1 e o de efeitos é finito.
 */
async function simular(resultado: 'ok' | 'falhou', usarGatilhoAntigo = false) {
  const doc: { thumbState?: 'tentando' | 'falhou'; url?: string } = {};
  const gatilho = () => (usarGatilhoAntigo ? `${doc.thumbState}|${doc.url}` : L.thumbTrigger(doc));
  let pedidos = 0, efeitos = 0, visto = '';
  let abortar: (() => void) | null = null;
  const pendentes: Promise<void>[] = [];
  const efeito = () => {
    efeitos++;
    const init = L.initialThumb(doc);
    if (init) { visto = init.view; return; }
    visto = 'carregando';
    pedidos++;
    let cancelado = false, terminou = false;
    // motor: abort durante o pedido limpa a marca; depois de terminar, abortar não grava nada (como no thumbQueue)
    abortar = () => { if (terminou || cancelado) return; cancelado = true; doc.thumbState = undefined; mudou(); };
    doc.thumbState = 'tentando'; mudou();                                          // motor: marca antes de abrir
    pendentes.push(Promise.resolve().then(() => {
      if (cancelado) return;
      terminou = true;
      if (resultado === 'ok') { doc.url = 'data:image/png;base64,AA'; doc.thumbState = undefined; } else doc.thumbState = 'falhou';
      mudou();
    }));
  };
  let atual = gatilho();
  function mudou() {
    const g = gatilho();
    if (g === atual) return;
    atual = g;
    if (efeitos > 50) throw new Error('laço: mais de 50 efeitos');
    const a = abortar; abortar = null; a?.();   // limpeza do efeito anterior
    efeito();
  }
  efeito();
  for (let i = 0; i < 20 && pendentes.length; i++) await pendentes.shift();
  return { pedidos, efeitos, visto };
}

await test('useThumb sem laço (C-1): um pedido só; a miniatura aparece; falha aparece e não repete', async () => {
  const ok = await simular('ok');
  assert.equal(ok.pedidos, 1); assert.equal(ok.visto, 'ok'); assert.ok(ok.efeitos <= 2, `efeitos: ${ok.efeitos}`);
  const f = await simular('falhou');
  assert.equal(f.pedidos, 1); assert.equal(f.visto, 'falhou'); assert.ok(f.efeitos <= 2);
  // controle: o gatilho antigo (thumbState cru) entra em laço — a simulação detecta
  await assert.rejects(simular('ok', true), /laço/);
});

await test('fromResult: cada resposta do motor vira o estado de mesmo nome', () => {
  assert.deepEqual(L.fromResult({ tipo: 'ok', url: 'u' }), { view: 'ok', url: 'u' });
  for (const t of ['senha', 'grande', 'falhou', 'desligado'] as const) assert.deepEqual(L.fromResult({ tipo: t }), { view: t });
});

await test('metaLine e thumbLabel (spec §1/§2): vírgula em vez de ·; senha e sumido com texto próprio; só o cadeado é lido', () => {
  assert.equal(L.metaLine('ok', '2,3 MB', '12 nov'), '2,3 MB, 12 nov');
  assert.equal(L.metaLine('carregando', '2,3 MB', ''), '2,3 MB');
  assert.equal(L.metaLine('senha', '410 KB', '12 nov'), 'Protegido por senha, 410 KB');
  assert.equal(L.metaLine('nao-encontrado', '1 MB', 'hoje'), 'Arquivo não encontrado');
  assert.equal(L.thumbLabel('senha'), 'Protegido por senha');
  for (const v of ['ok', 'carregando', 'grande', 'falhou', 'desligado', 'nao-encontrado'] as const) assert.equal(L.thumbLabel(v), undefined);
});

await test('gridLayout (spec §3): 2 colunas a 360 px, 4 a 720 px, mais no desktop; célula >= 148 px; papel A4', () => {
  assert.equal(L.gridLayout(360).cols, 2);
  assert.equal(L.gridLayout(720).cols, 4);
  assert.ok(L.gridLayout(1200).cols >= 6);
  assert.equal(L.gridLayout(100).cols, 1);
  for (const w of [320, 360, 412, 600, 768, 1024, 1440]) {
    const g = L.gridLayout(w);
    assert.ok(g.cell >= L.GRID_MIN, `célula ${g.cell} em ${w}`);
    if (w >= 2 * L.GRID_SIDE + L.GRID_MIN) assert.ok(2 * L.GRID_SIDE + g.cols * g.cell + (g.cols - 1) * L.GRID_GAP_X <= w + 0.001, `sem rolagem lateral em ${w}`);
    assert.equal(g.rowH, Math.ceil(g.cell * 1.414) + L.GRID_TEXT_H + L.GRID_GAP_Y);
  }
});

await test('visibleRows: só as linhas à vista (± folga), presas entre 0 e o total', () => {
  assert.deepEqual(L.visibleRows(100, 800, 72, 1000, 0), [0, 10]);
  assert.deepEqual(L.visibleRows(-7200, 800, 72, 1000, 2), [98, 114]);
  assert.deepEqual(L.visibleRows(-1e6, 800, 72, 50, 8), [50, 50]);
  assert.deepEqual(L.visibleRows(0, 800, 300, 0, 2), [0, 0]);
});

/* ---------- Teo (Onda 2b, D70): casos que faltavam ---------- */
await test('Teo: initialThumb: sumido ganha de senha/grande/falhou; marca vence a miniatura guardada; string vazia = pedir', () => {
  for (const t of ['senha', 'grande', 'falhou', 'tentando'] as const) assert.deepEqual(L.initialThumb({ missing: true, thumbState: t }), { view: 'nao-encontrado' });
  assert.deepEqual(L.initialThumb({ thumbState: 'grande', thumbDataUrl: 'data:x' }), { view: 'grande' }, 'marca nova vale mais que imagem velha');
  assert.deepEqual(L.initialThumb({ thumbState: 'falhou', thumbDataUrl: 'data:x' }), { view: 'falhou' });
  assert.equal(L.initialThumb({ thumbDataUrl: '' }), null, 'url vazia não vira <img src="">');
  assert.equal(L.initialThumb({ missing: false }), null);
});

await test('Teo: fromResult nunca carrega url para estados sem imagem (senha não vaza miniatura, G07)', () => {
  for (const t of ['senha', 'grande', 'falhou', 'desligado'] as const) {
    const r = L.fromResult({ tipo: t, url: 'data:vazou' } as any);
    assert.equal('url' in r && r.url !== undefined, false, `${t} sem url`);
  }
});

await test('Teo: metaLine sem tamanho/data não deixa vírgula solta; estados sem texto próprio = tamanho, data', () => {
  assert.equal(L.metaLine(null, '', ''), '');
  assert.equal(L.metaLine('ok', '', '12 nov'), '12 nov');
  assert.equal(L.metaLine(null, '1 MB', '12 nov'), '1 MB, 12 nov', 'estado ainda desconhecido');
  for (const v of ['grande', 'falhou', 'desligado'] as const) assert.equal(L.metaLine(v, '60 MB', 'ontem'), '60 MB, ontem');
  assert.equal(L.thumbLabel(null), undefined);
});

await test('Teo: gridLayout: largura 0 (antes do ResizeObserver) = 1 coluna mínima; colunas nunca diminuem ao alargar', () => {
  const g0 = L.gridLayout(0);
  assert.equal(g0.cols, 1); assert.equal(g0.cell, L.GRID_MIN);
  let prev = 0;
  for (let w = 0; w <= 2000; w += 7) {
    const g = L.gridLayout(w);
    assert.ok(Number.isInteger(g.cols) && g.cols >= 1, `cols inteiro em ${w}`);
    assert.ok(g.cols >= prev, `colunas não diminuem (${w})`);
    assert.ok(Number.isInteger(g.rowH) && g.rowH > 0);
    prev = g.cols;
  }
});

await test('Teo: visibleRows (propriedade): toda linha que cruza a janela está no intervalo; nada fora de [0, total]', () => {
  let x = 7;
  const rnd = (n: number) => { x = (x * 1103515245 + 12345) >>> 0; return (x >>> 8) % n; };
  for (let i = 0; i < 3000; i++) {
    const rowH = 40 + rnd(400), rows = rnd(500), vh = 100 + rnd(1500), overscan = rnd(6);
    const top = rnd(rows * rowH + 3000) * -1 + rnd(2000);   // lista acima, dentro e abaixo da janela
    const [a, b] = L.visibleRows(top, vh, rowH, rows, overscan);
    assert.ok(0 <= a && a <= b && b <= rows, `faixa [${a}, ${b}) com ${rows} linhas`);
    for (let r = 0; r < rows; r++) {
      const y0 = top + r * rowH, y1 = y0 + rowH;
      if (y1 > 0 && y0 < vh) assert.ok(r >= a && r < b, `linha ${r} à vista ficou de fora (top ${top}, rowH ${rowH}, vh ${vh})`);
    }
    assert.ok(b - a <= Math.ceil(vh / rowH) + 1 + 2 * overscan, 'não monta mais que a janela + folga');
  }
  assert.deepEqual(L.visibleRows(2000, 800, 100, 50, 2), [0, 0], 'lista toda abaixo da janela: nada');
});

await test('userErrorText (O-10): só passa a mensagem de código conhecido do nativo; inglês e erro sem código viram o padrão', () => {
  const fb = 'Padrão em português.';
  assert.equal(E.userErrorText({ code: 'CLEAR_FAILED', message: 'Não foi possível apagar.' }, fb), 'Não foi possível apagar.');
  assert.equal(E.userErrorText({ code: 'UNIMPLEMENTED', message: 'plugin is not implemented on android' }, fb), fb);
  assert.equal(E.userErrorText(new Error('Native call failed'), fb), fb);
  assert.equal(E.userErrorText({ code: 'COUNT_FAILED', message: '' }, fb), fb);
  assert.equal(E.userErrorText(null, fb), fb);
  assert.equal(E.userErrorText('texto solto', fb), fb);
});

console.log(`\n${passed} ok, ${failed} falha(s)`);
process.exit(failed ? 1 : 0);

// tests/selecao-luna.test.ts : D90 (Luna) — seleção múltipla (lógica pura), pilha do voltar e linha do arquivo movido.
// Roda com: node tests/selecao-luna.test.ts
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

const S = await import('../src/pages/docs/selection.ts') as typeof import('../src/pages/docs/selection.ts');
const B = await import('../src/app/backStack.ts') as typeof import('../src/app/backStack.ts');
const D = await import('../src/core/db.ts') as typeof import('../src/core/db.ts');

await test('seleção: toque longo entra com o item; toque marca/desmarca; desmarcar o último mantém o modo', () => {
  let s = S.enterSelection('a');
  assert.equal(s.active, true); assert.deepEqual([...s.ids], ['a']);
  s = S.toggleSelected(s, 'b'); assert.deepEqual([...s.ids].sort(), ['a', 'b']);
  s = S.toggleSelected(s, 'a'); s = S.toggleSelected(s, 'b');
  assert.equal(s.active, true); assert.equal(s.ids.size, 0);
  assert.equal(S.EMPTY_SELECTION.active, false);
});

await test('selecionar tudo alterna; allSelected; contador em pt-BR', () => {
  const vis = ['a', 'b', 'c'];
  let s = S.selectAll(S.enterSelection('a'), vis);
  assert.equal(S.allSelected(s, vis), true);
  s = S.selectAll(s, vis); assert.equal(s.ids.size, 0, 'tudo marcado + Selecionar tudo = desmarca');
  assert.equal(S.allSelected(s, []), false);
  assert.equal(S.countLabel(1), '1 selecionado'); assert.equal(S.countLabel(1234), '1.234 selecionados');
});

await test('prune: tira o que saiu da lista; lista vazia sai do modo; inativo não muda', () => {
  const s = S.toggleSelected(S.enterSelection('a'), 'b');
  assert.deepEqual([...S.pruneSelection(s, ['b', 'c']).ids], ['b']);
  assert.equal(S.pruneSelection(s, ['a', 'b']), s, 'sem mudança devolve o mesmo objeto (sem re-render à toa)');
  assert.equal(S.pruneSelection(s, []).active, false);
  assert.equal(S.pruneSelection(S.EMPTY_SELECTION, ['x']), S.EMPTY_SELECTION);
});

await test('splitForNative: reais × sumidos × sessão web (mem:)', () => {
  const r = S.splitForNative([
    { id: '1', uri: '/storage/emulated/0/Download/a.pdf', folder: '/storage/emulated/0/Download' },
    { id: '2', uri: '/storage/emulated/0/Download/b.pdf', folder: '/storage/emulated/0/Download', missing: true },
    { id: '3', uri: 'mem:c.pdf:1:1', folder: 'Escolhidos' },
    { id: '4', uri: 'content://x', folder: '?' },
  ]);
  assert.deepEqual(r.real.map(d => d.id), ['1']);
  assert.deepEqual(r.missing.map(d => d.id), ['2']);
  assert.deepEqual(r.memoria.map(d => d.id), ['3', '4']);
});

await test('moveTargets: Documents/PDF primeiro, pastas conhecidas sem repetir, sem a pasta de origem comum, sem sumidos/web', () => {
  const docs = [
    { id: '1', uri: '/storage/emulated/0/Download/a.pdf', folder: '/storage/emulated/0/Download' },
    { id: '2', uri: '/storage/emulated/0/Download/b.pdf', folder: '/storage/emulated/0/Download/' },
    { id: '3', uri: '/storage/emulated/0/Contratos/c.pdf', folder: '/storage/emulated/0/Contratos' },
    { id: '4', uri: '/storage/emulated/0/Sumiu/d.pdf', folder: '/storage/emulated/0/Sumiu', missing: true },
    { id: '5', uri: 'mem:e.pdf', folder: 'Escolhidos' },
    { id: '6', uri: '/storage/emulated/0/Documents/PDF/f.pdf', folder: '/storage/emulated/0/Documents/PDF' },
  ];
  assert.deepEqual(S.moveTargets(docs, [docs[0], docs[1]]), [S.DOCUMENTS_PDF, '/storage/emulated/0/Contratos']);
  assert.deepEqual(S.moveTargets(docs, [docs[0], docs[2]]), [S.DOCUMENTS_PDF, '/storage/emulated/0/Contratos', '/storage/emulated/0/Download']);
  assert.deepEqual(S.moveTargets(docs, [docs[5]]), ['/storage/emulated/0/Contratos', '/storage/emulated/0/Download']);
});

await test('bulkResultText: frases em pt-BR com plural e falhas', () => {
  assert.equal(S.bulkResultText('apagar', 3, 0), '3 arquivos apagados.');
  assert.equal(S.bulkResultText('mover', 1, 0), '1 arquivo movido.');
  assert.equal(S.bulkResultText('remover', 2, 1), '2 arquivos tirados da lista; 1 não deu certo.');
  assert.equal(S.bulkResultText('apagar', 0, 2), '2 não deram certo.');
  assert.equal(S.bulkResultText('mover', 0, 0), 'Nada foi alterado.');
});

await test('partialText (PARTIAL): quantos deram certo, quantos não e até 2 motivos do nativo', () => {
  assert.equal(S.partialText('apagar', 3, 0, []), '3 arquivos apagados.');
  assert.equal(S.partialText('mover', 2, 1, ['Esta pasta não pode receber arquivos.']), '2 arquivos movidos; 1 não deu certo. Motivo: Esta pasta não pode receber arquivos.');
  assert.equal(S.partialText('apagar', 1, 3, ['Sem permissão.', 'Sem permissão.', 'Arquivo em uso', 'Outro']), '1 arquivo apagado; 3 não deram certo. Motivo: Sem permissão; Arquivo em uso.');
  assert.equal(S.partialText('enviar', 4, 1, ['Arquivo grande demais.']), '4 arquivos enviados; 1 não deu certo. Motivo: Arquivo grande demais.');
  assert.equal(S.partialText('remover', 0, 2, []), '2 não deram certo.');
});

await test('pilha do voltar (D90): dispensável fecha a de cima; crítica bloqueia e chama onBlocked; vazia = navegar', () => {
  const st = B.createBackStack();
  const log: string[] = [];
  assert.equal(st.back(), 'vazio');
  const offMenu = st.push('dispensavel', () => log.push('menu'));
  st.push('critico', () => log.push('nunca'), () => log.push('perguntou'));
  assert.equal(st.back(), 'bloqueado'); assert.deepEqual(log, ['perguntou']);
  assert.equal(st.size(), 2, 'crítica continua aberta');
  const st2 = B.createBackStack();
  st2.push('dispensavel', () => log.push('a'));
  st2.push('dispensavel', () => log.push('b'));
  assert.equal(st2.back(), 'fechou'); assert.equal(st2.back(), 'fechou'); assert.equal(st2.back(), 'vazio');
  assert.deepEqual(log.slice(1), ['b', 'a'], 'de cima para baixo');
  offMenu(); offMenu();   // tirar duas vezes não quebra
});

await test('backAction (D1): decide pelo idx do React Router, nunca pelo history.length', () => {
  assert.equal(B.backAction('#/ver/abc', 5), 'leitor');
  assert.equal(B.backAction('#/inicio', 5), 'sair');
  assert.equal(B.backAction('', 0), 'sair');
  assert.equal(B.backAction('#/ferramentas/proteger/x', 3), 'voltar');
  assert.equal(B.backAction('#/config', 0), 'inicio');
  assert.equal(B.backAction('#/config', undefined), 'inicio');
  assert.equal(B.backAction('#/arquivos?x=1', 0), 'inicio');
  assert.equal(B.routerIdx({ usr: null, key: 'k', idx: 2 }), 2);
  assert.equal(B.routerIdx(null), 0); assert.equal(B.routerIdx({ idx: 'x' }), 0);
});

await test('D1: sequência medida pelo Otto — Arquivos (aba, replace) → abre PDF → ← do leitor (nav -1) → voltar do Android não prende', () => {
  // histórico do navegador simulado como o React Router (HashRouter) faz: length nunca diminui; idx é a posição
  const h = { entries: [{ hash: '#/inicio', idx: 0 }], pos: 0,
    get length() { return this.entries.length; }, get cur() { return this.entries[this.pos]; },
    push(hash: string) { this.entries = this.entries.slice(0, this.pos + 1); this.entries.push({ hash, idx: this.cur.idx + 1 }); this.pos++; },
    replace(hash: string) { this.entries[this.pos] = { hash, idx: this.cur.idx }; },
    back() { if (this.pos > 0) this.pos--; } };
  h.push('#/ferramentas'); h.back();        // foi a uma tela e voltou (o length fica 2)
  h.replace('#/arquivos');                  // aba da barra de baixo (replace): idx 0
  h.push('#/ver/abc'); h.back();            // abre o PDF e volta pelo ← do leitor
  assert.equal(h.cur.hash, '#/arquivos');
  assert.ok(h.length > 1, 'o length engana: parece haver para onde voltar');
  assert.equal(h.cur.idx, 0);
  const act = B.backAction(h.cur.hash, B.routerIdx({ idx: h.cur.idx }));
  assert.equal(act, 'inicio', 'com idx 0 vai para a Início (antes: history.back() sem efeito = usuário preso)');
  h.replace('#/inicio');
  assert.equal(B.backAction(h.cur.hash, h.cur.idx), 'sair', 'e na Início o voltar sai do app');
});

await test('matchResults (D4): casa pelo caminho pedido, depois exato, depois canônico; o resto fica em unmatched', () => {
  const docs = [
    { id: '1', uri: '/sdcard/Download/a.pdf' },
    { id: '2', uri: '/storage/emulated/0/Download/b.pdf' },
    { id: '3', uri: '/storage/self/primary/Docs/c.pdf' },
    { id: '4', uri: '/storage/emulated/0/X/d.pdf' },
  ];
  const r = S.matchResults(docs, [
    { requested: '/sdcard/Download/a.pdf', path: '/storage/emulated/0/Download/a.pdf' },   // novo formato
    '/storage/emulated/0/Download/b.pdf',                                                   // formato antigo, exato
    '/storage/emulated/0/Docs/c.pdf',                                                        // antigo, só canônico casa
    { from: '/storage/emulated/0/X/d.pdf', to: '/storage/emulated/0/Documents/PDF/d.pdf' }, // moveFiles antigo
    '/storage/emulated/0/Outro/zzz.pdf',                                                     // não pedido
  ]);
  assert.deepEqual(r.matched.map(m => m.doc.id), ['1', '2', '3', '4']);
  assert.equal(r.unmatched.length, 1);
  assert.equal(S.canonicalPath('/sdcard/'), '/storage/emulated/0');
  assert.equal(S.canonicalPath('/storage/self/primary//A/b.pdf'), '/storage/emulated/0/A/b.pdf');
  // o mesmo documento não casa duas vezes
  const r2 = S.matchResults([docs[1]], ['/storage/emulated/0/Download/b.pdf', '/storage/emulated/0/Download/b.pdf']);
  assert.equal(r2.matched.length, 1); assert.equal(r2.unmatched.length, 1);
});

await test('partialText (D4): deu certo mas a lista não acompanhou → "Atenção", nunca "Nada foi alterado"', () => {
  const t = S.partialText('apagar', 2, 0, [S.UNMATCHED_REASON]);
  assert.ok(t.startsWith('2 arquivos apagados.'), t);
  assert.match(t, /Atenção: A lista não acompanhou/);
  assert.doesNotMatch(t, /Nada foi alterado/);
});

await test('swipeCloses: deslizar a folha para baixo fecha só depois de um tanto (60–120 px ou 30% da altura)', () => {
  assert.equal(B.swipeCloses(30, 400), false);
  assert.equal(B.swipeCloses(130, 400), true);
  assert.equal(B.swipeCloses(70, 100), true, 'folha baixa: 60 px bastam');
  assert.equal(B.swipeCloses(110, 1000), false);
  assert.equal(B.swipeCloses(121, 1000), true);
});

await test('movedRow: id novo pelo caminho; favorito, página e estado vão junto; sumido sai', () => {
  const old = { id: D.idFor('/a/x.pdf'), uri: '/a/x.pdf', name: 'x.pdf', folder: '/a', sizeBytes: 1, modifiedAt: 1, favorite: 1 as const, tags: ['t'], lastPage: 4, source: 'scan' as const, missing: true, thumbState: 'senha' as const };
  const r = D.movedRow(old, { to: '/b/x (1).pdf', name: 'x (1).pdf', folder: '/b', size: 2, mtime: 9 });
  assert.equal(r.id, D.idFor('/b/x (1).pdf'));
  assert.equal(r.uri, '/b/x (1).pdf'); assert.equal(r.folder, '/b'); assert.equal(r.name, 'x (1).pdf');
  assert.equal(r.favorite, 1); assert.equal(r.lastPage, 4); assert.deepEqual(r.tags, ['t']); assert.equal(r.thumbState, 'senha');
  assert.equal(r.missing, false); assert.equal(r.sizeBytes, 2); assert.equal(r.modifiedAt, 9);
});

console.log(`\n${passed} ok, ${failed} falha(s)`);
process.exit(failed ? 1 : 0);

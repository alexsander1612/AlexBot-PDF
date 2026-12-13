// node tests/salvar.test.ts : save() do visualizador (Lia, G03/G04/G05/G07). Lógica pura em src/viewer/saveLogic.ts
// + um fluxo de ponta a ponta com o núcleo real (applyEditsImpl), relido com o pdf.js.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
// Só no node: o pdf-lib importa o UPNG (CJS) pelo default; apontamos para o build ES (mesmo ajuste de tests/edicao.test.ts).
const UPNG_ES = new URL('../node_modules/@pdf-lib/upng/UPNG.js', import.meta.url).href;
registerHooks({ resolve: (spec: string, ctx: unknown, next: (s: string, c: unknown) => unknown) => next(spec === '@pdf-lib/upng' ? UPNG_ES : spec, ctx) });
const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const { applyEditsImpl } = await import('../src/core/edit/apply.ts');
const { protectImpl } = await import('../src/core/edit/handlers/security.ts');
const { afterSave, lostDuringSave, touchesSaving, createSaveGate, draftAction, needsFlush, saveMessage, backStep, createBackGuard, needsBigWarning, bigWarningText, BIG_FILE_BYTES, isNotAllowed, NOT_ALLOWED_TEXT, coalesceStep, patchOp, splitPushArgs, escStep } = await import('../src/viewer/saveLogic.ts');
const { receivedEditPlan } = await import('../src/core/files/inbox.ts');
import type { EditOp } from '../src/core/edit/ops.ts';
import type { Hist } from '../src/viewer/saveLogic.ts';

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); passed++; console.log('ok -', name); }
  catch (e) { console.error('FALHOU -', name); throw e; }
}

const yellow: [number, number, number] = [1, 0.85, 0.2];
const note = (id: string, text = id): EditOp => ({ id, kind: 'note', pageIndex: 0, at: [100, 100], text, color: yellow }) as EditOp;
const ids = (l: EditOp[]) => l.map(o => o.id).join(',');
const pdfjsOpts = { standardFontDataUrl: new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname, isEvalSupported: false, verbosity: 0 };
const open = (b: Uint8Array, password?: string) => pdfjs.getDocument({ data: b.slice(), password, ...pdfjsOpts }).promise;
const notesOf = async (b: Uint8Array, password?: string) => {
  const pdf = await open(b, password);
  const a = (await (await pdf.getPage(1)).getAnnotations()) as any[];
  return a.filter(x => x.subtype === 'Text').map(x => x.contentsObj?.str as string).sort();
};
async function makeDoc(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText('Contrato de teste', { x: 50, y: 760, size: 18, font });
  return doc.save();
}

/* ---------- G04: histórico depois do save ---------- */
await test('op adicionada durante a gravação sobrevive; as gravadas saem', () => {
  const a = note('a'), b = note('b'), c = note('c');
  // gravando [a, b]; durante a gravação o usuário pôs c
  const h: Hist = { ops: [a, b, c], past: [[], [a], [a, b]], future: [] };
  const n = afterSave(h, new Set([a, b]));
  assert.equal(ids(n.ops), 'c');
  // desfazer não pode trazer de volta a ou b (já estão no arquivo); a foto [] continua (desfaz o c)
  assert.ok(n.past.every(s => s.every(o => o.id === 'c')), 'passado sem ops gravadas');
  assert.equal(n.past.length, 1, 'fotos repetidas somem');
  assert.equal(ids(n.past[0]), '');
});

await test('sem nada pendente, o histórico zera', () => {
  const a = note('a');
  assert.deepEqual(afterSave({ ops: [a], past: [[]], future: [] }, new Set([a])), { ops: [], past: [], future: [] });
});

await test('fotos do passado/futuro perdem as ops gravadas e a lista atual não se repete', () => {
  const a = note('a'), b = note('b'), c = note('c'), d = note('d');
  const h: Hist = { ops: [a, c], past: [[a, b], [a, c]], future: [[a, c, d]] };
  const n = afterSave(h, new Set([a, b]));
  assert.equal(ids(n.ops), 'c');
  assert.deepEqual(n.past.map(ids), [''], '[a,b]→[] fica; [a,c]→[c] = atual, some');
  assert.deepEqual(n.future.map(ids), ['c,d']);
});

/* ---------- G04: trava ---------- */
await test('segundo save durante o primeiro é recusado; depois libera', () => {
  const g = createSaveGate();
  assert.equal(g.enter(), true);
  assert.equal(g.busy, true);
  assert.equal(g.enter(), false, 'reentrada recusada');
  g.leave();
  assert.equal(g.enter(), true, 'livre de novo');
});

/* ---------- G05/G07: rascunho ---------- */
await test('rascunho: só é apagado quando não sobra op; PDF com senha nunca vai para o banco', () => {
  assert.equal(draftAction([note('a')], false), 'put');
  assert.equal(draftAction([], false), 'delete');
  assert.equal(draftAction([note('a')], true), 'delete', 'I-01: com senha não grava em claro');
});

await test('limpeza (desmontar) grava na hora se as ops mudaram; Descartar e a oferta aberta impedem', () => {
  const o = [note('a')];
  assert.equal(needsFlush({ ready: true, discarded: false, ops: o, written: null }), true);
  assert.equal(needsFlush({ ready: true, discarded: false, ops: o, written: [note('a')] }), true, 'lista diferente (outra referência)');
  assert.equal(needsFlush({ ready: true, discarded: false, ops: o, written: o }), false, 'já gravada');
  assert.equal(needsFlush({ ready: true, discarded: true, ops: o, written: null }), false, 'Descartar apaga, não regrava');
  assert.equal(needsFlush({ ready: false, discarded: false, ops: o, written: null }), false, 'oferta de recuperar aberta');
});

/* ---------- A-15: recebido por "Abrir com" mantido já na 1ª alteração ---------- */
await test('A-15: recebido ganha keep na 1ª alteração e o 1º rascunho vai na hora; senha e outras origens não', () => {
  const p = (source: string, hasPassword: boolean, opsCount: number, writtenCount: number | null) => receivedEditPlan({ source, hasPassword, opsCount, writtenCount });
  assert.deepEqual(p('openWith', false, 1, null), { keep: true, draftNow: true }, '1ª alteração: mantém e grava já');
  assert.deepEqual(p('openWith', false, 1, 0), { keep: true, draftNow: true }, 'rascunho vazio conta como nada gravado');
  assert.deepEqual(p('openWith', false, 3, 2), { keep: true, draftNow: false }, 'depois da 1ª: debounce normal (keep repetido é barrado no inbox.ts)');
  assert.deepEqual(p('openWith', false, 0, null), { keep: false, draftNow: false }, 'sem alteração: nada');
  assert.deepEqual(p('openWith', true, 1, null), { keep: false, draftNow: false }, 'G07/I-01: com senha não há rascunho nem keep');
  for (const src of ['picker', 'scan', 'created']) assert.deepEqual(p(src, false, 1, null), { keep: false, draftNow: false }, src);
});

/* ---------- G03: mensagens ---------- */
await test('mensagens honestas sobre a senha (sem "sem a senha")', () => {
  const all = [true, false].flatMap(asCopy => [true, false].flatMap(hasPassword => [0, 1, 3].map(pending => saveMessage({ asCopy, hasPassword, pending }))));
  for (const m of all) assert.doesNotMatch(m, /sem a senha|sem senha|Proteger/i, m);
  assert.equal(saveMessage({ asCopy: false, hasPassword: true, pending: 0 }), 'Alterações salvas. O arquivo continua protegido com a mesma senha.');
  assert.match(saveMessage({ asCopy: true, hasPassword: true, pending: 0 }), /protegida com a mesma senha/);
  assert.match(saveMessage({ asCopy: false, hasPassword: false, pending: 1 }), /1 alteração feita durante a gravação continua por salvar/);
  assert.match(saveMessage({ asCopy: false, hasPassword: false, pending: 2 }), /2 alterações .* continuam por salvar/);
});

/* ---------- G05: voltar do Android ---------- */
await test('ordem do voltar: senha → oferta → diálogo de sair → outro diálogo → painel → modo → pergunta → sai', () => {
  const base = { needPassword: false, draftOffer: false, leaveAsk: false, otherDialog: false, panel: false, mode: 'read', ops: 0 };
  assert.equal(backStep({ ...base, needPassword: true, draftOffer: true, ops: 2 }), 'leave');
  assert.equal(backStep({ ...base, draftOffer: true, otherDialog: true }), 'keepDraftAndLeave');
  assert.equal(backStep({ ...base, leaveAsk: true, otherDialog: true, ops: 2 }), 'closeLeaveAsk');
  assert.equal(backStep({ ...base, otherDialog: true, panel: true }), 'closeDialog');
  assert.equal(backStep({ ...base, panel: true, mode: 'comment' }), 'closePanel');
  assert.equal(backStep({ ...base, mode: 'comment', ops: 2 }), 'toRead');
  assert.equal(backStep({ ...base, ops: 2 }), 'ask');
  assert.equal(backStep(base), 'leave');
});

/* ---------- G82: voltar do navegador/PWA passa pelo backStep ---------- */
/** Histórico falso: pilha de estados; back() tira o topo e devolve o estado novo pelo popstate. */
function fakeHistory(initial: unknown) {
  const stack: unknown[] = [initial];
  const pops: unknown[] = [];
  return {
    stack, pops,
    get state() { return stack[stack.length - 1]; },
    pushState(d: unknown) { stack.push(d); },
    back() { stack.pop(); pops.push(stack[stack.length - 1]); },
  };
}
await test('G82: voltar do navegador com alterações pergunta e continua na tela; sair tira a sentinela antes', () => {
  const h = fakeHistory({ idx: 1, key: 'v' });
  const g = createBackGuard(h);
  g.arm(); g.arm();
  assert.equal(h.stack.length, 2, 'uma sentinela só');
  assert.deepEqual(h.state, { idx: 1, key: 'v', pdfBackGuard: true }, 'a sentinela mantém o idx do roteador');
  // usuário aperta voltar no navegador: a sentinela sai, a tela decide com o backStep
  h.back();
  assert.equal(g.onPop(h.pops.at(-1)), 'back');
  const base = { needPassword: false, draftOffer: false, leaveAsk: false, otherDialog: false, panel: false, mode: 'read', ops: 2 };
  assert.equal(backStep(base), 'ask');           // mesma regra do Android: pergunta "Salvar as alterações?"
  g.arm();                                         // não saiu: arma de novo
  assert.equal(h.stack.length, 2);
  // botão "Descartar" → sair: requestLeave tira a sentinela e a saída real vem no popstate
  assert.equal(g.requestLeave(), false);
  assert.equal(h.stack.length, 1);
  assert.equal(g.onPop(h.pops.at(-1)), 'leave');
});
await test('G82: sem sentinela sai na hora; avançar de volta para a sentinela é ignorado; recarregar não empilha', () => {
  const h = fakeHistory({ idx: 0 });
  const g = createBackGuard(h);
  assert.equal(g.requestLeave(), true, 'sem sentinela (ex.: Android nativo) sai direto');
  const h2 = fakeHistory({ idx: 3, pdfBackGuard: true });
  const g2 = createBackGuard(h2);
  g2.arm();
  assert.equal(h2.stack.length, 1, 'recarregar em cima da sentinela não empilha outra');
  assert.equal(g2.onPop({ idx: 3, pdfBackGuard: true }), 'ignore');
  assert.equal(g2.armed, true);
});

await test('G13: aviso de arquivo grande a partir de 150 MB, uma vez só; tamanho desconhecido não avisa', () => {
  assert.equal(BIG_FILE_BYTES, 150 * 1024 * 1024);
  assert.equal(needsBigWarning(BIG_FILE_BYTES - 1, false), false);
  assert.equal(needsBigWarning(BIG_FILE_BYTES, false), true);
  assert.equal(needsBigWarning(BIG_FILE_BYTES * 2, true), false, 'depois de confirmar não pergunta de novo (ex.: senha)');
  for (const x of [undefined, NaN, Infinity, -1, '999999999999']) assert.equal(needsBigWarning(x, false), false);
  assert.match(bigWarningText(200 * 1024 * 1024), /200 MB.*abrir mesmo assim\?/);
});

await test('D61: recusa do G09 (code NOT_ALLOWED do Capacitor) é reconhecida; outros erros não', () => {
  const capErr = Object.assign(new Error('Este arquivo não pode ser gravado por cima.'), { code: 'NOT_ALLOWED' });
  assert.equal(isNotAllowed(capErr), true);
  assert.equal(isNotAllowed({ data: { code: 'NOT_ALLOWED' } }), true);
  for (const x of [new Error('NOT_ALLOWED'), { code: 'NOT_FOUND' }, null, undefined, 'NOT_ALLOWED']) assert.equal(isNotAllowed(x), false);
  assert.match(NOT_ALLOWED_TEXT, /alterações continuam/);
});

await test('Flora: digitação com a mesma chave vira UM passo de desfazer; outra mudança no meio fecha a junção', () => {
  const a = note('a'), b = note('b');
  // simula o change() do useDocument: guarda a última junção como o useDocument faz
  let h: Hist = { ops: [a], past: [[]], future: [] };
  let last: { key: string; ops: EditOp[] } | null = null;
  const step = (next: EditOp[], key?: string) => { h = coalesceStep(h, next, key, last); last = key ? { key, ops: h.ops } : null; };
  const t1 = { ...a, text: 'O' } as EditOp, t2 = { ...a, text: 'Ol' } as EditOp, t3 = { ...a, text: 'Olá' } as EditOp;
  step([t1], 'campo:a:1'); step([t2], 'campo:a:1'); step([t3], 'campo:a:1');
  assert.equal(h.past.length, 2, 'três pausas de digitação = um passo só');
  assert.deepEqual(h.past[1], [a], 'desfazer volta ao texto de antes do campo');
  step([t3, b]);                                  // outra mudança (nota nova)
  step([{ ...t3, text: 'Olá!' } as EditOp, b], 'campo:a:1');
  assert.equal(h.past.length, 4, 'depois de outra mudança, a mesma chave abre passo novo');
  step([{ ...t3, text: 'Olá!!' } as EditOp, b], 'campo:a:2');
  assert.equal(h.past.length, 5, 'chave nova (outro foco) = passo novo');
  // desfazer no meio: a lista atual já não é a que a junção produziu
  const prevLast = last;
  h = { ops: h.past[h.past.length - 1], past: h.past.slice(0, -1), future: [h.ops] };
  h = coalesceStep(h, [{ ...t3, text: 'X' } as EditOp, b], 'campo:a:2', prevLast);
  assert.equal(h.past.length, 5, 'depois de desfazer, a digitação cria passo novo (não reescreve o passado)');
  assert.deepEqual(h.future, [], 'e limpa o refazer, como qualquer mudança');
});

await test('G83: toast do visualizador acima do indicador de página e da TtsBar (sem sobreposição)', async () => {
  const { viewerToastBottom, TTS_BAR_BOTTOM, PAGE_PILL_BOTTOM, PAGE_PILL_H } = await import('../src/viewer/layout.ts');
  assert.equal(TTS_BAR_BOTTOM >= PAGE_PILL_BOTTOM.read + PAGE_PILL_H, true, 'TtsBar acima do indicador');
  const lido = viewerToastBottom({ mode: 'read', ttsOpen: false, ttsHeight: 0 });
  assert.ok(lido >= PAGE_PILL_BOTTOM.read + PAGE_PILL_H);
  for (const h of [56, 104, 180]) {
    const b = viewerToastBottom({ mode: 'read', ttsOpen: true, ttsHeight: h });
    assert.ok(b >= TTS_BAR_BOTTOM + h, `TtsBar de ${h} px não cobre o toast`);
  }
  assert.ok(viewerToastBottom({ mode: 'read', ttsOpen: true, ttsHeight: NaN }) >= TTS_BAR_BOTTOM + 56, 'altura inválida conta como a mínima');
  assert.ok(viewerToastBottom({ mode: 'fillsign', ttsOpen: false, ttsHeight: 0 }) >= PAGE_PILL_BOTTOM.other + PAGE_PILL_H, 'modos com barra mais alta');
  assert.equal(viewerToastBottom({ mode: 'comment', ttsOpen: true, ttsHeight: 99 }), viewerToastBottom({ mode: 'comment', ttsOpen: false, ttsHeight: 0 }), 'TtsBar só existe no Ler');
});

await test('N2: indicador de página logo acima da barra MEDIDA do modo (Borracha, tela larga); sem medida, os fixos', async () => {
  const { pagePillBottom, viewerToastBottom, PAGE_PILL_BOTTOM, PILL_GAP, PAGE_PILL_H } = await import('../src/viewer/layout.ts');
  assert.equal(pagePillBottom('comment', 113.4), 114 + PILL_GAP, 'barra do Comentar com a Borracha (sem a linha de cores)');
  assert.equal(pagePillBottom('comment', 150), 150 + PILL_GAP, 'tela ≥ 640 px (espessura na mesma linha)');
  for (const x of [undefined, 0, NaN, -5, Infinity]) assert.equal(pagePillBottom('comment', x as number), PAGE_PILL_BOTTOM.comment);
  assert.equal(pagePillBottom('read', 64), PAGE_PILL_BOTTOM.read, 'no Ler a medida dá o mesmo que antes (64 + 16)');
  assert.equal(viewerToastBottom({ mode: 'comment', ttsOpen: false, ttsHeight: 0, barH: 113 }), 113 + PILL_GAP + PAGE_PILL_H + 8, 'o toast acompanha a pílula');
});

await test('D90: voltar fecha primeiro a camada dispensável de cima; críticas fazem o Cancelar seguro; nada prende', () => {
  const base = { needPassword: false, draftOffer: false, leaveAsk: false, otherDialog: false, panel: false, mode: 'read', ops: 0 };
  assert.equal(backStep({ ...base, topDismissable: true, panel: true, mode: 'comment', ops: 3 }), 'closeTop', 'folha/menu de cima antes do painel, do modo e da pergunta');
  assert.equal(backStep({ ...base, topDismissable: true, leaveAsk: true }), 'closeTop', 'folha aberta por cima de tudo fecha primeiro');
  assert.equal(backStep({ ...base, needPassword: true, topDismissable: true }), 'leave', 'senha: voltar = Cancelar (sai), nunca prende');
  assert.equal(backStep({ ...base, draftOffer: true, topDismissable: true }), 'keepDraftAndLeave');
  assert.equal(backStep({ ...base, notAllowed: true, ops: 2 }), 'closeNotAllowed', 'NOT_ALLOWED: fecha e as alterações ficam');
  assert.equal(backStep({ ...base, leaveAsk: true, notAllowed: true, ops: 2 }), 'closeLeaveAsk');
  assert.equal(backStep({ ...base, otherDialog: true, ops: 2 }), 'closeDialog', 'outro diálogo crítico: o Cancelar dele');
  // sem topDismissable o comportamento antigo continua igual
  assert.equal(backStep({ ...base, panel: true }), 'closePanel');
  // nenhum estado deixa o voltar sem efeito
  const flags = ['needPassword', 'draftOffer', 'leaveAsk', 'otherDialog', 'panel', 'topDismissable', 'notAllowed'] as const;
  for (let m = 0; m < 1 << flags.length; m++) {
    const st: any = { ...base, mode: m & 1 ? 'comment' : 'read', ops: m & 2 ? 1 : 0 };
    flags.forEach((f, i) => { st[f] = !!(m & (1 << i)); });
    assert.ok(['leave', 'keepDraftAndLeave', 'closeTop', 'closeLeaveAsk', 'closeNotAllowed', 'closeDialog', 'closePanel', 'toRead', 'ask'].includes(backStep(st)));
  }
});

await test('D5: Esc fecha a camada dispensável de cima, depois o painel; diálogo aberto (crítico ou não) cuida do próprio Esc', () => {
  assert.equal(escStep({ dialogOpen: false, topDismissable: true, panel: true }), 'closeTop');
  assert.equal(escStep({ dialogOpen: false, topDismissable: false, panel: true }), 'closePanel', 'sumário/busca/miniaturas fecham com Esc');
  assert.equal(escStep({ dialogOpen: true, topDismissable: true, panel: true }), 'none', 'senha, Salvar as alterações? e NOT_ALLOWED não fecham pelo Esc do leitor');
  assert.equal(escStep({ dialogOpen: false, topDismissable: false, panel: false }), 'none', 'Esc nunca sai do documento nem pergunta');
});

/* ---------- ponta a ponta: o mesmo roteiro do save() com o núcleo real ---------- */
/** Reproduz o save() do useDocument: grava o retrato das ops; o que chega durante a gravação fica pendente. */
async function saveFlow(bytes: Uint8Array, hist: { cur: Hist }, password: string | undefined, during: () => void) {
  const snap = hist.cur.ops;
  const pending = applyEditsImpl(bytes, snap, { password });
  during();                                   // usuário mexe enquanto o worker trabalha
  const out = await pending;
  hist.cur = afterSave(hist.cur, new Set(snap));
  return out;
}

await test('ponta a ponta: duas gravações seguidas não perdem nem duplicam a nota feita durante a 1ª', async () => {
  const src = await makeDoc();
  const h = { cur: { ops: [note('a', 'Primeira')], past: [[]], future: [] } as Hist };
  const s1 = await saveFlow(src, h, undefined, () => { h.cur = { ops: [...h.cur.ops, note('b', 'Durante')], past: [...h.cur.past, h.cur.ops], future: [] }; });
  assert.deepEqual(await notesOf(s1), ['Primeira'], 'só a retratada foi gravada');
  assert.equal(ids(h.cur.ops), 'b', 'a feita durante continua pendente');
  assert.equal(draftAction(h.cur.ops, false), 'put', 'e segue no rascunho');
  const s2 = await saveFlow(s1, h, undefined, () => undefined);
  assert.deepEqual(await notesOf(s2), ['Durante', 'Primeira'], 'sem perda e sem duplicata');
  assert.equal(h.cur.ops.length, 0);
  assert.equal(draftAction(h.cur.ops, false), 'delete');
});

await test('ponta a ponta: PDF com senha continua com a mesma senha (a mensagem do G03 é verdadeira)', async () => {
  const locked = await protectImpl(await makeDoc(), { userPassword: 'abcd1' });
  const h = { cur: { ops: [note('s', 'Sigilo')], past: [[]], future: [] } as Hist };
  const out = await saveFlow(locked, h, 'abcd1', () => undefined);
  await assert.rejects(open(out), (e: any) => e?.name === 'PasswordException', 'sem senha não abre');
  assert.deepEqual(await notesOf(out, 'abcd1'), ['Sigilo'], 'abre com a mesma senha');
  assert.doesNotMatch(Buffer.from(out).toString('latin1'), /Sigilo/, 'nada em claro');
  assert.equal(saveMessage({ asCopy: false, hasPassword: true, pending: 0 }), 'Alterações salvas. O arquivo continua protegido com a mesma senha.');
});


/* ---------- Teo (D39: casos acrescentados depois da entrega da Lia) ---------- */
await test('Teo: desfazer DURANTE a gravação uma op que já foi para o arquivo não a ressuscita', () => {
  const a = note('a'), b = note('b');
  // gravando [a, b]; durante a gravação o usuário desfez o b (ops = [a], b foi para o futuro)
  const n = afterSave({ ops: [a], past: [[]], future: [[a, b]] }, new Set([a, b]));
  assert.deepEqual(n, { ops: [], past: [], future: [] }, 'nada pendente: refazer não pode regravar a nem b');
});

await test('Teo: editar uma anotação durante a gravação (op nova, id novo) fica pendente; a original sai', () => {
  const a = note('a', 'Antes');
  const edit = { id: 'e1', kind: 'editAnnot', pageIndex: 0, annotId: 'x', text: 'Depois' } as unknown as EditOp;
  const n = afterSave({ ops: [a, edit], past: [[], [a]], future: [] }, new Set([a]));
  assert.equal(ids(n.ops), 'e1');
  assert.ok(n.past.every(f => f.every(o => o.id !== 'a')), 'o passado não traz a gravada de volta');
});

await test('Teo: afterSave não altera o histórico recebido (estado do React é imutável)', () => {
  const a = note('a'), b = note('b');
  const h: Hist = { ops: [a, b], past: [[], [a]], future: [[a, b, note('c')]] };
  const foto = JSON.stringify(h);
  afterSave(h, new Set([a]));
  assert.equal(JSON.stringify(h), foto);
});

await test('Teo: ids gravados que não estão mais no histórico não mexem em nada', () => {
  const c = note('c');
  const h: Hist = { ops: [c], past: [[]], future: [] };
  const n = afterSave(h, new Set([note('zzz')]));
  assert.equal(ids(n.ops), 'c');
  assert.deepEqual(n.past.map(ids), ['']);
});

await test('Teo: trava liberada mesmo quando a gravação falha (mesmo try/finally do useDocument.save)', async () => {
  const g = createSaveGate();
  const h = { cur: { ops: [note('a')], past: [[]], future: [] } as Hist };
  const antes = h.cur;
  let ok = true;
  if (!g.enter()) throw new Error('trava ocupada no início');
  try { await saveFlow(new TextEncoder().encode('%PDF-1.7\n'), h, undefined, () => undefined); }
  catch { ok = false; }
  finally { g.leave(); }
  assert.equal(ok, false, 'arquivo inválido falha');
  assert.equal(h.cur, antes, 'falhou = o histórico fica intacto (nada some sem ter sido gravado)');
  assert.equal(g.busy, false);
  assert.equal(g.enter(), true, 'o próximo save pode rodar');
  g.leave(); g.leave();
  assert.equal(g.busy, false, 'leave a mais não quebra a trava');
});

await test('Teo: limpeza com lista vazia depois de salvar tudo apaga o rascunho (needsFlush + draftAction)', () => {
  const gravada = [note('a')];
  const vazia: EditOp[] = [];
  assert.equal(needsFlush({ ready: true, discarded: false, ops: vazia, written: gravada }), true);
  assert.equal(draftAction(vazia, false), 'delete');
  assert.equal(draftAction(vazia, true), 'delete');
});

await test('Teo: mensagens com muitas alterações pendentes e cópia sem senha', () => {
  assert.equal(saveMessage({ asCopy: true, hasPassword: false, pending: 0 }), 'Cópia salva.');
  assert.equal(saveMessage({ asCopy: false, hasPassword: false, pending: 0 }), 'Alterações salvas no arquivo.');
  assert.match(saveMessage({ asCopy: false, hasPassword: true, pending: 120 }), /^Alterações salvas\. O arquivo continua protegido com a mesma senha\. 120 alterações feitas durante a gravação continuam por salvar\.$/);
});

await test('Teo: voltar com um modo desconhecido volta ao Ler; senha pedida ganha de tudo', () => {
  const tudo = { needPassword: true, draftOffer: true, leaveAsk: true, otherDialog: true, panel: true, mode: 'sign', ops: 9 };
  assert.equal(backStep(tudo), 'leave');
  assert.equal(backStep({ ...tudo, needPassword: false, draftOffer: false, leaveAsk: false, otherDialog: false, panel: false, mode: '' }), 'toRead');
  assert.equal(backStep({ ...tudo, needPassword: false, draftOffer: false, leaveAsk: false, otherDialog: false, panel: false, mode: 'read', ops: 0 }), 'leave');
});

await test('Teo (D36): PDF aberto com a senha de DONO, salvo por cima: abre com a de usuário E a de dono originais (G03 verdadeira)', async () => {
  const locked = await protectImpl(await makeDoc(), { userPassword: 'usuario1', ownerPassword: 'dono-123' });
  const h = { cur: { ops: [note('d', 'Do dono')], past: [[]], future: [] } as Hist };
  const out = await saveFlow(locked, h, 'dono-123', () => undefined);
  assert.deepEqual(await notesOf(out, 'usuario1'), ['Do dono'], 'senha de usuário original');
  assert.deepEqual(await notesOf(out, 'dono-123'), ['Do dono'], 'senha de dono original');
  await assert.rejects(open(out), (e: any) => e?.name === 'PasswordException', 'continua pedindo senha');
});

await test('Teo (D14): PDF só com senha de dono, salvo sem senha (como o visualizador faz): continua abrindo sem senha e legível', async () => {
  const d = await PDFDocument.load(await makeDoc());
  d.encrypt({ userPassword: '', ownerPassword: 'dono-1234' } as Parameters<typeof d.encrypt>[0]);
  const own = await d.save({ useObjectStreams: false });
  const h = { cur: { ops: [note('o', 'Nota só-dono')], past: [[]], future: [] } as Hist };
  const out = await saveFlow(own, h, undefined, () => undefined);
  assert.deepEqual(await notesOf(out), ['Nota só-dono']);
  assert.match(Buffer.from(out).toString('latin1'), /\/Encrypt/, 'continua cifrado (só-dono)');
});


/* ---------- I3 (revisão do Otto): identidade do objeto, não o id ---------- */
/** Mesmo roteiro do setHist do useDocument: mudança que tira da lista uma op em gravação é recusada. */
function guarded(hist: { cur: Hist }, saving: ReadonlySet<EditOp> | null, fn: (h: Hist) => Hist): boolean {
  const next = fn(hist.cur);
  if (touchesSaving(next.ops, saving)) return false;
  hist.cur = next; return true;
}
const moveTo = (o: EditOp, at: [number, number], text?: string) => ({ ...o, at, ...(text ? { text } : {}) }) as EditOp;
const undoH = (h: Hist): Hist => (h.past.length ? { ops: h.past[h.past.length - 1], past: h.past.slice(0, -1), future: [...h.future, h.ops] } : h);
const redoH = (h: Hist): Hist => (h.future.length ? { ops: h.future[h.future.length - 1], past: [...h.past, h.ops], future: h.future.slice(0, -1) } : h);
const changeH = (fn: (o: EditOp[]) => EditOp[]) => (h: Hist): Hist => ({ ops: fn(h.ops), past: [...h.past, h.ops], future: [] });

await test('I3: nota movida/editada durante a gravação (mesmo id, objeto novo) NÃO some do histórico', () => {
  const a = note('a', 'Antes');
  const a2 = moveTo(a, [300, 400], 'Depois');                // update() cria objeto novo com o mesmo id
  const n = afterSave({ ops: [a2], past: [[], [a]], future: [] }, new Set([a]));
  assert.equal(n.ops.length, 1, 'continua pendente');
  assert.equal(n.ops[0], a2, 'a versão nova, intacta');
  assert.equal(lostDuringSave([a2], new Set([a])), 1, 'e o usuário é avisado');
  assert.ok(n.past.every(f => f.every(o => o !== a)), 'desfazer não traz de volta a versão gravada');
});

await test('I3: desfazer/refazer durante a gravação de uma op gravada é avisado (lostDuringSave), nunca em silêncio', () => {
  const a = note('a'), b = note('b');
  // gravando [a, b]; durante a gravação: desfazer (b sai)
  assert.equal(lostDuringSave([a], new Set([a, b])), 1);
  // refazer durante a gravação (ops antes da gravação = [a]; future = [[a, b]]): a lista nova mantém a → nada perdido
  assert.equal(lostDuringSave([a, b], new Set([a])), 0);
  // a gravada continua igual (mesmo objeto) → nada perdido, sai da lista
  assert.deepEqual(afterSave({ ops: [a, b], past: [[a]], future: [] }, new Set([a])).ops, [b]);
});

await test('I3: trava durante a gravação: mover, apagar, desfazer e refazer o que está sendo gravado são recusados', () => {
  const a0 = note('a', 'v0'), a = moveTo(a0, [10, 10]);
  // antes de salvar: pôs a0, moveu (a), desfez e refez → ops [a]; salvando [a]
  const h = { cur: { ops: [a], past: [[], [a0]], future: [] } as Hist };
  const saving = new Set(h.cur.ops);
  assert.equal(guarded(h, saving, changeH(cur => cur.map(o => (o.id === 'a' ? moveTo(o, [99, 99]) : o)))), false, 'mover');
  assert.equal(guarded(h, saving, changeH(cur => cur.filter(o => o.id !== 'a'))), false, 'apagar');
  assert.equal(guarded(h, saving, undoH), false, 'desfazer (voltaria para a0)');
  assert.equal(h.cur.ops[0], a, 'nada mudou');
  // o que foi feito DEPOIS de tocar em Salvar continua livre (pôr, mover, desfazer e refazer)
  const c = note('c');
  assert.equal(guarded(h, saving, changeH(cur => [...cur, c])), true, 'pôr c');
  assert.equal(guarded(h, saving, changeH(cur => cur.map(o => (o.id === 'c' ? moveTo(o, [5, 5]) : o)))), true, 'mover c');
  assert.equal(guarded(h, saving, undoH), true, 'desfazer o movimento do c');
  assert.equal(guarded(h, saving, redoH), true, 'refazer o movimento do c');
  assert.equal(guarded(h, null, undoH), true, 'sem gravação, tudo livre');
});

await test('I3 ponta a ponta: mover a nota gravada durante a gravação é recusado; nota nova movida fica pendente; sem perda nem duplicata', async () => {
  const src = await makeDoc();
  const a = note('a', 'Gravada');
  const h = { cur: { ops: [a], past: [[]], future: [] } as Hist };
  const snap = h.cur.ops, saving = new Set(snap);
  let recusou = false, perdidas = -1;
  const s1 = await saveFlow(src, h, undefined, () => {
    recusou = !guarded(h, saving, changeH(cur => cur.map(o => (o.id === 'a' ? moveTo(o, [400, 600], 'Mudada') : o))));
    guarded(h, saving, changeH(cur => [...cur, note('b', 'Nova')]));
    guarded(h, saving, changeH(cur => cur.map(o => (o.id === 'b' ? moveTo(o, [200, 200], 'Nova movida') : o))));
    guarded(h, saving, undoH); guarded(h, saving, redoH);     // desfaz e refaz o movimento do b
    perdidas = lostDuringSave(h.cur.ops, saving);              // conferido no fim da gravação, como no save()
  });
  assert.equal(recusou, true, 'a nota em gravação não muda em silêncio');
  assert.deepEqual(await notesOf(s1), ['Gravada']);
  assert.equal(perdidas, 0, 'nada do que foi gravado mudou');
  assert.deepEqual(h.cur.ops.map(o => (o as any).text), ['Nova movida'], 'a versão nova do b continua pendente');
  const s2 = await saveFlow(s1, h, undefined, () => undefined);
  assert.deepEqual(await notesOf(s2), ['Gravada', 'Nova movida'], 'sem perda e sem duplicata');
});

/* ---------- Teo (Onda 2b, D70): coalesce (passo único por campo), backGuard e NOT_ALLOWED ---------- */
/** Reproduz o change() do useDocument (D69) com a mesma regra do coalesceRef. */
function histSim(h0: Hist) {
  let h = h0, last: { key: string; ops: EditOp[] } | null = null;
  return {
    get h() { return h; },
    change(fn: (o: EditOp[]) => EditOp[], key?: string) {
      const next = fn(h.ops);
      if (next === h.ops) { if (!key) last = null; return; }
      h = coalesceStep(h, next, key, last);
      last = key ? { key, ops: h.ops } : null;
    },
    update(id: string, patch: Partial<EditOp>, key?: string) { this.change(cur => patchOp(cur, id, patch), key); },   // mesma função do useDocument
    undo() { last = null; if (h.past.length) h = { ops: h.past[h.past.length - 1], past: h.past.slice(0, -1), future: [...h.future, h.ops] }; },
    redo() { last = null; if (h.future.length) h = { ops: h.future[h.future.length - 1], past: [...h.past, h.ops], future: h.future.slice(0, -1) }; },
    saved(set: Set<EditOp>) { h = afterSave(h, set); },
  };
}
const field = (id: string, value: string): EditOp => ({ id, kind: 'formValue', field: 'Nome', value }) as unknown as EditOp;

await test('Teo coalesce: 1ª mudança do documento (histórico vazio) com chave cria o passo; as seguintes juntam; 1 desfazer volta ao vazio', () => {
  const s = histSim({ ops: [], past: [], future: [] });
  s.change(() => [field('f', 'A')], 'campo:f:1');
  s.update('f', { value: 'An' } as any, 'campo:f:1'); s.update('f', { value: 'Ana' } as any, 'campo:f:1');
  assert.equal(s.h.past.length, 1); assert.equal((s.h.ops[0] as any).value, 'Ana');
  s.undo(); assert.deepEqual(s.h.ops, []);
  s.redo(); assert.equal((s.h.ops[0] as any).value, 'Ana', 'refazer devolve o texto inteiro');
});

await test('Teo coalesce: desfazer + digitar na mesma chave abre passo novo; refazer some (não volta texto antigo)', () => {
  const s = histSim({ ops: [field('f', '')], past: [[]], future: [] });
  for (const v of ['J', 'Jo', 'Joã', 'João']) s.update('f', { value: v } as any, 'campo:f:1');
  assert.equal(s.h.past.length, 2);
  s.undo(); assert.equal((s.h.ops[0] as any).value, '');
  s.update('f', { value: 'M' } as any, 'campo:f:1');
  assert.equal(s.h.past.length, 2, 'passo novo depois do desfazer');
  assert.deepEqual(s.h.future, [], 'o "João" desfeito não volta com refazer');
  s.undo(); assert.equal((s.h.ops[0] as any).value, '', 'o desfazer não pulou para antes do campo');
});

await test('Teo coalesce: depois de SALVAR, a mesma chave abre passo novo (o desfazer não mexe no que já está no arquivo)', () => {
  const s = histSim({ ops: [field('f', '')], past: [[]], future: [] });
  s.update('f', { value: 'Ana' } as any, 'campo:f:1');
  const n0 = note('n0'); s.change(cur => [...cur, n0]);
  s.update('f', { value: 'Ana B' } as any, 'campo:f:1');
  const gravadas = new Set(s.h.ops);
  s.saved(gravadas);
  assert.deepEqual(s.h, { ops: [], past: [], future: [] }, 'tudo gravado: histórico zera');
  // continua digitando no MESMO foco: a op do campo já saiu da lista (está no arquivo), então entra uma op nova
  s.change(cur => [...cur, field('f2', 'Ana Bê')], 'campo:f:1');
  s.update('f2', { value: 'Ana Bel' } as any, 'campo:f:1');
  assert.equal(s.h.past.length, 1, 'um passo novo, não junta com o que foi gravado');
  assert.deepEqual(s.h.past[0], [], 'desfazer volta ao estado do arquivo salvo, sem ressuscitar "Ana B"');
});

await test('Teo coalesce: a junção nunca passa do teto de 200 passos e não cresce o passado durante a digitação longa', () => {
  const s = histSim({ ops: [field('f', '')], past: [[]], future: [] });
  for (let i = 0; i < 250; i++) s.change(cur => [...cur, note('n' + i)]);
  assert.equal(s.h.past.length, 200, 'teto do histórico');
  for (let i = 0; i < 1000; i++) s.update('f', { value: 'x'.repeat(i) } as any, 'campo:f:9');
  assert.equal(s.h.past.length, 200, '1000 teclas = no máximo 1 passo novo (o teto já estava cheio)');
});

await test('L-1 (Teo): update() de uma op que NÃO está na lista não cria passo de desfazer (toque sem efeito)', () => {
  const s = histSim({ ops: [note('a')], past: [[]], future: [] });
  const antes = s.h;
  s.update('nao-existe', { text: 'x' } as any);
  assert.equal(s.h, antes, 'histórico intacto');
  s.update('nao-existe', { text: 'x' } as any, 'campo:x:1');
  assert.equal(s.h.past.length, 1, 'nem com chave de junção');
});

await test('Flora: push(op, { coalesce }) + updates com a mesma chave = criar e digitar num campo vazio vira UM passo', () => {
  const s = histSim({ ops: [note('a')], past: [[]], future: [] });
  const { ops, opts } = splitPushArgs([field('f', 'A'), { coalesce: 'campo:f:1' }]);
  assert.equal(ops.length, 1); assert.deepEqual(opts, { coalesce: 'campo:f:1' });
  assert.equal(splitPushArgs([note('b'), note('c')]).opts, undefined, 'push comum continua igual');
  s.change(cur => [...cur, ...ops], opts!.coalesce);
  s.update('f', { value: 'An' } as any, 'campo:f:1'); s.update('f', { value: 'Ana' } as any, 'campo:f:1');
  assert.equal(s.h.past.length, 2, 'um passo só para criar + digitar');
  s.undo();
  assert.deepEqual(s.h.ops.map(o => o.id), ['a'], 'um desfazer tira o campo inteiro');
});

await test('Teo G82: Descartar (requestLeave) duas vezes não volta duas entradas; avançar depois de sair não rearma', () => {
  const h = fakeHistory({ idx: 2 });
  const g = createBackGuard(h);
  g.arm();
  assert.equal(g.requestLeave(), false);
  assert.equal(g.requestLeave(), true, 'já saindo: a 2ª chamada não chama history.back de novo');
  assert.equal(h.stack.length, 1, 'só a sentinela saiu');
  g.arm(); assert.equal(h.stack.length, 1, 'saindo: arm não empilha outra sentinela');
  assert.equal(g.onPop(h.pops.at(-1)), 'leave');
});

await test('Teo G82: state do roteador nulo ou primitivo vira {} na sentinela (sem quebrar o pushState)', () => {
  for (const ini of [null, undefined, 'x', 7]) {
    const h = fakeHistory(ini);
    createBackGuard(h).arm();
    assert.deepEqual(h.state, { pdfBackGuard: true });
  }
  const h = fakeHistory({ pdfBackGuard: 'true' });   // string não conta como sentinela
  createBackGuard(h).arm();
  assert.equal(h.stack.length, 2);
});

await test('Teo D61: isNotAllowed aceita o code em data (Capacitor 6) e um code personalizado; objetos estranhos não quebram', () => {
  assert.equal(isNotAllowed({ code: 'OUTRO' }, 'OUTRO'), true);
  assert.equal(isNotAllowed({ data: null }), false);
  assert.equal(isNotAllowed({ data: 'NOT_ALLOWED' }), false);
  assert.equal(isNotAllowed(Object.create(null)), false);
  const proxy = new Proxy({}, { get: () => undefined });
  assert.equal(isNotAllowed(proxy), false);
  assert.equal(isNotAllowed({ code: 'not_allowed' }), false, 'code é exato (o nativo manda em maiúsculas)');
});

console.log(`salvar: ${passed} testes ok`);

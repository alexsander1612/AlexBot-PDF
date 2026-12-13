// node tests/tts.test.ts : leitura em voz (D18) — frases a partir do texto do pdf.js, escolha da voz e fila do player
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildPageText } from '../src/core/pdf/search.ts';
import { segmentPage, splitLines, findBoilerplate, isPageNumberLine, lineKey, sentenceAt, MAX_SENTENCE, type Sentence } from '../src/core/tts/segment.ts';
import { rankVoices, pickVoice, nextRate, voiceLabel, type VoiceInfo } from '../src/core/tts/voices.ts';
import { createPlayer, AHEAD, STALE_CODES, type EngineEvent, type EngineItem, type SpeakOpts, type TtsEngine, type SentenceSource } from '../src/core/tts/player.ts';
import { createPdfSource, sampleWindow } from '../src/core/tts/source.ts';

let n = 0;
const ok = (name: string) => { n++; console.log(`  ok ${name}`); };

/** Página do pdf.js: cada linha é um item com fim de linha. */
const page = (...lines: string[]) => buildPageText(lines.map((str, i) => ({ str, transform: [10, 0, 0, 10, 50, 800 - i * 14], width: str.length * 5, height: 10, hasEOL: true })));
const texts = (pt: ReturnType<typeof page>, b?: Set<string>) => segmentPage(pt, 0, b).map(s => s.text);

/* ---------- segmentação ---------- */
{
  const pt = page('O contrato foi assi-', 'nado ontem pelas partes. A', 'vigência começa hoje.');
  assert.deepEqual(texts(pt), ['O contrato foi assinado ontem pelas partes.', 'A vigência começa hoje.']);
  ok('une hifenização de fim de linha e quebra de linha no meio da frase');
}
{
  const pt = page('O Sr. Silva e a Dra. Souza leram o art. 5º da lei nº 8.078 na pág. 3. Valor de R$ 3,5 mil e 1.000 itens.', 'Conforme J. Pereira, tudo certo.');
  assert.deepEqual(texts(pt), [
    'O Sr. Silva e a Dra. Souza leram o art. 5º da lei nº 8.078 na pág. 3.',
    'Valor de R$ 3,5 mil e 1.000 itens.',
    'Conforme J. Pereira, tudo certo.',
  ]);
  ok('não corta em abreviação, número decimal, milhar nem inicial');
}
{
  const pt = page('Você aceita? Sim! Então… Assinamos.', '“Cláusula primeira.” Segue o texto.');
  assert.deepEqual(texts(pt), ['Você aceita?', 'Sim!', 'Então…', 'Assinamos.', '“Cláusula primeira.”', 'Segue o texto.']);
  ok('? ! … e aspas de fechamento encerram a frase');
}
{
  const pt = page('CAPÍTULO 1', 'Das disposições gerais', 'Este é um parágrafo comprido o bastante para ser corpo de texto, com várias palavras', 'e continua aqui na linha seguinte até o ponto final.');
  assert.deepEqual(texts(pt), ['CAPÍTULO 1', 'Das disposições gerais', 'Este é um parágrafo comprido o bastante para ser corpo de texto, com várias palavras e continua aqui na linha seguinte até o ponto final.']);
  ok('título curto sem pontuação vira frase própria');
}
{
  const pt = page('1. Introdução ............ 5', '2. Objeto ............ 7');
  assert.deepEqual(texts(pt), ['1. Introdução 5', '2. Objeto 7']);
  ok('pontilhado de sumário vira pausa e "1." de item não corta');
}
{
  const pt = page('A ﬁrma ﬂui bem.', '• Primeiro item da lista que é bem longo para não parecer título nenhum aqui.');
  assert.deepEqual(texts(pt), ['A firma flui bem.', 'Primeiro item da lista que é bem longo para não parecer título nenhum aqui.']);
  ok('desfaz ligaduras e tira o marcador de lista');
}
{
  const long = Array.from({ length: 40 }, (_, i) => `palavra${i}`).join(' ') + ', ' + Array.from({ length: 40 }, (_, i) => `termo${i}`).join(' ') + '.';
  const out = texts(page(long));
  assert.ok(out.length >= 2, `cortou em ${out.length}`);
  assert.ok(out.every(t => t.length <= MAX_SENTENCE), 'nenhum pedaço passa do máximo');
  assert.equal(out.join(' ').replace(/\s+/g, ' '), long);
  ok('frase longa é cortada sem perder texto');
}
{
  const pt = page('Começo da frase. Segunda frase aqui.');
  const ss = segmentPage(pt, 4);
  assert.equal(ss.length, 2);
  assert.equal(pt.str.slice(ss[0].start, ss[0].end), 'Começo da frase.');
  assert.equal(pt.str.slice(ss[1].start, ss[1].end), 'Segunda frase aqui.');
  assert.equal(ss[1].pageIndex, 4);
  assert.equal(sentenceAt(ss, pt.str.indexOf('Segunda') + 3), 1);
  assert.equal(sentenceAt(ss, 0), 0);
  assert.equal(sentenceAt(ss, 9999), -1);
  ok('faixas [start, end) apontam para o texto original (realce) e sentenceAt acha a frase');
}
{
  assert.ok(isPageNumberLine('12') && isPageNumberLine('- 12 -') && isPageNumberLine('Página 3 de 10') && isPageNumberLine('3/10') && isPageNumberLine('iv'));
  assert.ok(!isPageNumberLine('12 de outubro de 2026 foi assinado') && !isPageNumberLine('Art. 12'));
  assert.equal(lineKey('Relatório Anual  2026 — pág. 7'), lineKey('Relatorio anual 2025 — pág. 8'));
  const body = ['Abertura do relatório anual.', 'Resultados do primeiro semestre.', 'Texto da terceira parte com conteúdo próprio.', 'Planos para o ano seguinte.', 'Encerramento e assinaturas.'];
  const mk = (i: number) => page('ACME Ltda. — Relatório 2026', body[i], `Página ${i + 1} de 5`);
  const pages = [0, 1, 2, 3, 4].map(mk);
  const boiler = findBoilerplate(pages.map(splitLines));
  assert.ok(boiler.has(lineKey('ACME Ltda. — Relatório 2026')));
  assert.deepEqual(texts(pages[2], boiler), ['Texto da terceira parte com conteúdo próprio.']);
  assert.equal(findBoilerplate(pages.slice(0, 2).map(splitLines)).size, 0);   // amostra pequena não acha nada
  ok('cabeçalho repetido e número de página na borda não são lidos');
}
{
  assert.deepEqual(segmentPage(page(), 0), []);
  assert.deepEqual(texts(page('......', '— — —')), []);
  assert.deepEqual(sampleWindow(3, 0), [0, 1, 2]);
  assert.deepEqual(sampleWindow(100, 50), [48, 49, 50, 51, 52, 53, 54, 55]);
  assert.deepEqual(sampleWindow(100, 99), [92, 93, 94, 95, 96, 97, 98, 99]);
  ok('página vazia ou só de sinais não gera frase; janela de amostra');
}

/* ---------- vozes ---------- */
{
  const vs: VoiceInfo[] = [
    { id: 'pt-pt-x-a-local', locale: 'pt-PT', quality: 500, latency: 300 },
    { id: 'pt-br-x-b-local', locale: 'pt-BR', quality: 300, latency: 300 },
    { id: 'pt-br-x-c-local', locale: 'pt-BR', quality: 400, latency: 300 },
    { id: 'pt-br-x-d-local', locale: 'pt-BR', quality: 400, latency: 200 },
    { id: 'pt-br-x-e-network', locale: 'pt-BR', quality: 500, latency: 100, network: true },
    { id: 'en-us-x-f-local', locale: 'en-US', quality: 500, latency: 100 },
  ];
  assert.deepEqual(rankVoices(vs).map(v => v.id), ['pt-br-x-d-local', 'pt-br-x-c-local', 'pt-br-x-b-local', 'pt-pt-x-a-local']);
  assert.equal(pickVoice(vs, undefined)?.id, 'pt-br-x-d-local');
  assert.equal(pickVoice(vs, 'pt-br-x-b-local')?.id, 'pt-br-x-b-local');
  assert.equal(pickVoice(vs, 'pt-br-x-e-network')?.id, 'pt-br-x-d-local', 'voz de rede nunca é escolhida, nem salva');
  assert.equal(pickVoice(vs, 'sumiu')?.id, 'pt-br-x-d-local');
  assert.equal(pickVoice(vs, undefined, 'en-US')?.id, 'en-us-x-f-local');
  assert.equal(pickVoice(vs, undefined, 'fr-FR'), undefined);
  assert.equal(nextRate(1), 1.25);
  assert.equal(nextRate(2), 0.75);
  assert.equal(voiceLabel(vs[3], 0), 'Voz 1 · Português do Brasil · Qualidade alta');
  ok('melhor voz offline do idioma (país, qualidade, latência); voz de rede recusada');
}

/* ---------- player com motor falso ---------- */
class FakeEngine implements TtsEngine {
  queue: EngineItem[] = [];
  calls: { items: EngineItem[]; o: SpeakOpts }[] = [];
  stops = 0;
  fail: { code: string; message: string } | null = null;
  private subs = new Set<(e: EngineEvent) => void>();
  async speak(items: EngineItem[], o: SpeakOpts) {
    if (this.fail) throw Object.assign(new Error(this.fail.message), { code: this.fail.code });
    this.calls.push({ items, o });
    if (o.flush) this.queue = [];
    this.queue.push(...items);
  }
  async stop() { this.stops++; this.queue = []; }
  subscribe(fn: (e: EngineEvent) => void) { this.subs.add(fn); return () => { this.subs.delete(fn); }; }
  emit(e: EngineEvent) { this.subs.forEach(f => f(e)); }
  /** o motor começa a próxima frase da fila */
  start() { const it = this.queue[0]; assert.ok(it, 'fila vazia'); this.emit({ type: 'start', id: it.id }); return it; }
  /** termina a frase atual */
  done() { const it = this.queue.shift()!; this.emit({ type: 'done', id: it.id }); return it; }
}
const tick = () => new Promise(r => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 10; i++) await tick(); };
const sent = (p: number, i: number, text: string): Sentence => ({ pageIndex: p, start: 0, end: text.length, text });
/** documento: página 0 com 2 frases, página 1 vazia, página 2 com 3 frases */
const book: Sentence[][] = [
  [sent(0, 0, 'Um.'), sent(0, 1, 'Dois.')],
  [],
  [sent(2, 0, 'Três.'), sent(2, 1, 'Quatro.'), sent(2, 2, 'Cinco.')],
];
const src = (pages: Sentence[][]): SentenceSource => ({ numPages: pages.length, sentences: async i => pages[i] ?? [] });

{
  const eng = new FakeEngine();
  const pl = createPlayer(eng, src(book), { rate: 1.25, pitch: 1, voiceId: 'v1' });
  await pl.play({ page: 0, idx: 0 });
  await flush();
  assert.equal(eng.calls.length, 1);
  assert.deepEqual(eng.calls[0].items.map(i => i.text), ['Um.', 'Dois.', 'Três.'], `pré-enfileira ${AHEAD} frases, pulando a página sem texto`);
  assert.equal(eng.calls[0].o.flush, true);
  assert.equal(eng.calls[0].o.rate, 1.25);
  assert.equal(eng.calls[0].o.voiceId, 'v1');
  eng.start();
  assert.equal(pl.getState().status, 'playing');
  assert.equal(pl.getState().current?.text, 'Um.');
  eng.done(); await flush();
  assert.equal(eng.calls.length, 2);
  assert.deepEqual(eng.calls[1].items.map(i => i.text), ['Quatro.']);
  assert.equal(eng.calls[1].o.flush, false, 'a reposição usa QUEUE_ADD');
  assert.equal(eng.queue.length, AHEAD, 'a fila do motor fica sempre cheia: sem silêncio entre frases');
  eng.start();
  assert.equal(pl.getState().current?.text, 'Dois.');
  for (const t of ['Dois.', 'Três.', 'Quatro.']) { assert.equal(eng.done().text, t); await flush(); eng.start(); }
  assert.equal(pl.getState().current?.text, 'Cinco.');
  assert.deepEqual(pl.getState().pos, { page: 2, idx: 2 });
  eng.done(); await flush();
  assert.equal(pl.getState().status, 'idle');
  assert.equal(pl.getState().ended, true);
  ok('fila com frases à frente, QUEUE_ADD, segue de página e para no fim');
}
{
  const eng = new FakeEngine();
  const pl = createPlayer(eng, src(book), { rate: 1, pitch: 1 });
  await pl.play({ page: 0, idx: 0 }); await flush();
  eng.start(); eng.done(); await flush(); eng.start();          // lendo "Dois."
  pl.pause();
  assert.equal(pl.getState().status, 'paused');
  assert.ok(eng.stops >= 2);
  // evento atrasado da geração antiga é ignorado
  eng.emit({ type: 'done', id: eng.calls[0].items[1].id }); await flush();
  assert.equal(pl.getState().status, 'paused');
  await pl.resume(); await flush();
  const last = eng.calls[eng.calls.length - 1];
  assert.equal(last.items[0].text, 'Dois.', 'continuar recomeça da frase em que parou');
  assert.equal(last.o.flush, true);
  eng.start();
  await pl.next(); await flush();
  assert.equal(eng.calls[eng.calls.length - 1].items[0].text, 'Três.', 'próxima pula a página vazia');
  eng.start();
  await pl.prev(); await flush();
  assert.equal(eng.calls[eng.calls.length - 1].items[0].text, 'Dois.', 'anterior volta pela página vazia');
  eng.start();
  await pl.setOptions({ rate: 9, pitch: 0.1 }); await flush();
  const c = eng.calls[eng.calls.length - 1];
  assert.equal(c.items[0].text, 'Dois.', 'mudar a velocidade recomeça a frase atual');
  assert.deepEqual([c.o.rate, c.o.pitch], [2, 0.5], 'velocidade e tom limitados a 0,5–2');
  pl.stop();
  assert.equal(pl.getState().status, 'idle');
  assert.equal(pl.getState().current, null);
  ok('pausar, continuar, anterior, próxima, velocidade e eventos antigos ignorados');
}
{
  const eng = new FakeEngine();
  const pl = createPlayer(eng, src(book), { rate: 1, pitch: 1 });
  await pl.play({ page: 0, idx: 0 }); await flush(); eng.start();
  eng.emit({ type: 'interrupted', reason: 'transient' }); await flush();       // ligação
  assert.equal(pl.getState().status, 'paused');
  eng.emit({ type: 'focusGain' }); await flush();
  assert.equal(pl.getState().status, 'playing', 'volta sozinho depois da perda passageira de foco');
  assert.equal(eng.calls[eng.calls.length - 1].items[0].text, 'Um.');
  eng.start();
  eng.emit({ type: 'interrupted', reason: 'noisy' }); await flush();           // fone removido
  assert.equal(pl.getState().status, 'paused');
  eng.emit({ type: 'focusGain' }); await flush();
  assert.equal(pl.getState().status, 'paused', 'fone removido não volta sozinho');
  ok('foco de áudio: ligação pausa e retoma; fone removido só pausa');
}
{
  const eng = new FakeEngine();
  eng.fail = { code: 'NO_VOICE', message: 'sem voz' };
  const pl = createPlayer(eng, src(book), { rate: 1, pitch: 1 });
  await pl.play({ page: 0, idx: 0 }); await flush();
  assert.equal(pl.getState().status, 'error');
  assert.equal(pl.getState().error?.code, 'NO_VOICE');
  eng.fail = null;
  await pl.play({ page: 0, idx: 0 }); await flush(); eng.start();
  eng.emit({ type: 'error', id: eng.queue[0].id, code: 'SPEAK' }); await flush();
  assert.equal(pl.getState().status, 'error');
  ok('erro do motor vira estado de erro com código');
}
{
  const eng = new FakeEngine();
  const pl = createPlayer(eng, src([[], [], []]), { rate: 1, pitch: 1 });
  await pl.play({ page: 0, idx: 0 }); await flush();
  assert.equal(pl.getState().noText, true);
  assert.equal(eng.calls.length, 0);
  const pl2 = createPlayer(eng, src(book), { rate: 1, pitch: 1 });
  await pl2.play({ page: 9, idx: 0 }); await flush();
  assert.equal(pl2.getState().ended, true);
  assert.equal(pl2.getState().noText, false);
  ok('PDF sem texto avisa; começar depois do fim não fala nada');
}

/* ---------- PDF real (pdf.js) ---------- */
{
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const lines = [
    ['Relatorio Anual da Empresa', 'O contrato de presta-', 'cao de servicos foi assinado. O Sr. Silva', 'concordou com tudo.'],
    ['Relatorio Anual da Empresa', 'Segunda pagina com texto corrido e uma frase.'],
    ['Relatorio Anual da Empresa', 'Terceira pagina. Fim.'],
  ];
  lines.forEach((ls, p) => {
    const pg = doc.addPage([595, 842]);
    ls.forEach((t, i) => pg.drawText(t, { x: 50, y: 780 - i * 16, size: 12, font }));
    pg.drawText(String(p + 1), { x: 290, y: 40, size: 10, font });
  });
  const pdf = await pdfjs.getDocument({ data: await doc.save(), verbosity: 0 }).promise;
  const s = createPdfSource(pdf, 0);
  const p0 = await s.sentences(0);
  assert.deepEqual(p0.map(x => x.text), ['O contrato de prestacao de servicos foi assinado.', 'O Sr. Silva concordou com tudo.'], JSON.stringify(p0.map(x => x.text)));
  assert.ok(p0[0].rects && p0[0].rects.length >= 2, 'a frase que atravessa linhas tem um retângulo por linha');
  const [x0, y0, x1, y1] = p0[0].rects![0];
  assert.ok(x0 >= 49 && x1 > x0 && y0 < 764 && y1 > 764, `retângulo ${p0[0].rects![0]}`);
  assert.deepEqual((await s.sentences(2)).map(x => x.text), ['Terceira pagina.', 'Fim.']);
  assert.deepEqual(await s.posForSelection(0, 'Sr. Silva'), { page: 0, idx: 1 });
  assert.equal(await s.posForSelection(0, 'não existe'), null);
  ok('PDF real: cabeçalho repetido e número de página fora, hífen unido, retângulos do realce, começar da seleção');
}


/* ---------- Teo (verificação da Fase A): lacunas de cobertura ---------- */
{
  const { setTtsLang, ttsLang, errorMessage } = await import('../src/core/tts/native.ts');
  const { qualityLabel, localeLabel, rateLabel, RATES } = await import('../src/core/tts/voices.ts');
  const antes = ttsLang();
  for (const ruim of ['', 'pt_BR', 'pt-BR;rm -rf', '../x', 'p', 'ptbr-XXXXXXXXXXX', '<script>']) { setTtsLang(ruim); assert.equal(ttsLang(), antes, `idioma inválido aceito: ${ruim}`); }
  setTtsLang('en-US'); assert.equal(ttsLang(), 'en-US');
  setTtsLang(antes);
  ok('setTtsLang só aceita etiqueta de idioma válida (o resto é ignorado)');
  for (const c of ['NO_VOICE', 'VOICE', 'UNAVAILABLE', 'FOCUS', 'INPUT', undefined, 'QUALQUER', '<b>x</b>']) {
    const m = errorMessage(c);
    assert.ok(m.length > 10 && /[ãçáéíóõúâê]|não|voz|motor|trecho/i.test(m), `mensagem em português para ${c}: ${m}`);
    assert.ok(!m.includes('<'), 'o código do nativo nunca vai para a mensagem');
  }
  ok('errorMessage: todo código (inclusive desconhecido) vira mensagem em português, sem ecoar o código');
  for (const r of RATES) assert.match(rateLabel(r), /^\d(,\d{1,2})?×$/, `rótulo da velocidade ${r}`);
  assert.equal(rateLabel(1.25), '1,25×');
  assert.equal(typeof qualityLabel(500), 'string');
  assert.equal(typeof localeLabel('pt-BR'), 'string');
  ok('rótulos de velocidade (vírgula decimal), qualidade e idioma');
}


/* ---------- Eco (D43): I5, M8, M9 e validação das chaves de voz ---------- */
{
  // I5: o nativo recusa a fala com BACKGROUND (app saiu da tela enquanto o motor iniciava): fica pausado, sem erro
  for (const code of ['BACKGROUND', 'INTERRUPTED']) {
    const eng = new FakeEngine();
    const pl = createPlayer(eng, src(book), { rate: 1, pitch: 1, voiceId: 'v1' });
    eng.fail = { code, message: 'descartada' };
    await pl.play({ page: 0, idx: 0 }); await flush();
    assert.equal(pl.getState().status, 'paused', `${code} vira pausado`);
    assert.equal(pl.getState().error, null, `${code} não é erro`);
    assert.deepEqual(pl.getState().pos, { page: 0, idx: 0 }, 'lembra a frase para continuar');
    eng.fail = null;
    eng.emit({ type: 'focusGain' }); await flush();
    assert.equal(eng.calls.length, 0, 'não volta a tocar sozinho depois de BACKGROUND/INTERRUPTED');
    await pl.resume(); await flush();
    assert.equal(eng.calls.length, 1, 'continuar fala de novo');
    assert.equal(eng.calls[0].items[0].text, 'Um.');
    pl.destroy();
  }
  {
    const eng = new FakeEngine();
    const pl = createPlayer(eng, src(book), { rate: 1, pitch: 1, voiceId: 'v1' });
    eng.fail = { code: 'STOPPED', message: 'parada' };
    await pl.play({ page: 0, idx: 0 }); await flush();
    assert.equal(pl.getState().error, null, 'STOPPED nunca vira erro');
    assert.notEqual(pl.getState().status, 'error');
    pl.destroy();
  }
  {
    // fala recusada com BACKGROUND depois que o usuário já parou: continua parado
    const eng = new FakeEngine();
    const pl = createPlayer(eng, src(book), { rate: 1, pitch: 1, voiceId: 'v1' });
    let rejectSpeak: (e: unknown) => void = () => undefined;
    eng.speak = () => new Promise<void>((_, rej) => { rejectSpeak = rej; });
    const pr = pl.play({ page: 0, idx: 0 }); await flush();
    pl.stop();
    rejectSpeak(Object.assign(new Error('x'), { code: 'BACKGROUND' }));
    await pr; await flush();
    assert.equal(pl.getState().status, 'idle', 'recusa de geração antiga é ignorada');
    pl.destroy();
  }
  for (const c of ['BACKGROUND', 'INTERRUPTED', 'STOPPED']) assert.ok(STALE_CODES.has(c));
  ok('I5: fala descartada pelo nativo (BACKGROUND/INTERRUPTED/STOPPED) deixa pausado sem erro e não toca sozinha');

  // M8: no navegador, sem voz salva, usa a primeira voz local do idioma (nunca a de rede)
  const { pickLocalVoice, errorMessage } = await import('../src/core/tts/native.ts');
  const vs = [
    { voiceURI: 'Google português do Brasil', lang: 'pt-BR', localService: false },
    { voiceURI: 'English (US)', lang: 'en-US', localService: true },
    { voiceURI: 'Luciana (Enhanced)', lang: 'pt_BR', localService: true },
    { voiceURI: 'Joana', lang: 'pt-PT', localService: true },
  ];
  assert.equal(pickLocalVoice(vs, 'pt-BR')?.voiceURI, 'Luciana (Enhanced)', 'mesmo idioma, local (pt_BR também casa)');
  assert.equal(pickLocalVoice(vs.filter(v => v.voiceURI !== 'Luciana (Enhanced)'), 'pt-BR')?.voiceURI, 'Joana', 'idioma igual, país diferente');
  assert.equal(pickLocalVoice(vs, 'de-DE')?.voiceURI, 'English (US)', 'sem voz do idioma: a primeira local');
  assert.equal(pickLocalVoice([vs[0]], 'pt-BR'), undefined, 'voz de rede nunca é escolhida');
  assert.equal(pickLocalVoice([], 'pt-BR'), undefined);
  for (const c of ['BACKGROUND', 'INTERRUPTED', 'STOPPED']) assert.match(errorMessage(c), /leitura/);
  ok('M8: navegador sem voz salva usa a primeira voz local do idioma; voz de rede nunca');

  // M9 + pedido do Teo: validação das chaves ttsVoice/ttsRate/ttsPitch/ttsNoticeSeen
  const { sanitizeTtsVoice, sanitizeTtsNumber, sanitizeTtsNoticeSeen, TTS_VOICE_MAX } = await import('../src/core/tts/prefs.ts');
  for (const bom of ['pt-br-x-afs-local', 'Google português do Brasil', 'Microsoft Maria - Portuguese (Brazil)', 'com.apple.voice.compact.pt-BR.Luciana',
    'urn:moz-tts:speechd:Portuguese%20(Brazil)?pt-BR', 'Luciana (Enhanced)', 'x'.repeat(TTS_VOICE_MAX), 'Voz 😀 nova']) {
    assert.equal(sanitizeTtsVoice(bom), bom, `voz válida recusada: ${bom}`);
  }
  for (const ruim of ['', '   ', 'x'.repeat(TTS_VOICE_MAX + 1), 'a\nb', 'a\u0000b', 'a\tb', 'a\u007fb', 'a\u0085b', 'a\u202eb', 'a\u2066b', 'a\u2028b',
    'a\ufeffb', 'a\ud800b', 'a\udc00', 7, null, undefined, {}, ['x'], true]) {
    assert.equal(sanitizeTtsVoice(ruim), '', `voz inválida aceita: ${JSON.stringify(ruim)}`);
  }
  assert.equal(sanitizeTtsNumber(1.27), 1.25, 'passos de 0,05');
  assert.equal(sanitizeTtsNumber(0.1), 0.5); assert.equal(sanitizeTtsNumber(9), 2);
  assert.equal(sanitizeTtsNumber(0.5), 0.5); assert.equal(sanitizeTtsNumber(2), 2);
  for (const ruim of [NaN, Infinity, -Infinity, '1.5', null, undefined, {}, true]) assert.equal(sanitizeTtsNumber(ruim), 1, `número inválido: ${String(ruim)}`);
  assert.equal(sanitizeTtsNoticeSeen(true), true);
  for (const ruim of [false, 'true', 1, null, undefined, {}]) assert.equal(sanitizeTtsNoticeSeen(ruim), false);
  ok('M9: validação das chaves de voz (voiceURI com espaço/parênteses aceito; controle, direção do texto e tamanho recusados)');
}

console.log(`tts: ${n} testes passaram`);

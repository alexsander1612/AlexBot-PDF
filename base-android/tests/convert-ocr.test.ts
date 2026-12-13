// tests/convert-ocr.test.ts : lógica pura do OCR local (Íris, Fase C, pacote C03; src/core/convert/ocr).
// Roda com: node tests/convert-ocr.test.ts
// Cobre: opções obrigatórias do tesseract.js (tudo local, nenhuma URL de fora, falha fechada), lista exata de assets
// (com SHA-256 conferido contra node_modules), conversão da saída do tesseract para PaginaOcr/ItemTexto, detecção de
// página escaneada, conferência da imagem (nunca texto, nunca BMP), tempo-limite, cancelamento e encerramento do
// worker, com uma biblioteca tesseract DE MENTIRA. O reconhecimento de verdade (wasm) é provado no navegador sem
// interface (bancada do C03), não aqui.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import {
  ARQUIVOS_OCR, CAMINHOS_OCR, IDIOMAS_OCR, NUCLEOS_OCR, OEM_SO_LSTM, conferirOpcoes, montarOpcoes, type ChamadaCreateWorker,
} from '../src/core/convert/ocr/opcoes.ts';
import { ErroOcr, FRASES_OCR, comoErroOcr } from '../src/core/convert/ocr/erros.ts';
import { LIMITES_OCR, comLimite, limiteDaPagina } from '../src/core/convert/ocr/tempo.ts';
import { conferirDimensoes, lerCabecalho } from '../src/core/convert/ocr/imagem.ts';
import { FONTE_OCR, LIMIAR_CONFIANCA, deTesseract, paraItens, tamanhoEmPontos, type PaginaTess } from '../src/core/convert/ocr/paraItens.ts';
import { coberturaDaMaiorImagem, contarCaracteres, precisaDeOcr } from '../src/core/convert/ocr/detectar.ts';
import { capturarWorker, criarMotorOcr, type AmbienteOcr, type BibliotecaTesseract, type ImagemOcr } from '../src/core/convert/ocr/motor.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}
const raiz = new URL('..', import.meta.url);
const nada = () => {};
const ganchos = { progresso: nada, erro: nada };
async function rejeita(p: Promise<unknown>, codigo: string): Promise<ErroOcr> {
  try { await p; } catch (e) { assert.ok(e instanceof ErroOcr, `esperava ErroOcr, veio ${e}`); assert.equal(e.codigo, codigo); return e; }
  throw new Error(`deveria ter rejeitado com ${codigo}`);
}
const dormir = (ms: number) => new Promise(r => setTimeout(r, ms));

/* ============================== opções obrigatórias ============================== */

const BASES = ['https://localhost/', 'https://localhost/index.html', 'http://127.0.0.1:5173/app/', 'capacitor://localhost/'];

await test('opções: todas as obrigatórias do parecer do Elo (4.1) presentes e com o valor certo', () => {
  const c = montarOpcoes('https://localhost/', ganchos);
  assert.deepEqual(c.idiomas, ['por', 'eng']);
  assert.equal(c.oem, 1);
  assert.equal(c.opcoes.workerPath, 'https://localhost/vendor/tesseract/worker.min.js');
  assert.equal(c.opcoes.corePath, 'https://localhost/vendor/tesseract/core');
  assert.equal(c.opcoes.langPath, 'https://localhost/vendor/tessdata');
  assert.equal(c.opcoes.workerBlobURL, false);
  assert.equal(c.opcoes.gzip, false);
  assert.equal(c.opcoes.cacheMethod, 'none');
  assert.equal(c.opcoes.legacyCore, false);
  assert.equal(c.opcoes.legacyLang, false);
  assert.equal(typeof c.opcoes.logger, 'function');
  assert.equal(typeof c.opcoes.errorHandler, 'function');
  assert.deepEqual(Object.keys(c.opcoes).sort(), ['cacheMethod', 'corePath', 'errorHandler', 'gzip', 'langPath', 'legacyCore', 'legacyLang', 'logger', 'workerBlobURL', 'workerPath']);
});

await test('opções: todo caminho fica na ORIGEM do app, em qualquer endereço de base; corePath é pasta', () => {
  for (const base of BASES) {
    const { opcoes } = montarOpcoes(base, ganchos);
    const origem = new URL(base);
    for (const k of ['workerPath', 'corePath', 'langPath'] as const) {
      const u = new URL(opcoes[k]);
      assert.equal(u.protocol, origem.protocol, `${k} em ${base}`);
      assert.equal(u.host, origem.host, `${k} em ${base}`);
      assert.doesNotMatch(opcoes[k], /jsdelivr|unpkg|cdn|googleapis|github/i);
    }
    assert.doesNotMatch(opcoes.corePath, /js$/);
  }
  assert.equal(montarOpcoes('http://127.0.0.1:5173/app/', ganchos).opcoes.langPath, 'http://127.0.0.1:5173/app/vendor/tessdata');
});

await test('opções: nenhum arquivo de src/core/convert/ocr tem URL http(s) literal, nem importa a entrada CommonJS do tesseract', () => {
  const pasta = new URL('src/core/convert/ocr/', raiz);
  const arquivos = readdirSync(pasta).filter(f => /\.ts$/.test(f));
  assert.ok(arquivos.length >= 7);
  for (const f of arquivos) {
    const fonte = readFileSync(new URL(f, pasta), 'utf8');
    assert.doesNotMatch(fonte, /https?:\/\/(?!localhost\b)/i, `${f} tem URL literal`);
    assert.doesNotMatch(fonte, /from 'tesseract\.js'|import\('tesseract\.js'\)|require\(/, `${f} importa a entrada errada`);
    assert.doesNotMatch(fonte, /indexedDB|localStorage|sendBeacon|XMLHttpRequest|\bfetch\(/, `${f} usa rede ou armazenamento`);
  }
  const motor = readFileSync(new URL('motor.ts', pasta), 'utf8');
  assert.match(motor, /import\('tesseract\.js\/dist\/tesseract\.esm\.min\.js'\)/);
  assert.equal((motor.match(/createWorker\(/g) ?? []).length, 2, 'createWorker: uma declaração de tipo e UMA chamada');
  assert.match(motor, /montarOpcoes\(amb\.base/, 'a única chamada usa montarOpcoes');
});

await test('opções: a conferência é falha fechada (cada desvio é recusado)', () => {
  const base = 'https://localhost/';
  const boa = () => montarOpcoes(base, ganchos);
  const desvios: [string, (c: ChamadaCreateWorker) => void][] = [
    ['worker em CDN', c => { c.opcoes.workerPath = 'https://cdn.jsdelivr.net/npm/tesseract.js@v7.0.0/dist/worker.min.js'; }],
    ['núcleo em CDN', c => { c.opcoes.corePath = 'https://cdn.jsdelivr.net/npm/tesseract.js-core@v7.0.0'; }],
    ['dados em CDN', c => { c.opcoes.langPath = 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/por/4.0.0_best_int'; }],
    ['mesma máquina, outra porta', c => { c.opcoes.langPath = 'https://localhost:8443/vendor/tessdata'; }],
    ['http no lugar de https', c => { c.opcoes.workerPath = 'http://localhost/vendor/tesseract/worker.min.js'; }],
    ['caminho relativo', c => { c.opcoes.workerPath = 'vendor/tesseract/worker.min.js'; }],
    ['workerPath vazio', c => { c.opcoes.workerPath = ''; }],
    ['corePath ausente', c => { delete (c.opcoes as Partial<typeof c.opcoes>).corePath; }],
    ['langPath ausente', c => { delete (c.opcoes as Partial<typeof c.opcoes>).langPath; }],
    ['corePath apontando para arquivo', c => { c.opcoes.corePath = 'https://localhost/vendor/tesseract/core/tesseract-core-lstm.wasm.js'; }],
    ['outro worker local', c => { c.opcoes.workerPath = 'https://localhost/assets/outro.js'; }],
    ['worker por blob', c => { (c.opcoes as { workerBlobURL: boolean }).workerBlobURL = true; }],
    ['workerBlobURL ausente (padrão da biblioteca é true)', c => { delete (c.opcoes as Partial<typeof c.opcoes>).workerBlobURL; }],
    ['gzip ligado (o APK já descompacta; pedir .gz dá 404)', c => { (c.opcoes as { gzip: boolean }).gzip = true; }],
    ['cache no IndexedDB', c => { (c.opcoes as { cacheMethod: string }).cacheMethod = 'write'; }],
    ['cacheMethod ausente', c => { delete (c.opcoes as Partial<typeof c.opcoes>).cacheMethod; }],
    ['motor antigo (núcleo)', c => { (c.opcoes as { legacyCore: boolean }).legacyCore = true; }],
    ['motor antigo (dados)', c => { (c.opcoes as { legacyLang: boolean }).legacyLang = true; }],
    ['sem errorHandler', c => { delete (c.opcoes as Partial<typeof c.opcoes>).errorHandler; }],
    ['sem logger', c => { delete (c.opcoes as Partial<typeof c.opcoes>).logger; }],
    ['OEM 3', c => { (c as { oem: number }).oem = 3; }],
    ['OEM 0 (motor antigo)', c => { (c as { oem: number }).oem = 0; }],
    ['idioma a mais', c => { c.idiomas.push('spa'); }],
    ['só inglês', c => { c.idiomas = ['eng']; }],
    ['credenciais na URL', c => { c.opcoes.langPath = 'https://u:s@localhost/vendor/tessdata'; }],
  ];
  conferirOpcoes(boa(), base);
  for (const [nome, estragar] of desvios) {
    const c = boa(); estragar(c);
    assert.throws(() => conferirOpcoes(c, base), (e: unknown) => e instanceof ErroOcr && e.codigo === 'INTERNO' && e.message === FRASES_OCR.INTERNO, nome);
  }
});

// SHA-256 completos (node_modules, versões exatas do parecer do Elo). Os 8 primeiros caracteres
// batem com a tabela da seção 4.2 de replica/seguranca/dependencias-fase-c.md (conferido em 2026-12-09).
// Os dados treinados entram no APK JÁ DESCOMPACTADOS (o AGP descompacta *.gz e tira a extensão), então o SHA
// de por/eng é o do arquivo descompactado (zlib.gunzipSync do .gz de node_modules). O do .gz fica em GZ_SHA.
const SHA = {
  worker: '576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d',
  relaxed: '861a536cf9ef8e63cb644d57bab39c388f37f7d6b6f60024b741c5f6b39a59b3',
  simd: 'c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38',
  lstm: 'eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680',
  por: '42fab1f017aedab69b92bdecc01bbb11166cd3b177575612ee860f8e2825ece0',
  eng: '5dc5d8d640a212c9d6184921ba103b186f50e0fed9ee716c53e6b312b400d747',
} as const;
const GZ_SHA = {
  por: 'dacebc1386ddaaf8389f81094236cca0d690897cde693d48cbdaa881c86e2b4c',
  eng: '45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91',
} as const;

await test('assets: a lista é exatamente a do parecer (6 arquivos) e os SHA-256 conferem com node_modules', () => {
  assert.deepEqual([...ARQUIVOS_OCR], [
    'vendor/tesseract/worker.min.js',
    'vendor/tesseract/core/tesseract-core-relaxedsimd-lstm.wasm.js',
    'vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js',
    'vendor/tesseract/core/tesseract-core-lstm.wasm.js',
    'vendor/tessdata/por.traineddata',
    'vendor/tessdata/eng.traineddata',
  ]);
  assert.deepEqual([...IDIOMAS_OCR], ['por', 'eng']); assert.equal(OEM_SO_LSTM, 1); assert.equal(NUCLEOS_OCR.length, 3);
  assert.equal(CAMINHOS_OCR.nucleo, 'vendor/tesseract/core');
  // Origem → SHA-256 (medidos pelo Elo no C00 e de novo pela Íris no C03). O copy-assets.mjs deve conferir os mesmos.
  const ORIGENS: Record<string, [string, string]> = {
    'vendor/tesseract/worker.min.js': ['tesseract.js/dist/worker.min.js', SHA.worker],
    'vendor/tesseract/core/tesseract-core-relaxedsimd-lstm.wasm.js': ['tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', SHA.relaxed],
    'vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js': ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js', SHA.simd],
    'vendor/tesseract/core/tesseract-core-lstm.wasm.js': ['tesseract.js-core/tesseract-core-lstm.wasm.js', SHA.lstm],
    'vendor/tessdata/por.traineddata': ['@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz', SHA.por],
    'vendor/tessdata/eng.traineddata': ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', SHA.eng],
  };
  for (const destino of ARQUIVOS_OCR) {
    const [origem, sha] = ORIGENS[destino];
    const arq = new URL(`node_modules/${origem}`, raiz);
    assert.ok(existsSync(arq), `falta node_modules/${origem}`);
    // .traineddata: o que vai para o APK é o conteúdo DESCOMPACTADO do .gz de node_modules.
    const bytes = origem.endsWith('.gz') ? gunzipSync(readFileSync(arq)) : readFileSync(arq);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha, origem);
  }
  assert.equal(createHash('sha256').update(readFileSync(new URL('node_modules/@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz', raiz))).digest('hex'), GZ_SHA.por);
  assert.equal(createHash('sha256').update(readFileSync(new URL('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', raiz))).digest('hex'), GZ_SHA.eng);
});

await test('CDN: os 3 prefixos embutidos na biblioteca existem só como PADRÃO e as nossas opções cobrem os três', () => {
  // Prova por leitura do código distribuído: cada prefixo de CDN aparece atrás de um "||" (ou de um valor padrão)
  // cujo lado esquerdo é a opção que nós SEMPRE preenchemos. A prova de execução (0 pedido para fora) é a bancada do C03.
  const janela = readFileSync(new URL('node_modules/tesseract.js/dist/tesseract.esm.min.js', raiz), 'utf8');
  const worker = readFileSync(new URL('node_modules/tesseract.js/dist/worker.min.js', raiz), 'utf8');
  const cdn = (t: string) => [...t.matchAll(/https?:\/\/cdn\.jsdelivr\.net\/npm\/[@a-z.\-/]*/gi)].map(m => m[0]);
  assert.deepEqual([...new Set(cdn(janela))], ['https://cdn.jsdelivr.net/npm/tesseract.js@v']);
  assert.deepEqual([...new Set(cdn(worker))].sort(), ['https://cdn.jsdelivr.net/npm/@tesseract.js-data/', 'https://cdn.jsdelivr.net/npm/tesseract.js-core@v']);
  assert.match(janela, /workerPath:\s*"https:\/\/cdn\.jsdelivr\.net\/npm\/tesseract\.js@v/, 'padrão do workerPath (substituído pela nossa opção)');
  assert.match(worker, /\|\|\s*"https:\/\/cdn\.jsdelivr\.net\/npm\/tesseract\.js-core@v/, 'padrão do corePath só vale se corePath for vazio');
  // langPath: o worker lê a opção (`s=a.langPath`) e usa o padrão CDN só com `s||"https://cdn…"`. Pegamos o nome da variável
  // do próprio arquivo distribuído (o SHA-256 acima já trava a versão do arquivo).
  const lendo = worker.match(/\b(\w+)=\w+\.langPath\b/);
  assert.ok(lendo, 'o worker lê a opção langPath');
  assert.match(worker, new RegExp(`\\b${lendo[1]}\\|\\|"https://cdn\\.jsdelivr\\.net/npm/@tesseract\\.js-data/`), 'padrão do langPath só vale se langPath for vazio');
  // Outros hosts de fora, em qualquer um dos dois arquivos? Só os comentários/identificadores conhecidos.
  const hosts = (t: string) => new Set([...t.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map(m => m[1].toLowerCase()));
  for (const h of hosts(janela)) assert.ok(['cdn.jsdelivr.net'].includes(h), `host inesperado no bundle da janela: ${h}`);
  for (const h of hosts(worker)) assert.ok(['cdn.jsdelivr.net', 'github.com', 'feross.org', 'www.w3.org', 'localhost'].includes(h), `host inesperado no worker: ${h}`);
});

/* ============================== conversão do resultado ============================== */

const pal = (text: string, x0: number, y0: number, x1: number, y1: number, confidence = 95) => ({ text, confidence, bbox: { x0, y0, x1, y1 } });
function paginaDeMentira(): PaginaTess {
  return {
    text: 'Título da página\nA ação começou às três.\n', confidence: 91, rotateRadians: 0,
    blocks: [
      { paragraphs: [{ lines: [{ text: 'Título da página\n', confidence: 96, bbox: { x0: 200, y0: 100, x1: 900, y1: 160 }, baseline: { x0: 200, y0: 148, x1: 900, y1: 148 },
        words: [pal('Título', 200, 100, 420, 150), pal('da', 440, 102, 510, 150), pal('página\n', 530, 100, 900, 160)] }] }] },
      { paragraphs: [{ lines: [{ text: 'A ação começou às três.\n', confidence: 80, bbox: { x0: 200, y0: 300, x1: 1000, y1: 342 },
        words: [pal('A', 200, 304, 225, 334), pal('ação', 240, 302, 340, 342), pal('começou', 356, 306, 560, 342, 42), pal('às', 576, 302, 620, 334), pal('três.', 636, 302, 730, 334, 49.6)] }] }] },
    ],
  };
}

await test('deTesseract: linhas, palavras, caixas em pixels, confiança e contagem de baixa confiança', () => {
  const p = deTesseract(paginaDeMentira(), { largura: 1654, altura: 2339, dpi: 200 });
  assert.equal(p.linhas.length, 2); assert.equal(p.palavras.length, 8);
  assert.equal(p.texto, 'Título da página\nA ação começou às três.');
  assert.deepEqual(p.palavras[0], { texto: 'Título', caixa: { x: 200, y: 100, largura: 220, altura: 50 }, confianca: 95, linha: 0 });
  assert.equal(p.palavras[2].texto, 'página', 'quebra de linha no fim da palavra é retirada');
  assert.deepEqual(p.linhas[0].caixa, { x: 200, y: 100, largura: 700, altura: 60 });
  assert.equal(p.linhas[0].base, 148);
  assert.equal(p.linhas[1].base, undefined);
  assert.equal(p.linhas[1].bloco, 1);
  assert.equal(p.linhas[1].palavras[2].linha, 1);
  assert.equal(p.baixaConfianca, 2, `abaixo de ${LIMIAR_CONFIANCA}: "começou" (42) e "três." (49,6)`);
  assert.ok(p.confianca > 70 && p.confianca < 95);
  assert.equal(p.dpi, 200); assert.equal(p.inclinacao, 0);
  assert.ok(p.linhas[0].alturaLetra > 0 && p.linhas[0].alturaLetra <= 60);
});

await test('paraItens: palavras viram ItemTexto em PONTOS (px × 72 / dpi), topo-esquerda, alinhadas pela linha', () => {
  const p = deTesseract(paginaDeMentira(), { largura: 1654, altura: 2339, dpi: 200 });
  const itens = paraItens(p);
  assert.equal(itens.length, 8);
  const k = 72 / 200;
  assert.deepEqual(itens[0], { texto: 'Título', x: 72, y: 36, largura: 79.2, altura: 21.6, tamanho: Math.round(p.linhas[0].alturaLetra * k * 100) / 100, fonte: FONTE_OCR, negrito: false, italico: false, rotacao: 0, confianca: 95 });
  assert.deepEqual(Object.keys(itens[0]).sort(), ['altura', 'confianca', 'fonte', 'italico', 'largura', 'negrito', 'rotacao', 'tamanho', 'texto', 'x', 'y'], 'os campos do ItemTexto do contrato (plano 6.2)');
  // mesma linha → mesmo y e mesma altura (a análise de linhas depende disso)
  const l2 = itens.slice(3);
  assert.ok(l2.every(i => i.y === l2[0].y && i.altura === l2[0].altura && i.tamanho === l2[0].tamanho));
  assert.equal(itens[5].confianca, 42); assert.equal(itens[7].confianca, 50, 'confiança arredondada');
  assert.ok(itens.every(i => i.x >= 0 && i.y >= 0 && i.largura > 0 && i.altura > 0 && i.tamanho > 0));
  // a mesma página a 300 dpi (caixas 1,5× maiores) dá os MESMOS pontos
  const t300 = paginaDeMentira();
  for (const b of t300.blocks!) for (const par of b.paragraphs!) for (const l of par.lines!) {
    for (const c of [l.bbox!, ...(l.baseline ? [l.baseline] : []), ...l.words!.map(w => w.bbox!)]) { c.x0 *= 1.5; c.x1 *= 1.5; c.y0 *= 1.5; c.y1 *= 1.5; }
  }
  const itens300 = paraItens(deTesseract(t300, { largura: 2481, altura: 3509, dpi: 300 }));
  assert.deepEqual(itens300.map(i => [i.x, i.y, i.largura, i.altura]), itens.map(i => [i.x, i.y, i.largura, i.altura]));
  // recorte deslocado
  assert.equal(paraItens(p, { x: 10, y: 20 })[0].x, 82); assert.equal(paraItens(p, { x: 10, y: 20 })[0].y, 56);
  assert.deepEqual(tamanhoEmPontos({ largura: 1654, altura: 2339, dpi: 200 }), { largura: 595.44, altura: 842.04 });
});

await test('deTesseract: saída estranha não derruba (nulo, sem blocos, NaN, caixa fora da página, palavra vazia, controles)', () => {
  const dim = { largura: 1000, altura: 1000, dpi: 150 };
  for (const ruim of [null, undefined, {}, { blocks: null }, { blocks: [] }, { blocks: [{}] }, { blocks: [{ paragraphs: [{ lines: [{ words: [] }] }] }] }, { blocks: 'x' }] as unknown as PaginaTess[]) {
    const p = deTesseract(ruim, dim);
    assert.equal(p.palavras.length, 0); assert.equal(p.texto, ''); assert.equal(p.confianca, 0); assert.equal(p.baixaConfianca, 0);
    assert.deepEqual(paraItens(p), []);
  }
  const p = deTesseract({ blocks: [{ paragraphs: [{ lines: [{ words: [
    pal('', 10, 10, 50, 30), pal('   \n', 10, 10, 50, 30),
    pal('semcaixa', NaN, 10, 50, 30), { text: 'nada' }, pal('fino', 10, 10, 10, 30),
    pal('fora', 990, 990, 1300, 1200, 250),
    pal('in\u0000vi​sível\u0007', 100, 100, 200, 130, -5),
    pal('invertida', 400, 130, 300, 100),
  ] }] }] }] } as PaginaTess, dim);
  assert.deepEqual(p.palavras.map(w => w.texto), ['fora', 'in vi sível', 'invertida']);
  assert.deepEqual(p.palavras[0].caixa, { x: 990, y: 990, largura: 10, altura: 10 }, 'caixa recortada na página');
  assert.equal(p.palavras[0].confianca, 100); assert.equal(p.palavras[1].confianca, 0, 'confiança presa em 0..100');
  assert.deepEqual(p.palavras[2].caixa, { x: 300, y: 100, largura: 100, altura: 30 });
  assert.deepEqual(p.linhas[0].caixa, { x: 100, y: 100, largura: 900, altura: 900 }, 'sem caixa da linha: união das palavras');
  assert.ok(paraItens(p).every(i => Number.isFinite(i.x + i.y + i.largura + i.altura + i.tamanho)));
  assert.equal(deTesseract(paginaDeMentira(), { largura: 100, altura: 100, dpi: 0 }).dpi, 72, 'dpi inválido cai em 72');
});

await test('deTesseract: texto em NFC e teto de palavras por página', () => {
  const p = deTesseract({ blocks: [{ paragraphs: [{ lines: [{ words: [pal('acção', 0, 0, 50, 20)] }] }] }] }, { largura: 100, altura: 100, dpi: 72 });
  assert.equal(p.palavras[0].texto, 'acção'); assert.equal(p.palavras[0].texto.length, 5);
  const muitas = { blocks: [{ paragraphs: [{ lines: Array.from({ length: 300 }, (_, l) => ({ words: Array.from({ length: 100 }, (_, c) => pal('x', c * 10, l * 10, c * 10 + 8, l * 10 + 8)) })) }] }] };
  assert.equal(deTesseract(muitas, { largura: 1000, altura: 3000, dpi: 72 }).palavras.length, 20_000);
});

/* ============================== detecção de página escaneada ============================== */

await test('detectar: menos de 20 caracteres E imagem cobrindo 80% ou mais; "sempre" e "nunca" mandam', () => {
  const a4 = { largura: 595, altura: 842 };
  const cheia = [{ x: 0, y: 0, largura: 595, altura: 842 }];
  assert.equal(precisaDeOcr({ ...a4, itens: [], imagens: cheia }), true);
  assert.equal(precisaDeOcr({ ...a4, itens: [{ texto: 'pág. 3' }], imagens: cheia }), true, 'número de página carimbado não conta como texto');
  assert.equal(precisaDeOcr({ ...a4, itens: [{ texto: 'Este PDF já tem texto de verdade.' }], imagens: cheia }), false);
  assert.equal(precisaDeOcr({ ...a4, itens: [], imagens: [] }), false, 'página em branco não é escaneada');
  assert.equal(precisaDeOcr({ ...a4, itens: [], imagens: [{ x: 50, y: 50, largura: 200, altura: 200 }] }), false, 'figura pequena');
  assert.equal(precisaDeOcr({ ...a4, itens: [], imagens: [{ x: -100, y: -100, largura: 2000, altura: 2000 }] }), true, 'imagem maior que a página é recortada');
  assert.equal(coberturaDaMaiorImagem({ ...a4, itens: [], imagens: [{ x: -100, y: -100, largura: 2000, altura: 2000 }] }), 1);
  assert.ok(Math.abs(coberturaDaMaiorImagem({ ...a4, itens: [], imagens: [{ x: 0, y: 0, largura: 595, altura: 421 }] }) - 0.5) < 1e-9);
  // 79,9% da folha sem nada além da imagem: a imagem é TODO o conteúdo visível, então é escaneada (regra do conteúdo)
  assert.equal(precisaDeOcr({ ...a4, itens: [], imagens: [{ x: 0, y: 0, largura: 595, altura: 673 }] }), true, '79,9% da folha = todo o conteúdo');
  assert.equal(precisaDeOcr({ ...a4, itens: [], imagens: [{ x: 0, y: 0, largura: 595, altura: 674 }] }), true, '80%');
  // margem branca não conta (o caso do PDF gerado pelo app: a imagem cobre ~48% da folha e é quase todo o conteúdo)
  assert.equal(precisaDeOcr({ ...a4, itens: [], imagens: [{ x: 27, y: 70, largura: 540, altura: 700 }] }), true, 'imagem com margens brancas');
  // número de página na margem não entra na caixa da imagem: continua escaneada
  assert.equal(precisaDeOcr({ ...a4, itens: [{ texto: 'pág. 3', x: 500, y: 800, largura: 40, altura: 10 }], imagens: [{ x: 0, y: 0, largura: 595, altura: 800 }] }), true, 'carimbo na margem não derruba o OCR');
  // duas figuras afastadas: a maior não chega a 80% da caixa que as envolve
  assert.equal(precisaDeOcr({ ...a4, itens: [], imagens: [{ x: 0, y: 0, largura: 300, altura: 300 }, { x: 0, y: 500, largura: 595, altura: 300 }] }), false, 'duas figuras afastadas');
  // imagem menor que 25% da folha sozinha: figura, não página escaneada
  assert.equal(precisaDeOcr({ ...a4, itens: [], imagens: [{ x: 0, y: 0, largura: 300, altura: 300 }] }), false, 'figura de 13% da folha');
  assert.equal(precisaDeOcr({ ...a4, itens: [{ texto: 'x'.repeat(500) }], imagens: [] }, 'sempre'), true);
  assert.equal(precisaDeOcr({ ...a4, itens: [], imagens: cheia }, 'nunca'), false);
  assert.equal(contarCaracteres([{ texto: ' a b \n c ' }, { texto: '' }, {} as { texto: string }]), 3);
  assert.equal(coberturaDaMaiorImagem({ largura: 0, altura: 0, itens: [], imagens: cheia }), 0);
});

/* ============================== conferência da imagem ============================== */

function pngFalso(largura: number, altura: number): Uint8Array {
  const b = new Uint8Array(64);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, largura); new DataView(b.buffer).setUint32(20, altura);
  return b;
}
function jpegFalso(largura: number, altura: number): Uint8Array {
  const b = new Uint8Array(64);
  b.set([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0, 17, 8, altura >> 8, altura & 255, largura >> 8, largura & 255, 3]);
  return b;
}

await test('imagem: só PNG ou JPEG pelos BYTES; BMP, GIF, TIFF, PDF, SVG e lixo são recusados', () => {
  assert.deepEqual(lerCabecalho(pngFalso(1654, 2339)), { tipo: 'png', largura: 1654, altura: 2339 });
  assert.deepEqual(lerCabecalho(jpegFalso(1240, 1754)), { tipo: 'jpeg', largura: 1240, altura: 1754 });
  const bmp = new Uint8Array(64); bmp.set([0x42, 0x4d]);
  const outros: [string, Uint8Array][] = [
    ['BMP', bmp], ['GIF', new TextEncoder().encode('GIF89a' + ' '.repeat(40))], ['TIFF', new Uint8Array([0x49, 0x49, 0x2a, 0, ...new Array(40).fill(0)])],
    ['PDF', new TextEncoder().encode('%PDF-1.7' + ' '.repeat(40))], ['SVG', new TextEncoder().encode('<svg xmlns="x">' + ' '.repeat(40))],
    ['vazio', new Uint8Array(0)], ['curto', new Uint8Array([0x89, 0x50])], ['PNG sem IHDR', (() => { const p = pngFalso(10, 10); p[12] = 0; return p; })()],
    ['JPEG sem SOF', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, ...new Array(40).fill(0)])],
  ];
  for (const [nome, bytes] of outros) assert.throws(() => lerCabecalho(bytes), (e: unknown) => e instanceof ErroOcr && e.codigo === 'INVALIDO', nome);
  assert.throws(() => lerCabecalho('https://exemplo/x.png' as unknown as Uint8Array), (e: unknown) => e instanceof ErroOcr && e.codigo === 'INVALIDO', 'texto');
});

await test('imagem: teto de pixels e dimensões inválidas', () => {
  conferirDimensoes(2480, 3508);                                   // A4 a 300 dpi passa
  assert.throws(() => conferirDimensoes(5000, 4000), (e: unknown) => e instanceof ErroOcr && e.codigo === 'SEM_MEMORIA');
  assert.throws(() => lerCabecalho(pngFalso(60000, 60000)), (e: unknown) => e instanceof ErroOcr && e.codigo === 'SEM_MEMORIA', 'PNG que se diz gigante');
  for (const [l, a] of [[0, 100], [100, 0], [-5, 10], [10.5, 10], [NaN, 10], [4, 4]]) assert.throws(() => conferirDimensoes(l, a), (e: unknown) => e instanceof ErroOcr && e.codigo === 'INVALIDO');
  assert.equal(LIMITES_OCR.maxPixels, 16_000_000);
});

/* ============================== tempo-limite ============================== */

await test('comLimite: resolve e rejeita normalmente dentro do prazo; estouro rejeita SEM_RESPOSTA e chama o encerramento UMA vez', async () => {
  assert.equal(await comLimite(Promise.resolve(7), 50), 7);
  await assert.rejects(comLimite(Promise.reject(new Error('x')), 50), /x/);
  let encerrou = 0;
  const t0 = Date.now();
  const e = await rejeita(comLimite(new Promise(() => {}), 40, () => { encerrou++; }), 'SEM_RESPOSTA');
  assert.ok(Date.now() - t0 >= 35 && Date.now() - t0 < 1000);
  assert.equal(encerrou, 1);
  assert.equal(e.message, FRASES_OCR.SEM_RESPOSTA);
  // resultado que chega depois do estouro é ignorado, e o encerramento que lança não esconde o erro
  let tarde!: (v: number) => void;
  const p = comLimite(new Promise<number>(r => { tarde = r; }), 20, () => { throw new Error('falha ao encerrar'); });
  await rejeita(p, 'SEM_RESPOSTA'); tarde(1); await dormir(5);
  for (const ms of [0, -1, NaN, Infinity]) assert.throws(() => comLimite(Promise.resolve(1), ms), (x: unknown) => x instanceof ErroOcr);
});

await test('comLimite: o temporizador é limpo quando a promessa termina antes (o processo não fica preso)', async () => {
  const antes = (process as unknown as { getActiveResourcesInfo(): string[] }).getActiveResourcesInfo().filter(r => r === 'Timeout').length;
  await comLimite(Promise.resolve(1), 60_000);
  await comLimite(Promise.reject(new Error('y')), 60_000).catch(nada);
  const depois = (process as unknown as { getActiveResourcesInfo(): string[] }).getActiveResourcesInfo().filter(r => r === 'Timeout').length;
  assert.equal(depois, antes);
});

await test('limiteDaPagina: cresce com o tamanho da imagem e tem teto', () => {
  const a150 = limiteDaPagina(1240, 1754), a200 = limiteDaPagina(1654, 2339), a300 = limiteDaPagina(2480, 3508);
  assert.ok(a150 < a200 && a200 < a300);
  assert.ok(a150 >= 60_000 && a300 <= 300_000);
  assert.equal(limiteDaPagina(4000, 4000), 300_000);
  assert.equal(limiteDaPagina(0, 0), 60_000);
});

await test('erros: frases em pt-BR, texto técnico só no detalhe, falta de memória reconhecida', () => {
  const e = comoErroOcr('Error: Network error while fetching https://localhost/vendor/tessdata/por.traineddata. Response code: 404');
  assert.equal(e.codigo, 'INTERNO'); assert.equal(e.message, FRASES_OCR.INTERNO); assert.match(e.detalhe ?? '', /404/);
  assert.doesNotMatch(e.message, /fetch|https|404/);
  assert.equal(comoErroOcr(new Error('RuntimeError: memory access out of bounds')).codigo, 'SEM_MEMORIA');
  assert.equal(comoErroOcr('Aborted(OOM)').codigo, 'SEM_MEMORIA');
  const mesmo = new ErroOcr('CANCELADO'); assert.equal(comoErroOcr(mesmo), mesmo);
  assert.equal(comoErroOcr({ message: 'evento do worker' }).detalhe, 'evento do worker');
  // pt-BR: cada frase é uma frase completa, com palavra funcional do português e sem termo técnico ou inglês
  for (const f of Object.values(FRASES_OCR)) {
    assert.match(f, /^[A-ZÁÉÍÓÚÃÕÇ].*\.$/u, `frase completa: ${f}`);
    assert.match(f, /\b(o|a|de|do|da|não|foi|para|em|um|uma|pelo|original)\b/iu, `palavra do português: ${f}`);
    assert.doesNotMatch(f, /error|worker|tesseract|wasm|the |\bfail/i, `sem inglês ou termo técnico: ${f}`);
  }
  assert.ok((comoErroOcr('x'.repeat(5000)).detalhe ?? '').length <= 300);
});

/* ============================== motor com biblioteca de mentira ============================== */

interface Fita { criados: number; terminados: number; crus: number; crusTerminados: number; chamadas: { imagem: unknown; opcoes: Record<string, unknown>; saida: Record<string, boolean> }[]; opcoesVistas: ChamadaCreateWorker['opcoes'][]; args: unknown[][] }
type Modo = 'ok' | 'criacao-pendurada' | 'idioma-falha' | 'pagina-pendurada' | 'pagina-falha';
function ambienteDeMentira(modo: Modo, limites?: AmbienteOcr['limites']): { amb: AmbienteOcr; fita: Fita; modo: (m: Modo) => void } {
  const fita: Fita = { criados: 0, terminados: 0, crus: 0, crusTerminados: 0, chamadas: [], opcoesVistas: [], args: [] };
  let atual = modo;
  class WorkerDeMentira { url: string; constructor(url: string) { this.url = url; fita.crus++; } terminate() { fita.crusTerminados++; } }
  const escopo: { Worker?: unknown } = { Worker: WorkerDeMentira };
  const lib: BibliotecaTesseract = {
    createWorker(idiomas, oem, opcoes) {
      fita.criados++; fita.opcoesVistas.push(opcoes); fita.args.push([idiomas, oem]);
      new (escopo.Worker as typeof WorkerDeMentira)(opcoes.workerPath);       // como o spawnWorker da biblioteca: síncrono
      if (atual === 'criacao-pendurada') return new Promise(() => {});
      if (atual === 'idioma-falha') { setTimeout(() => opcoes.errorHandler('Error: Network error while fetching .../por.traineddata. Response code: 404'), 5); return new Promise(() => {}); }
      const w = {
        async recognize(imagem: Blob, o: Record<string, unknown>, saida: Record<string, boolean>) {
          fita.chamadas.push({ imagem, opcoes: o, saida });
          if (atual === 'pagina-pendurada') return new Promise<never>(() => {});
          if (atual === 'pagina-falha') { opcoes.errorHandler('RuntimeError: memory access out of bounds'); throw 'RuntimeError: memory access out of bounds'; }
          opcoes.logger({ status: 'recognizing text', progress: 0.5 }); opcoes.logger({ status: 'recognizing text', progress: 0.3 }); opcoes.logger({ status: 'recognizing text', progress: 1 });
          return { data: paginaDeMentira() };
        },
        async terminate() { fita.terminados++; },
      };
      return (async () => {
        opcoes.logger({ status: 'loading tesseract core', progress: 0 }); opcoes.logger({ status: 'loading tesseract core', progress: 1 });
        opcoes.logger({ status: 'loading language traineddata', progress: 0.5 }); opcoes.logger({ status: 'initializing api', progress: 1 });
        await dormir(2);
        return w;
      })();
    },
  };
  return { amb: { base: 'https://localhost/', carregar: async () => lib, escopo, limites }, fita, modo: m => { atual = m; } };
}
const png = (l = 1654, a = 2339) => new Blob([pngFalso(l, a)], { type: 'image/png' });

await test('motor: cria o worker UMA vez com as opções obrigatórias, reconhece e devolve a página convertida', async () => {
  const { amb, fita } = ambienteDeMentira('ok');
  const motor = criarMotorOcr(amb);
  assert.equal(motor.ativo, false);
  const eventos: string[] = [];
  const p1 = await motor.reconhecer(png(), { dpi: 200, progresso: p => eventos.push(`${p.fase}:${p.fracao.toFixed(2)}`) });
  const p2 = await motor.reconhecer(png(1240, 1754), { dpi: 150 });
  assert.equal(fita.criados, 1, 'worker reaproveitado entre páginas');
  assert.deepEqual(fita.args[0], [['por', 'eng'], 1]);
  conferirOpcoes({ idiomas: ['por', 'eng'], oem: 1, opcoes: fita.opcoesVistas[0] }, 'https://localhost/');
  assert.equal(p1.palavras.length, 8); assert.equal(p1.largura, 1654); assert.equal(p1.dpi, 200); assert.equal(p2.dpi, 150); assert.equal(p2.largura, 1240);
  assert.deepEqual(fita.chamadas[0].saida, { text: true, blocks: true }, 'só texto e blocos: sem hOCR, TSV, PDF nem imagens');
  assert.deepEqual(fita.chamadas[0].opcoes, { user_defined_dpi: '200' });
  assert.ok(fita.chamadas[0].imagem instanceof Blob);
  assert.equal(motor.paginas, 2); assert.equal(motor.ativo, true);
  // progresso: fases em ordem, nunca anda para trás dentro da fase, termina em 1
  const prep = eventos.filter(e => e.startsWith('preparando')).map(e => +e.split(':')[1]);
  const rec = eventos.filter(e => e.startsWith('reconhecendo')).map(e => +e.split(':')[1]);
  assert.ok(prep.length >= 2 && rec.length >= 2);
  assert.deepEqual(prep, [...prep].sort((a, b) => a - b)); assert.deepEqual(rec, [...rec].sort((a, b) => a - b));
  assert.equal(prep.at(-1), 1); assert.equal(rec[0], 0); assert.equal(rec.at(-1), 1);
  assert.ok(eventos.findIndex(e => e.startsWith('reconhecendo')) > eventos.findIndex(e => e.startsWith('preparando')));
  motor.encerrar(); motor.encerrar();
  assert.equal(motor.ativo, false);
  assert.equal(fita.terminados, 1); assert.equal(fita.crusTerminados, 1);
  assert.equal((amb.escopo.Worker as { name: string }).name, 'WorkerDeMentira', 'o construtor Worker original volta ao lugar');
});

await test('motor: opção endireitar liga o rotateAuto; chamadas simultâneas entram em fila, na ordem', async () => {
  const { amb, fita } = ambienteDeMentira('ok');
  const motor = criarMotorOcr(amb);
  const [a, b, c] = await Promise.all([motor.reconhecer(png(), { dpi: 150 }), motor.reconhecer(png(), { dpi: 200, endireitar: true }), motor.reconhecer(png(), { dpi: 300 })]);
  assert.deepEqual([a.dpi, b.dpi, c.dpi], [150, 200, 300]);
  assert.equal(fita.criados, 1);
  assert.deepEqual(fita.chamadas.map(x => x.opcoes), [{ user_defined_dpi: '150' }, { user_defined_dpi: '200', rotateAuto: true }, { user_defined_dpi: '300' }]);
  motor.encerrar();
});

await test('motor: recusa texto, endereço, data: URL, BMP e imagem gigante ANTES de criar o worker', async () => {
  const { amb, fita } = ambienteDeMentira('ok');
  const motor = criarMotorOcr(amb);
  for (const ruim of ['https://exemplo.com/pagina.png', 'data:image/png;base64,AAAA', '/arquivo.png', '', null, undefined, 42, {}, { width: 100, height: 100 }]) {
    await rejeita(motor.reconhecer(ruim as unknown as ImagemOcr, { dpi: 200 }), 'INVALIDO');
  }
  const bmp = new Uint8Array(64); bmp.set([0x42, 0x4d]);
  await rejeita(motor.reconhecer(new Blob([bmp], { type: 'image/png' }), { dpi: 200 }), 'INVALIDO');     // tipo declarado mente; os bytes mandam
  await rejeita(motor.reconhecer(new Blob([bmp], { type: 'image/bmp' }), { dpi: 200 }), 'INVALIDO');
  await rejeita(motor.reconhecer(png(60000, 60000), { dpi: 200 }), 'SEM_MEMORIA');
  await rejeita(motor.reconhecer(png(), { dpi: 0 }), 'INVALIDO');
  await rejeita(motor.reconhecer(png(), { dpi: NaN }), 'INVALIDO');
  assert.equal(fita.criados, 0); assert.equal(fita.chamadas.length, 0); assert.equal(motor.ativo, false);
});

await test('motor: createWorker pendurado para sempre (E-C2) → tempo-limite, worker órfão ENCERRADO, e o motor se recupera', async () => {
  const { amb, fita, modo } = ambienteDeMentira('criacao-pendurada', { inicializacaoMs: 40 });
  const motor = criarMotorOcr(amb);
  const t0 = Date.now();
  const e = await rejeita(motor.reconhecer(png(), { dpi: 200 }), 'SEM_RESPOSTA');
  assert.ok(Date.now() - t0 < 1500);
  assert.equal(e.message, FRASES_OCR.SEM_RESPOSTA);
  assert.equal(fita.crus, 1); assert.equal(fita.crusTerminados, 1, 'o Worker criado pela biblioteca foi alcançado e encerrado');
  assert.equal(motor.ativo, false);
  modo('ok');
  assert.equal((await motor.reconhecer(png(), { dpi: 200 })).palavras.length, 8, 'a tentativa seguinte cria um worker novo');
  assert.equal(fita.criados, 2);
  motor.encerrar();
  assert.equal(fita.crusTerminados, 2);
});

await test('motor: falha na carga do idioma chega pelo errorHandler → rejeita na hora (sem esperar o tempo-limite) e encerra', async () => {
  const { amb, fita } = ambienteDeMentira('idioma-falha', { inicializacaoMs: 30_000 });
  const motor = criarMotorOcr(amb);
  const t0 = Date.now();
  const e = await rejeita(motor.preparar(), 'INTERNO');
  assert.ok(Date.now() - t0 < 1000, 'não esperou os 30 s');
  assert.match(e.detalhe ?? '', /404/); assert.equal(e.message, FRASES_OCR.INTERNO);
  assert.equal(fita.crusTerminados, 1); assert.equal(motor.ativo, false);
});

await test('motor: página que não termina → tempo-limite da página, worker encerrado; a próxima página usa um worker novo', async () => {
  const { amb, fita, modo } = ambienteDeMentira('pagina-pendurada');
  const motor = criarMotorOcr(amb);
  await rejeita(motor.reconhecer(png(), { dpi: 200, limiteMs: 40 }), 'SEM_RESPOSTA');
  assert.equal(fita.terminados, 1); assert.equal(fita.crusTerminados, 1); assert.equal(motor.ativo, false); assert.equal(motor.paginas, 0);
  modo('ok');
  await motor.reconhecer(png(), { dpi: 200, limiteMs: 5000 });
  assert.equal(fita.criados, 2); assert.equal(motor.paginas, 1);
  motor.encerrar();
});

await test('motor: cancelar pelo sinal encerra o worker no meio da página; sinal já abortado nem começa', async () => {
  const { amb, fita } = ambienteDeMentira('pagina-pendurada');
  const motor = criarMotorOcr(amb);
  const ctl = new AbortController();
  const p = motor.reconhecer(png(), { dpi: 200, sinal: ctl.signal });
  await dormir(20); assert.equal(fita.chamadas.length, 1, 'a página estava em andamento');
  ctl.abort();
  const e = await rejeita(p, 'CANCELADO');
  assert.equal(e.message, FRASES_OCR.CANCELADO);
  assert.equal(fita.terminados, 1); assert.equal(fita.crusTerminados, 1); assert.equal(motor.ativo, false);
  const antes = fita.criados;
  await rejeita(motor.reconhecer(png(), { dpi: 200, sinal: ctl.signal }), 'CANCELADO');
  await rejeita(motor.preparar({ sinal: ctl.signal }), 'CANCELADO');
  assert.equal(fita.criados, antes);
});

await test('motor: encerrar() no meio do trabalho rejeita com CANCELADO (não deixa promessa pendurada)', async () => {
  const { amb, fita } = ambienteDeMentira('pagina-pendurada');
  const motor = criarMotorOcr(amb);
  const p = motor.reconhecer(png(), { dpi: 200 });
  const fila = motor.reconhecer(png(), { dpi: 200, limiteMs: 30 });
  await dormir(20);
  motor.encerrar();
  await rejeita(p, 'CANCELADO');
  await rejeita(fila, 'CANCELADO');          // quem estava na fila é cancelado: não cria worker novo depois do encerramento
  assert.equal(fita.criados, 1, 'a página da fila não recriou worker');
  assert.equal(fita.crus, fita.crusTerminados, 'nenhum worker ficou vivo');
  assert.equal(motor.ativo, false);
  const { amb: amb2, fita: fita2 } = ambienteDeMentira('criacao-pendurada', { inicializacaoMs: 30_000 });
  const motor2 = criarMotorOcr(amb2);
  const prep = motor2.preparar();
  await dormir(10); assert.equal(motor2.ativo, true, 'já existe um worker nascendo');
  motor2.encerrar();
  await rejeita(prep, 'CANCELADO');
  assert.equal(fita2.crusTerminados, 1); assert.equal(motor2.ativo, false);
});

await test('motor: erro do worker numa página vira ErroOcr (falta de memória reconhecida) e o worker é trocado', async () => {
  const { amb, fita, modo } = ambienteDeMentira('pagina-falha');
  const motor = criarMotorOcr(amb);
  const e = await rejeita(motor.reconhecer(png(), { dpi: 300 }), 'SEM_MEMORIA');
  assert.equal(e.message, FRASES_OCR.SEM_MEMORIA);
  assert.equal(fita.terminados, 1); assert.equal(motor.ativo, false);
  modo('ok');
  await motor.reconhecer(png(), { dpi: 150 });
  assert.equal(fita.criados, 2);
  motor.encerrar();
});

await test('motor: o worker é trocado a cada N páginas (o heap do wasm só cresce)', async () => {
  const { amb, fita } = ambienteDeMentira('ok', { reciclarAposPaginas: 2 });
  const motor = criarMotorOcr(amb);
  for (let i = 0; i < 5; i++) await motor.reconhecer(png(), { dpi: 200 });
  assert.equal(fita.criados, 3, '5 páginas, 2 por worker');
  assert.equal(fita.terminados, 2); assert.equal(motor.paginas, 5); assert.equal(motor.ativo, true);
  motor.encerrar();
  assert.equal(fita.terminados, 3); assert.equal(fita.crus, fita.crusTerminados);
  assert.equal(LIMITES_OCR.reciclarAposPaginas, 25);
});

await test('motor: opções adulteradas no caminho são barradas (base estranha não cria worker fora da origem)', async () => {
  const { amb, fita } = ambienteDeMentira('ok');
  // a base do app decide a origem; o que NÃO pode é o worker sair dela
  const motor = criarMotorOcr({ ...amb, base: 'https://localhost/pasta/index.html' });
  await motor.reconhecer(png(), { dpi: 200 });
  assert.equal(fita.opcoesVistas[0].workerPath, 'https://localhost/pasta/vendor/tesseract/worker.min.js');
  motor.encerrar();
  await rejeita(criarMotorOcr({ ...amb, base: 'isto não é url' }).preparar().catch(e => { throw comoErroOcr(e); }), 'INTERNO');
});

await test('capturarWorker: guarda o Worker criado dentro da chamada, devolve o construtor e funciona sem Worker', () => {
  class W { static vivos = 0; url: string; constructor(url: string) { this.url = url; W.vivos++; } terminate() { W.vivos--; } }
  const escopo: { Worker?: unknown } = { Worker: W };
  const r = capturarWorker(escopo, () => { new (escopo.Worker as typeof W)('a.js'); return 5; });
  assert.equal(r.valor, 5); assert.ok(r.worker instanceof W); assert.equal(escopo.Worker, W);
  r.worker!.terminate(); assert.equal(W.vivos, 0);
  assert.throws(() => capturarWorker(escopo, () => { throw new Error('quebrou'); }), /quebrou/);
  assert.equal(escopo.Worker, W, 'devolve o construtor mesmo com erro');
  assert.deepEqual(capturarWorker({}, () => 1), { valor: 1, worker: null });
  assert.equal(capturarWorker(escopo, () => 2).worker, null, 'nada criado, nada capturado');
});

console.log(`\nconvert-ocr: ${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);

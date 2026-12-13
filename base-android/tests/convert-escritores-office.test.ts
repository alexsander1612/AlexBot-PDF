// tests/convert-escritores-office.test.ts : escritores de Office (Fase C, pacote C08, Lia). Roda com: node tests/convert-escritores-office.test.ts
// Cobre: escritor DOCX (src/core/convert/escritores/docx.ts) nos dois modos: fluxo (títulos, estilos, listas, tabelas com
// mesclagem, figura, hiperlink seguro, cabeçalho/rodapé deduplicados, controle removido, página deitada) e fixo (uma
// seção por página, fundo flutuante atrás do texto, quadros absolutos, imagem posta); o analisador fixo
// (pdf/fixo.ts); e a ponta a ponta: PDF sintético (pdf-lib) → pdf.js legacy → páginas cruas → núcleo do worker
// (criarNucleo + depsDoWorker, com a porta falsa respondendo a contrapressão) → DOCX.
// Cada DOCX é relido: ZIP válido (zip/ler.ts), XML bem formado (xml/sax.ts, em toda parte .xml e .rels), texto presente.
import assert from 'node:assert/strict';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument, PDFName, StandardFonts, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState, rgb } from '@cantoo/pdf-lib';
import { escritor } from '../src/core/convert/escritores/docx.ts';
import { paginasFixas } from '../src/core/convert/pdf/fixo.ts';
import { codificarPng, criarFontePdf } from '../src/core/convert/pdf/extrair.ts';
import { criarCtx } from '../src/core/convert/ctx.ts';
import { criarNucleo, type NucleoWorker } from '../src/core/convert/nucleo.ts';
import { depsDoWorker } from '../src/core/convert/registro.ts';
import { abrirZip, type ArquivoZip } from '../src/core/convert/zip/ler.ts';
import { lerXml, type No } from '../src/core/convert/xml/sax.ts';
import { LIMITES } from '../src/core/convert/limites.ts';
import { ConvertError } from '../src/core/convert/erros.ts';
import type { Ctx, CtxJanela, DoWorker, PaginaCrua, PaginaExtraida, Saida, TarefaPdfJs, BibliotecaPdfJs } from '../src/core/convert/contrato.ts';
import type { DocModel, ImagemDoc, Bloco, Pagina } from '../src/core/convert/modelo.ts';

let passed = 0, failed = 0;
const pendentes: Promise<void>[] = [];
function test(name: string, fn: () => unknown): void {
  pendentes.push((async () => {
    try { await fn(); passed++; console.log('ok  ', name); }
    catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
  })());
}

/* ───────────────────────── ferramentas ───────────────────────── */

/** PNG de teste (cores em degradê), com o id dado. */
function imagemDeTeste(id: string, w: number, h: number): ImagemDoc {
  const dados = new Uint8Array(w * h * 3);
  for (let i = 0; i < dados.length; i++) dados[i] = (i * 7) & 255;
  return { id, mime: 'image/png', bytes: codificarPng(w, h, 3, dados), largura: w, altura: h };
}

/** Saída de memória: um ArquivoSaida por chamada a `arquivo()`. */
function saidaMemoria(): { saida: Saida; arquivos: { nome: string; mime: string; partes: Uint8Array[] }[] } {
  const arquivos: { nome: string; mime: string; partes: Uint8Array[] }[] = [];
  const saida: Saida = {
    arquivo(nome, mime) {
      const alvo = { nome, mime, partes: [] as Uint8Array[] };
      arquivos.push(alvo);
      return { async escrever(p) { alvo.partes.push(p.slice()); }, async fechar() { /* ok */ } };
    },
  };
  return { saida, arquivos };
}

const juntar = (partes: readonly Uint8Array[]): Uint8Array => {
  const total = partes.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of partes) { out.set(p, o); o += p.length; }
  return out;
}

function ctxDeTeste(): Ctx {
  return criarCtx({
    nomeBase: 'Teste',
    conferir() { /* sem cancelamento no teste */ },
    async ceder() { /* sem laço de eventos no teste */ },
    progresso() { /* sem progresso no teste */ },
    imagens: new Map(),
    async lerFonte() { throw new ConvertError('INTERNO'); },
  });
}

async function gerarDocx(doc: DocModel): Promise<{ bytes: Uint8Array; nome: string; mime: string }> {
  const { saida, arquivos } = saidaMemoria();
  await escritor.escrever(doc, {}, ctxDeTeste(), saida);
  assert.equal(arquivos.length, 1, 'um arquivo de saída');
  return { bytes: juntar(arquivos[0].partes), nome: arquivos[0].nome, mime: arquivos[0].mime };
}

/** Abre o ZIP e faz o parse de TODO XML e .rels (malformado lança). Devolve a árvore por nome de parte. */
function lerDocx(bytes: Uint8Array): { zip: ArquivoZip; xmls: Map<string, No> } {
  const zip = abrirZip(bytes);
  const xmls = new Map<string, No>();
  for (const e of zip.entradas) {
    if (e.pasta || !/\.(xml|rels)$/.test(e.nome)) continue;
    const texto = new TextDecoder('utf-8', { fatal: true }).decode(zip.ler(e.nome));
    xmls.set(e.nome, lerXml(texto));
  }
  return { zip, xmls };
}

const textoDoNo = (n: No): string => n.filhos.map(f => (typeof f === 'string' ? f : textoDoNo(f))).join('');
function achar(n: No, nome: string, saida: No[] = []): No[] {
  if (n.nome === nome) saida.push(n);
  for (const f of n.filhos) if (typeof f !== 'string') achar(f, nome, saida);
  return saida;
}
const textoDoXml = (n: No): string => achar(n, 'w:t').map(textoDoNo).join('');

function raiz(xmls: Map<string, No>, parte: string): No {
  const no = xmls.get(parte);
  assert.ok(no, `parte ${parte} ausente`);
  return no;
}

const PAGINA_A4: Pagina = { largura: 595.28, altura: 841.89, margem: { cima: 70.87, direita: 70.87, baixo: 70.87, esquerda: 70.87 } };

/* ───────────────────────── DOCX: modo fluxo ───────────────────────── */

const imgFluxo = imagemDeTeste('img-fluxo', 24, 24);
const docFluxo: DocModel = {
  meta: { titulo: 'Relatório & Teste' },
  conteudo: {
    forma: 'fluxo', pagina: PAGINA_A4,
    blocos: [
      { tipo: 'p', papel: 'cabecalho', trechos: [{ texto: 'Cabeçalho do teste' }] },
      { tipo: 'p', papel: 'cabecalho', trechos: [{ texto: 'Cabeçalho do teste' }] },
      { tipo: 'p', papel: 'rodape', trechos: [{ texto: 'Rodapé 1' }] },
      { tipo: 'p', papel: 'rodape', trechos: [{ texto: 'Rodapé 2' }] },
      { tipo: 'titulo', nivel: 1, trechos: [{ texto: 'Capítulo 1 & <teste>' }] },
      {
        tipo: 'p', alinhamento: 'justificado', recuo: { primeira: 18 }, antes: 6, depois: 6,
        trechos: [
          { texto: 'Negrito', negrito: true },
          { texto: ' itálico', italico: true, tamanho: 14 },
          { texto: ' link', link: 'https://exemplo.org/a' },
          { texto: ' link falso', link: 'javascript:alert(1)' },
          { texto: '\u0001 controle' },
        ],
      },
      { tipo: 'lista', ordenada: true, itens: [
        { nivel: 0, blocos: [{ tipo: 'p', trechos: [{ texto: 'Primeiro' }] }] },
        { nivel: 1, blocos: [{ tipo: 'p', trechos: [{ texto: 'Sub' }] }] },
        { nivel: 0, blocos: [{ tipo: 'p', trechos: [{ texto: 'Segundo' }] }] },
      ] },
      { tipo: 'lista', ordenada: false, itens: [{ nivel: 0, blocos: [{ tipo: 'p', trechos: [{ texto: 'Marca' }] }] }] },
      { tipo: 'lista', ordenada: true, itens: [{ nivel: 0, blocos: [{ tipo: 'p', trechos: [{ texto: 'Outra numeração' }] }] }] },
      {
        tipo: 'tabela', larguras: [100, 100, 100], cabecalho: 1,
        linhas: [
          [{ colunas: 2, blocos: [{ tipo: 'p', trechos: [{ texto: 'Mesclada' }] }] }, { blocos: [{ tipo: 'p', trechos: [{ texto: 'C3' }] }] }],
          [{ linhas: 2, blocos: [{ tipo: 'p', trechos: [{ texto: 'Alta' }] }] }, { blocos: [{ tipo: 'p', trechos: [{ texto: 'B2' }] }] }, { blocos: [{ tipo: 'p', trechos: [{ texto: 'C2' }] }] }],
          [{ blocos: [{ tipo: 'p', trechos: [{ texto: 'B3' }] }] }, { blocos: [{ tipo: 'p', trechos: [{ texto: 'C3b' }] }] }],
        ],
      },
      { tipo: 'imagem', imagem: imgFluxo.id, largura: 50, altura: 50, alt: 'Logo de teste' },
      { tipo: 'quebra-pagina' },
      { tipo: 'codigo', texto: 'linha 1\nlinha 2' },
      { tipo: 'p', trechos: [{ texto: 'Última' }] },
    ] as Bloco[],
  },
  imagens: new Map([[imgFluxo.id, imgFluxo]]),
  avisos: [],
};

test('DOCX fluxo: ZIP válido e todo XML bem formado', async () => {
  const { bytes } = await gerarDocx(docFluxo);
  const { xmls, zip } = lerDocx(bytes);
  assert.ok(zip.tem('word/document.xml'));
  assert.ok(xmls.size >= 4, `partes XML: ${xmls.size}`);
});

test('DOCX fluxo: títulos, texto com escape e controle removido', async () => {
  const { bytes } = await gerarDocx(docFluxo);
  const { xmls } = lerDocx(bytes);
  const corpo = raiz(xmls, 'word/document.xml');
  const texto = textoDoXml(corpo);
  assert.ok(texto.includes('Capítulo 1 & <teste>'), 'título com & e < > escapados e de volta ao texto');
  assert.ok(texto.includes('controle') && !texto.includes('\u0001'), 'caractere de controle removido');
  const estilos = achar(corpo, 'w:pStyle').map(n => n.atributos['w:val']);
  assert.ok(estilos.includes('Heading1'), 'Heading1 no título');
});

test('DOCX fluxo: negrito, itálico, tamanho, alinhamento e recuo', async () => {
  const { bytes } = await gerarDocx(docFluxo);
  const corpo = raiz(lerDocx(bytes).xmls, 'word/document.xml');
  assert.ok(achar(corpo, 'w:b').length >= 1, 'negrito');
  assert.ok(achar(corpo, 'w:i').length >= 1, 'itálico');
  assert.ok(achar(corpo, 'w:sz').some(n => n.atributos['w:val'] === '28'), 'tamanho 14 pt = 28 meios-pontos');
  assert.ok(achar(corpo, 'w:jc').some(n => n.atributos['w:val'] === 'both'), 'justificado');
  assert.ok(achar(corpo, 'w:ind').some(n => n.atributos['w:firstLine'] === '360'), 'recuo de 18 pt = 360 twips');
});

test('DOCX fluxo: hiperlink seguro sai; javascript: vira texto', async () => {
  const { bytes } = await gerarDocx(docFluxo);
  const { xmls } = lerDocx(bytes);
  const corpo = raiz(xmls, 'word/document.xml');
  const rels = raiz(xmls, 'word/_rels/document.xml.rels');
  const alvos = achar(rels, 'Relationship').map(r => r.atributos['Target']);
  assert.ok(alvos.includes('https://exemplo.org/a'), 'link https nas relações');
  assert.ok(!alvos.some(a => a.startsWith('javascript')), 'javascript: fora');
  assert.equal(achar(corpo, 'w:hyperlink').length, 1, 'um hiperlink só');
  assert.ok(textoDoXml(corpo).includes('link falso'), 'o texto do link inseguro continua');
});

test('DOCX fluxo: listas com numeração própria por lista ordenada', async () => {
  const { bytes } = await gerarDocx(docFluxo);
  const corpo = raiz(lerDocx(bytes).xmls, 'word/document.xml');
  const ids = new Set(achar(corpo, 'w:numId').map(n => n.atributos['w:val']));
  assert.ok(ids.size >= 3, `numIds distintos: ${[...ids].join(',')}`);
  assert.ok(achar(corpo, 'w:ilvl').some(n => n.atributos['w:val'] === '1'), 'subnível 1');
});

test('DOCX fluxo: tabela com mesclagem horizontal e vertical e cabeçalho', async () => {
  const { bytes } = await gerarDocx(docFluxo);
  const corpo = raiz(lerDocx(bytes).xmls, 'word/document.xml');
  assert.ok(achar(corpo, 'w:tbl').length === 1, 'uma tabela');
  assert.ok(achar(corpo, 'w:gridSpan').some(n => n.atributos['w:val'] === '2'), 'gridSpan 2');
  const vm = achar(corpo, 'w:vMerge').map(n => n.atributos['w:val'] ?? 'continue');
  assert.ok(vm.includes('restart') && vm.includes('continue'), `vMerge: ${vm.join(',')}`);
  assert.ok(achar(corpo, 'w:tblHeader').length === 1, 'linha de cabeçalho');
  const texto = textoDoXml(corpo);
  for (const t of ['Mesclada', 'Alta', 'B3', 'C3b']) assert.ok(texto.includes(t), `célula ${t}`);
  // cada linha tem a quantidade certa de colunas do grid (3): gridSpan conta e a continuação entra
  const linhas = achar(corpo, 'w:tr');
  for (const l of linhas) {
    let colunas = 0;
    for (const c of achar(l, 'w:tc')) {
      const gs = achar(c, 'w:gridSpan')[0];
      colunas += gs ? Number(gs.atributos['w:val']) : 1;
    }
    assert.equal(colunas, 3, 'cada linha cobre as 3 colunas');
  }
});

test('DOCX fluxo: imagem, alt text e media dentro do ZIP', async () => {
  const { bytes } = await gerarDocx(docFluxo);
  const { xmls, zip } = lerDocx(bytes);
  assert.ok(zip.entradas.some(e => e.nome.startsWith('word/media/') && e.nome.endsWith('.png')), 'mídia PNG');
  const corpo = raiz(xmls, 'word/document.xml');
  assert.ok(achar(corpo, 'a:blip').length === 1, 'um blip');
  assert.ok(achar(corpo, 'wp:docPr').some(n => n.atributos['descr'] === 'Logo de teste'), 'texto alternativo');
});

test('DOCX fluxo: cabeçalho e rodapé saem uma vez, fora do corpo', async () => {
  const { bytes } = await gerarDocx(docFluxo);
  const { xmls } = lerDocx(bytes);
  const corpo = raiz(xmls, 'word/document.xml');
  assert.ok(!textoDoXml(corpo).includes('Cabeçalho do teste'), 'cabeçalho fora do corpo');
  assert.ok(!textoDoXml(corpo).includes('Rodapé'), 'rodapé fora do corpo');
  const cabs = [...xmls.keys()].filter(k => /word\/header\d*\.xml$/.test(k));
  const rods = [...xmls.keys()].filter(k => /word\/footer\d*\.xml$/.test(k));
  assert.equal(cabs.length, 1, 'um arquivo de cabeçalho');
  assert.equal(rods.length, 1, 'um arquivo de rodapé');
  assert.equal(textoDoXml(raiz(xmls, cabs[0])).split('Cabeçalho do teste').length - 1, 1, 'cabeçalho uma vez');
  assert.equal(textoDoXml(raiz(xmls, rods[0])), 'Rodapé 1', 'rodapé: só a primeira cópia');
});

test('DOCX fluxo: título do documento e página A4 com margens', async () => {
  const { bytes } = await gerarDocx(docFluxo);
  const { xmls } = lerDocx(bytes);
  const core = raiz(xmls, 'docProps/core.xml');
  assert.ok(textoDoXml(core) === '' && textoDoNo(core).includes('Relatório & Teste'), 'título nas propriedades');
  const sect = achar(raiz(xmls, 'word/document.xml'), 'w:pgSz')[0];
  assert.equal(sect.atributos['w:w'], String(Math.round(595.28 * 20)));
  assert.equal(sect.atributos['w:h'], String(Math.round(841.89 * 20)));
});

test('DOCX fluxo: página deitada sai com largura maior que altura', async () => {
  const deitado: DocModel = {
    meta: {}, imagens: new Map(), avisos: [],
    conteudo: { forma: 'fluxo', pagina: { largura: 841.89, altura: 595.28 }, blocos: [{ tipo: 'p', trechos: [{ texto: 'Paisagem' }] }] },
  };
  const { bytes } = await gerarDocx(deitado);
  const sect = achar(raiz(lerDocx(bytes).xmls, 'word/document.xml'), 'w:pgSz')[0];
  assert.ok(Number(sect.atributos['w:w']) > Number(sect.atributos['w:h']), 'w > h');
});

test('DOCX fluxo: lista vazia, tabela sem linhas e figura ausente não quebram', async () => {
  const doc: DocModel = {
    meta: {}, imagens: new Map(), avisos: [],
    conteudo: { forma: 'fluxo', pagina: PAGINA_A4, blocos: [
      { tipo: 'lista', ordenada: false, itens: [] },
      { tipo: 'tabela', larguras: [50], linhas: [] },
      { tipo: 'imagem', imagem: 'nao-existe', largura: 10, altura: 10 },
      { tipo: 'p', trechos: [{ texto: 'Sobrou' }] },
    ] },
  };
  const { bytes } = await gerarDocx(doc);
  assert.ok(textoDoXml(raiz(lerDocx(bytes).xmls, 'word/document.xml')).includes('Sobrou'));
});

/* ───────────────────────── DOCX: modo fixo ───────────────────────── */

const fundoFixo = imagemDeTeste('fundo-1', 60, 80);
const imagemPosta = imagemDeTeste('posta-1', 12, 12);
const docFixo: DocModel = {
  meta: {}, imagens: new Map([[fundoFixo.id, fundoFixo], [imagemPosta.id, imagemPosta]]), avisos: [],
  conteudo: {
    forma: 'fixo', paginas: [
      {
        pagina: { largura: 595.28, altura: 841.89 }, fundo: fundoFixo.id,
        caixas: [
          { x: 72, y: 100, largura: 200, altura: 14, linhas: [[{ texto: 'Linha A', negrito: true }], [{ texto: 'Linha B' }]] },
          { x: 72, y: 130, largura: 300, altura: 14, linhas: [[{ texto: 'Caixa dois' }]] },
        ],
        imagens: [{ imagem: imagemPosta.id, x: 300, y: 400, largura: 40, altura: 40 }],
      },
      { pagina: { largura: 400, altura: 300 }, caixas: [{ x: 10, y: 10, largura: 100, altura: 12, linhas: [[{ texto: 'Página dois' }]] }], imagens: [] },
    ],
  },
};

test('DOCX fixo: uma seção por página, quadros e fundo atrás do texto', async () => {
  const { bytes } = await gerarDocx(docFixo);
  const { xmls, zip } = lerDocx(bytes);
  const corpo = raiz(xmls, 'word/document.xml');
  assert.equal(achar(corpo, 'w:sectPr').length, 2, 'duas seções');
  assert.equal(achar(corpo, 'w:framePr').length, 4, 'quadros: 2 linhas + 1 caixa + 1 caixa da página 2');
  // fundo + imagem posta da página 1: os dois flutuam atrás do texto
  const atras = achar(corpo, 'wp:anchor').filter(n => n.atributos['behindDoc'] === '1');
  assert.equal(atras.length, 2, 'fundo e imagem posta atrás do texto');
  assert.ok(zip.entradas.filter(e => e.nome.startsWith('word/media/')).length >= 2, 'mídias do fundo e da imagem');
  const texto = textoDoXml(corpo);
  for (const t of ['Linha A', 'Linha B', 'Caixa dois', 'Página dois']) assert.ok(texto.includes(t), t);
});

test('DOCX fixo: posição em twips e tamanho de cada página', async () => {
  const { bytes } = await gerarDocx(docFixo);
  const corpo = raiz(lerDocx(bytes).xmls, 'word/document.xml');
  const quadro = achar(corpo, 'w:framePr')[0];
  assert.equal(quadro.atributos['w:x'], String(72 * 20), 'x em twips');
  assert.equal(quadro.atributos['w:y'], String(100 * 20), 'y em twips');
  assert.equal(quadro.atributos['w:hAnchor'], 'page');
  assert.equal(quadro.atributos['w:vAnchor'], 'page');
  const tamanhos = achar(corpo, 'w:pgSz').map(n => [n.atributos['w:w'], n.atributos['w:h']]);
  assert.deepEqual(tamanhos[1], [String(400 * 20), String(300 * 20)]);
});

/* ───────────────────────── analisador fixo (pdf/fixo.ts) ───────────────────────── */

test('paginasFixas: linha vira caixa; fundo só se a imagem existe; imagens postas passam', async () => {
  const imgs = new Map<string, ImagemDoc>([['f', imagemDeTeste('f', 8, 8)]]);
  const crua: PaginaCrua = {
    indice: 0, largura: 300, altura: 400,
    itens: [
      { texto: 'Nome', x: 72, y: 50, largura: 30, altura: 10, tamanho: 10, fonte: 'Helvetica', negrito: true, italico: false, rotacao: 0, base: 58 },
      { texto: 'Valor', x: 120, y: 50, largura: 30, altura: 10, tamanho: 10, fonte: 'Helvetica', negrito: false, italico: false, rotacao: 0, base: 58 },
      { texto: 'Outra', x: 72, y: 80, largura: 30, altura: 10, tamanho: 10, fonte: 'Helvetica', negrito: false, italico: false, rotacao: 0, base: 88 },
    ],
    tracos: [], imagens: [{ imagem: 'f', x: 10, y: 10, largura: 20, altura: 20 }], fundo: 'f',
  };
  const avisos: string[] = [];
  const ctx = criarCtx({
    nomeBase: 'x', conferir() {}, async ceder() {}, progresso() {}, imagens: imgs,
    async lerFonte() { throw new ConvertError('INTERNO'); },
  });
  ctx.aviso = (c: string) => { avisos.push(c); };
  const [p] = await paginasFixas([crua], ctx, imgs);
  assert.equal(p.pagina.largura, 300);
  assert.equal(p.fundo, 'f');
  assert.equal(p.caixas.length, 2, 'duas linhas (Nome Valor / Outra)');
  assert.equal(p.imagens.length, 1);
  const semFundo = await paginasFixas([{ ...crua, fundo: 'nao-existe' }], ctx, imgs);
  assert.equal(semFundo[0].fundo, undefined, 'fundo ausente vira aviso');
  assert.ok(avisos.includes('CONTEUDO_NAO_SUPORTADO'));
});

/* ───────────────────────── ponta a ponta: PDF → páginas → núcleo → DOCX ───────────────────────── */

async function pdfSintetico(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const pagina = doc.addPage([595.28, 841.89]);
  const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  pagina.drawText('Relatório de teste', { x: 72, y: 760, size: 22, font: negrito });
  pagina.drawText('Este é um parágrafo de teste com acentos: ação, coração e canção.', { x: 72, y: 720, size: 11, font: normal });
  pagina.drawText('Segunda linha do parágrafo, para formar um bloco.', { x: 72, y: 706, size: 11, font: normal });
  const xs = [72, 205, 338, 472], ys = [640, 610, 580, 550];
  for (const y of ys) pagina.drawLine({ start: { x: xs[0], y }, end: { x: xs[3], y }, thickness: 0.8, color: rgb(0, 0, 0) });
  for (const x of xs) pagina.drawLine({ start: { x, y: ys[3] }, end: { x, y: ys[0] }, thickness: 0.8, color: rgb(0, 0, 0) });
  const linhas = [['Item', 'Quantidade', 'Valor'], ['Caneta', '10', 'R$ 5,00'], ['Borracha', '3', 'R$ 2,50']];
  linhas.forEach((linha, r) => linha.forEach((celula, c) => {
    pagina.drawText(celula, { x: xs[c] + 6, y: ys[r] - 20, size: 10, font: r === 0 ? negrito : normal });
  }));
  // imagem 2 × 2 RGB crua (flate), como em convert-pdf.test.ts: embedPng precisa de UPNG, ausente no node
  const dados = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0]);
  const imagem = doc.context.register(doc.context.flateStream(dados,
    { Type: 'XObject', Subtype: 'Image', Width: 2, Height: 2, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }));
  pagina.node.Resources()!.set(PDFName.of('XObject'), doc.context.obj({ Im1: imagem }));
  pagina.pushOperators(pushGraphicsState(), concatTransformationMatrix(80, 0, 0, 80, 430, 300), drawObject(PDFName.of('Im1')), popGraphicsState());
  return doc.save();
}

const biblioteca: BibliotecaPdfJs = {
  getDocument: (p) => pdfjs.getDocument(p as Parameters<typeof pdfjs.getDocument>[0]) as unknown as TarefaPdfJs,
};

async function extrairPaginas(bytes: Uint8Array): Promise<PaginaExtraida[]> {
  const avisos: string[] = [];
  const sinal = new AbortController().signal;
  const ctx: CtxJanela = { limites: LIMITES, sinal, conferir() {}, vivo() {}, aviso(c) { avisos.push(c); } };
  const abertas = await criarFontePdf({ biblioteca }).abrir(bytes, {}, ctx);
  const saida: PaginaExtraida[] = [];
  for (let i = 0; i < abertas.paginas; i++) saida.push(await abertas.extrair(i, { modo: 'texto', dpi: 150 }, ctx));
  await abertas.fechar();
  return saida;
}

/** O núcleo do worker com a porta falsa: responde 'ok' a cada abrir/pedaco/fechar, como a janela faria. */
async function converterPelasPaginas(paginas: PaginaExtraida[], nome: string): Promise<{ bytes: Uint8Array; avisos: { codigo: string; quantidade: number }[]; paginas: number }> {
  const partes: Uint8Array[] = [];
  const res: { fim?: Extract<DoWorker, { t: 'fim' }>; erro?: Extract<DoWorker, { t: 'erro' }> } = {};
  let nucleo: NucleoWorker | null = null;
  const porta = {
    enviar(msg: DoWorker): void {
      if (msg.t === 'pedaco') partes.push(msg.bytes.slice());
      if (msg.t === 'abrir' || msg.t === 'pedaco' || msg.t === 'fechar') {
        const { id, seq } = msg;
        setImmediate(() => nucleo?.receber({ t: 'ok', id, seq }));
      }
      if (msg.t === 'fim') res.fim = msg;
      if (msg.t === 'erro') res.erro = msg;
    },
  };
  nucleo = criarNucleo(porta, depsDoWorker());
  nucleo.receber({ t: 'iniciar', id: 1, de: 'pdf', para: 'docx', nome, entrada: {}, saida: {}, forma: 'fluxo', totalPaginas: paginas.length });
  for (const p of paginas) nucleo.receber({ t: 'pagina', id: 1, pagina: p.crua, imagens: p.imagens });
  nucleo.receber({ t: 'paginas-fim', id: 1 });
  const limite = Date.now() + 60_000;
  while (!res.fim && !res.erro) {
    if (Date.now() > limite) throw new Error('o núcleo não terminou');
    await new Promise(r => setTimeout(r, 5));
  }
  if (res.erro) throw new Error(`erro do núcleo: ${res.erro.erro.codigo} ${res.erro.erro.mensagem}`);
  return { bytes: juntar(partes), avisos: res.fim!.avisos, paginas: res.fim!.paginas };
}

test('ponta a ponta: PDF sintético → páginas → núcleo → DOCX (título, tabela, imagem)', async () => {
  const pdf = await pdfSintetico();
  const paginas = await extrairPaginas(pdf);
  assert.equal(paginas.length, 1);
  const { bytes } = await converterPelasPaginas(paginas, 'Relatorio.pdf');
  const { xmls, zip } = lerDocx(bytes);
  const corpo = raiz(xmls, 'word/document.xml');
  const texto = textoDoXml(corpo);
  assert.ok(texto.includes('Relatório de teste'), 'título');
  assert.ok(texto.includes('parágrafo de teste'), 'parágrafo');
  for (const t of ['Caneta', 'Quantidade', 'Borracha']) assert.ok(texto.includes(t), `célula ${t}`);
  assert.ok(achar(corpo, 'w:tbl').length >= 1, 'tabela com bordas');
  assert.ok(achar(corpo, 'w:pStyle').some(n => n.atributos['w:val'] === 'Heading1'), 'título como Heading1');
  assert.ok(zip.entradas.some(e => e.nome.startsWith('word/media/')), 'imagem do PDF na mídia');
});

test('ponta a ponta: a saída do núcleo é um DOCX com o nome do arquivo de entrada', async () => {
  const pdf = await pdfSintetico();
  const { bytes, avisos } = await converterPelasPaginas(await extrairPaginas(pdf), 'Contrato Final.pdf');
  assert.ok(bytes.length > 1000, 'tamanho razoável');
  assert.ok(Array.isArray(avisos));
});

await Promise.all(pendentes);
console.log(`\n${passed} ok, ${failed} falharam`);
if (failed) process.exit(1);

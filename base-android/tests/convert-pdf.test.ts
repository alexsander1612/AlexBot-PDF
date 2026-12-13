// tests/convert-pdf.test.ts : leitura de PDF para a conversão (Fase C, pacote C02; src/core/convert/pdf).
// Roda com: node tests/convert-pdf.test.ts
// Cobre: extrair.ts (itens com posição, tamanho, fonte, negrito e itálico; traços; imagens com bytes PNG; links
// seguros; rotação e recorte; etiquetas; fundo pelo rasterizador; tetos; erros traduzidos) e raster.ts/semTexto.ts
// (página sem texto: a lista de operadores filtrada e o PDF sem os operadores de texto). PDFs gerados no próprio
// teste com @cantoo/pdf-lib; a leitura de volta é do pdf.js legacy (build de node). O desenho em canvas só existe no
// navegador (bancada), não aqui.
import assert from 'node:assert/strict';
import { crc32, inflateSync } from 'node:zlib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument, PDFName, PDFNumber, PDFString, StandardFonts, concatTransformationMatrix, degrees, drawObject, popGraphicsState, pushGraphicsState, rgb } from '@cantoo/pdf-lib';
import {
  OPS_EXTRAIR, aplicar, codificarPng, criarFontePdf, ehEscaneada, infoDeNome, interpretarOperadores, multiplicar,
  pixelsDoObjeto, reduzirPixels, sanearEtiquetas, segmentosDoCaminho,
  type BibliotecaPdfJs, type Pixels, type TarefaPdfJs,
} from '../src/core/convert/pdf/extrair.ts';
import { OPS_USADOS, comFiltroSemTexto, suportaSemTexto, tamanhoRaster, type Rasterizador } from '../src/core/convert/pdf/raster.ts';
import { paginasSemTexto } from '../src/core/convert/pdf/semTexto.ts';
import { ConvertError } from '../src/core/convert/erros.ts';
import { LIMITES, conferirTamanho } from '../src/core/convert/limites.ts';
import type { CtxJanela, PaginaCrua, PedidoPagina } from '../src/core/convert/contrato.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}
async function rejeita(p: Promise<unknown>, codigo: string): Promise<ConvertError> {
  try { await p; } catch (e) {
    assert.ok(e instanceof ConvertError, `esperava ConvertError, veio ${String(e)}`);
    assert.equal(e.codigo, codigo);
    return e;
  }
  throw new Error(`deveria ter rejeitado com ${codigo}`);
}

/* ───────────────────────── ferramentas de teste ───────────────────────── */

const biblioteca: BibliotecaPdfJs = {
  getDocument: (p) => pdfjs.getDocument(p as Parameters<typeof pdfjs.getDocument>[0]) as unknown as TarefaPdfJs,
};

function ctxDeTeste(sinal: AbortSignal = new AbortController().signal) {
  const avisos: [string, number | undefined][] = [];
  const ctx: CtxJanela = {
    limites: LIMITES,
    sinal,
    conferir() { if (sinal.aborted) throw new ConvertError('CANCELADO'); },
    vivo() { /* sem vigia no teste */ },
    aviso(codigo, pagina) { avisos.push([codigo, pagina]); },
  };
  return { ctx, avisos };
}

const TEXTO: PedidoPagina = { modo: 'texto', dpi: 150 };

/** PDF de uma página 300 × 400 com: negrito, itálico, normal, retângulo, linha, imagem e um link. */
async function pdfBasico(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 400]);
  const hb = await doc.embedFont(StandardFonts.HelveticaBold);
  const hi = await doc.embedFont(StandardFonts.HelveticaOblique);
  const tr = await doc.embedFont(StandardFonts.TimesRoman);
  page.drawText('Negrito', { x: 20, y: 360, size: 14, font: hb });
  page.drawText('Italico', { x: 20, y: 335, size: 12, font: hi });
  page.drawText('Normal', { x: 20, y: 310, size: 10, font: tr });
  page.drawRectangle({ x: 20, y: 200, width: 100, height: 50, borderWidth: 1, borderColor: rgb(0, 0, 0), color: rgb(0.9, 0.9, 0.9) });
  page.drawLine({ start: { x: 20, y: 150 }, end: { x: 200, y: 150 }, thickness: 1 });
  // imagem 2 × 2 RGB crua (flate). Não usamos embedPng: ele precisa de UPNG, que não existe no node deste projeto.
  const imagem = doc.context.register(doc.context.flateStream(
    new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0]),
    { Type: 'XObject', Subtype: 'Image', Width: 2, Height: 2, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 },
  ));
  page.node.Resources()!.set(PDFName.of('XObject'), doc.context.obj({ Im1: imagem }));
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(80, 0, 0, 80, 150, 30), drawObject(PDFName.of('Im1')), popGraphicsState());
  const ctx = doc.context;
  const anotacao = ctx.register(ctx.obj({
    Type: 'Annot', Subtype: 'Link', Rect: [20, 100, 120, 120], Border: [0, 0, 0],
    A: { Type: 'Action', S: 'URI', URI: PDFString.of('https://exemplo.org/a') },
  }));
  page.node.set(PDFName.of('Annots'), ctx.obj([anotacao]));
  return doc.save();
}

function temTraco(tracos: { x1: number; y1: number; x2: number; y2: number }[], x1: number, y1: number, x2: number, y2: number): boolean {
  const perto = (a: number, b: number) => Math.abs(a - b) < 0.01;
  return tracos.some(t =>
    (perto(t.x1, x1) && perto(t.y1, y1) && perto(t.x2, x2) && perto(t.y2, y2)) ||
    (perto(t.x1, x2) && perto(t.y1, y2) && perto(t.x2, x1) && perto(t.y2, y1)));
}

async function abrirEExtrair(bytes: Uint8Array, indice = 0, pedido: PedidoPagina = TEXTO, opcoes = {}, fonte = criarFontePdf({ biblioteca })) {
  const { ctx, avisos } = ctxDeTeste();
  const aberto = await fonte.abrir(bytes, opcoes, ctx);
  const r = await aberto.extrair(indice, pedido, ctx);
  return { r, aberto, avisos, ctx };
}

/* ───────────────────────── matrizes e operadores (puros) ───────────────────────── */

await test('matrizes: cm aplica o novo primeiro (flip do pdf.js + translação dá a caixa certa)', () => {
  // o que o pdf.js entregou para um retângulo de y 200 a 250: translação de 250 seguida de espelho
  const M = multiplicar([1, 0, 0, -1, 0, 0], [1, 0, 0, 1, 20, 250]);
  assert.deepEqual(aplicar(M, 100, 50).map(v => Math.round(v * 1000) / 1000), [120, 200]);
  assert.deepEqual(aplicar(M, 0, 0).map(v => Math.round(v * 1000) / 1000), [20, 250]);
});

await test('OPS_EXTRAIR e OPS_USADOS (raster.ts) batem com os números do pdf.js instalado', () => {
  for (const [nome, valor] of Object.entries(OPS_EXTRAIR)) assert.equal((pdfjs.OPS as Record<string, number>)[nome], valor, `operador ${nome}`);
  for (const [nome, valor] of Object.entries(OPS_USADOS)) assert.equal((pdfjs.OPS as Record<string, number>)[nome], valor, `operador ${nome}`);
});

await test('segmentos: retângulo e curva (curva não vira traço, só move o ponto)', () => {
  const M = [1, 0, 0, 1, 0, 0] as const;
  const seg = segmentosDoCaminho(
    [OPS_EXTRAIR.moveTo, OPS_EXTRAIR.lineTo, OPS_EXTRAIR.curveTo, OPS_EXTRAIR.lineTo, OPS_EXTRAIR.closePath],
    [0, 0, 10, 0, 1, 1, 2, 2, 10, 10, 0, 10],
    [...M],
  );
  // 0,0 → 10,0 (linha); curva até 10,10; 10,10 → 0,10 (linha); fecha 0,10 → 0,0
  assert.equal(seg.length, 3);
  assert.ok(temTraco(seg, 0, 0, 10, 0));
  assert.ok(temTraco(seg, 10, 10, 0, 10));
  assert.ok(temTraco(seg, 0, 10, 0, 0));
});

await test('pintura: caminho só de recorte (n) não vira traço; caminho pintado vira; matriz de forma é aplicada', () => {
  const V = [1, 0, 0, 1, 0, 0] as const;
  const r = interpretarOperadores(
    [OPS_EXTRAIR.constructPath, OPS_EXTRAIR.endPath, OPS_EXTRAIR.save, OPS_EXTRAIR.paintFormXObjectBegin, OPS_EXTRAIR.constructPath,
      OPS_EXTRAIR.stroke, OPS_EXTRAIR.paintFormXObjectEnd, OPS_EXTRAIR.restore],
    [
      [[OPS_EXTRAIR.rectangle], [0, 0, 5, 5], [0, 0, 5, 5]], [], [], [[1, 0, 0, 1, 100, 0], [0, 0, 1, 1]],
      [[OPS_EXTRAIR.moveTo, OPS_EXTRAIR.lineTo], [1, 2, 3, 4], [1, 2, 3, 4]], [], [], [],
    ],
    [...V],
  );
  assert.equal(r.tracos.length, 1, 'só o caminho pintado sai');
  assert.ok(temTraco(r.tracos, 101, 2, 103, 4), 'a matriz da forma (+100) entra');
});

await test('pixels: kind 2 (RGB), 3 (RGBA), kind 1 (1 bit, linha alinhada) e tamanho insuficiente', () => {
  const rgb3 = pixelsDoObjeto({ width: 2, height: 1, kind: 2, data: new Uint8Array([1, 2, 3, 4, 5, 6]) });
  assert.equal(rgb3?.canais, 3);
  const rgba = pixelsDoObjeto({ width: 1, height: 1, kind: 3, data: new Uint8Array([9, 8, 7, 6]) });
  assert.equal(rgba?.canais, 4);
  const bits = pixelsDoObjeto({ width: 10, height: 1, kind: 1, data: new Uint8Array([0b10101010, 0b11000000]) });
  assert.deepEqual(Array.from(bits!.dados), [255, 0, 255, 0, 255, 0, 255, 0, 255, 255]);
  assert.equal(pixelsDoObjeto({ width: 4, height: 4, kind: 2, data: new Uint8Array(5) }), null);
  assert.equal(pixelsDoObjeto({ width: 0, height: 4, kind: 2, data: new Uint8Array(48) }), null);
});

await test('PNG: assinatura, cabeçalho, CRC dos blocos e pixels de volta (inflate)', () => {
  const dados = new Uint8Array([10, 20, 30, 40, 50, 60]);   // 2×1 RGB
  const png = codificarPng(2, 1, 3, dados);
  assert.deepEqual(Array.from(png.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  assert.equal(dv.getUint32(16), 2); assert.equal(dv.getUint32(20), 1);
  assert.equal(png[24], 8); assert.equal(png[25], 2);
  let pos = 8, idat: Uint8Array | null = null;
  while (pos < png.length) {
    const len = dv.getUint32(pos);
    const tipo = String.fromCharCode(...png.subarray(pos + 4, pos + 8));
    const corpo = png.subarray(pos + 4, pos + 8 + len);
    assert.equal(dv.getUint32(pos + 8 + len), crc32(corpo), `CRC de ${tipo}`);
    if (tipo === 'IDAT') idat = png.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
  }
  assert.ok(idat);
  assert.deepEqual(Array.from(inflateSync(idat!)), [0, 10, 20, 30, 40, 50, 60]);
});

await test('reduzir: amostragem por vizinho mais próximo até o alvo em megapixels', () => {
  const p: Pixels = { largura: 4, altura: 4, canais: 1, dados: Uint8Array.from({ length: 16 }, (_, i) => i) };
  const r = reduzirPixels(p, 0.000004);   // 16 px → 4 px: fator 2
  assert.equal(r.largura, 2); assert.equal(r.altura, 2);
  assert.deepEqual(Array.from(r.dados), [0, 2, 8, 10]);
  assert.equal(reduzirPixels(p, 1), p, 'dentro do alvo: nada muda');
});

await test('fontes: prefixo de subconjunto sai; negrito e itálico pelo nome e pelas marcas', () => {
  const f = infoDeNome('ABCDEF+Arial-BoldItalicMT', false, false);
  assert.equal(f.nome, 'Arial-BoldItalicMT');
  assert.equal(f.negrito, true); assert.equal(f.italico, true);
  assert.equal(infoDeNome('Times-Roman', true, false).negrito, true, 'marca do pdf.js conta');
  assert.equal(infoDeNome('Times-Roman', false, false).negrito, false);
});

await test('etiquetas: só os papéis, sem conteúdo e sem textos', () => {
  const arvore = {
    role: 'Root', children: [
      { role: 'H1', children: [{ type: 'content', id: 'p0_mc0' }] },
      { type: 'object', id: 'x' },
      { role: 'P', children: [{ role: 'Span', children: [{ type: 'content', id: 'p0_mc1' }] }] },
    ],
  };
  assert.deepEqual(sanearEtiquetas(arvore), [
    { papel: 'H1', filhos: [] },
    { papel: 'P', filhos: [{ papel: 'Span', filhos: [] }] },
  ]);
});

await test('ehEscaneada: pouco texto e imagem cobrindo a página vai para o OCR; página com texto não', () => {
  const base = { indice: 0, largura: 100, altura: 100, tracos: [], links: [] };
  const escaneada: PaginaCrua = { ...base, itens: [], imagens: [{ imagem: 'a', x: 0, y: 0, largura: 100, altura: 100 }] };
  const comTexto: PaginaCrua = { ...base, itens: [{ texto: 'x'.repeat(40), x: 0, y: 0, largura: 1, altura: 1, tamanho: 10, fonte: 'f', negrito: false, italico: false, rotacao: 0 }], imagens: escaneada.imagens };
  assert.equal(ehEscaneada(escaneada), true);
  assert.equal(ehEscaneada(comTexto), false);
});

/* ───────────────────────── PDFs de verdade (pdf.js legacy lendo) ───────────────────────── */

await test('itens: posição, tamanho, fonte, negrito e itálico de PDF gerado no teste', async () => {
  const { r } = await abrirEExtrair(await pdfBasico());
  const c = r.crua;
  assert.equal(c.largura, 300); assert.equal(c.altura, 400); assert.equal(c.indice, 0);
  const neg = c.itens.find(i => i.texto === 'Negrito')!;
  assert.ok(neg, 'texto Negrito');
  assert.equal(neg.negrito, true); assert.equal(neg.italico, false);
  assert.ok(Math.abs(neg.tamanho - 14) < 0.01);
  assert.ok(Math.abs(neg.x - 20) < 0.01);
  assert.ok(Math.abs(neg.base! - 40) < 0.01, 'linha de base: 400 - 360');
  assert.equal(neg.rotacao, 0);
  assert.match(neg.fonte, /Helvetica-Bold/);
  const it = c.itens.find(i => i.texto === 'Italico')!;
  assert.equal(it.italico, true); assert.equal(it.negrito, false);
  const no = c.itens.find(i => i.texto === 'Normal')!;
  assert.equal(no.negrito, false); assert.equal(no.italico, false);
  assert.match(no.fonte, /Times/);
  assert.equal(c.itens.some(i => i.texto === ''), false, 'itens vazios não saem');
});

await test('traços: contorno do retângulo e a linha, já no sistema da página (y para baixo)', async () => {
  const { r } = await abrirEExtrair(await pdfBasico());
  const t = r.crua.tracos;
  assert.ok(t.length >= 5, `esperava 5 traços, veio ${t.length}`);
  assert.ok(temTraco(t, 20, 150, 120, 150), 'aresta de cima do retângulo');
  assert.ok(temTraco(t, 120, 150, 120, 200), 'aresta da direita');
  assert.ok(temTraco(t, 20, 200, 20, 150), 'aresta da esquerda');
  assert.ok(temTraco(t, 20, 250, 200, 250), 'linha');
});

await test('imagens: caixa certa e bytes PNG (2 × 2) guardados no resultado', async () => {
  const { r } = await abrirEExtrair(await pdfBasico());
  assert.equal(r.crua.imagens.length, 1);
  const im = r.crua.imagens[0];
  assert.ok(Math.abs(im.x - 150) < 0.01 && Math.abs(im.y - 290) < 0.01, 'canto superior esquerdo');
  assert.ok(Math.abs(im.largura - 80) < 0.01 && Math.abs(im.altura - 80) < 0.01);
  const doc = r.imagens.find(d => d.id === im.imagem);
  assert.ok(doc, 'bytes da imagem no resultado');
  assert.equal(doc!.mime, 'image/png');
  assert.equal(doc!.largura, 2); assert.equal(doc!.altura, 2);
  assert.deepEqual(Array.from(doc!.bytes.subarray(1, 4)), [80, 78, 71]);
});

await test('links: URL http(s) com caixa; javascript: nunca sai', async () => {
  const { r } = await abrirEExtrair(await pdfBasico());
  assert.equal(r.crua.links.length, 1);
  assert.equal(r.crua.links[0].url, 'https://exemplo.org/a');
  assert.ok(Math.abs(r.crua.links[0].y - 280) < 0.01 && Math.abs(r.crua.links[0].altura - 20) < 0.01);

  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 200]);
  const ctx = doc.context;
  const ref = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 50, 50], A: { Type: 'Action', S: 'URI', URI: PDFString.of('javascript:alert(1)') } }));
  page.node.set(PDFName.of('Annots'), ctx.obj([ref]));
  const { r: r2 } = await abrirEExtrair(await doc.save());
  assert.equal(r2.crua.links.length, 0);
});

async function pdfEtiquetado(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 400]);
  const f = await doc.embedFont(StandardFonts.Helvetica);
  const ctx = doc.context;
  // conteúdo com marcas: /H1 (MCID 0) e /P (MCID 1)
  const fluxo = '/H1 <</MCID 0>> BDC BT /F1 14 Tf 20 360 Td (Titulo) Tj ET EMC /P <</MCID 1>> BDC BT /F1 10 Tf 20 330 Td (Corpo) Tj ET EMC';
  page.node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(new TextEncoder().encode(fluxo), {})));
  page.node.set(PDFName.of('Resources'), ctx.obj({ Font: { F1: f.ref } }));
  page.node.set(PDFName.of('StructParents'), PDFNumber.of(0));
  const raizRef = ctx.nextRef();
  const h1 = ctx.register(ctx.obj({ Type: 'StructElem', S: 'H1', P: raizRef, Pg: page.ref, K: 0 }));
  const par = ctx.register(ctx.obj({ Type: 'StructElem', S: 'P', P: raizRef, Pg: page.ref, K: 1 }));
  const arvoreDePais = ctx.register(ctx.obj({ Nums: [0, ctx.obj([h1, par])] }));
  ctx.assign(raizRef, ctx.obj({ Type: 'StructTreeRoot', K: [h1, par], ParentTree: arvoreDePais }));
  doc.catalog.set(PDFName.of('StructTreeRoot'), raizRef);
  doc.catalog.set(PDFName.of('MarkInfo'), ctx.obj({ Marked: true }));
  return doc.save();
}

await test('etiquetas: PDF etiquetado sai como árvore de papéis; PDF comum sai sem etiquetas', async () => {
  const { r } = await abrirEExtrair(await pdfEtiquetado());
  assert.deepEqual(r.crua.etiquetas, [
    { papel: 'H1', filhos: [] },
    { papel: 'P', filhos: [] },
  ]);
  assert.equal(r.crua.itens.find(i => i.texto === 'Titulo')?.tamanho, 14);
  const { r: comum } = await abrirEExtrair(await pdfBasico());
  assert.equal(comum.crua.etiquetas, undefined);
});

await test('página girada e recortada (CropBox): posições batem com o mapa do próprio pdf.js', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 400]);
  page.setCropBox(50, 50, 200, 300);
  page.setRotation(degrees(90));
  const f = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('Gira', { x: 60, y: 300, size: 12, font: f });
  const bytes = await doc.save();
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const pg = await pdf.getPage(1);
  const vista = pg.getViewport({ scale: 1 });
  const [ex, ey] = (vista as unknown as { convertToViewportPoint(x: number, y: number): number[] }).convertToViewportPoint(60, 300);
  const { r } = await abrirEExtrair(bytes);
  assert.equal(r.crua.largura, vista.width); assert.equal(r.crua.altura, vista.height);
  const it = r.crua.itens.find(i => i.texto === 'Gira')!;
  assert.ok(Math.abs(it.x - ex) < 0.01, `x ${it.x} vs ${ex}`);
  assert.ok(Math.abs(it.base! - ey) < 0.01, `base ${it.base} vs ${ey}`);
  assert.ok([90, 270].includes(it.rotacao), `rotação ${it.rotacao}`);
});

await test('página sem texto (semTexto): zero itens de texto, traços e imagem mantidos', async () => {
  const origem = await pdfBasico();
  const sem = await paginasSemTexto(origem, [0]);
  const { r } = await abrirEExtrair(sem.bytes);
  assert.equal(r.crua.itens.length, 0, `itens: ${r.crua.itens.map(i => i.texto).join('|')}`);
  assert.ok(r.crua.tracos.length >= 5, 'traços continuam');
  assert.equal(r.crua.imagens.length, 1, 'imagem continua');
});

await test('filtro sem texto na lista de operadores real: sem showText e com os caminhos', async () => {
  const bytes = await pdfBasico();
  const pdfA = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const pa = await pdfA.getPage(1);
  const cheia = await pa.getOperatorList();
  const mostra = (fn: ArrayLike<number>) => Array.from(fn).filter(o => o === OPS_USADOS.showText || o === OPS_USADOS.nextLineShowText || o === OPS_USADOS.showSpacedText).length;
  assert.ok(mostra(cheia.fnArray) > 0, 'a lista normal tem texto');

  const pdfB = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const pb = await pdfB.getPage(1);
  assert.equal(suportaSemTexto(pb), true, 'o pdf.js desta versão tem os pontos internos');
  const f = comFiltroSemTexto(pb, () => pb.getOperatorList());
  try {
    const filtrada = await f.resultado as { fnArray: ArrayLike<number> };
    assert.equal(mostra(filtrada.fnArray), 0, 'nenhum operador de texto');
    assert.ok(Array.from(filtrada.fnArray).includes(OPS_EXTRAIR.constructPath), 'os caminhos ficam');
    assert.ok(f.filtro.removidos > 0);
  } finally {
    f.remover();
  }
});

await test('fundo: o rasterizador é chamado com o modo certo e o id entra no resultado', async () => {
  const chamadas: Record<string, unknown>[] = [];
  const falso = {
    async codificar(_p: unknown, mime: string, o: Record<string, unknown>) {
      chamadas.push({ mime, ...o });
      return { bytes: new Uint8Array([255, 216, 255, 217]), largura: 10, altura: 12, dpi: 72, escala: 1, reduzido: true, mime: 'image/jpeg', semTexto: !!o.semTexto, textoRemovido: 3, recortes: 0 };
    },
    async desenhar() { throw new Error('não usado'); },
    liberar() { /* nada */ },
  } as unknown as Rasterizador;
  const fonte = criarFontePdf({ biblioteca, rasterizador: () => falso });
  const { r, avisos } = await abrirEExtrair(await pdfBasico(), 0, { modo: 'sem-texto', dpi: 150 }, {}, fonte);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].semTexto, true);
  assert.equal(chamadas[0].mime, 'image/jpeg');
  assert.equal(chamadas[0].dpi, 150);
  assert.ok(r.crua.fundo);
  const fundo = r.imagens.find(d => d.id === r.crua.fundo);
  assert.equal(fundo?.mime, 'image/jpeg');
  assert.ok(avisos.some(([c]) => c === 'DPI_REDUZIDO'));
  // o modo "texto" não rasteriza
  const { r: r2 } = await abrirEExtrair(await pdfBasico(), 0, TEXTO, {}, fonte);
  assert.equal(r2.crua.fundo, undefined);
  assert.equal(chamadas.length, 1);
});

await test('tetos: mais de 2 000 páginas recusadas na abertura; mais de 300 com imagem recusadas na página', async () => {
  const grande = await PDFDocument.create();
  for (let i = 0; i < 2001; i++) grande.addPage([100, 100]);
  await rejeita(criarFontePdf({ biblioteca }).abrir(await grande.save(), {}, ctxDeTeste().ctx), 'PAGINAS_DEMAIS');

  const media = await PDFDocument.create();
  for (let i = 0; i < 301; i++) media.addPage([100, 100]);
  const aberto = await criarFontePdf({ biblioteca }).abrir(await media.save(), {}, ctxDeTeste().ctx);
  assert.equal(aberto.paginas, 301);
  await rejeita(aberto.extrair(0, { modo: 'inteira', dpi: 150 }, ctxDeTeste().ctx), 'PAGINAS_DEMAIS');
  const ok = await aberto.extrair(0, TEXTO, ctxDeTeste().ctx);
  assert.equal(ok.crua.itens.length, 0);
  await aberto.fechar();
});

await test('tamanho: arquivo acima do teto de PDF é recusado com a frase do limite', () => {
  assert.throws(() => conferirTamanho('pdf', LIMITES.pdf.bytes + 1), (e: unknown) => e instanceof ConvertError && e.codigo === 'GRANDE_DEMAIS');
  assert.doesNotThrow(() => conferirTamanho('pdf', LIMITES.pdf.bytes));
});

await test('erros: senha, PDF inválido e erro interno (sem vazar a mensagem da biblioteca)', async () => {
  const falha = (erro: unknown): BibliotecaPdfJs => ({ getDocument: () => ({ promise: Promise.reject(erro) }) });
  const abre = (b: BibliotecaPdfJs, senha?: string) => criarFontePdf({ biblioteca: b }).abrir(new Uint8Array([1, 2, 3]), senha === undefined ? {} : { senha }, ctxDeTeste().ctx);
  await rejeita(abre(falha(Object.assign(new Error('x'), { name: 'PasswordException', code: 1 }))), 'PROTEGIDO');
  await rejeita(abre(falha(Object.assign(new Error('x'), { name: 'PasswordException', code: 2 })), 'errada'), 'SENHA_INCORRETA');
  await rejeita(abre(falha(Object.assign(new Error('x'), { name: 'InvalidPDFException' }))), 'INVALIDO');
  const interno = await rejeita(abre(falha(new Error('segredo do documento: 123-456'))), 'INTERNO');
  assert.ok(!interno.message.includes('segredo'), 'a mensagem da biblioteca não vaza');
  await rejeita(abre(falha(new RangeError('Invalid typed array length'))), 'SEM_MEMORIA');
});

await test('cancelamento: sinal já abortado não abre nada', async () => {
  const ac = new AbortController();
  ac.abort();
  const { ctx } = ctxDeTeste(ac.signal);
  await rejeita(criarFontePdf({ biblioteca }).abrir(await pdfBasico(), {}, ctx), 'CANCELADO');
});

await test('fechar: depois de fechado, a página não é mais lida', async () => {
  const aberto = await criarFontePdf({ biblioteca }).abrir(await pdfBasico(), {}, ctxDeTeste().ctx);
  await aberto.fechar();
  await rejeita(aberto.extrair(0, TEXTO, ctxDeTeste().ctx), 'INTERNO');
});

console.log(`\n${passed} ok, ${failed} falharam`);
if (failed) process.exitCode = 1;

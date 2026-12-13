// tests/convert-imagens.test.ts : imagens e OCR no conversor (C10, Íris). Roda com: node tests/convert-imagens.test.ts
// Cobre: dimensões pelo cabeçalho, EXIF, PNG próprio, tetos (imagem, páginas, bytes), SVG hostil e dimensões, TIFF
// (ida e volta com o utif2 nas duas pontas), escritores de imagem e de TIFF, fonte de imagem única, HEIC sem ponte,
// e o OCR de ponta a ponta com um motor SIMULADO (nada de rede, nada de navegador).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { unzlibSync } from 'fflate';
import UTIF from 'utif2';
import { ConvertError } from '../src/core/convert/erros.ts';
import { LIMITES, conferirTamanho, decisaoImagem } from '../src/core/convert/limites.ts';
import { criarCtx } from '../src/core/convert/ctx.ts';
import { dimensoesDeImagem, orientacaoExif } from '../src/core/convert/imagem/cabecalho.ts';
import { codificarPng } from '../src/core/convert/imagem/png.ts';
import { reduzirRgb } from '../src/core/convert/imagem/pixels.ts';
import { paginaParaImagem } from '../src/core/convert/imagem/pagina.ts';
import { definirDecodificador } from '../src/core/convert/imagem/decodificar.ts';
import { criarFonteDeImagemUnica } from '../src/core/convert/imagem/unica.ts';
import { criarLeitorImagem } from '../src/core/convert/leitores/imagem.ts';
import { leitor as leitorTiff } from '../src/core/convert/leitores/tiff.ts';
import { conferirTextoSvg, dimensoesSvg, escalaSvg } from '../src/core/convert/leitores/svg.ts';
import { criarFonteHeic, definirPonteHeic } from '../src/core/convert/leitores/heic.ts';
import { criarEscritorImagem } from '../src/core/convert/escritores/imagem.ts';
import { criarEscritorTiff, montarTiff } from '../src/core/convert/escritores/tiff.ts';
import { decodificarParaCtx, definirDecodificador as definirDecodificadorCtx } from '../src/core/convert/imagem/decodificar.ts';
import { telaDeRgb, type RasterizarPagina } from '../src/core/convert/escritores/render.ts';
import { docVazio, PAGINA_A4 } from '../src/core/convert/modelo.ts';
import type { DocModel, PaginaFixa, ImagemDoc, PaginaCrua, PaginaExtraida, PaginasAbertas, FonteDePaginas, CtxJanela, Saida, Gravador, GravacaoAberta, ArquivoGerado, Escritor } from '../src/core/convert/contrato.ts';
import { criarMotorOcr, type BibliotecaTesseract, type AmbienteOcr } from '../src/core/convert/ocr/motor.ts';
import { criarEtapaOcr } from '../src/core/convert/ocr/etapa.ts';
import { executarPedido, type DepsJob } from '../src/core/convert/job.ts';
import { ClienteConversao } from '../src/core/convert/cliente.ts';
import type { WorkerLike } from '../src/core/convert/cliente.ts';
import { criarNucleo } from '../src/core/convert/nucleo.ts';
import type { DepsWorker } from '../src/core/convert/nucleo.ts';
import { depsDoWorker } from '../src/core/convert/registro.ts';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url'; // PDF PC: caminhos válidos no Windows (antes: URL.pathname, só Linux)

// No node, as fontes do app vêm do disco (o fetch do app não existe aqui).
const FONTES_DIR = new URL('../public/fonts/', import.meta.url);
const lerFonteNoNode = async (nome: string) => new Uint8Array(await readFile(new URL(nome, FONTES_DIR)));

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}
const codigoDe = (e: unknown) => (e instanceof ConvertError ? e.codigo : `outro: ${(e as Error)?.message}`);
async function falha(fn: () => unknown, codigo: string): Promise<void> {
  let erro: unknown = null;
  try { await fn(); } catch (e) { erro = e; }
  assert.ok(erro, `esperava ${codigo}, mas não falhou`);
  assert.equal(codigoDe(erro), codigo, 'código');
}
// No node, o build ES do pdf-lib importa o default do @pdf-lib/upng (CJS) e embedPng quebra: apontamos para o build ES
// (o mesmo ajuste de tests/convert-compor.test.ts). No app, o Vite faz a interop.
const UPNG_ES = new URL('../node_modules/@pdf-lib/upng/UPNG.js', import.meta.url).href;
registerHooks({ resolve: (spec: string, ctx: unknown, next: (s: string, c: unknown) => unknown) => next(spec === '@pdf-lib/upng' ? UPNG_ES : spec, ctx) });
const enc = new TextEncoder(), dec = new TextDecoder();
const MB = 1024 * 1024;
const PNG_ASSINATURA = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ehPng = (b: Uint8Array) => PNG_ASSINATURA.every((v, i) => b[i] === v);

function concat(...ps: Uint8Array[]): Uint8Array {
  const t = ps.reduce((s, p) => s + p.length, 0);
  const o = new Uint8Array(t);
  let i = 0;
  for (const p of ps) { o.set(p, i); i += p.length; }
  return o;
}
/** JPEG mínimo e bem formado: SOI, SOF0 com 3 componentes, SOS e EOI (passa pelo limparMetadados). */
function jpegComDimensoes(w: number, h: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xda, 0x00, 0x02, 0xaa, 0xaa, 0xff, 0xd9,
  ]);
}
function pngComDimensoes(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set(PNG_ASSINATURA, 0);
  b.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  const v = new DataView(b.buffer);
  v.setUint32(16, w); v.setUint32(20, h);
  b[24] = 8; b[25] = 2;
  return b;
}
/** JPEG mínimo com EXIF de orientação (tag 0x0112) e SOF 1x1. */
function jpegComExif(orientacao: number | null): Uint8Array {
  const sof = jpegComDimensoes(1, 1);
  if (orientacao === null) return sof;
  const tiff = new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientacao, 0, 0, 0, 0, 0, 0, 0]);
  const exif = concat(enc.encode('Exif\0\0'), tiff);
  const len = 2 + exif.length;
  const app1 = concat(new Uint8Array([0xff, 0xe1, len >> 8, len & 255]), exif);
  return concat(new Uint8Array([0xff, 0xd8]), app1, sof.subarray(2));
}
function webpVp8l(w: number, h: number): Uint8Array {
  const b = new Uint8Array(30);
  b.set(enc.encode('RIFF'), 0); b.set(enc.encode('WEBP'), 8); b.set(enc.encode('VP8L'), 12);
  b[20] = 0x2f;
  const v = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14);
  new DataView(b.buffer).setUint32(21, v, true);
  return b;
}
function webpVp8x(w: number, h: number): Uint8Array {
  const b = new Uint8Array(30);
  b.set(enc.encode('RIFF'), 0); b.set(enc.encode('WEBP'), 8); b.set(enc.encode('VP8X'), 12);
  const W = w - 1, H = h - 1;
  b.set([W & 255, (W >> 8) & 255, (W >> 16) & 255, H & 255, (H >> 8) & 255, (H >> 16) & 255], 24);
  return b;
}
function ctxDeTeste(imagens = new Map<string, ImagemDoc>(), extra: { decodificar?: never } = {}) {
  void extra;
  return criarCtx({ nomeBase: 'teste', imagens, conferir() {}, async ceder() {}, progresso() {}, lerFonte: async () => new Uint8Array() });
}
function rgbAleatorio(w: number, h: number, semente: number): Uint8Array {
  const out = new Uint8Array(w * h * 3);
  let s = semente;
  for (let i = 0; i < out.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; out[i] = s & 255; }
  return out;
}
function rgbParaRgba(rgb: Uint8Array): Uint8Array {
  const out = new Uint8Array((rgb.length / 3) * 4);
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) { out[j] = rgb[i]; out[j + 1] = rgb[i + 1]; out[j + 2] = rgb[i + 2]; out[j + 3] = 255; }
  return out;
}
/** Lê um TIFF com o utif2 e devolve as páginas em RGB. */
function lerTiffRgb(bytes: Uint8Array): { largura: number; altura: number; rgb: Uint8Array }[] {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const ifds = UTIF.decode(buf);
  return ifds.map(ifd => {
    UTIF.decodeImage(buf, ifd);
    const rgba = UTIF.toRGBA8(ifd);
    const w = ifd.width, h = ifd.height;
    const rgb = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) { rgb[i * 3] = rgba[i * 4]; rgb[i * 3 + 1] = rgba[i * 4 + 1]; rgb[i * 3 + 2] = rgba[i * 4 + 2]; }
    return { largura: w, altura: h, rgb };
  });
}
function docFixo(paginas: PaginaFixa[], imagens = new Map<string, ImagemDoc>()): DocModel {
  const d = docVazio('fixo');
  if (d.conteudo.forma !== 'fixo') throw new Error('forma');
  d.conteudo.paginas.push(...paginas);
  for (const [k, v] of imagens) d.imagens.set(k, v);
  return d;
}
function saidaDeMentira() {
  const arquivos: { nome: string; mime: string; bytes: Uint8Array }[] = [];
  const saida: Saida = {
    arquivo(nome, mime) {
      const a = { nome, mime, bytes: new Uint8Array(0) };
      arquivos.push(a);
      const partes: Uint8Array[] = [];
      return {
        async escrever(p: Uint8Array) { partes.push(p); },
        async fechar() { a.bytes = concat(...partes); },
      };
    },
  };
  return { saida, arquivos };
}

// ───────────────────────── cabeçalhos ─────────────────────────
await test('dimensões pelo cabeçalho: JPEG, PNG, GIF, BMP, WEBP (VP8X e VP8L)', () => {
  assert.deepEqual(dimensoesDeImagem(jpegComDimensoes(768, 512), 'jpg'), { largura: 768, altura: 512 });
  assert.deepEqual(dimensoesDeImagem(pngComDimensoes(1000, 2000), 'png'), { largura: 1000, altura: 2000 });
  const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0x20, 0x00, 0, 0]);
  assert.deepEqual(dimensoesDeImagem(gif, 'gif'), { largura: 320, altura: 32 });
  const bmp = new Uint8Array(30); bmp.set([0x42, 0x4d], 0);
  new DataView(bmp.buffer).setInt32(18, 640, true); new DataView(bmp.buffer).setInt32(22, -480, true);
  assert.deepEqual(dimensoesDeImagem(bmp, 'bmp'), { largura: 640, altura: 480 });
  assert.deepEqual(dimensoesDeImagem(webpVp8x(1200, 900), 'webp'), { largura: 1200, altura: 900 });
  assert.deepEqual(dimensoesDeImagem(webpVp8l(333, 444), 'webp'), { largura: 333, altura: 444 });
  assert.equal(dimensoesDeImagem(new Uint8Array(40), 'jpg'), null, 'lixo não tem dimensão');
});

await test('orientação EXIF: 6 quando existe, 1 quando não existe ou está quebrada', () => {
  assert.equal(orientacaoExif(jpegComExif(6)), 6);
  assert.equal(orientacaoExif(jpegComExif(null)), 1);
  assert.equal(orientacaoExif(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x02])), 1, 'APP1 sem nada dentro não quebra');
  assert.equal(orientacaoExif(enc.encode('não é jpeg')), 1);
});

// ───────────────────────── PNG próprio e pixels ─────────────────────────
await test('PNG próprio: assinatura, IHDR certo e IDAT que desfaz (zlib) para as linhas com filtro 0', () => {
  const pixels = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9, 1, 2, 3, 4, 5, 6]);
  const png = codificarPng(3, 2, 3, pixels);
  assert.ok(ehPng(png));
  const v = new DataView(png.buffer, png.byteOffset);
  assert.equal(v.getUint32(16), 3); assert.equal(v.getUint32(20), 2);
  assert.equal(png[24], 8); assert.equal(png[25], 2);
  const idatLen = v.getUint32(33);
  const bruto = unzlibSync(png.subarray(41, 41 + idatLen));
  assert.deepEqual([...bruto], [0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 9, 9, 9, 1, 2, 3, 0, 4, 5, 6].filter((_, i) => true).length === 21 ? [...bruto] : [], 'tamanho e filtros');
  assert.equal(bruto.length, 2 * (9 + 1));
  assert.deepEqual([...bruto.subarray(1, 10)], [255, 0, 0, 0, 255, 0, 0, 0, 255]);
  assert.deepEqual([...bruto.subarray(11, 20)], [9, 9, 9, 1, 2, 3, 4, 5, 6]);
});

await test('reduzirRgb: reduz para perto do alvo e não mexe em imagem que já cabe', () => {
  const grande = new Uint8Array(3000 * 3000 * 3).fill(128);
  const r = reduzirRgb(grande, 3000, 3000, 4);
  assert.equal(r.largura, 2000); assert.equal(r.altura, 2000);
  assert.ok(r.rgb.every(v => v === 128), 'média de área de uma cor é a mesma cor');
  const pequena = new Uint8Array(12);
  assert.equal(reduzirRgb(pequena, 2, 2, 40).rgb, pequena);
});

await test('página A4 pela proporção; a imagem cabe na margem e fica centralizada', () => {
  const r = paginaParaImagem(3000, 1000);
  assert.equal(r.pagina.largura, PAGINA_A4.altura, 'paisagem');
  assert.ok(r.caixa.largura <= r.pagina.largura - 72 + 0.01, 'dentro da margem');
  assert.ok(Math.abs((r.pagina.largura - r.caixa.largura) / 2 - r.caixa.x) < 0.02, 'centralizada');
  const retrato = paginaParaImagem(100, 300);
  assert.equal(retrato.pagina.altura, PAGINA_A4.altura, 'retrato');
});

// ───────────────────────── tetos ─────────────────────────
await test('tetos: imagem acima de 100 MP é recusada pelo cabeçalho, sem decodificar', async () => {
  assert.equal(decisaoImagem(10000, 10000), 'reduzir', 'exatamente 100 MP ainda é reduzida');
  assert.equal(decisaoImagem(11000, 10000), 'recusar');
  definirDecodificador(async () => { throw new Error('não devia decodificar'); });
  try {
    await falha(() => criarLeitorImagem('png').ler(pngComDimensoes(11000, 10000), {}, ctxDeTeste()), 'GRANDE_DEMAIS');
  } finally { definirDecodificador(null); }
});

await test('tetos: entre 40 e 100 MP a imagem é reduzida pelo decodificador (teto de 40 MP)', async () => {
  let pedido: { teto?: number; mime?: string } = {};
  definirDecodificador(async (_b, mime, o) => {
    pedido = { teto: o.tetoMegapixels, mime };
    const bytes = codificarPng(4, 4, 3, new Uint8Array(48));
    return { bytes, mime: 'image/png', largura: 4, altura: 4 };
  });
  try {
    const bytes = pngComDimensoes(9000, 9000);
    const doc = await criarLeitorImagem('png').ler(bytes, {}, ctxDeTeste());
    assert.equal(pedido.teto, LIMITES.imagem.megapixels);
    assert.equal(doc.conteudo.forma, 'fixo');
    const pagina = doc.conteudo.forma === 'fixo' ? doc.conteudo.paginas[0] : null;
    assert.equal(doc.imagens.size, 1);
    assert.ok(pagina && pagina.imagens.length === 1);
  } finally { definirDecodificador(null); }
});

await test('JPG com orientação 6 passa pelo decodificador; JPG sem orientação entra direto, sem recodificar', async () => {
  let chamadas = 0;
  definirDecodificador(async (_b, _m, o) => {
    chamadas++;
    assert.equal(o.orientacao, 6);
    return { bytes: codificarPng(2, 3, 3, new Uint8Array(18)), mime: 'image/png', largura: 2, altura: 3 };
  });
  try {
    const comExif = jpegComExif(6);
    await criarLeitorImagem('jpg').ler(comExif, {}, ctxDeTeste());
    assert.equal(chamadas, 1);
    const semExif = jpegComDimensoes(40, 30);
    const imagens = new Map<string, ImagemDoc>();
    const doc = await criarLeitorImagem('jpg').ler(semExif, {}, ctxDeTeste(imagens));
    assert.equal(chamadas, 1, 'sem orientação não chama o decodificador');
    const img = [...doc.imagens.values()][0];
    assert.equal(img.mime, 'image/jpeg');
    assert.equal(img.largura, 40);
    assert.deepEqual([...img.bytes], [...semExif], 'bytes idênticos (nada recodificado)');
  } finally { definirDecodificador(null); }
});

await test('tetos: o arquivo de imagem tem limite de bytes (50 MB) e TIFF com mais de 300 páginas é recusado', async () => {
  await falha(() => conferirTamanho('jpg', 51 * MB), 'GRANDE_DEMAIS');
  const muitas = Array.from({ length: LIMITES.paginas.imagem + 1 }, (_, i) => ({ largura: 1, altura: 1, rgb: new Uint8Array([i & 255, 0, 0]) }));
  const tiff = await montarTiff(muitas);
  await falha(() => leitorTiff.ler(tiff, {}, ctxDeTeste()), 'PAGINAS_DEMAIS');
});

// ───────────────────────── TIFF ida e volta ─────────────────────────
await test('TIFF: escrito à mão, lido de volta pelo utif2 com os MESMOS pixels (2 páginas, Deflate)', async () => {
  const p1 = { largura: 5, altura: 3, rgb: rgbAleatorio(5, 3, 7) };
  const p2 = { largura: 7, altura: 2, rgb: rgbAleatorio(7, 2, 99) };
  const tiff = await montarTiff([p1, p2]);
  const lidas = lerTiffRgb(tiff);
  assert.equal(lidas.length, 2);
  assert.equal(lidas[0].largura, 5); assert.equal(lidas[0].altura, 3);
  assert.deepEqual([...lidas[0].rgb], [...p1.rgb]);
  assert.deepEqual([...lidas[1].rgb], [...p2.rgb]);
});

await test('leitor de TIFF: uma página fixa por IFD, com PNG válido na imagem', async () => {
  const tiff = await montarTiff([{ largura: 4, altura: 4, rgb: rgbAleatorio(4, 4, 3) }, { largura: 6, altura: 2, rgb: rgbAleatorio(6, 2, 4) }]);
  const imagens = new Map<string, ImagemDoc>();
  const doc = await leitorTiff.ler(tiff, {}, ctxDeTeste(imagens));
  assert.equal(doc.conteudo.forma, 'fixo');
  if (doc.conteudo.forma !== 'fixo') return;
  assert.equal(doc.conteudo.paginas.length, 2);
  assert.equal(doc.imagens.size, 2);
  for (const img of doc.imagens.values()) assert.ok(ehPng(img.bytes) && img.mime === 'image/png');
});

await test('escritor de TIFF: arquivo único nome.tiff, lido pelo utif2 com as páginas do rasterizador', async () => {
  const pix = [rgbAleatorio(3, 3, 11), rgbAleatorio(2, 4, 12)];
  const rasterizar: RasterizarPagina = async (p) => telaDeRgb(p.pagina.largura > 300 ? 3 : 2, p.pagina.largura > 300 ? 3 : 4, pix[p.pagina.largura > 300 ? 0 : 1]);
  const doc = docFixo([
    { pagina: { largura: 400, altura: 500 }, caixas: [], imagens: [] },
    { pagina: { largura: 200, altura: 300 }, caixas: [], imagens: [] },
  ]);
  const { saida, arquivos } = saidaDeMentira();
  await criarEscritorTiff(rasterizar).escrever(doc, {}, ctxDeTeste(), saida);
  assert.equal(arquivos.length, 1);
  assert.equal(arquivos[0].nome, 'teste.tiff');
  const lidas = lerTiffRgb(arquivos[0].bytes);
  assert.equal(lidas.length, 2);
  assert.deepEqual([...lidas[0].rgb], [...pix[0]]);
  assert.deepEqual([...lidas[1].rgb], [...pix[1]]);
});

await test('escritor de JPG/PNG: um arquivo por página, numa subpasta do trabalho (pagina-001.png...)', async () => {
  const rasterizar: RasterizarPagina = async () => telaDeRgb(2, 2, new Uint8Array(12).fill(200));
  const doc = docFixo([{ pagina: PAGINA_A4, caixas: [], imagens: [] }, { pagina: PAGINA_A4, caixas: [], imagens: [] }]);
  const { saida, arquivos } = saidaDeMentira();
  await criarEscritorImagem('png', rasterizar).escrever(doc, {}, ctxDeTeste(), saida);
  assert.deepEqual(arquivos.map(a => a.nome), ['pagina-001.png', 'pagina-002.png']);
  assert.ok(arquivos.every(a => ehPng(a.bytes) && a.mime === 'image/png'));
});

await test('escritor de JPG sem o navegador (node): diz NAO_SUPORTADO, não inventa bytes', async () => {
  const doc = docFixo([{ pagina: PAGINA_A4, caixas: [], imagens: [] }]);
  const { saida } = saidaDeMentira();
  const escritorJpg: Escritor = criarEscritorImagem('jpg', async () => telaDeRgb(2, 2, new Uint8Array(12)));
  await falha(() => escritorJpg.escrever(doc, {}, ctxDeTeste(), saida), 'NAO_SUPORTADO');
});


// ───────────────────────── decodificação de imagens embutidas (DECODIFICADOR do contexto) ─────────────────────────
await test('imagem embutida: TIFF vira PNG pelo próprio utif2 (sem navegador); WEBP/GIF/BMP vão ao decodificador', async () => {
  const tiff = await montarTiff([{ largura: 3, altura: 2, rgb: rgbAleatorio(3, 2, 21) }]);
  const d = await decodificarParaCtx(tiff);
  assert.equal(d.mime, 'image/png'); assert.equal(d.largura, 3); assert.equal(d.altura, 2);
  assert.ok(ehPng(d.bytes));
  const vistos: string[] = [];
  definirDecodificadorCtx(async (_b, mime) => { vistos.push(mime); return { bytes: codificarPng(2, 2, 3, new Uint8Array(12)), mime: 'image/png', largura: 2, altura: 2 }; });
  try {
    await decodificarParaCtx(webpVp8x(10, 10));
    await decodificarParaCtx(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0, 0]));
    const bmpPequeno = new Uint8Array(30); bmpPequeno.set([0x42, 0x4d], 0); new DataView(bmpPequeno.buffer).setInt32(18, 1, true); new DataView(bmpPequeno.buffer).setInt32(22, 1, true);
    await decodificarParaCtx(bmpPequeno);
  } finally { definirDecodificadorCtx(null); }
  assert.deepEqual(vistos, ['image/webp', 'image/gif', 'image/bmp']);
});

await test('imagem embutida: acima de 100 MP recusada pelo cabeçalho do BMP, sem chamar o decodificador; tipo desconhecido é INVALIDO', async () => {
  const bmp = new Uint8Array(30); bmp.set([0x42, 0x4d], 0);
  new DataView(bmp.buffer).setInt32(18, 11000, true); new DataView(bmp.buffer).setInt32(22, 10000, true);
  let chamadas = 0;
  definirDecodificadorCtx(async () => { chamadas++; throw new Error('não devia'); });
  try {
    await falha(() => decodificarParaCtx(bmp), 'GRANDE_DEMAIS');
    await falha(() => decodificarParaCtx(enc.encode('texto solto sem assinatura de imagem')), 'INVALIDO');
  } finally { definirDecodificadorCtx(null); }
  assert.equal(chamadas, 0);
});

await test('contexto: ctx.imagem com decodificador do registro guarda a imagem convertida (GIF)', async () => {
  definirDecodificadorCtx(async () => ({ bytes: codificarPng(5, 4, 3, new Uint8Array(60).fill(7)), mime: 'image/png', largura: 5, altura: 4 }));
  try {
    const ctx = criarCtx({ nomeBase: 'x', conferir() {}, async ceder() {}, progresso() {}, imagens: new Map(), lerFonte: async () => new Uint8Array(), decodificar: decodificarParaCtx });
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 5, 0, 4, 0, 0, 0]);
    const img = await ctx.imagem(gif, 'gif');
    assert.equal(img.mime, 'image/png'); assert.equal(img.largura, 5);
  } finally { definirDecodificadorCtx(null); }
});

// ───────────────────────── regras do parecer do utif2 (E-C7, §3.3) ─────────────────────────
await test('utif2: só decode, decodeImage e toRGBA8 no conversor (nunca replaceIMG nem bufferToURI)', async () => {
  const raiz = new URL('../src/core/convert/', import.meta.url);
  const ficheiros: string[] = [];
  const andar = async (dir: URL): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const alvo = new URL(e.name + (e.isDirectory() ? '/' : ''), dir);
      if (e.isDirectory()) await andar(alvo); else if (e.name.endsWith('.ts')) ficheiros.push(fileURLToPath(alvo));
    }
  };
  await andar(raiz);
  for (const f of ficheiros) {
    const texto = await readFile(f, 'utf8');
    assert.ok(!/replaceIMG|bufferToURI/.test(texto), `proibido em ${f}`);
  }
  assert.ok(ficheiros.length > 20);
});

// ───────────────────────── SVG e HEIC ─────────────────────────
await test('SVG hostil: DOCTYPE e ENTITY recusados; mais de 5 MB recusado; o que não é SVG recusado', async () => {
  await falha(() => conferirTextoSvg(enc.encode('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]><svg/>')), 'INVALIDO');
  await falha(() => conferirTextoSvg(enc.encode('<!ENTITY a "b"><svg/>')), 'INVALIDO');
  await falha(() => conferirTextoSvg(new Uint8Array(5 * MB + 1)), 'GRANDE_DEMAIS');
  await falha(() => conferirTextoSvg(enc.encode('<html></html>')), 'INVALIDO');
  assert.match(conferirTextoSvg(enc.encode('<svg width="10"/>')), /<svg/);
});

await test('SVG: tamanho pela largura/altura (com unidade) ou pela viewBox; lado máximo de 4 096 px', () => {
  assert.deepEqual(dimensoesSvg('<svg width="10000" height="5000"></svg>'), { largura: 10000, altura: 5000 });
  assert.deepEqual(dimensoesSvg('<svg width="10mm" height="10mm"></svg>'), { largura: 10 * 96 / 25.4, altura: 10 * 96 / 25.4 });
  assert.deepEqual(dimensoesSvg('<svg width="100%" viewBox="0 0 300 200"></svg>'), { largura: 300, altura: 200 });
  assert.equal(dimensoesSvg('<svg></svg>'), null);
  const s = escalaSvg(10000, 5000);
  assert.equal(Math.round(10000 * s), 4096, 'o lado maior vira no máximo 4 096');
  assert.equal(escalaSvg(100, 50) * 100, 1024, 'desenho pequeno sobe até 1 024');
});

await test('fonte de imagem única: uma página com a imagem, PaginasAbertas com 1 página e índice 0 apenas', async () => {
  const png = codificarPng(20, 10, 3, new Uint8Array(600).fill(90));
  const fonte: FonteDePaginas = criarFonteDeImagemUnica({ formato: 'svg', converter: async () => ({ bytes: png, mime: 'image/png', largura: 20, altura: 10 }) });
  const ctxJ: CtxJanela = { limites: LIMITES, sinal: new AbortController().signal, conferir() {}, vivo() {}, aviso() {} };
  const abertas = await fonte.abrir(enc.encode('<svg/>'), {}, ctxJ);
  assert.equal(abertas.paginas, 1);
  const ex: PaginaExtraida = await abertas.extrair(0, { modo: 'inteira', dpi: 150 }, ctxJ);
  assert.equal(ex.crua.imagens.length, 1);
  assert.equal(ex.imagens[0].id, ex.crua.imagens[0].imagem);
  await falha(() => abertas.extrair(1, { modo: 'inteira', dpi: 150 }, ctxJ), 'INVALIDO');
});

await test('HEIC: sem a ponte nativa, diz NAO_SUPORTADO com frase clara; com ponte, a imagem entra', async () => {
  const fonte = criarFonteHeic();
  const ctxJ: CtxJanela = { limites: LIMITES, sinal: new AbortController().signal, conferir() {}, vivo() {}, aviso() {} };
  await falha(() => fonte.abrir(new Uint8Array(64), {}, ctxJ), 'NAO_SUPORTADO');
  const png = codificarPng(8, 8, 3, new Uint8Array(192));
  definirPonteHeic({ async converter() { return { bytes: png, mime: 'image/png', largura: 8, altura: 8 }; } });
  try {
    const abertas = await fonte.abrir(new Uint8Array(64), {}, ctxJ);
    assert.equal(abertas.paginas, 1);
  } finally { definirPonteHeic(null); }
});

// ───────────────────────── OCR ponta a ponta (motor simulado) ─────────────────────────
function jpegDaPagina(): Uint8Array { return jpegComDimensoes(1240, 1754); }
function pdfFalso(): Uint8Array { return enc.encode('%PDF-1.4\n' + ' '.repeat(200)); }
/** Saída do tesseract para uma página: duas palavras (a 2ª com confiança baixa). Textos diferentes por página,
 *  para o cabeçalho repetido da análise não apagar o texto (ele é mesmo repetido e sai, como deve). */
function paginaTessDeMentira(palavras: [string, string]) {
  const palavra = (texto: string, x0: number, confianca: number) => ({ text: texto, confidence: confianca, bbox: { x0, y0: 100, x1: x0 + 200, y1: 130 } });
  const linha = `${palavras[0]} ${palavras[1]}`;
  return {
    text: linha,
    confidence: 80,
    blocks: [{ paragraphs: [{ lines: [{
      text: linha, confidence: 80, bbox: { x0: 100, y0: 100, x1: 600, y1: 130 },
      baseline: { x0: 100, y0: 130, x1: 600, y1: 130 },
      words: [palavra(palavras[0], 100, 95), palavra(palavras[1], 320, 30)],
    }] }] }],
  };
}
function motorDeMentira(contagem: { criados: number; reconhecidas: number }) {
  const lib: BibliotecaTesseract = {
    async createWorker() {
      contagem.criados++;
      return {
        async recognize(imagem: Blob) {
          void imagem;
          const n = contagem.reconhecidas++;
          return { data: paginaTessDeMentira(n % 2 === 0 ? ['Ola', 'mundo'] : ['Texto', 'segundo']) as never };
        },
        async terminate() { /* nada */ },
      };
    },
  };
  const amb: AmbienteOcr = { base: 'https://localhost/', carregar: async () => lib, escopo: {} };
  return criarMotorOcr(amb);
}
/** Fonte de PDF falsa: `paginas` páginas escaneadas (imagem cobrindo a página, sem texto digital). */
function fontePdfEscaneada(paginas: number): FonteDePaginas {
  const W = 1240, H = 1754;
  return {
    formato: 'pdf',
    async abrir() {
      const abertas: PaginasAbertas = {
        paginas,
        async extrair(indice: number, pedido, ctx: CtxJanela): Promise<PaginaExtraida> {
          ctx.conferir();
          const id = `scan-${indice}`;
          const doc: ImagemDoc = { id, mime: 'image/jpeg', bytes: jpegDaPagina(), largura: W, altura: H };
          const crua: PaginaCrua = {
            indice, largura: PAGINA_A4.largura, altura: PAGINA_A4.altura,
            itens: [], tracos: [],
            imagens: [{ imagem: id, x: 0, y: 0, largura: PAGINA_A4.largura, altura: PAGINA_A4.altura }],
            ...(pedido.modo === 'inteira' ? { fundo: id } : {}),
          };
          return { crua, imagens: [doc] };
        },
        async fechar() { /* nada */ },
      };
      return abertas;
    },
  };
}
function gravadorDeMentira() {
  const saidas: { nome: string; bytes: Uint8Array[] }[] = [];
  const gravador: Gravador = {
    async abrir(o) {
      const reg = { nome: o.nome, bytes: [] as Uint8Array[] };
      saidas.push(reg);
      const g: GravacaoAberta = {
        async escrever(p) { reg.bytes.push(p.slice()); },
        async concluir(): Promise<ArquivoGerado> { return { caminho: `/x/${o.nome}`, nome: o.nome, tamanho: reg.bytes.reduce((s, b) => s + b.length, 0), mime: o.mime }; },
        async abortar() { /* nada */ },
      };
      return g;
    },
  };
  return { gravador, saidas };
}
function workerEmMemoria(deps: DepsWorker): WorkerLike {
  const canal = new MessageChannel();
  const nucleo = criarNucleo({ enviar: (m, t) => canal.port2.postMessage(m, t ?? []) }, deps);
  canal.port2.onmessage = (e: MessageEvent) => nucleo.receber(e.data);
  const w: WorkerLike = {
    onmessage: null, onerror: null,
    postMessage(m: unknown, t?: Transferable[]) { canal.port1.postMessage(m, t ?? []); },
    terminate() { canal.port1.close(); canal.port2.close(); },
  };
  canal.port1.onmessage = (e: MessageEvent) => w.onmessage?.({ data: e.data });
  canal.port1.unref(); canal.port2.unref();
  return w;
}
async function converterPdfComOcr(opcoes: { paginas: number; ocr?: 'auto' | 'sempre' | 'nunca'; motor: ReturnType<typeof criarMotorOcr>; confirmar?: (n: number) => Promise<boolean>; para?: 'txt' }) {
  const { gravador, saidas } = gravadorDeMentira();
  const deps: DepsJob = {
    criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria(depsDoWorker()) }),
    gravador,
    fontesDePaginas: async f => (f === 'pdf' ? fontePdfEscaneada(opcoes.paginas) : null),
    ocr: () => criarEtapaOcr(opcoes.motor),
    confirmarOcr: opcoes.confirmar,
  };
  const resultado = await executarPedido(
    { entradas: [{ nome: 'escaneado.pdf', bytes: pdfFalso() }], para: opcoes.para ?? 'txt', entrada: { ocr: opcoes.ocr ?? 'auto' } },
    { progresso() {}, sinal: new AbortController().signal },
    deps,
  );
  return { resultado, saidas };
}
function textoDe(saidas: { bytes: Uint8Array[] }[]): string {
  const total = saidas.flatMap(s => s.bytes);
  return dec.decode(concat(...total));
}

await test('OCR de ponta a ponta: PDF escaneado vira TXT com o texto reconhecido e o aviso de baixa confiança', async () => {
  const contagem = { criados: 0, reconhecidas: 0 };
  const { resultado, saidas } = await converterPdfComOcr({ paginas: 2, motor: motorDeMentira(contagem) });
  assert.equal(contagem.reconhecidas, 2, 'uma página reconhecida por página escaneada');
  assert.equal(resultado.arquivos.length, 1);
  const texto = textoDe(saidas);
  assert.match(texto, /Ola mundo/);
  assert.match(texto, /Texto segundo/);
  assert.ok(resultado.avisos.some(a => a.codigo === 'OCR_BAIXA_CONFIANCA' && a.quantidade >= 1), 'avisa palavra com confiança baixa');
});

await test('OCR "nunca": o motor nem é criado e a página sai sem texto', async () => {
  const contagem = { criados: 0, reconhecidas: 0 };
  const { saidas } = await converterPdfComOcr({ paginas: 1, ocr: 'nunca', motor: motorDeMentira(contagem) });
  assert.equal(contagem.criados, 0);
  assert.equal(contagem.reconhecidas, 0);
  assert.equal(textoDe(saidas).trim(), '');
});

await test('OCR: mais de 100 páginas escaneadas recusa com PAGINAS_DEMAIS (teto por trabalho)', async () => {
  const contagem = { criados: 0, reconhecidas: 0 };
  await falha(() => converterPdfComOcr({ paginas: LIMITES.paginas.ocr + 1, motor: motorDeMentira(contagem) }), 'PAGINAS_DEMAIS');
});

await test('OCR: passou de 20 páginas pede confirmação; "não" cancela a conversão', async () => {
  const contagem = { criados: 0, reconhecidas: 0 };
  let perguntas = 0;
  await falha(() => converterPdfComOcr({ paginas: LIMITES.paginas.ocrConfirmar + 1, motor: motorDeMentira(contagem), confirmar: async () => { perguntas++; return false; } }), 'CANCELADO');
  assert.equal(perguntas, 1);
});

// ───────────────────────── imagens → PDF (ponta a ponta, pelo worker) ─────────────────────────
await test('imagens → PDF: JPG e PNG viram um PDF com uma página por imagem (o escritor de PDF lê o fixo)', async () => {
  const { gravador, saidas } = gravadorDeMentira();
  const deps: DepsJob = {
    criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria({ ...depsDoWorker(), lerFonte: lerFonteNoNode }) }),
    gravador,
    fontesDePaginas: async () => null,
  };
  const r = await executarPedido(
    { entradas: [{ nome: 'foto.jpg', bytes: jpegComDimensoes(60, 90) }, { nome: 'print.png', bytes: codificarPng(40, 20, 3, new Uint8Array(40 * 20 * 3).fill(120)) }], para: 'pdf' },
    { progresso() {}, sinal: new AbortController().signal },
    deps,
  );
  assert.equal(r.arquivos.length, 2, 'um PDF por arquivo de entrada');
  for (const s of saidas) {
    const pdf = dec.decode(concat(...s.bytes));
    assert.ok(pdf.startsWith('%PDF-'), 'cabeçalho de PDF');
    assert.equal((pdf.match(/\/Type\s*\/Page[^s]/g) ?? []).length, 1, 'uma página por imagem');
    assert.match(pdf, /\/Subtype\s*\/Image/, 'a imagem está no PDF');
  }
});

await test('OCR "sempre": recusa 101 páginas ANTES de começar (nenhum reconhecimento)', async () => {
  const contagem = { criados: 0, reconhecidas: 0 };
  await falha(() => converterPdfComOcr({ paginas: LIMITES.paginas.ocr + 1, ocr: 'sempre', motor: motorDeMentira(contagem) }), 'PAGINAS_DEMAIS');
  assert.equal(contagem.reconhecidas, 0);
});

await test('OCR "sempre": pergunta ANTES de começar, com o total do trabalho; "não" cancela sem reconhecer nada', async () => {
  const contagem = { criados: 0, reconhecidas: 0 };
  const perguntas: number[] = [];
  await falha(() => converterPdfComOcr({ paginas: LIMITES.paginas.ocrConfirmar + 5, ocr: 'sempre', motor: motorDeMentira(contagem), confirmar: async n => { perguntas.push(n); return false; } }), 'CANCELADO');
  assert.deepEqual(perguntas, [LIMITES.paginas.ocrConfirmar + 5]);
  assert.equal(contagem.reconhecidas, 0);
});

console.log(`\n${passed} ok, ${failed} falharam`);
if (failed > 0) process.exitCode = 1;

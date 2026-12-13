// tests/convert-escritores-slides.test.ts : escritores de apresentação (Fase C, pacote C08, Lia). Roda com: node tests/convert-escritores-slides.test.ts
// Cobre: PPTX (src/core/convert/escritores/pptx.ts) e ODP (src/core/convert/escritores/odp.ts) a partir de um modelo fixo.
// Cada arquivo gerado é relido: ZIP válido (zip/ler.ts), XML bem formado em toda parte .xml e .rels (xml/sax.ts),
// [Content_Types].xml completo e na primeira posição (PPTX), N slides, texto escapado, posições em EMU (PPTX) e em cm (ODP),
// imagem de fundo ligada pela relação certa, tamanhos mistos com escala uniforme, clamp do tamanho, links só seguros.
import assert from 'node:assert/strict';
import { escritor as pptx } from '../src/core/convert/escritores/pptx.ts';
import { escritor as odp } from '../src/core/convert/escritores/odp.ts';
import { codificarPng } from '../src/core/convert/pdf/extrair.ts';
import { criarCtx } from '../src/core/convert/ctx.ts';
import { ConvertError } from '../src/core/convert/erros.ts';
import { abrirZip, resolverNoPacote, type ArquivoZip } from '../src/core/convert/zip/ler.ts';
import { lerXml, type No } from '../src/core/convert/xml/sax.ts';
import { docVazio } from '../src/core/convert/modelo.ts';
import type { Ctx, Escritor, Saida } from '../src/core/convert/contrato.ts';
import type { Caixa, DocModel, ImagemDoc, PaginaFixa, Trecho } from '../src/core/convert/modelo.ts';

let passed = 0, failed = 0;
const pendentes: Promise<void>[] = [];
function test(nome: string, fn: () => unknown): void {
  pendentes.push((async () => {
    try { await fn(); passed++; console.log('ok  ', nome); }
    catch (e) { failed++; console.log('FALHOU', nome, '\n   ', (e as Error).message); }
  })());
}

/* ───────────────────────── ferramentas ───────────────────────── */

const emu = (pt: number): number => Math.round(pt * 12_700);
const cm = (pt: number): string => `${(pt * 2.54 / 72).toFixed(4)}cm`;
const A4_L = 595.28, A4_A = 841.89;

function imagemDeTeste(id: string, w: number, h: number): ImagemDoc {
  const dados = new Uint8Array(w * h * 3);
  for (let i = 0; i < dados.length; i++) dados[i] = (i * 7) & 255;
  return { id, mime: 'image/png', bytes: codificarPng(w, h, 3, dados), largura: w, altura: h };
}

function docFixo(paginas: PaginaFixa[], imagens: ImagemDoc[] = []): DocModel {
  const doc = docVazio('fixo');
  doc.conteudo = { forma: 'fixo', paginas };
  for (const im of imagens) doc.imagens.set(im.id, im);
  return doc;
}

const trecho = (texto: string, extra: Partial<Trecho> = {}): Trecho => ({ texto, ...extra });
const caixa = (x: number, y: number, largura: number, altura: number, linhas: Trecho[][]): Caixa => ({ x, y, largura, altura, linhas });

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

function juntar(partes: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(partes.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of partes) { out.set(p, o); o += p.length; }
  return out;
}

function ctxDeTeste(): Ctx {
  return criarCtx({
    nomeBase: 'Apresentacao',
    conferir() { /* sem cancelamento no teste */ },
    async ceder() { /* sem laço de eventos no teste */ },
    progresso() { /* sem progresso no teste */ },
    imagens: new Map(),
    async lerFonte() { throw new ConvertError('INTERNO'); },
  });
}

async function gerar(escritor: Escritor, doc: DocModel, ctx: Ctx = ctxDeTeste()): Promise<{ zip: ArquivoZip; nome: string; mime: string }> {
  const { saida, arquivos } = saidaMemoria();
  await escritor.escrever(doc, {}, ctx, saida);
  assert.equal(arquivos.length, 1, 'um arquivo de saída');
  const bytes = juntar(arquivos[0].partes);
  return { zip: abrirZip(bytes), nome: arquivos[0].nome, mime: arquivos[0].mime };
}

const texto = (zip: ArquivoZip, nome: string): string => new TextDecoder('utf-8', { fatal: true }).decode(zip.ler(nome));
const xml = (zip: ArquivoZip, nome: string): No => lerXml(texto(zip, nome));

/** Todo prefixo de elemento e de atributo está declarado no escopo (xmlns:* em qualquer ancestral). O sax não valida isso. */
function verificarNamespaces(no: No, escopo: Set<string> = new Set(['xml']), caminho = ''): void {
  const novo = new Set(escopo);
  for (const k of Object.keys(no.atributos)) if (k.startsWith('xmlns:')) novo.add(k.slice(6));
  const prefixo = (nome: string): string | null => (nome.includes(':') ? nome.slice(0, nome.indexOf(':')) : null);
  const p = prefixo(no.nome);
  assert.ok(p === null || novo.has(p), `prefixo não declarado: ${no.nome} em ${caminho}`);
  for (const k of Object.keys(no.atributos)) {
    if (k === 'xmlns' || k.startsWith('xmlns:')) continue;
    const pa = prefixo(k);
    assert.ok(pa === null || novo.has(pa), `atributo com prefixo não declarado: ${k} em ${no.nome}`);
  }
  for (const f of no.filhos) if (typeof f !== 'string') verificarNamespaces(f, novo, `${caminho}/${no.nome}`);
}

/** Todo XML e .rels do pacote: bem formado, com os prefixos declarados. Malformado lança. */
function lerTodos(zip: ArquivoZip): void {
  for (const e of zip.entradas) {
    if (e.pasta || !/\.(xml|rels)$/.test(e.nome)) continue;
    verificarNamespaces(lerXml(texto(zip, e.nome)), new Set(['xml']), e.nome);
  }
}

function achar(n: No, nome: string, saida: No[] = []): No[] {
  if (n.nome === nome) saida.push(n);
  for (const f of n.filhos) if (typeof f !== 'string') achar(f, nome, saida);
  return saida;
}
const textoDoNo = (n: No): string => n.filhos.map(f => (typeof f === 'string' ? f : textoDoNo(f))).join('');

/** Cada parte tem Default (pela extensão) ou Override; cada Override aponta para parte que existe; o Content_Types é a primeira. */
function verificarTipos(zip: ArquivoZip): void {
  assert.equal(zip.entradas[0].nome, '[Content_Types].xml', 'Content_Types é a primeira entrada');
  const ct = xml(zip, '[Content_Types].xml');
  const defaults = new Map(achar(ct, 'Default').map(d => [d.atributos.Extension, d.atributos.ContentType] as const));
  const overrides = new Map(achar(ct, 'Override').map(o => [o.atributos.PartName, o.atributos.ContentType] as const));
  for (const e of zip.entradas) {
    if (e.nome === '[Content_Types].xml') continue;
    const ext = e.nome.split('.').pop() ?? '';
    assert.ok(overrides.has(`/${e.nome}`) || defaults.has(ext), `sem tipo de conteúdo: ${e.nome}`);
  }
  for (const parte of overrides.keys()) assert.ok(zip.tem(parte.slice(1)), `Override sem parte: ${parte}`);
}

/* ───────────────────────── PPTX ───────────────────────── */

test('PPTX: ZIP válido, XML bem formado, N slides e tamanho do slide = o da 1ª página', async () => {
  const img = imagemDeTeste('a', 4, 4);
  const doc = docFixo([
    { pagina: { largura: A4_L, altura: A4_A }, fundo: 'a', caixas: [caixa(72, 36, 144, 24, [[trecho('Olá')]])], imagens: [] },
    { pagina: { largura: A4_L, altura: A4_A }, caixas: [], imagens: [] },
    { pagina: { largura: A4_L, altura: A4_A }, caixas: [], imagens: [] },
  ], [img]);
  const { zip, nome, mime } = await gerar(pptx, doc);
  assert.equal(nome, 'Apresentacao.pptx');
  assert.equal(mime, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  lerTodos(zip);
  verificarTipos(zip);
  const pres = xml(zip, 'ppt/presentation.xml');
  assert.equal(achar(pres, 'p:sldId').length, 3, 'três sldId');
  const sz = achar(pres, 'p:sldSz')[0].atributos;
  assert.equal(sz.cx, String(emu(A4_L)));
  assert.equal(sz.cy, String(emu(A4_A)));
  for (let i = 1; i <= 3; i++) assert.ok(zip.tem(`ppt/slides/slide${i}.xml`), `slide ${i}`);
  assert.ok(!zip.tem('ppt/slides/slide4.xml'), 'sem slide sobrando');
});

test('PPTX: texto escapado e caractere de controle removido', async () => {
  const doc = docFixo([{
    pagina: { largura: A4_L, altura: A4_A }, caixas: [caixa(10, 10, 300, 20, [[trecho('A & B <x> "y" \u0001 z')]])], imagens: [],
  }]);
  const { zip } = await gerar(pptx, doc);
  const bruto = texto(zip, 'ppt/slides/slide1.xml');
  assert.ok(bruto.includes('A &amp; B &lt;x&gt;'), 'escape no XML');
  const s = xml(zip, 'ppt/slides/slide1.xml');
  const ts = achar(s, 'a:t');
  assert.equal(ts.length, 1);
  assert.equal(textoDoNo(ts[0]), 'A & B <x> "y"  z');
});

test('PPTX: posições e tamanhos em EMU (1 pt = 12 700 EMU; 1 cm = 360 000 EMU)', async () => {
  const doc = docFixo([{ pagina: { largura: A4_L, altura: A4_A }, caixas: [caixa(72, 36, 144, 24, [[trecho('x')]])], imagens: [] }]);
  const { zip } = await gerar(pptx, doc);
  const s = xml(zip, 'ppt/slides/slide1.xml');
  const sp = achar(s, 'p:sp')[0];
  const off = achar(sp, 'a:off')[0].atributos;
  const ext = achar(sp, 'a:ext')[0].atributos;
  assert.equal(off.x, '914400', '72 pt = 1 polegada');
  assert.equal(off.y, '457200', '36 pt = meia polegada');
  assert.equal(ext.cx, '1828800');
  assert.equal(ext.cy, '304800');
  assert.equal(Math.round(2.54 * 360_000), 914_400, '2,54 cm = 1 polegada = 914 400 EMU');
});

test('PPTX: imagem de fundo ligada pela relação certa e bytes iguais aos da imagem', async () => {
  const img = imagemDeTeste('fundo1', 6, 5);
  const doc = docFixo([{ pagina: { largura: A4_L, altura: A4_A }, fundo: 'fundo1', caixas: [], imagens: [] }], [img]);
  const { zip } = await gerar(pptx, doc);
  const rels = xml(zip, 'ppt/slides/_rels/slide1.xml.rels');
  const relImg = achar(rels, 'Relationship').find(r => r.atributos.Type.endsWith('/image'));
  assert.ok(relImg, 'relação de imagem');
  const alvo = resolverNoPacote('ppt/slides/slide1.xml', relImg.atributos.Target);
  assert.equal(alvo, 'ppt/media/imagem1.png');
  assert.ok(zip.tem(alvo), 'mídia existe');
  assert.deepEqual(Array.from(zip.ler(alvo)), Array.from(img.bytes), 'bytes iguais');
  const pic = achar(xml(zip, 'ppt/slides/slide1.xml'), 'p:pic')[0];
  assert.equal(achar(pic, 'a:blip')[0].atributos['r:embed'], relImg.atributos.Id, 'r:embed aponta para a relação da imagem');
  assert.equal(achar(pic, 'a:ext')[0].atributos.cx, String(emu(A4_L)), 'fundo ocupa o slide');
  // O tipo da mídia tem Default no Content_Types (verificado pelo verificarTipos) e o rels do slide aponta layout em rId1.
  const layout = achar(rels, 'Relationship').find(r => r.atributos.Id === 'rId1');
  assert.ok(layout?.atributos.Type.endsWith('/slideLayout'), 'rId1 é o layout');
});

test('PPTX: tamanho misto entra com escala uniforme e centralizada', async () => {
  const largo = 2 * A4_L;
  const doc = docFixo([
    { pagina: { largura: A4_L, altura: A4_A }, caixas: [], imagens: [] },
    { pagina: { largura: largo, altura: A4_A }, caixas: [], imagens: [{ imagem: 'p', x: 0, y: 0, largura: largo, altura: A4_A }] },
  ], [imagemDeTeste('p', 2, 2)]);
  const { zip } = await gerar(pptx, doc);
  const pic = achar(xml(zip, 'ppt/slides/slide2.xml'), 'p:pic')[0];
  const ext = achar(pic, 'a:ext')[0].atributos;
  const off = achar(pic, 'a:off')[0].atributos;
  const f = 0.5;
  assert.equal(ext.cx, String(emu(largo * f)), 'largura escalada');
  assert.equal(ext.cy, String(emu(A4_A * f)), 'altura escalada');
  assert.equal(off.x, '0');
  assert.equal(off.y, String(emu((A4_A - A4_A * f) / 2)), 'centralizada na vertical');
});

test('PPTX: tamanho limitado a 56 polegadas e a 1 polegada', async () => {
  const doc = docFixo([{ pagina: { largura: 10_000, altura: 10 }, caixas: [], imagens: [] }]);
  const { zip } = await gerar(pptx, doc);
  const sz = achar(xml(zip, 'ppt/presentation.xml'), 'p:sldSz')[0].atributos;
  assert.equal(sz.cx, '51206400', '56 polegadas');
  assert.equal(sz.cy, '914400', '1 polegada');
});

test('PPTX: tamanho de fonte em centésimos de ponto e negrito/itálico/cor', async () => {
  const doc = docFixo([{
    pagina: { largura: A4_L, altura: A4_A },
    caixas: [caixa(0, 0, 200, 20, [[trecho('Oi', { tamanho: 12, negrito: true, italico: true, cor: [1, 0, 0] })]])], imagens: [],
  }]);
  const { zip } = await gerar(pptx, doc);
  const rPr = achar(xml(zip, 'ppt/slides/slide1.xml'), 'a:rPr')[0].atributos;
  assert.equal(rPr.sz, '1200');
  assert.equal(rPr.b, '1');
  assert.equal(rPr.i, '1');
  const cor = achar(xml(zip, 'ppt/slides/slide1.xml'), 'a:srgbClr')[0].atributos.val;
  assert.equal(cor, 'FF0000');
});

test('PPTX: link seguro vira relação externa; javascript: vira texto', async () => {
  const url = 'https://exemplo.com/a?b=1&c=2';
  const doc = docFixo([{
    pagina: { largura: A4_L, altura: A4_A },
    caixas: [caixa(0, 0, 400, 40, [[trecho('ir', { link: url }), trecho('não', { link: 'javascript:alert(1)' })]])], imagens: [],
  }]);
  const { zip } = await gerar(pptx, doc);
  const rels = xml(zip, 'ppt/slides/_rels/slide1.xml.rels');
  const ext = achar(rels, 'Relationship').find(r => r.atributos.TargetMode === 'External');
  assert.ok(ext, 'relação externa');
  assert.equal(ext.atributos.Target, url, 'o & volta inteiro depois de decodificar');
  const hl = achar(xml(zip, 'ppt/slides/slide1.xml'), 'a:hlinkClick');
  assert.equal(hl.length, 1, 'só o link seguro');
  assert.equal(hl[0].atributos['r:id'], ext.atributos.Id);
  assert.ok(!texto(zip, 'ppt/slides/_rels/slide1.xml.rels').includes('javascript'), 'javascript não vai ao pacote');
});

test('PPTX: caixa girada sai reta e gera aviso', async () => {
  const avisos: string[] = [];
  const ctx = criarCtx({
    nomeBase: 'Apresentacao', conferir() { /* */ }, async ceder() { /* */ }, progresso() { /* */ }, imagens: new Map(),
    async lerFonte() { throw new ConvertError('INTERNO'); },
  });
  const original = ctx.aviso.bind(ctx);
  ctx.aviso = (codigo, pagina) => { avisos.push(codigo); original(codigo, pagina); };
  const doc = docFixo([{ pagina: { largura: A4_L, altura: A4_A }, caixas: [{ ...caixa(0, 0, 100, 20, [[trecho('x')]]), rotacao: 90 }], imagens: [] }]);
  await gerar(pptx, doc, ctx);
  assert.ok(avisos.includes('CONTEUDO_NAO_SUPORTADO'));
});

test('PPTX: texto com quebra de linha vira a:br (sem atributos; só a:rPr como filho)', async () => {
  const doc = docFixo([{ pagina: { largura: A4_L, altura: A4_A }, caixas: [caixa(0, 0, 100, 40, [[trecho('um\ndois')]])], imagens: [] }]);
  const { zip } = await gerar(pptx, doc);
  const s = xml(zip, 'ppt/slides/slide1.xml');
  const brs = achar(s, 'a:br');
  assert.equal(brs.length, 1);
  assert.equal(Object.keys(brs[0].atributos).length, 0, 'a:br não aceita atributos');
  const filhos = brs[0].filhos.filter(f => typeof f !== 'string') as No[];
  assert.ok(filhos.length === 1 && filhos[0].nome === 'a:rPr', 'único filho permitido: a:rPr');
  assert.equal(achar(s, 'a:t').map(textoDoNo).join('|'), 'um|dois');
});

test('PPTX: master com p:bg dentro de p:cSld, antes de p:spTree; raiz do tema com xmlns:a', async () => {
  const { zip } = await gerar(pptx, docFixo([{ pagina: { largura: A4_L, altura: A4_A }, caixas: [], imagens: [] }]));
  const m = xml(zip, 'ppt/slideMasters/slideMaster1.xml');
  assert.equal(m.nome, 'p:sldMaster');
  assert.deepEqual(m.filhos.filter(f => typeof f !== 'string').map(f => (f as No).nome), ['p:cSld', 'p:clrMap', 'p:sldLayoutIdLst']);
  const cSld = achar(m, 'p:cSld')[0];
  assert.deepEqual(cSld.filhos.filter(f => typeof f !== 'string').map(f => (f as No).nome), ['p:bg', 'p:spTree']);
  assert.equal(xml(zip, 'ppt/theme/theme1.xml').atributos['xmlns:a'], 'http://schemas.openxmlformats.org/drawingml/2006/main');
  assert.equal(xml(zip, 'ppt/tableStyles.xml').atributos['xmlns:a'], 'http://schemas.openxmlformats.org/drawingml/2006/main');
});

/* ───────────────────────── ODP ───────────────────────── */

test('ODP: mimetype primeiro e sem compressão; XML bem formado; manifesto completo', async () => {
  const doc = docFixo([
    { pagina: { largura: A4_L, altura: A4_A }, fundo: 'a', caixas: [], imagens: [] },
    { pagina: { largura: 300, altura: 200 }, caixas: [caixa(72, 36, 144, 24, [[trecho('Segunda')]])], imagens: [] },
  ], [imagemDeTeste('a', 4, 4)]);
  const { zip, nome, mime } = await gerar(odp, doc);
  assert.equal(nome, 'Apresentacao.odp');
  assert.equal(mime, 'application/vnd.oasis.opendocument.presentation');
  assert.equal(zip.entradas[0].nome, 'mimetype');
  assert.equal(zip.entradas[0].metodo, 0, 'mimetype sem compressão');
  assert.equal(texto(zip, 'mimetype'), 'application/vnd.oasis.opendocument.presentation');
  lerTodos(zip);
  const man = xml(zip, 'META-INF/manifest.xml');
  const entradas = achar(man, 'manifest:file-entry').map(e => e.atributos);
  assert.ok(entradas.some(e => e['manifest:full-path'] === '/' && e['manifest:media-type'] === 'application/vnd.oasis.opendocument.presentation'));
  assert.ok(entradas.some(e => e['manifest:full-path'] === 'content.xml'));
  assert.ok(entradas.some(e => e['manifest:full-path'] === 'styles.xml'));
  assert.ok(entradas.some(e => e['manifest:full-path'] === 'Pictures/imagem1.png' && e['manifest:media-type'] === 'image/png'));
  assert.equal(zip.entradas.find(e => e.nome === 'Pictures/imagem1.png')?.metodo, 0, 'imagem sem compressão');
});

test('ODP: N draw:page, um mestre por tamanho distinto, cm corretos', async () => {
  const doc = docFixo([
    { pagina: { largura: A4_L, altura: A4_A }, caixas: [], imagens: [] },
    { pagina: { largura: 300, altura: 200 }, caixas: [], imagens: [] },
    { pagina: { largura: A4_L, altura: A4_A }, caixas: [], imagens: [] },
  ]);
  const { zip } = await gerar(odp, doc);
  const conteudo = xml(zip, 'content.xml');
  const paginas = achar(conteudo, 'draw:page');
  assert.equal(paginas.length, 3);
  assert.deepEqual(paginas.map(p => p.atributos['draw:master-page-name']), ['Padrao1', 'Padrao2', 'Padrao1']);
  const estilos = xml(zip, 'styles.xml');
  const layouts = achar(estilos, 'style:page-layout-properties');
  assert.equal(layouts.length, 2, 'dois layouts, não três');
  assert.equal(layouts[0].atributos['fo:page-width'], cm(A4_L));
  assert.equal(layouts[1].atributos['fo:page-width'], cm(300));
  assert.equal(achar(estilos, 'style:master-page').length, 2);
});

test('ODP: texto escapado, espaços e tabulação preservados, geometria em cm', async () => {
  const doc = docFixo([{
    pagina: { largura: A4_L, altura: A4_A },
    caixas: [caixa(72, 36, 144, 24, [[trecho('Ação & <b>')], [trecho('a  b\tc')]])], imagens: [],
  }]);
  const { zip } = await gerar(odp, doc);
  const raw = texto(zip, 'content.xml');
  assert.ok(raw.includes('&lt;b&gt;'), 'o <b> do texto não vira marcação');
  const conteudo = xml(zip, 'content.xml');
  const fr = achar(conteudo, 'draw:frame').find(f => f.atributos['draw:name'] === 'Texto 1');
  assert.ok(fr, 'quadro da caixa');
  assert.equal(fr.atributos['svg:x'], cm(72));
  assert.equal(fr.atributos['svg:y'], cm(36));
  assert.equal(fr.atributos['svg:width'], cm(144));
  const paragrafos = achar(conteudo, 'text:p');
  assert.equal(textoDoNo(paragrafos[0]), 'Ação & <b>');
  assert.ok(achar(paragrafos[1], 'text:s').length >= 1, 'espaço repetido vira text:s');
  assert.ok(achar(paragrafos[1], 'text:tab').length === 1, 'tabulação vira text:tab');
});

test('ODP: imagem de fundo ligada ao arquivo em Pictures/ e link como text:a', async () => {
  const url = 'https://exemplo.com/x?y=1&z=2';
  const doc = docFixo([{
    pagina: { largura: A4_L, altura: A4_A }, fundo: 'f', caixas: [caixa(0, 0, 300, 30, [[trecho('clique', { link: url })]])], imagens: [],
  }], [imagemDeTeste('f', 3, 3)]);
  const { zip } = await gerar(odp, doc);
  const conteudo = xml(zip, 'content.xml');
  const img = achar(conteudo, 'draw:image')[0];
  assert.equal(img.atributos['xlink:href'], 'Pictures/imagem1.png');
  assert.ok(zip.tem('Pictures/imagem1.png'), 'arquivo da imagem existe');
  assert.equal(resolverNoPacote('content.xml', img.atributos['xlink:href']), 'Pictures/imagem1.png');
  const link = achar(conteudo, 'text:a')[0];
  assert.equal(link.atributos['xlink:href'], url, 'o & volta inteiro depois de decodificar');
  assert.equal(textoDoNo(link), 'clique');
});

test('ODP: link não seguro vira texto puro', async () => {
  const doc = docFixo([{
    pagina: { largura: A4_L, altura: A4_A }, caixas: [caixa(0, 0, 300, 30, [[trecho('x', { link: 'javascript:alert(1)' })]])], imagens: [],
  }]);
  const { zip } = await gerar(odp, doc);
  assert.equal(achar(xml(zip, 'content.xml'), 'text:a').length, 0);
});

/* ───────────────────────── execução ───────────────────────── */

Promise.all(pendentes).then(() => {
  console.log(`\n${passed} ok, ${failed} falharam.`);
  process.exit(failed ? 1 : 0);
});

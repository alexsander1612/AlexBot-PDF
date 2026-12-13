// tests/convert-slides.test.ts : leitores de apresentação (C13, Flora). Roda com: node tests/convert-slides.test.ts
// Cobre PPTX e ODP → DocModel 'fixo'. As amostras são MONTADAS aqui (nada baixado): ZIP com fflate, XML escrito
// à mão e um PNG mínimo. Cobre: posição herdada do layout (PPTX) e do mestre (ODP), tamanho do slide, ordem
// dos slides, fundo de cor, grupo com transformação, cor de tema com mapa escuro, rotação, imagem, aviso
// SLIDE_SIMPLIFICADO e CONTEUDO_NAO_SUPORTADO. Hostis: DOCTYPE, entidade, profundidade 256, relação externa,
// caminho que sai do pacote, parte que falta, nome de entrada com '..', cifrado e tipo errado.
import assert from 'node:assert/strict';
import { zipSync } from 'fflate';
import { ehConvertError } from '../src/core/convert/erros.ts';
import { criarCtx } from '../src/core/convert/ctx.ts';
import type { Caixa, DocModel, ImagemDoc, ImagemPosta, Leitor, PaginaFixa, Trecho } from '../src/core/convert/contrato.ts';
import { leitor as leitorPptx } from '../src/core/convert/leitores/pptx.ts';
import { leitor as leitorOdp } from '../src/core/convert/leitores/odp.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

const enc = new TextEncoder();
const EMU = 12700;   // EMU por ponto

/** PNG mínimo válido no cabeçalho (IHDR), com IDAT e IEND. Só o necessário para o leitor. */
function pngMinimo(largura: number, altura: number): Uint8Array {
  const partes: number[] = [137, 80, 78, 71, 13, 10, 26, 10];
  const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const bloco = (tipo: string, dados: number[]) => {
    partes.push(...u32(dados.length), ...[...tipo].map(c => c.charCodeAt(0)), ...dados, 0, 0, 0, 0);
  };
  bloco('IHDR', [...u32(largura), ...u32(altura), 8, 2, 0, 0, 0]);
  bloco('IDAT', [0x78, 0x9c, 0x63, 0, 0, 0, 1, 0, 1]);
  bloco('IEND', []);
  return Uint8Array.from(partes);
}
const PNG = pngMinimo(40, 20);

function ctxDeTeste() {
  const imagens = new Map<string, ImagemDoc>();
  const ctx = criarCtx({ nomeBase: 'teste', conferir() {}, async ceder() {}, progresso() {}, imagens, lerFonte: async () => new Uint8Array(0) });
  return { ctx, imagens };
}

async function lerCom(l: Leitor, bytes: Uint8Array) {
  const { ctx } = ctxDeTeste();
  const doc = await l.ler(bytes, {}, ctx);
  const avisos = Object.fromEntries(ctx.avisosDoTrabalho().map(a => [a.codigo, a.quantidade]));
  return { doc, avisos };
}

async function erroDe(l: Leitor, bytes: Uint8Array): Promise<string> {
  try { await lerCom(l, bytes); return 'ok'; }
  catch (e) { return ehConvertError(e) ? e.codigo : `outro: ${(e as Error).message}`; }
}

function paginasDe(doc: DocModel): PaginaFixa[] {
  assert.equal(doc.conteudo.forma, 'fixo');
  return (doc.conteudo as { forma: 'fixo'; paginas: PaginaFixa[] }).paginas;
}
const textoDaCaixa = (c: Caixa) => c.linhas.map(l => l.map(t => t.texto).join('')).join('\n');
const perto = (a: number, b: number, tol = 0.05) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

// ───────── montagem de PPTX ─────────
const NS_P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const xml = (corpo: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${corpo}`;
const REL = (fim: string) => `http://schemas.openxmlformats.org/officeDocument/2006/relationships/${fim}`;
function relacoes(itens: { id: string; tipo: string; alvo: string; externo?: boolean }[]): string {
  return xml(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${itens.map(i =>
    `<Relationship Id="${i.id}" Type="${i.tipo}" Target="${i.alvo}"${i.externo ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`);
}
const sp = (id: number, nome: string, xfrm: string, corpoTx: string, extra = '') =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${nome}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm}</p:spPr><p:txBody>${corpoTx}</p:txBody>${extra}</p:sp>`;
const xfrm = (x: number, y: number, cx: number, cy: number, rot = 0) =>
  `<a:xfrm${rot ? ` rot="${rot}"` : ''}><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;
const slideXml = (conteudo: string, fundo = '') =>
  xml(`<p:sld ${NS_P}><p:cSld>${fundo}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${conteudo}</p:spTree></p:cSld></p:sld>`);
const TEMA = xml(`<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="t"><a:themeElements><a:clrScheme name="c">` +
  `<a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="203040"/></a:dk2><a:lt2><a:srgbClr val="E0E0E0"/></a:lt2>` +
  `<a:accent1><a:srgbClr val="FF0000"/></a:accent1><a:accent2><a:srgbClr val="00FF00"/></a:accent2><a:accent3><a:srgbClr val="0000FF"/></a:accent3>` +
  `<a:accent4><a:srgbClr val="FFFF00"/></a:accent4><a:accent5><a:srgbClr val="FF00FF"/></a:accent5><a:accent6><a:srgbClr val="00FFFF"/></a:accent6>` +
  `<a:hlink><a:srgbClr val="0000EE"/></a:hlink><a:folHlink><a:srgbClr val="551A8B"/></a:folHlink></a:clrScheme></a:themeElements></a:theme>`);
/** Mestre escuro: tx1 aponta para lt1 (texto claro). */
const MESTRE = xml(`<p:sldMaster ${NS_P}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Título"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(254000, 254000, 6350000, 762000)}</p:spPr><p:txBody><a:bodyPr/><a:p><a:endParaRPr/></a:p></p:txBody></p:sp>` +
  `</p:spTree></p:cSld><p:clrMap bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:sldMaster>`);
/** Layout: placeholder de corpo (idx 1) com posição que o slide herda. */
const LAYOUT = xml(`<p:sldLayout ${NS_P}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Corpo"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(1000000, 2000000, 5000000, 3000000)}</p:spPr><p:txBody><a:bodyPr/><a:p><a:endParaRPr/></a:p></p:txBody></p:sp>` +
  `</p:spTree></p:cSld></p:sldLayout>`);
const RELS_PARTES = {
  layout: relacoes([{ id: 'rId1', tipo: REL('slideMaster'), alvo: '../slideMasters/slideMaster1.xml' }]),
  mestre: relacoes([{ id: 'rId1', tipo: REL('theme'), alvo: '../theme/theme1.xml' }]),
};

/** Slide 1 (o terceiro da lista de ids, então o primeiro a aparecer: a ordem vem de sldIdLst). */
const SLIDE1 = slideXml(
  // placeholder sem posição: herda do layout (x 1000000, y 2000000, 5000000 × 3000000 EMU)
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Corpo"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/>` +
  `<a:p><a:r><a:rPr sz="2400" b="1"/><a:t>Corpo herdado</a:t></a:r></a:p></p:txBody></p:sp>` +
  // caixa com rotação de 90 graus, cor do tema tx1 (mestre escuro: vira lt1, branco) e itálico
  sp(3, 'Caixa', xfrm(1270000, 1270000, 2540000, 1270000, 5400000),
    `<a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0"/><a:p><a:r><a:rPr><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:rPr><a:t>Texto </a:t></a:r>` +
    `<a:r><a:rPr i="1"/><a:t>itálico</a:t></a:r></a:p>`) +
  // imagem interna
  `<p:pic><p:nvPicPr><p:cNvPr id="4" name="Foto"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/></p:blipFill>` +
  `<p:spPr>${xfrm(2540000, 2540000, 1270000, 635000)}</p:spPr></p:pic>` +
  // grupo com escala 2 e deslocamento: filho em (10 pt, 10 pt) vira (120 pt, 70 pt), 20 × 20 pt
  `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="5" name="Grupo"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
  `<p:grpSpPr><a:xfrm><a:off x="1270000" y="635000"/><a:ext cx="2540000" cy="1270000"/><a:chOff x="0" y="0"/><a:chExt cx="1270000" cy="635000"/></a:xfrm></p:grpSpPr>` +
  sp(6, 'Dentro do grupo', xfrm(127000, 127000, 127000, 127000),
    `<a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0"/><a:p><a:r><a:t>Grupo</a:t></a:r></a:p>`) + `</p:grpSp>` +
  // forma sem texto (retângulo com preenchimento) e um gráfico: os dois viram aviso
  `<p:sp><p:nvSpPr><p:cNvPr id="7" name="Retângulo"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(0, 0, 914400, 914400)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:sp>` +
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="8" name="Gráfico"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr></p:graphicFrame>`,
  `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="102030"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`,
);
const RELS_SLIDE1 = relacoes([
  { id: 'rId1', tipo: REL('slideLayout'), alvo: '../slideLayouts/slideLayout1.xml' },
  { id: 'rId2', tipo: REL('image'), alvo: '../media/image1.png' },
]);

/** Slide 2 (o primeiro da ordem): texto e três imagens ruins: externa, caminho que sai do pacote, parte que falta. */
const SLIDE2 = slideXml(
  sp(2, 'Abertura', xfrm(254000, 254000, 3810000, 762000), `<a:bodyPr/><a:p><a:r><a:t>Slide dois</a:t></a:r></a:p>`) +
  `<p:pic><p:nvPicPr><p:cNvPr id="3" name="Externa"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/></p:blipFill><p:spPr>${xfrm(0, 0, 1270000, 1270000)}</p:spPr></p:pic>` +
  `<p:pic><p:nvPicPr><p:cNvPr id="4" name="Fora"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId3"/></p:blipFill><p:spPr>${xfrm(0, 0, 1270000, 1270000)}</p:spPr></p:pic>` +
  `<p:pic><p:nvPicPr><p:cNvPr id="5" name="Falta"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId4"/></p:blipFill><p:spPr>${xfrm(0, 0, 1270000, 1270000)}</p:spPr></p:pic>`,
);
const RELS_SLIDE2 = relacoes([
  { id: 'rId1', tipo: REL('slideLayout'), alvo: '../slideLayouts/slideLayout1.xml' },
  { id: 'rId2', tipo: REL('image'), alvo: 'https://exemplo.invalido/imagem.png', externo: true },
  { id: 'rId3', tipo: REL('image'), alvo: '../../../../../etc/passwd' },
  { id: 'rId4', tipo: REL('image'), alvo: '../media/nao-existe.png' },
]);

function pptxBase(extra: Record<string, string | Uint8Array> = {}, slides?: { slide1?: string; slide2?: string; presentacao?: string }): Uint8Array {
  const sz = '<p:sldSz cx="9144000" cy="6858000"/>';
  const apresentacao = slides?.presentacao ?? xml(`<p:presentation ${NS_P}><p:sldMasterIdLst/><p:sldIdLst>` +
    `<p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst>${sz}</p:presentation>`);
  const arquivos: Record<string, Uint8Array> = {
    '[Content_Types].xml': enc.encode(xml('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')),
    'ppt/presentation.xml': enc.encode(apresentacao),
    'ppt/_rels/presentation.xml.rels': enc.encode(relacoes([
      { id: 'rId1', tipo: REL('slide'), alvo: 'slides/slide2.xml' },
      { id: 'rId2', tipo: REL('slide'), alvo: 'slides/slide1.xml' },
    ])),
    'ppt/slides/slide1.xml': enc.encode(slides?.slide1 ?? SLIDE1),
    'ppt/slides/_rels/slide1.xml.rels': enc.encode(RELS_SLIDE1),
    'ppt/slides/slide2.xml': enc.encode(slides?.slide2 ?? SLIDE2),
    'ppt/slides/_rels/slide2.xml.rels': enc.encode(RELS_SLIDE2),
    'ppt/slideLayouts/slideLayout1.xml': enc.encode(LAYOUT),
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': enc.encode(RELS_PARTES.layout),
    'ppt/slideMasters/slideMaster1.xml': enc.encode(MESTRE),
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': enc.encode(RELS_PARTES.mestre),
    'ppt/theme/theme1.xml': enc.encode(TEMA),
    'ppt/media/image1.png': PNG,
    'docProps/core.xml': enc.encode(xml('<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Reunião de teste</dc:title></cp:coreProperties>')),
    ...extra,
  };
  return zipSync(arquivos);
}

const PPTX_LEITOR = leitorPptx;

// ───────── montagem de ODP ─────────
const NS_O = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"';
const ESTILOS_ODP = xml(`<office:document-styles ${NS_O}><office:automatic-styles><style:page-layout style:name="PL1"><style:page-layout-properties fo:page-width="25.4cm" fo:page-height="14.29cm"/></style:page-layout></office:automatic-styles>` +
  `<office:master-styles><style:master-page style:name="Mestre" style:page-layout-name="PL1"><draw:frame presentation:class="title" svg:x="1cm" svg:y="1cm" svg:width="20cm" svg:height="3cm"/></style:master-page></office:master-styles></office:document-styles>`);
const CONTEUDO_ODP = (corpoPaginas: string, cabecalho = '<?xml version="1.0" encoding="UTF-8"?>\n') => cabecalho +
  `<office:document-content ${NS_O}><office:automatic-styles>` +
  `<style:style style:name="T1" style:family="text"><style:text-properties fo:font-size="20pt" fo:font-weight="bold" fo:color="#00ff00"/></style:style>` +
  `<style:style style:name="dp1" style:family="drawing-page"><style:drawing-page-properties draw:fill="solid" draw:fill-color="#ff0000"/></style:style>` +
  `</office:automatic-styles><office:body><office:presentation>${corpoPaginas}</office:presentation></office:body></office:document-content>`;
const PAGINAS_ODP =
  `<draw:page draw:name="1" draw:style-name="dp1" draw:master-page-name="Mestre">` +
  `<draw:frame presentation:class="title" presentation:placeholder="true"><draw:text-box><text:p>Título</text:p></draw:text-box></draw:frame>` +
  `<draw:frame svg:x="2cm" svg:y="3cm" svg:width="10cm" svg:height="4cm"><draw:text-box><text:p>Texto <text:span text:style-name="T1">forte</text:span></text:p></draw:text-box></draw:frame>` +
  `<draw:rect svg:x="1cm" svg:y="10cm" svg:width="2cm" svg:height="2cm"><text:p>Dentro</text:p></draw:rect>` +
  `<draw:frame svg:x="8cm" svg:y="10cm" svg:width="5cm" svg:height="4cm"><draw:image xlink:href="Pictures/a.png"/></draw:frame>` +
  `<draw:frame svg:x="15cm" svg:y="10cm" svg:width="5cm" svg:height="4cm"><draw:object xlink:href="./Object 1"/></draw:frame>` +
  `</draw:page>` +
  `<draw:page draw:name="2" draw:master-page-name="Mestre">` +
  `<draw:frame svg:x="1cm" svg:y="1cm" svg:width="5cm" svg:height="4cm"><draw:image xlink:href="https://exemplo.invalido/i.png"/></draw:frame>` +
  `</draw:page>`;
const META_ODP = xml(`<office:document-meta ${NS_O}><office:meta><dc:title>Apresentação de teste</dc:title></office:meta></office:document-meta>`);
const MANIFESTO = xml(`<manifest:manifest ${NS_O}><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.presentation"/></manifest:manifest>`);

function odpBase(conteudo = CONTEUDO_ODP(PAGINAS_ODP), extra: Record<string, string | Uint8Array> = {}, mimetype = 'application/vnd.oasis.opendocument.presentation', manifesto = MANIFESTO): Uint8Array {
  return zipSync({
    mimetype: enc.encode(mimetype),
    'content.xml': enc.encode(conteudo),
    'styles.xml': enc.encode(ESTILOS_ODP),
    'meta.xml': enc.encode(META_ODP),
    'META-INF/manifest.xml': enc.encode(manifesto),
    'Pictures/a.png': PNG,
    ...extra,
  });
}

// ───────── testes PPTX ─────────
await test('PPTX: tamanho do slide 720 × 540 pt, duas páginas fixas', async () => {
  const { doc } = await lerCom(PPTX_LEITOR, pptxBase());
  const pags = paginasDe(doc);
  assert.equal(pags.length, 2);
  perto(pags[0].pagina.largura, 720); perto(pags[0].pagina.altura, 540);
});

await test('PPTX: ordem dos slides vem de sldIdLst (slide2.xml aparece primeiro)', async () => {
  const { doc } = await lerCom(PPTX_LEITOR, pptxBase());
  const pags = paginasDe(doc);
  assert.equal(textoDaCaixa(pags[0].caixas[0]), 'Slide dois');
  assert.ok(pags[1].caixas.some(c => textoDaCaixa(c).includes('Corpo herdado')));
});

await test('PPTX: placeholder sem posição herda do layout (x, y, tamanho) com insets padrão', async () => {
  const { doc } = await lerCom(PPTX_LEITOR, pptxBase());
  const c = paginasDe(doc)[1].caixas.find(c => textoDaCaixa(c).includes('Corpo herdado')) as Caixa;
  perto(c.x, 1000000 / EMU + 91440 / EMU);
  perto(c.y, 2000000 / EMU + 45720 / EMU);
  perto(c.largura, 5000000 / EMU - 2 * 91440 / EMU);
  perto(c.altura, 3000000 / EMU - 2 * 45720 / EMU);
  assert.equal(c.linhas[0][0].tamanho, 24);
  assert.equal(c.linhas[0][0].negrito, true);
});

await test('PPTX: rotação 90 graus, cor do tema pelo mapa escuro (tx1 → lt1) e itálico', async () => {
  const { doc } = await lerCom(PPTX_LEITOR, pptxBase());
  const c = paginasDe(doc)[1].caixas.find(c => textoDaCaixa(c).startsWith('Texto')) as Caixa;
  assert.equal(c.rotacao, 90);
  perto(c.x, 100); perto(c.y, 100); perto(c.largura, 200); perto(c.altura, 100);
  assert.deepEqual(c.linhas[0][0].cor, [1, 1, 1]);
  assert.equal(c.linhas[0][1].italico, true);
  assert.equal(textoDaCaixa(c), 'Texto itálico');
});

await test('PPTX: grupo com escala 2 posiciona o filho em (120, 70) pt, 20 × 20 pt', async () => {
  const { doc } = await lerCom(PPTX_LEITOR, pptxBase());
  const c = paginasDe(doc)[1].caixas.find(c => textoDaCaixa(c) === 'Grupo') as Caixa;
  perto(c.x, 120); perto(c.y, 70); perto(c.largura, 20); perto(c.altura, 20);
});

await test('PPTX: fundo de cor sólida vira imagem 1 × 1 guardada no modelo', async () => {
  const { doc } = await lerCom(PPTX_LEITOR, pptxBase());
  const pags = paginasDe(doc);
  assert.ok(pags[1].fundo !== undefined);
  const img = doc.imagens.get(pags[1].fundo as string) as ImagemDoc;
  assert.equal(img.largura, 1); assert.equal(img.altura, 1);
  assert.equal(pags[0].fundo, undefined, 'slide 2 (primeiro da ordem) não tem fundo nem no layout nem no mestre');
});

await test('PPTX: imagem posta com posição e tamanho do slide, e está no modelo', async () => {
  const { doc } = await lerCom(PPTX_LEITOR, pptxBase());
  const im = paginasDe(doc)[1].imagens[0] as ImagemPosta;
  assert.ok(im, 'imagem do slide 1');
  perto(im.x, 200); perto(im.y, 200); perto(im.largura, 100); perto(im.altura, 50);
  assert.ok(doc.imagens.has(im.imagem));
});

await test('PPTX: título do documento vem de docProps/core.xml; SLIDE_SIMPLIFICADO e contagens de aviso', async () => {
  const { doc, avisos } = await lerCom(PPTX_LEITOR, pptxBase());
  assert.equal(doc.meta.titulo, 'Reunião de teste');
  assert.equal(avisos.SLIDE_SIMPLIFICADO, 1);
  // slide 1: retângulo + gráfico. slide 2: imagem em caminho que falta
  assert.equal(avisos.CONTEUDO_NAO_SUPORTADO, 3);
  // slide 2: relação externa e caminho que sai do pacote
  assert.equal(avisos.RECURSO_EXTERNO_IGNORADO, 2);
});

await test('PPTX: relação externa e caminho fora do pacote não entram como imagem do slide 2', async () => {
  const { doc } = await lerCom(PPTX_LEITOR, pptxBase());
  assert.equal(paginasDe(doc)[0].imagens.length, 0);
  assert.equal(doc.imagens.size, 2, 'imagem do slide 1 (40 × 20) e fundo de cor 1 × 1 do slide 1; o slide 2 não guarda nada');
});

await test('PPTX: sem texto de notas no documento', async () => {
  const notas = { 'ppt/notesSlides/notesSlide1.xml': enc.encode(xml(`<p:notes ${NS_P}><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>SEGREDO</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`)) };
  const { doc } = await lerCom(PPTX_LEITOR, pptxBase(notas));
  const todo = JSON.stringify(paginasDe(doc));
  assert.ok(!todo.includes('SEGREDO'));
});

// Hostis PPTX
await test('PPTX hostil: DOCTYPE no slide é recusado (INVALIDO)', async () => {
  const s = `<?xml version="1.0"?>\n<!DOCTYPE p:sld [<!ENTITY x "y">]>\n` + SLIDE1.replace(/^<\?xml[^>]*>\n/, '');
  assert.equal(await erroDe(PPTX_LEITOR, pptxBase({}, { slide1: s })), 'INVALIDO');
});

await test('PPTX hostil: entidade externa no texto é recusada (INVALIDO)', async () => {
  const s = SLIDE1.replace('Corpo herdado', '&xxe;');
  assert.equal(await erroDe(PPTX_LEITOR, pptxBase({}, { slide1: s })), 'INVALIDO');
});

await test('PPTX hostil: profundidade 300 no slide é recusada (INVALIDO)', async () => {
  const s = slideXml('<a:x>'.repeat(300) + '</a:x>'.repeat(300));
  assert.equal(await erroDe(PPTX_LEITOR, pptxBase({}, { slide1: s })), 'INVALIDO');
});

await test('PPTX hostil: nome de entrada com ".." é recusado pelo ZIP (INVALIDO)', async () => {
  assert.equal(await erroDe(PPTX_LEITOR, pptxBase({ '../fora.xml': enc.encode('<x/>') })), 'INVALIDO');
});

await test('PPTX hostil: arquivo cifrado (contêiner OLE) não é lido; sem a apresentação é INVALIDO', async () => {
  const ole = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
  assert.equal(await erroDe(PPTX_LEITOR, ole), 'INVALIDO');
  assert.equal(await erroDe(PPTX_LEITOR, zipSync({ 'outro.xml': enc.encode('<x/>') })), 'INVALIDO');
});

// ───────── testes ODP ─────────
const ODP_LEITOR = leitorOdp;

await test('ODP: página do tamanho do mestre (25,4 × 14,29 cm = 720 × 405 pt), duas páginas', async () => {
  const { doc } = await lerCom(ODP_LEITOR, odpBase());
  const pags = paginasDe(doc);
  assert.equal(pags.length, 2);
  perto(pags[0].pagina.largura, 720, 0.2); perto(pags[0].pagina.altura, 405, 0.2);
});

await test('ODP: placeholder sem posição herda o quadro de título do mestre', async () => {
  const { doc } = await lerCom(ODP_LEITOR, odpBase());
  const c = paginasDe(doc)[0].caixas.find(c => textoDaCaixa(c) === 'Título') as Caixa;
  assert.ok(c, 'caixa do título');
  perto(c.x, 28.3465); perto(c.y, 28.3465); perto(c.largura, 566.93, 0.1); perto(c.altura, 85.04, 0.1);
});

await test('ODP: estilo de texto de span (tamanho, negrito, cor) e texto normal', async () => {
  const { doc } = await lerCom(ODP_LEITOR, odpBase());
  const c = paginasDe(doc)[0].caixas.find(c => textoDaCaixa(c).startsWith('Texto')) as Caixa;
  const forte = c.linhas[0][1] as Trecho;
  assert.equal(forte.texto, 'forte');
  assert.equal(forte.tamanho, 20); assert.equal(forte.negrito, true);
  assert.deepEqual(forte.cor, [0, 1, 0]);
  assert.equal(c.linhas[0][0].negrito, undefined);
  perto(c.x, 56.69, 0.1);
});

await test('ODP: fundo de cor da página (estilo drawing-page sólido) vira imagem', async () => {
  const { doc } = await lerCom(ODP_LEITOR, odpBase());
  const pags = paginasDe(doc);
  assert.ok(pags[0].fundo !== undefined);
  assert.equal((doc.imagens.get(pags[0].fundo as string) as ImagemDoc).largura, 1);
  assert.equal(pags[1].fundo, undefined);
});

await test('ODP: imagem de quadro entra com posição; forma com texto vira caixa e aviso; objeto vira aviso', async () => {
  const { doc, avisos } = await lerCom(ODP_LEITOR, odpBase());
  const p = paginasDe(doc)[0];
  assert.equal(p.imagens.length, 1);
  perto(p.imagens[0].x, 226.77, 0.1);
  assert.ok(p.caixas.some(c => textoDaCaixa(c) === 'Dentro'));
  // página 1: forma com texto + objeto; página 2: imagem externa
  assert.equal(avisos.CONTEUDO_NAO_SUPORTADO, 2);
  assert.equal(avisos.RECURSO_EXTERNO_IGNORADO, 1);
  assert.equal(avisos.SLIDE_SIMPLIFICADO, 1);
  assert.equal(doc.meta.titulo, 'Apresentação de teste');
});

// Hostis ODP
await test('ODP hostil: DOCTYPE no content.xml é recusado (INVALIDO)', async () => {
  const conteudo = CONTEUDO_ODP(PAGINAS_ODP, '<?xml version="1.0"?>\n<!DOCTYPE office:document-content [<!ENTITY x "y">]>\n');
  assert.equal(await erroDe(ODP_LEITOR, odpBase(conteudo)), 'INVALIDO');
});

await test('ODP hostil: manifesto com encryption-data é PROTEGIDO', async () => {
  const cifrado = xml(`<manifest:manifest ${NS_O}><manifest:file-entry manifest:full-path="content.xml"><manifest:encryption-data/></manifest:file-entry></manifest:manifest>`);
  assert.equal(await erroDe(ODP_LEITOR, odpBase(undefined, {}, undefined, cifrado)), 'PROTEGIDO');
});

await test('ODP hostil: tipo que não é apresentação é INVALIDO', async () => {
  assert.equal(await erroDe(ODP_LEITOR, odpBase(undefined, {}, 'text/plain')), 'INVALIDO');
});

await test('ODP hostil: URL na imagem não é buscada (aviso) e nome com ".." é recusado', async () => {
  const { avisos } = await lerCom(ODP_LEITOR, odpBase());
  assert.equal(avisos.RECURSO_EXTERNO_IGNORADO, 1);
  assert.equal(await erroDe(ODP_LEITOR, odpBase(undefined, { '../fora.png': PNG })), 'INVALIDO');
});

await test('ODP hostil: profundidade 300 no content.xml é recusada (INVALIDO)', async () => {
  const pag = `<draw:page draw:name="1">${'<draw:g>'.repeat(300)}${'</draw:g>'.repeat(300)}</draw:page>`;
  assert.equal(await erroDe(ODP_LEITOR, odpBase(CONTEUDO_ODP(pag))), 'INVALIDO');
});

console.log(`\n${passed} ok, ${failed} falharam`);
process.exitCode = failed ? 1 : 0;

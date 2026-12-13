/**
 * Fase C (C08, Lia): escritor PPTX (PowerPoint). Forma: fixo. PPTX MÍNIMO À MÃO, com fflate (D121: pptxgenjs fica fora).
 *
 * Um slide por página. Um PPTX tem um tamanho só: o slide é o da PRIMEIRA página, e as páginas de outro tamanho entram
 * com escala uniforme e centralizadas (slides-comum.ts). Em cada slide: a imagem da página (sem texto) como fundo, as
 * imagens postas e, por cima, as caixas de texto editáveis (txBox, sem ajuste automático, `wrap="none"`: cada linha do
 * PDF é um parágrafo e a fonte trocada não quebra linha onde o original não quebrava).
 *
 * Pacote (a ordem das entradas: [Content_Types].xml primeiro): _rels/.rels; ppt/presentation.xml e seus rels;
 * presProps, viewProps, tableStyles; slideMaster1 (com rels), slideLayout1 "Em branco" (com rels), theme1 completo
 * (12 cores, fontes maior e menor, 3 itens em cada lista de formato); slides (com rels); ppt/media/.
 * Unidades: EMU (pt × 12 700). O sldSz fica entre 914 400 e 51 206 400 EMU (1 a 56 polegadas).
 * Texto: sempre por `EscritorXml` (escapa e tira controle); links só http, https e mailto, como relação externa.
 */
import type { Ctx, Escritor, Saida } from '../contrato.ts';
import type { DocModel, IdImagem, PaginaFixa } from '../modelo.ts';
import { PAGINA_A4 } from '../modelo.ts';
import { ConvertError } from '../erros.ts';
import { EscritorXml } from '../xml/escrever.ts';
import { EscritorZip } from '../zip/escrever.ts';
import { extensaoImagem } from './comum.ts';
import { type CaixaNorm, type Dimensoes, dimensoesDe, type ImagemNorm, normalizarPaginas, type PaginaNorm, partesDoTexto, type Run, TAMANHO_PADRAO_PT } from './slides-comum.ts';

/**
 * Constantes do pacote PPTX: tipo MIME, namespaces (a, r, p, pacote, tipos de conteúdo), prefixos dos tipos de relação e de conteúdo, idioma e o rId do layout.
 * São fixas: o PowerPoint exige esses valores exatos.
 */
const MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const NS_PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const NS_CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const CT_PKG_REL = 'application/vnd.openxmlformats-package.relationships+xml';
const CT_P = 'application/vnd.openxmlformats-officedocument.presentationml.';
const CT_O = 'application/vnd.openxmlformats-officedocument.';
const ATRIBUTOS_RAIZ: Record<string, string> = { 'xmlns:a': NS_A, 'xmlns:r': NS_R, 'xmlns:p': NS_P };
const IDIOMA = 'pt-BR';
const LAYOUT_RID = 'rId1';
/** Codificador UTF-8 para as partes XML. */
const codificador = new TextEncoder();

/** Texto → bytes UTF-8 para uma parte do pacote. */
const enc = (s: string): Uint8Array => codificador.encode(s);
/** EMU (unidade do OOXML) por ponto: 1 pt = 12 700 EMU. */
const EMU_POR_PONTO = 12_700;
/** Limites de tamanho de fonte em centésimos de ponto: 1 pt (100) a 4 000 pt (400 000), limite do PowerPoint. */
const SZ_MINIMO = 100;
const SZ_MAXIMO = 400_000;
/** Deslocamento da linha de base em milésimos de porcento (sobrescrito e subscrito). */
const BASELINE_SOBRESCRITO = 30000;
const BASELINE_SUBSCRITO = -25000;
/** Ids fixos do PowerPoint: do mestre, do layout e do primeiro slide. */
const ID_MESTRE = 2147483648;
const ID_LAYOUT = 2147483649;
const ID_PRIMEIRO_SLIDE = 256;
/** Primeiro rId dos slides em presentation.xml.rels (os anteriores são do mestre, presProps etc.). */
const RID_PRIMEIRO_SLIDE = 10;
/** Tamanho das notas (em EMU, padrão do PowerPoint). */
const NOTAS_LARGURA_EMU = 6858000;
const NOTAS_ALTURA_EMU = 9144000;

/** Pontos → EMU (ver EMU_POR_PONTO). */
const emu = (pt: number): number => Math.round(pt * EMU_POR_PONTO);
/** Tamanho de fonte em centésimos de ponto, entre SZ_MINIMO e SZ_MAXIMO. */
const szDe = (pt: number): number => Math.min(SZ_MAXIMO, Math.max(SZ_MINIMO, Math.round(pt * 100)));

/** Relação do pacote (`.rels`). */
interface Rel { id: string; tipo: string; alvo: string; externo?: boolean }

/** Monta um arquivo .rels (relações do pacote) a partir da lista. Links externos saem com TargetMode External. */
function relacoes(lista: Rel[]): string {
  const e = new EscritorXml().declaracao().abrir('Relationships', { xmlns: NS_PKG });
  for (const r of lista) e.vazio('Relationship', { Id: r.id, Type: r.tipo, Target: r.alvo, TargetMode: r.externo ? 'External' : undefined });
  return e.fechar('Relationships').resultado();
}

/** Relações de um slide: rId1 é o layout; imagens e links ganham id na ordem, sem repetir. */
class Relacoes {
  private lista: Rel[] = [{ id: LAYOUT_RID, tipo: `${REL}slideLayout`, alvo: '../slideLayouts/slideLayout1.xml' }];
  private porChave = new Map<string, string>();
  private proximo = 2;

  adicionar(chave: string, tipo: string, alvo: string, externo = false): string {
    const achado = this.porChave.get(chave);
    if (achado) return achado;
    const id = `rId${this.proximo++}`;
    this.lista.push({ id, tipo, alvo, externo });
    this.porChave.set(chave, id);
    return id;
  }

  xml(): string { return relacoes(this.lista); }
}

/** [Content_Types].xml: a extensão de cada tipo de arquivo (rels, xml, png, jpg) e o tipo de cada parte fixa e de cada slide. */
function tiposDeConteudo(slides: number): string {
  const e = new EscritorXml().declaracao().abrir('Types', { xmlns: NS_CT });
  e.vazio('Default', { Extension: 'rels', ContentType: CT_PKG_REL })
    .vazio('Default', { Extension: 'xml', ContentType: 'application/xml' })
    .vazio('Default', { Extension: 'png', ContentType: 'image/png' })
    .vazio('Default', { Extension: 'jpg', ContentType: 'image/jpeg' });
  const partes: [string, string][] = [
    ['/ppt/presentation.xml', `${CT_P}presentation.main+xml`],
    ['/ppt/presProps.xml', `${CT_P}presProps+xml`],
    ['/ppt/viewProps.xml', `${CT_P}viewProps+xml`],
    ['/ppt/tableStyles.xml', `${CT_P}tableStyles+xml`],
    ['/ppt/slideMasters/slideMaster1.xml', `${CT_P}slideMaster+xml`],
    ['/ppt/slideLayouts/slideLayout1.xml', `${CT_P}slideLayout+xml`],
    ['/ppt/theme/theme1.xml', `${CT_O}theme+xml`],
  ];
  for (let i = 1; i <= slides; i++) partes.push([`/ppt/slides/slide${i}.xml`, `${CT_P}slide+xml`]);
  for (const [parte, tipo] of partes) e.vazio('Override', { PartName: parte, ContentType: tipo });
  return e.fechar('Types').resultado();
}

/** rId do slide i (base 0) em presentation.xml.rels. */
const ridSlide = (i: number): string => `rId${RID_PRIMEIRO_SLIDE + i}`;

/** presentation.xml: mestre, lista de slides, tamanho do slide (o da primeira página) e tamanho das notas. */
function presentation(n: number, tamanho: Dimensoes): string {
  const e = new EscritorXml().declaracao().abrir('p:presentation', ATRIBUTOS_RAIZ);
  e.abrir('p:sldMasterIdLst').vazio('p:sldMasterId', { id: ID_MESTRE, 'r:id': 'rId1' }).fechar('p:sldMasterIdLst');
  e.abrir('p:sldIdLst');
  for (let i = 0; i < n; i++) e.vazio('p:sldId', { id: ID_PRIMEIRO_SLIDE + i, 'r:id': ridSlide(i) });
  e.fechar('p:sldIdLst');
  e.vazio('p:sldSz', { cx: emu(tamanho.largura), cy: emu(tamanho.altura) });
  e.vazio('p:notesSz', { cx: NOTAS_LARGURA_EMU, cy: NOTAS_ALTURA_EMU });
  return e.fechar('p:presentation').resultado();
}

/** presentation.xml.rels: o mestre, as propriedades, o tema, os estilos de tabela e um rId por slide. */
function presentationRels(n: number): string {
  const lista: Rel[] = [
    { id: 'rId1', tipo: `${REL}slideMaster`, alvo: 'slideMasters/slideMaster1.xml' },
    { id: 'rId2', tipo: `${REL}presProps`, alvo: 'presProps.xml' },
    { id: 'rId3', tipo: `${REL}viewProps`, alvo: 'viewProps.xml' },
    { id: 'rId4', tipo: `${REL}theme`, alvo: 'theme/theme1.xml' },
    { id: 'rId5', tipo: `${REL}tableStyles`, alvo: 'tableStyles.xml' },
  ];
  for (let i = 0; i < n; i++) lista.push({ id: ridSlide(i), tipo: `${REL}slide`, alvo: `slides/slide${i + 1}.xml` });
  return relacoes(lista);
}

/** presProps.xml: propriedades de apresentação, vazias (o padrão serve). */
function presProps(): string {
  return new EscritorXml().declaracao().vazio('p:presentationPr', ATRIBUTOS_RAIZ).resultado();
}

/** viewProps.xml: modo de visualização normal, com tamanhos de janela fixos e padrão. */
function viewProps(): string {
  const e = new EscritorXml().declaracao().abrir('p:viewPr', ATRIBUTOS_RAIZ);
  e.abrir('p:normalViewPr').vazio('p:restoredLeft', { sz: 15620 }).vazio('p:restoredTop', { sz: 94660 }).fechar('p:normalViewPr');
  return e.fechar('p:viewPr').resultado();
}

/** tableStyles.xml: lista de estilos de tabela, vazia, com o estilo padrão declarado. */
function tableStyles(): string {
  return new EscritorXml().declaracao()
    .vazio('a:tblStyleLst', { 'xmlns:a': NS_A, def: '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}' })
    .resultado();
}

/** Árvore de formas vazia (grupo raiz), para o master, o layout e os slides. */
function abrirArvore(e: EscritorXml): void {
  e.abrir('p:cSld');
  e.abrir('p:spTree');
  e.abrir('p:nvGrpSpPr').vazio('p:cNvPr', { id: 1, name: '' }).vazio('p:cNvGrpSpPr').vazio('p:nvPr').fechar('p:nvGrpSpPr');
  e.abrir('p:grpSpPr');
  e.abrir('a:xfrm').vazio('a:off', { x: 0, y: 0 }).vazio('a:ext', { cx: 0, cy: 0 })
    .vazio('a:chOff', { x: 0, y: 0 }).vazio('a:chExt', { cx: 0, cy: 0 }).fechar('a:xfrm');
  e.fechar('p:grpSpPr');
}

/** Fecha a árvore de formas aberta por abrirArvore (spTree e cSld). */
function fecharArvore(e: EscritorXml): void {
  e.fechar('p:spTree');
  e.fechar('p:cSld');
}

/** Mestre dos slides: fundo com a cor de fundo do tema e o mapa de cores (clrMap) que liga bg1, tx1 etc. às cores do tema. Não tem formas, porque o conteúdo vem dos slides. */
function slideMaster(): string {
  const e = new EscritorXml().declaracao().abrir('p:sldMaster', ATRIBUTOS_RAIZ);
  // Esquema: p:cSld tem p:bg ANTES de p:spTree.
  e.abrir('p:cSld');
  e.abrir('p:bg').abrir('p:bgRef', { idx: 1001 }).vazio('a:schemeClr', { val: 'bg1' }).fechar('p:bgRef').fechar('p:bg');
  e.abrir('p:spTree');
  e.abrir('p:nvGrpSpPr').vazio('p:cNvPr', { id: 1, name: '' }).vazio('p:cNvGrpSpPr').vazio('p:nvPr').fechar('p:nvGrpSpPr');
  e.abrir('p:grpSpPr').vazio('a:xfrm').fechar('p:grpSpPr');
  e.fechar('p:spTree');
  e.fechar('p:cSld');
  const mapa = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2', accent1: 'accent1', accent2: 'accent2', accent3: 'accent3',
    accent4: 'accent4', accent5: 'accent5', accent6: 'accent6', hlink: 'hlink', folHlink: 'folHlink' };
  e.vazio('p:clrMap', mapa);
  e.abrir('p:sldLayoutIdLst').vazio('p:sldLayoutId', { id: ID_LAYOUT, 'r:id': 'rId1' }).fechar('p:sldLayoutIdLst');
  return e.fechar('p:sldMaster').resultado();
}

/** Relações do mestre: o layout e o tema. */
function slideMasterRels(): string {
  return relacoes([
    { id: 'rId1', tipo: `${REL}slideLayout`, alvo: '../slideLayouts/slideLayout1.xml' },
    { id: 'rId2', tipo: `${REL}theme`, alvo: '../theme/theme1.xml' },
  ]);
}

/** Layout 'Em branco' (blank): sem títulos nem espaços reservados, só a árvore de formas vazia. */
function slideLayout(): string {
  const e = new EscritorXml().declaracao().abrir('p:sldLayout', { ...ATRIBUTOS_RAIZ, type: 'blank', preserve: '1' });
  e.abrir('p:cSld', { name: 'Em branco' });
  e.abrir('p:spTree');
  e.abrir('p:nvGrpSpPr').vazio('p:cNvPr', { id: 1, name: '' }).vazio('p:cNvGrpSpPr').vazio('p:nvPr').fechar('p:nvGrpSpPr');
  e.abrir('p:grpSpPr').vazio('a:xfrm').fechar('p:grpSpPr');
  e.fechar('p:spTree').fechar('p:cSld');
  e.abrir('p:clrMapOvr').vazio('a:masterClrMapping').fechar('p:clrMapOvr');
  return e.fechar('p:sldLayout').resultado();
}

/** Relações do layout: o mestre. */
function slideLayoutRels(): string {
  return relacoes([{ id: 'rId1', tipo: `${REL}slideMaster`, alvo: '../slideMasters/slideMaster1.xml' }]);
}

/** Tema completo: 12 cores, fontes maior e menor, e 3 itens em cada lista de formato (o mínimo que o PowerPoint aceita). */
function tema(): string {
  const e = new EscritorXml().declaracao().abrir('a:theme', { 'xmlns:a': NS_A, name: 'Padrao' });
  e.abrir('a:themeElements');
  e.abrir('a:clrScheme', { name: 'Padrao' });
  const cores: [string, string][] = [
    ['dk1', '000000'], ['lt1', 'FFFFFF'], ['dk2', '1F2937'], ['lt2', 'F3F4F6'],
    ['accent1', '2563EB'], ['accent2', 'DC2626'], ['accent3', '16A34A'], ['accent4', 'D97706'], ['accent5', '7C3AED'], ['accent6', '0891B2'],
    ['hlink', '0563C1'], ['folHlink', '954F72'],
  ];
  for (const [nome, hex] of cores) e.abrir(`a:${nome}`).vazio('a:srgbClr', { val: hex }).fechar(`a:${nome}`);
  e.fechar('a:clrScheme');
  e.abrir('a:fontScheme', { name: 'Padrao' });
  for (const maior of ['a:majorFont', 'a:minorFont']) {
    e.abrir(maior).vazio('a:latin', { typeface: 'Calibri' }).vazio('a:ea', { typeface: '' }).vazio('a:cs', { typeface: '' }).fechar(maior);
  }
  e.fechar('a:fontScheme');
  e.abrir('a:fmtScheme', { name: 'Padrao' });
  e.abrir('a:fillStyleLst');
  for (let i = 0; i < 3; i++) e.abrir('a:solidFill').vazio('a:schemeClr', { val: 'phClr' }).fechar('a:solidFill');
  e.fechar('a:fillStyleLst');
  e.abrir('a:lnStyleLst');
  for (const w of [6350, 12700, 19050]) e.abrir('a:ln', { w }).abrir('a:solidFill').vazio('a:schemeClr', { val: 'phClr' }).fechar('a:solidFill').fechar('a:ln');
  e.fechar('a:lnStyleLst');
  e.abrir('a:effectStyleLst');
  for (let i = 0; i < 3; i++) e.abrir('a:effectStyle').vazio('a:effectLst').fechar('a:effectStyle');
  e.fechar('a:effectStyleLst');
  e.abrir('a:bgFillStyleLst');
  for (let i = 0; i < 3; i++) e.abrir('a:solidFill').vazio('a:schemeClr', { val: 'phClr' }).fechar('a:solidFill');
  e.fechar('a:bgFillStyleLst');
  e.fechar('a:fmtScheme');
  e.fechar('a:themeElements');
  e.vazio('a:objectDefaults').vazio('a:extraClrSchemeLst');
  return e.fechar('a:theme').resultado();
}

/** Posição e tamanho de uma forma, em EMU (a:off e a:ext). */
function xfrm(e: EscritorXml, r: { x: number; y: number; largura: number; altura: number }): void {
  e.abrir('a:xfrm').vazio('a:off', { x: emu(r.x), y: emu(r.y) }).vazio('a:ext', { cx: emu(r.largura), cy: emu(r.altura) }).fechar('a:xfrm');
}

/** Imagem como p:pic: o blip aponta para a relação da imagem, com a geometria retangular e a imagem esticada na caixa. */
function figura(e: EscritorXml, id: number, nome: string, im: ImagemNorm, rid: string): void {
  e.abrir('p:pic');
  e.abrir('p:nvPicPr').vazio('p:cNvPr', { id, name: nome, descr: nome }).abrir('p:cNvPicPr').vazio('a:picLocks', { noChangeAspect: 1 })
    .fechar('p:cNvPicPr').vazio('p:nvPr').fechar('p:nvPicPr');
  e.abrir('p:blipFill').vazio('a:blip', { 'r:embed': rid }).abrir('a:stretch').vazio('a:fillRect').fechar('a:stretch').fechar('p:blipFill');
  e.abrir('p:spPr');
  xfrm(e, im);
  e.abrir('a:prstGeom', { prst: 'rect' }).vazio('a:avLst').fechar('a:prstGeom');
  e.fechar('p:spPr');
  e.fechar('p:pic');
}

/** Trecho de texto (a:r) com as propriedades da fonte (tamanho, negrito, itálico, sublinhado, riscado, posição, cor e fonte). Link vira hlinkClick com relação externa. */
function corrida(e: EscritorXml, texto: string, r: Run, rels: Relacoes): void {
  const atributos: Record<string, string | number | undefined> = {
    lang: IDIOMA,
    sz: szDe(r.tamanho),
    b: r.negrito ? 1 : undefined,
    i: r.italico ? 1 : undefined,
    u: r.sublinhado ? 'sng' : undefined,
    strike: r.riscado ? 'sngStrike' : undefined,
    baseline: r.sobrescrito ? BASELINE_SOBRESCRITO : r.subscrito ? BASELINE_SUBSCRITO : undefined,
  };
  e.abrir('a:r');
  e.abrir('a:rPr', atributos);
  e.abrir('a:solidFill').vazio('a:srgbClr', { val: r.cor }).fechar('a:solidFill');
  e.vazio('a:latin', { typeface: r.fonte });
  if (r.link) e.vazio('a:hlinkClick', { 'r:id': rels.adicionar(`link:${r.link}`, `${REL}hyperlink`, r.link, true) });
  e.fechar('a:rPr');
  e.abrir('a:t').texto(texto).fechar('a:t');
  e.fechar('a:r');
}

/** Um parágrafo (a:p) de uma linha do PDF. Quebras dentro de um trecho viram a:br, para cada pedaço ficar na sua linha sem criar novo parágrafo. */
function paragrafo(e: EscritorXml, linha: Run[], rels: Relacoes): void {
  e.abrir('a:p').vazio('a:pPr', { algn: 'l' });
  for (const r of linha) {
    partesDoTexto(r.texto).forEach((pedaco, i) => {
      if (i > 0) e.abrir('a:br').vazio('a:rPr', { lang: IDIOMA, sz: szDe(r.tamanho) }).fechar('a:br');
      if (pedaco.length > 0) corrida(e, pedaco, r, rels);
    });
  }
  e.vazio('a:endParaRPr', { lang: IDIOMA, sz: szDe(linha[0]?.tamanho ?? TAMANHO_PADRAO_PT) });
  e.fechar('a:p');
}

/** Caixa de texto editável (txBox) sem ajuste automático e com quebra de linha desligada (wrap none), para a fonte trocada não quebrar linhas que no original não quebravam. Insets zerados. */
function caixa(e: EscritorXml, id: number, c: CaixaNorm, rels: Relacoes): void {
  e.abrir('p:sp');
  e.abrir('p:nvSpPr').vazio('p:cNvPr', { id, name: `Texto ${id}` }).vazio('p:cNvSpPr', { txBox: 1 }).vazio('p:nvPr').fechar('p:nvSpPr');
  e.abrir('p:spPr');
  xfrm(e, c);
  e.abrir('a:prstGeom', { prst: 'rect' }).vazio('a:avLst').fechar('a:prstGeom');
  e.vazio('a:noFill');
  e.fechar('p:spPr');
  e.abrir('p:txBody');
  e.abrir('a:bodyPr', { wrap: 'none', lIns: 0, tIns: 0, rIns: 0, bIns: 0, rtlCol: 0, anchor: 't' }).vazio('a:noAutofit').fechar('a:bodyPr');
  e.vazio('a:lstStyle');
  for (const linha of c.linhas) paragrafo(e, linha, rels);
  e.fechar('p:txBody');
  e.fechar('p:sp');
}

/** XML de um slide: fundo da página como primeira imagem, depois as imagens postas e por último as caixas de texto (ficam por cima). Ids de forma começam em 2 (o 1 é o grupo raiz). */
function slideXml(pg: PaginaNorm, rels: Relacoes, midia: Map<IdImagem, string>): string {
  const rid = (im: ImagemNorm): string => rels.adicionar(`img:${im.img.id}`, `${REL}image`, `../media/${midia.get(im.img.id) ?? ''}`);
  const e = new EscritorXml().declaracao().abrir('p:sld', ATRIBUTOS_RAIZ);
  abrirArvore(e);
  let id = 2;
  if (pg.fundo) figura(e, id++, 'Imagem da página', pg.fundo, rid(pg.fundo));
  for (const im of pg.imagens) figura(e, id++, 'Imagem', im, rid(im));
  for (const c of pg.caixas) caixa(e, id++, c, rels);
  fecharArvore(e);
  e.abrir('p:clrMapOvr').vazio('a:masterClrMapping').fechar('p:clrMapOvr');
  e.fechar('p:sld');
  return e.resultado();
}

/** Escritor de PPTX. Como faz: normaliza as páginas no tamanho da primeira; grava as partes fixas do pacote; grava cada imagem uma vez em ppt/media e depois cada slide com as suas relações; grava com [Content_Types].xml primeiro. */
export const escritor: Escritor = {
  formato: 'pptx',
  aceita: ['fixo'],
  async escrever(doc: DocModel, _opcoes, ctx: Ctx, saida: Saida): Promise<void> {
    ctx.conferir();
    const c = doc.conteudo;
    if (c.forma !== 'fixo') throw new ConvertError('INTERNO');
    const origem: PaginaFixa[] = c.paginas.length > 0 ? c.paginas : [{ pagina: PAGINA_A4, caixas: [], imagens: [] }];
    const tamanho = dimensoesDe(origem[0].pagina);
    const paginas = await normalizarPaginas(doc, origem, ctx, tamanho);
    const n = paginas.length;

    ctx.gravando?.();
    const zip = await EscritorZip.criar(saida.arquivo(`${ctx.nomeBase}.pptx`, MIME), { conferir: () => ctx.conferir() });
    await zip.adicionar('[Content_Types].xml', enc(tiposDeConteudo(n)));
    await zip.adicionar('_rels/.rels', enc(relacoes([{ id: 'rId1', tipo: `${REL}officeDocument`, alvo: 'ppt/presentation.xml' }])));
    await zip.adicionar('ppt/presentation.xml', enc(presentation(n, tamanho)));
    await zip.adicionar('ppt/_rels/presentation.xml.rels', enc(presentationRels(n)));
    await zip.adicionar('ppt/presProps.xml', enc(presProps()));
    await zip.adicionar('ppt/viewProps.xml', enc(viewProps()));
    await zip.adicionar('ppt/tableStyles.xml', enc(tableStyles()));
    await zip.adicionar('ppt/slideMasters/slideMaster1.xml', enc(slideMaster()));
    await zip.adicionar('ppt/slideMasters/_rels/slideMaster1.xml.rels', enc(slideMasterRels()));
    await zip.adicionar('ppt/slideLayouts/slideLayout1.xml', enc(slideLayout()));
    await zip.adicionar('ppt/slideLayouts/_rels/slideLayout1.xml.rels', enc(slideLayoutRels()));
    await zip.adicionar('ppt/theme/theme1.xml', enc(tema()));

    const midia = new Map<IdImagem, string>();
    for (let i = 0; i < n; i++) {
      ctx.conferir();
      const pg = paginas[i];
      for (const im of [pg.fundo, ...pg.imagens]) {
        if (!im || midia.has(im.img.id)) continue;
        const nome = `imagem${midia.size + 1}.${extensaoImagem(im.img)}`;
        midia.set(im.img.id, nome);
        await zip.adicionar(`ppt/media/${nome}`, im.img.bytes, { armazenar: true });
      }
      const rels = new Relacoes();
      await zip.adicionar(`ppt/slides/slide${i + 1}.xml`, enc(slideXml(pg, rels, midia)));
      await zip.adicionar(`ppt/slides/_rels/slide${i + 1}.xml.rels`, enc(rels.xml()));
      ctx.progresso(i + 1, n);
      await ctx.ceder();
    }
    ctx.paginas(n);
    await zip.fechar();
  },
};

/**
 * Fase C (C06, Flora): leitor de ODT (OpenDocument Texto) → DocModel de forma 'fluxo'.
 *
 * Lê mimetype (tem de ser texto), META-INF/manifest.xml (cifrado → PROTEGIDO), content.xml, styles.xml e meta.xml.
 * Estilos: nomes automáticos (content.xml) sobrepõem os comuns (styles.xml); cadeia de pais com teto de 16 níveis.
 * Segurança: mesmo leitor XML (sem DOCTYPE/ENTITY, profundidade 256); referências externas (URL) nunca são buscadas;
 * imagens só entram pelo ctx.imagem; tabelas e repetições têm teto (1 000 colunas, 20 000 linhas).
 *
 * Simplificações assumidas: sem cabeçalho/rodapé; hiperlinks viram só o texto; notas de rodapé não entram;
 * a largura de coluna sem estilo divide a área útil da página igualmente.
 */
import type { Alinhamento, Bloco, Celula, Ctx, DocModel, Figura, ImagemDoc, Leitor, Lista, Pagina, Paragrafo, RGB, Tabela, Titulo, Trecho } from '../contrato.ts';
import { ConvertError, ehConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES } from '../limites.ts';
import { PAGINA_A4, docVazio } from '../modelo.ts';
import { abrirZip, resolverNoPacote } from '../zip/ler.ts';
import type { ArquivoZip } from '../zip/ler.ts';
import { atributo, elemento, elementos, lerXml, nomeLocal, textoDe } from '../xml/sax.ts';
import type { No } from '../xml/sax.ts';
import { buscar, corHex, medidaPt, numeroOu } from './comum-word.ts';

/** Assinatura do contêiner OLE (CFB): um arquivo assim não é ODT, então é recusado. */
const CFB = [0xd0, 0xcf, 0x11, 0xe0];
/** Assinatura do ZIP (PK): todo ODT é um ZIP por dentro. */
const ZIP_PK = [0x50, 0x4b];
/** Tipo que o arquivo mimetype do ODT tem de começar com. */
const MIME_TEXTO = 'application/vnd.oasis.opendocument.text';
/** Limites de tabela: colunas (1000), linhas (20000) e repetições de uma mesma linha (cortadas em 200). */
const MAX_COLUNAS = 1000;
const MAX_LINHAS = 20000;
const MAX_REPETICAO_LINHAS = 200;
/** Tamanho de fonte aceito (pt): só abaixo de 1000. */
const MAX_TAMANHO_FONTE_PT = 1000;
/** Pesos de fonte do ODF: 400 é normal; 600 ou mais conta como negrito. */
const PESO_NORMAL = 400;
const PESO_NEGRITO = 600;
/** Teto de estilos guardados e de níveis seguidos numa cadeia de pais (evita laço). */
const MAX_ESTILOS = 4000;
const MAX_NIVEIS_BASE = 16;
/** Página: medida máxima de lado (pt), margem máxima aceita (pt) e o A4 com margem de 2,5 cm como padrão. */
const MAX_DIM_PAGINA = 5000;
const MAX_MARGEM_PT = 300;
const MARGEM_PADRAO_PT = 70.87;
/** Figura sem tamanho no XML: o tamanho em pixels a 96 dpi vira pontos (72/96 = 0,75). */
const PT_POR_PX = 0.75;
/** Textos cortados para não inflar o arquivo: texto alternativo de imagem e título do documento. */
const MAX_ALT_IMAGEM = 500;
const MAX_TITULO = 300;
/** Espaços seguidos (text:s) aceitos num trecho, e nível de título máximo (1 a 6). */
const MAX_ESPACOS = 1000;
const MAX_NIVEL_TITULO = 6;
/** Lança INVALIDO com a frase de estrutura. Tipo never: serve dentro de expressões. */
function invalido(): never { throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura); }
/** Decodificador UTF-8 estrito: byte inválido gera erro em vez de caractere trocado em silêncio. */
const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Lê o XML de uma parte: decodifica em UTF-8 estrito (erro vira INVALIDO) e passa pelo leitor próprio, que recusa DOCTYPE e ENTITY. */
function xmlDe(bytes: Uint8Array): No {
  let s: string;
  try { s = utf8.decode(bytes); } catch { return invalido(); }
  return lerXml(s);
}

/** Propriedades de texto do ODF (style:text-properties): negrito, itálico, sublinhado, riscado, tamanho em pontos e cor. Campo ausente não entra. */
interface PropTexto { negrito?: boolean; italico?: boolean; sublinhado?: boolean; riscado?: boolean; tamanho?: number; cor?: RGB }
/** Propriedades de parágrafo do ODF (style:paragraph-properties): alinhamento, recuo, e espaço antes e depois (em pontos). Campo ausente não entra. */
interface PropPar { alinhamento?: Alinhamento; recuo?: { esquerda?: number; primeira?: number }; antes?: number; depois?: number }
/** Estilo do ODF: pai (para a cadeia de herança), nível de estrutura, propriedades de texto e de parágrafo, largura (de coluna de tabela) e cor de fundo. */
interface EstOdf { pai?: string; outline?: number; texto: PropTexto; par: PropPar; largura?: number; fundo?: RGB }
/** Estado de uma leitura: pacote, contexto, estilos, listas, layouts de página, mestre, imagens, largura útil e a página. */
interface Est {
  zip: ArquivoZip;
  ctx: Ctx;
  estilos: Map<string, EstOdf>;
  listas: Map<string, Map<number, boolean>>;     // nome do estilo de lista → nível (0-based) → ordenada?
  layouts: Map<string, { largura: number; altura: number; margem: { cima: number; direita: number; baixo: number; esquerda: number } }>;
  mestre?: string;                               // nome do layout de página usado
  imagens: Map<string, ImagemDoc>;
  larguraUtil: number;
  pagina: Pagina;
}
/** Resultado de um parágrafo ou título em montagem: trechos de texto e figuras. */
interface Saida { trechos: Trecho[]; figuras: Figura[] }
/** Lista aninhada dentro de um item: a lista que recebe os itens e o nível (0 = primeiro). */
interface Aninhada { lista: Lista; nivel: number }

/** Lê as propriedades de texto de um style:text-properties. Como faz: negrito vale se o peso for bold ou um número de 600 ou mais (PESO_NEGRITO); sem o atributo, o campo não entra (herda); tamanho e cor passam pela conversão de medida e de cor. */
function textoOdf(s: No): PropTexto {
  const p: PropTexto = {};
  const fw = atributo(s, 'font-weight');
  if (fw !== undefined) p.negrito = fw === 'bold' || numeroOu(fw, PESO_NORMAL) >= PESO_NEGRITO;
  const fs = atributo(s, 'font-style');
  if (fs !== undefined) p.italico = fs === 'italic' || fs === 'oblique';
  const u = atributo(s, 'text-underline-style');
  if (u !== undefined) p.sublinhado = u !== 'none';
  const k = atributo(s, 'text-line-through-style');
  if (k !== undefined) p.riscado = k !== 'none';
  const tam = medidaPt(atributo(s, 'font-size'));
  if (tam !== undefined && tam > 0 && tam < MAX_TAMANHO_FONTE_PT) p.tamanho = tam;
  const cor = corHex(atributo(s, 'color'));
  if (cor) p.cor = cor;
  return p;
}

/** Lê as propriedades de parágrafo de um style:paragraph-properties. Como faz: traduz o alinhamento (start, end, justify) para o modelo e converte margens e recuo para pontos; só entra o que existe no XML. */
function parOdf(pp: No): PropPar {
  const p: PropPar = {};
  const al = atributo(pp, 'text-align');
  if (al === 'start' || al === 'left') p.alinhamento = 'esquerda';
  else if (al === 'center') p.alinhamento = 'centro';
  else if (al === 'end' || al === 'right') p.alinhamento = 'direita';
  else if (al === 'justify') p.alinhamento = 'justificado';
  const r: { esquerda?: number; primeira?: number } = {};
  const esq = medidaPt(atributo(pp, 'margin-left')); if (esq !== undefined) r.esquerda = esq;
  const pri = medidaPt(atributo(pp, 'text-indent')); if (pri !== undefined) r.primeira = pri;
  if (Object.keys(r).length) p.recuo = r;
  const antes = medidaPt(atributo(pp, 'margin-top')); if (antes !== undefined) p.antes = antes;
  const depois = medidaPt(atributo(pp, 'margin-bottom')); if (depois !== undefined) p.depois = depois;
  return p;
}

/** Guarda um layout de página (style:page-layout). Como faz: tamanho precisa ser positivo e até MAX_DIM_PAGINA; cada margem vale se estiver entre 0 e MAX_MARGEM_PT, senão cai para o padrão. */
function registrarLayout(e: Est, pl: No): void {
  const nome = atributo(pl, 'name');
  const props = elemento(pl, 'page-layout-properties');
  if (!nome || !props) return;
  const L = (a: string) => medidaPt(atributo(props, a));
  const largura = L('page-width'), altura = L('page-height');
  if (!(largura && altura && largura > 0 && altura > 0 && largura <= MAX_DIM_PAGINA && altura <= MAX_DIM_PAGINA)) return;
  const m = (a: string) => { const v = L(a); return v !== undefined && v >= 0 && v <= MAX_MARGEM_PT ? v : MARGEM_PADRAO_PT; };
  e.layouts.set(nome, { largura, altura, margem: { cima: m('margin-top'), direita: m('margin-right'), baixo: m('margin-bottom'), esquerda: m('margin-left') } });
}

/** Lê os estilos de uma seção (styles, automatic-styles, master-styles) de um XML do pacote. */
function lerEstilos(e: Est, raiz: No): void {
  for (const secao of elementos(raiz)) {
    const sn = nomeLocal(secao.nome);
    if (sn !== 'styles' && sn !== 'automatic-styles' && sn !== 'master-styles') continue;
    for (const st of elementos(secao)) {
      const n = nomeLocal(st.nome);
      if (n === 'style') {
        const nome = atributo(st, 'name');
        if (!nome || e.estilos.size > MAX_ESTILOS) continue;
        const tp = elemento(st, 'text-properties'), pp = elemento(st, 'paragraph-properties');
        const tc = elemento(st, 'table-column-properties'), tcell = elemento(st, 'table-cell-properties');
        const outline = numeroOu(atributo(st, 'default-outline-level'), NaN);
        const est: EstOdf = {
          pai: atributo(st, 'parent-style-name'),
          outline: Number.isInteger(outline) ? outline : undefined,
          texto: tp ? textoOdf(tp) : {},
          par: pp ? parOdf(pp) : {},
        };
        const larg = tc ? medidaPt(atributo(tc, 'column-width')) : undefined;
        if (larg !== undefined && larg > 0) est.largura = larg;
        const fundo = tcell ? corHex(atributo(tcell, 'background-color')) : undefined;
        if (fundo) est.fundo = fundo;
        e.estilos.set(nome, est);
      } else if (n === 'list-style') {
        const nome = atributo(st, 'name');
        if (!nome) continue;
        const niveis = new Map<number, boolean>();
        for (const lv of elementos(st)) {
          const ln = nomeLocal(lv.nome);
          if (ln !== 'list-level-style-number' && ln !== 'list-level-style-bullet') continue;
          const lvl = numeroOu(atributo(lv, 'level'), NaN);
          if (Number.isInteger(lvl) && lvl >= 1) niveis.set(lvl - 1, ln === 'list-level-style-number');
        }
        e.listas.set(nome, niveis);
      } else if (n === 'page-layout') {
        registrarLayout(e, st);
      } else if (n === 'master-page' && !e.mestre) {
        e.mestre = atributo(st, 'page-layout-name');
      }
    }
  }
}

/** Cadeia de estilos do próprio para o pai (até MAX_NIVEIS_BASE níveis): o primeiro é o estilo pedido. */
function cadeia(e: Est, nome: string | undefined): EstOdf[] {
  const saida: EstOdf[] = [];
  let atual = nome;
  for (let k = 0; atual !== undefined && k < MAX_NIVEIS_BASE; k++) {
    const est = e.estilos.get(atual);
    if (!est) break;
    saida.push(est);
    atual = est.pai;
  }
  return saida;
}

/** Propriedades de texto de um estilo, com a herança: o estilo mais específico vence. */
function textoDoEstilo(e: Est, nome: string | undefined): PropTexto {
  const r: PropTexto = {};
  for (const x of cadeia(e, nome).map(x => x.texto).reverse()) Object.assign(r, x);
  return r;
}

/** Propriedades de parágrafo de um estilo, com a herança: o estilo mais específico vence. */
function parDoEstilo(e: Est, nome: string | undefined): PropPar {
  const r: PropPar = {};
  for (const x of cadeia(e, nome).map(x => x.par).reverse()) Object.assign(r, x);
  return r;
}

/** Cria um trecho com o texto e as propriedades de texto herdadas. */
function trecho(texto: string, p: PropTexto): Trecho {
  return Object.assign({ texto }, p);
}

/** Texto do XML: quebras e tabulações viram espaço; espaços repetidos viram um (regra do ODF; `text:s` é o espaço extra). */
const espacoOdf = (s: string): string => s.replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ');

/** Lê a imagem de um caminho do pacote. Como faz: caminho que sai do pacote, URL ou esquema vira aviso sem buscar nada; formato sem decodificador vira aviso e segue sem a imagem. */
async function imagemDeArquivo(e: Est, alvo: string): Promise<ImagemDoc | undefined> {
  let bytes: Uint8Array;
  try {
    const caminho = resolverNoPacote('', alvo);
    if (!e.zip.tem(caminho)) { e.ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return undefined; }
    bytes = e.zip.ler(caminho, { maximo: LIMITES.imagem.bytes, conferir: e.ctx.conferir });
  } catch (err) {
    // URL, esquema ou caminho que sai do pacote: não é buscado.
    if (ehConvertError(err) && err.codigo === 'INVALIDO') { e.ctx.aviso('RECURSO_EXTERNO_IGNORADO'); return undefined; }
    throw err;
  }
  let img: ImagemDoc;
  try { img = await e.ctx.imagem(bytes); }
  catch (err) {
    if (ehConvertError(err) && err.codigo === 'NAO_SUPORTADO') { e.ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return undefined; }
    throw err;
  }
  e.imagens.set(img.id, img);
  return img;
}

/** Figura de um quadro (draw:frame). Como faz: pega o href da imagem; largura e altura vêm do quadro, e sem elas usam o tamanho da imagem em pixels convertido para pontos; a descrição vira o texto alternativo (até MAX_ALT_IMAGEM). */
async function figuraDe(e: Est, f: No): Promise<Figura | undefined> {
  const img = buscar(f, 'image');
  const href = img ? atributo(img, 'href') : undefined;
  if (!href) return undefined;
  const im = await imagemDeArquivo(e, href);
  if (!im) return undefined;
  const largura = medidaPt(atributo(f, 'width')) ?? im.largura * PT_POR_PX;
  const altura = medidaPt(atributo(f, 'height')) ?? im.altura * PT_POR_PX;
  const fig: Figura = { tipo: 'imagem', imagem: im.id, largura, altura };
  const desc = buscar(f, 'desc');
  const alt = desc ? textoDe(desc).trim() : '';
  if (alt) fig.alt = alt.slice(0, MAX_ALT_IMAGEM);
  return fig;
}

/** Conteúdo de um parágrafo ou título: textos com estilos, quadros de imagem. */
async function inline(e: Est, no: No, base: PropTexto, saida: Saida, prof: number): Promise<void> {
  if (prof > LIMITES.profundidade) invalido();
  for (const f of no.filhos) {
    if (typeof f === 'string') {
      const t = espacoOdf(f);
      if (t) saida.trechos.push(trecho(t, base));
      continue;
    }
    const n = nomeLocal(f.nome);
    if (n === 'span' || n === 'a' || n === 'ruby' || n === 'ruby-base') {
      const props = { ...base, ...textoDoEstilo(e, atributo(f, 'style-name')) };
      await inline(e, f, props, saida, prof + 1);
    } else if (n === 's') {
      const c = Math.min(MAX_ESPACOS, Math.max(1, Math.floor(numeroOu(atributo(f, 'c'), 1))));
      saida.trechos.push(trecho(' '.repeat(c), base));
    } else if (n === 'tab') {
      saida.trechos.push(trecho('\t', base));
    } else if (n === 'line-break') {
      saida.trechos.push(trecho('\n', base));
    } else if (n === 'frame') {
      const fig = await figuraDe(e, f);
      if (fig) saida.figuras.push(fig);
    } else if (n === 'note' || n === 'annotation' || n === 'annotation-end' || n.startsWith('bookmark') || n.startsWith('reference-mark')
      || n === 'soft-page-break' || n === 'changed-region' || n === 'sequence-decl' || n === 'tracked-changes') {
      // notas, comentários, marcadores e revisões não entram no texto
    } else {
      await inline(e, f, base, saida, prof + 1);
    }
  }
}

/** Converte um parágrafo ou um título (text:h). Como faz: junta o texto com os estilos; o título pega o nível do outline-level (limitado a MAX_NIVEL_TITULO); o parágrafo recebe alinhamento, recuo e espaço do estilo. */
async function paragrafoOuTitulo(e: Est, f: No, prof: number): Promise<{ bloco: Titulo | Paragrafo; figuras: Figura[] }> {
  const nomeEstilo = atributo(f, 'style-name');
  const saida: Saida = { trechos: [], figuras: [] };
  await inline(e, f, textoDoEstilo(e, nomeEstilo), saida, prof);
  const tr = saida.trechos;
  if (nomeLocal(f.nome) === 'h') {
    const lvl = numeroOu(atributo(f, 'outline-level'), NaN);
    const nivel = Number.isInteger(lvl) && lvl >= 1 ? Math.min(MAX_NIVEL_TITULO, lvl) : 1;
    const t: Titulo = { tipo: 'titulo', nivel: nivel as Titulo['nivel'], trechos: tr };
    const al = parDoEstilo(e, nomeEstilo).alinhamento;
    if (al) t.alinhamento = al;
    return { bloco: t, figuras: saida.figuras };
  }
  const p: Paragrafo = { tipo: 'p', trechos: tr };
  const par = parDoEstilo(e, nomeEstilo);
  if (par.alinhamento) p.alinhamento = par.alinhamento;
  if (par.recuo) p.recuo = par.recuo;
  if (par.antes !== undefined) p.antes = par.antes;
  if (par.depois !== undefined) p.depois = par.depois;
  return { bloco: p, figuras: saida.figuras };
}

/** Diz se o nível de uma lista é numerado: o estilo da lista marca o nível como número (não como marcador). */
function ordenadaDe(e: Est, estilo: string | undefined, nivel: number): boolean {
  return e.listas.get(estilo ?? '')?.get(nivel) ?? false;
}

/** Itens de uma lista (um `text:list`), com `nivel` = profundidade (0 = primeiro nível). */
async function itensLista(e: Est, l: No, nivel: number, lista: Lista, prof: number): Promise<void> {
  if (prof > LIMITES.profundidade) invalido();
  for (const it of elementos(l)) {
    const n = nomeLocal(it.nome);
    if (n !== 'list-item' && n !== 'list-header') continue;
    e.ctx.conferir();
    await e.ctx.ceder();
    const item = { nivel, blocos: [] as Bloco[] };
    lista.itens.push(item);
    await blocosDe(e, it, prof + 1, item.blocos, { lista, nivel });
    if (item.blocos.length === 0) item.blocos.push({ tipo: 'p', trechos: [] });
  }
}

/** Converte uma lista (text:list) de primeiro nível: a lista é ordenada ou não pelo estilo, e os itens vêm de itensLista. */
async function listaDe(e: Est, l: No, prof: number, out: Bloco[]): Promise<void> {
  const estilo = atributo(l, 'style-name');
  const lista: Lista = { tipo: 'lista', ordenada: ordenadaDe(e, estilo, 0), itens: [] };
  await itensLista(e, l, 0, lista, prof);
  if (lista.itens.length) out.push(lista);
}

/** Converte uma tabela. Como faz: as colunas vêm de table-column (repetições limitadas); as linhas de table-row, com células mescladas por number-columns-spanned e number-rows-spanned; células cobertas não entram. Colunas sem largura dividem a área útil. */
async function tabelaDe(e: Est, t: No, prof: number): Promise<Tabela> {
  const larguras: number[] = [];
  const linhas: Celula[][] = [];
  let cabecalho = 0;
  const ehLinha = (n: string) => n === 'table-row';

  const linhaDe = async (tr: No): Promise<void> => {
    if (linhas.length >= MAX_LINHAS) { e.ctx.aviso('TABELA_INCERTA'); return; }
    const rep = Math.min(MAX_REPETICAO_LINHAS, Math.max(1, Math.floor(numeroOu(atributo(tr, 'number-rows-repeated'), 1))));
    const celulas: Celula[] = [];
    for (const c of elementos(tr)) {
      const cn = nomeLocal(c.nome);
      if (cn !== 'table-cell') continue;             // covered-table-cell: já está na célula mesclada
      e.ctx.conferir();
      await e.ctx.ceder();
      const blocos: Bloco[] = [];
      await blocosDe(e, c, prof + 1, blocos);
      const cel: Celula = { blocos: blocos.length ? blocos : [{ tipo: 'p', trechos: [] }] };
      const span = Math.floor(numeroOu(atributo(c, 'number-columns-spanned'), 1));
      if (span > 1) cel.colunas = Math.min(span, MAX_COLUNAS);
      const linhasSpan = Math.floor(numeroOu(atributo(c, 'number-rows-spanned'), 1));
      if (linhasSpan > 1) cel.linhas = Math.min(linhasSpan, MAX_LINHAS);
      const estilo = e.estilos.get(atributo(c, 'style-name') ?? '');
      if (estilo?.fundo) cel.fundo = estilo.fundo;
      const rc = Math.min(MAX_COLUNAS, Math.max(1, Math.floor(numeroOu(atributo(c, 'number-columns-repeated'), 1))));
      for (let k = 0; k < rc && celulas.length < MAX_COLUNAS; k++) celulas.push(cel);
    }
    for (let k = 0; k < rep && linhas.length < MAX_LINHAS; k++) linhas.push(celulas);
  };

  for (const f of elementos(t)) {
    const n = nomeLocal(f.nome);
    if (n === 'table-column') {
      const rep = Math.min(MAX_COLUNAS, Math.max(1, Math.floor(numeroOu(atributo(f, 'number-columns-repeated'), 1))));
      const estilo = e.estilos.get(atributo(f, 'style-name') ?? '');
      for (let k = 0; k < rep && larguras.length < MAX_COLUNAS; k++) larguras.push(estilo?.largura ?? -1);
    } else if (ehLinha(n)) {
      await linhaDe(f);
    } else if (n === 'table-header-rows') {
      for (const tr of elementos(f)) if (ehLinha(nomeLocal(tr.nome))) { await linhaDe(tr); cabecalho++; }
    } else if (n === 'table-row-group' || n === 'table-rows') {
      for (const tr of elementos(f)) if (ehLinha(nomeLocal(tr.nome))) await linhaDe(tr);
    }
  }
  // Largura sem estilo: divide a área útil da página entre as colunas sem medida.
  const sem = larguras.filter(v => v < 0).length;
  if (sem > 0) {
    const conhecida = larguras.reduce((s, v) => s + (v > 0 ? v : 0), 0);
    const resto = Math.max(0, e.larguraUtil - conhecida) / sem;
    for (let i = 0; i < larguras.length; i++) if (larguras[i] < 0) larguras[i] = resto;
  }
  const tab: Tabela = { tipo: 'tabela', larguras, linhas };
  if (cabecalho > 0) tab.cabecalho = cabecalho;
  return tab;
}

/** Blocos de um contêiner: parágrafos, títulos, listas, tabelas, seções. Dentro de item de lista, listas aninhadas viram itens. */
async function blocosDe(e: Est, pai: No, prof: number, out: Bloco[], aninhada?: Aninhada): Promise<void> {
  if (prof > LIMITES.profundidade) invalido();
  for (const f of pai.filhos) {
    if (typeof f === 'string') continue;
    const n = nomeLocal(f.nome);
    if (n === 'p' || n === 'h') {
      e.ctx.conferir();
      await e.ctx.ceder();
      const r = await paragrafoOuTitulo(e, f, prof + 1);
      out.push(r.bloco, ...r.figuras);
    } else if (n === 'list') {
      if (aninhada) await itensLista(e, f, aninhada.nivel + 1, aninhada.lista, prof + 1);
      else await listaDe(e, f, prof + 1, out);
    } else if (n === 'table') {
      out.push(await tabelaDe(e, f, prof + 1));
    } else if (n === 'section' || n === 'table-of-content' || n === 'index-body' || n === 'index-title') {
      await blocosDe(e, f, prof + 1, out, aninhada);
    }
  }
}

/** Título do meta.xml. Como faz: lê o elemento title e corta em MAX_TITULO caracteres; qualquer erro vira ausência de título (metadado opcional). */
function tituloDoMeta(bytes: Uint8Array): string | undefined {
  // Metadado é opcional: se não ler, o documento segue sem título.
  try {
    const t = buscar(xmlDe(bytes), 'title');
    const s = t ? textoDe(t).trim().slice(0, MAX_TITULO) : '';
    return s || undefined;
  } catch { return undefined; }
}

/** Leitor de ODT. Como faz: recusa OLE (INVALIDO) e o arquivo cifrado (PROTEGIDO); confere o mimetype; lê styles.xml e content.xml (automáticos sobrepõem); pega a página do mestre; exige o corpo de texto (office:text); converte em blocos e lê o título do meta.xml. Não baixa nada. */
export const leitor: Leitor = {
  formato: 'odt',
  reconhece(inicio, nome) {
    return inicio.length >= 4 && ZIP_PK.every((b, i) => inicio[i] === b) && /\.odt$/i.test(nome);
  },
  async ler(bytes, _opcoes, ctx) {
    if (bytes.length >= 4 && CFB.every((b, i) => bytes[i] === b)) invalido();   // OLE, não é um ODT
    const zip = abrirZip(bytes);
    const parte = (nome: string) => zip.ler(nome, { conferir: ctx.conferir });

    if (zip.tem('META-INF/manifest.xml')) {
      if (buscar(xmlDe(parte('META-INF/manifest.xml')), 'encryption-data')) throw new ConvertError('PROTEGIDO');
    }
    if (zip.tem('mimetype')) {
      const tipo = new TextDecoder().decode(parte('mimetype')).trim();
      if (!tipo.startsWith(MIME_TEXTO)) invalido();
    }
    if (!zip.tem('content.xml')) invalido();

    const e: Est = {
      zip, ctx, estilos: new Map(), listas: new Map(), layouts: new Map(), imagens: new Map(),
      larguraUtil: PAGINA_A4.largura, pagina: PAGINA_A4,
    };
    if (zip.tem('styles.xml')) lerEstilos(e, xmlDe(parte('styles.xml')));
    const conteudo = xmlDe(parte('content.xml'));
    lerEstilos(e, conteudo);      // estilos automáticos sobrepõem os comuns

    // Página: o layout do primeiro mestre; se não houver, A4 com 2,5 cm.
    const layout = e.mestre ? e.layouts.get(e.mestre) : undefined;
    if (layout) e.pagina = { largura: layout.largura, altura: layout.altura, margem: { ...layout.margem } };
    const m = e.pagina.margem ?? { cima: MARGEM_PADRAO_PT, direita: MARGEM_PADRAO_PT, baixo: MARGEM_PADRAO_PT, esquerda: MARGEM_PADRAO_PT };
    e.larguraUtil = Math.max(1, e.pagina.largura - m.esquerda - m.direita);

    const escritorio = elemento(conteudo, 'body');
    const corpo = escritorio ? elemento(escritorio, 'text') : undefined;   // planilha ou apresentação não entram aqui
    if (!corpo) invalido();

    const blocos: Bloco[] = [];
    await blocosDe(e, corpo, 0, blocos);

    const meta: DocModel['meta'] = {};
    if (zip.tem('meta.xml')) {
      const t = tituloDoMeta(parte('meta.xml'));
      if (t) meta.titulo = t;
    }
    const doc = docVazio('fluxo', e.pagina);
    doc.meta = meta;
    doc.conteudo = { forma: 'fluxo', pagina: e.pagina, blocos };
    doc.imagens = e.imagens;
    return doc;
  },
};

/**
 * Fase C (C06, Flora): leitor de DOCX (OOXML do Word 2007 em diante) → DocModel de forma 'fluxo'.
 *
 * Lê word/document.xml, word/styles.xml, word/numbering.xml, word/_rels/document.xml.rels, word/media/* e docProps/core.xml.
 * Segurança: o XML passa pelo leitor próprio (recusa DOCTYPE/ENTITY e profundidade acima de 256); relações
 * "External" são ignoradas (nada é baixado nem aberto); imagens só entram pelo ctx.imagem (cabeçalho, tetos,
 * metadados removidos); arquivo cifrado (OLE em vez de ZIP) é recusado como PROTEGIDO.
 *
 * Simplificações assumidas: cabeçalho e rodapé não são lidos; uma seção só (a do fim do corpo); campos
 * (`fldSimple`) entram pelo texto do resultado; listas são agrupadas por numId, com nivel = ilvl (0 = primeiro nível).
 */
import type { Bloco, Celula, Figura, Ctx, DocModel, ImagemDoc, Leitor, Lista, Pagina, Paragrafo, Tabela, Titulo, Trecho, Alinhamento, RGB } from '../contrato.ts';
import { ConvertError, ehConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES } from '../limites.ts';
import { PAGINA_A4, docVazio } from '../modelo.ts';
import { abrirZip, resolverNoPacote } from '../zip/ler.ts';
import type { ArquivoZip } from '../zip/ler.ts';
import { atributo, elemento, elementos, lerXml, nomeLocal, textoDe } from '../xml/sax.ts';
import type { No } from '../xml/sax.ts';
import { alinhamentoOoxml, buscar, corHex, emuPt, ligadoOoxml, numeroOu, twipsPt } from './comum-word.ts';
import { abrirCfb } from './doc.ts';

/** Assinatura do contêiner OLE (CFB): se o arquivo começa com ela, é um DOCX cifrado ou não é Word. */
const CFB = [0xd0, 0xcf, 0x11, 0xe0];
/** Assinatura do ZIP (PK): todo DOCX é um ZIP por dentro. */
const ZIP_PK = [0x50, 0x4b];
/** Colunas máximas de uma linha de tabela: acima disso a linha é cortada, com aviso TABELA_INCERTA. */
const MAX_COLUNAS = 1000;
/** Teto de estilos guardados e de níveis seguidos numa cadeia de base (evita laço). */
const MAX_ESTILOS = 4000;
const MAX_NIVEIS_BASE = 16;
/** w:sz vem em meios-pontos: valor abaixo de MAX_SZ_MEIOS é convertido para pontos (÷ 2). */
const MEIOS_POR_PONTO = 2;
const MAX_SZ_MEIOS = 1000;
/** Nível de estrutura (outlineLvl) de 0 a 9; de 0 a 5 vira título de 1 a 6. */
const MAX_OUTLINE = 9;
const MAX_OUTLINE_TITULO = 5;
const MAX_NIVEL_TITULO = 6;
/** Textos cortados para não inflar o arquivo: texto alternativo de imagem e título do documento. */
const MAX_ALT_IMAGEM = 500;
const MAX_TITULO = 300;
/** Medidas de página aceitas (pt): até 5000 de lado e até 300 de margem. Sem leitura válida vale o A4 com margem de 2,5 cm. */
const MAX_DIM_PAGINA = 5000;
const MAX_MARGEM_PT = 300;
const MARGEM_PADRAO_PT = 70.87;
/** Figura sem tamanho no XML: o tamanho em pixels a 96 dpi vira pontos (72/96 = 0,75). */
const PT_POR_PX = 0.75;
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

/** Propriedades de texto do w:rPr: negrito, itálico, sublinhado, riscado, tamanho em pontos e cor. Campo ausente não entra. */
interface PropTexto { negrito?: boolean; italico?: boolean; sublinhado?: boolean; riscado?: boolean; tamanho?: number; cor?: RGB }
/** Propriedades de parágrafo do w:pPr: alinhamento, nível de estrutura, numeração (numId e ilvl), estilo, recuo e espaço antes e depois (em pontos). Campo ausente não entra. */
interface PropPar { jc?: Alinhamento; outline?: number; numId?: string; ilvl?: number; recuo?: { esquerda?: number; primeira?: number }; antes?: number; depois?: number; estilo?: string }
/** Estilo do documento: nome, estilo base (basedOn) e as propriedades de parágrafo e de texto que ele define. */
interface Estilo { nome?: string; base?: string; pPr: PropPar; rPr: PropTexto }
/** Relação do pacote: caminho do alvo e se é externa (URL, que nunca é baixada). */
interface Rel { alvo: string; externo: boolean }
/** Estado de uma leitura: pacote, contexto, relações, imagens lidas, estilos e numeração (numId, depois nível, depois formato). */
interface Est {
  zip: ArquivoZip;
  ctx: Ctx;
  rels: Map<string, Rel>;
  imagens: Map<string, ImagemDoc>;
  estilos: Map<string, Estilo>;
  numeracao: Map<string, Map<number, string>>;
}
/** Resultado de uma corrida ou de um parágrafo: trechos de texto, figuras e se houve quebra de página. */
interface Saida { trechos: Trecho[]; figuras: Figura[]; quebra: boolean }

/** Lê as propriedades de texto de um w:rPr. Como faz: cada marca (b, i, u, strike, sz, color) só entra se estiver no XML; tamanho vem em meios-pontos e é convertido para pontos. */
function propTexto(r: No | undefined): PropTexto {
  const p: PropTexto = {};
  if (!r) return p;
  const b = elemento(r, 'b'); if (b) p.negrito = ligadoOoxml(atributo(b, 'val'), true);
  const i = elemento(r, 'i'); if (i) p.italico = ligadoOoxml(atributo(i, 'val'), true);
  const u = elemento(r, 'u'); if (u) p.sublinhado = atributo(u, 'val') !== 'none';
  const s = elemento(r, 'strike'); if (s) p.riscado = ligadoOoxml(atributo(s, 'val'), true);
  const sz = elemento(r, 'sz');
  if (sz) { const v = numeroOu(atributo(sz, 'val'), NaN); if (v > 0 && v < MAX_SZ_MEIOS) p.tamanho = v / MEIOS_POR_PONTO; }
  const c = elemento(r, 'color'); if (c) { const cor = corHex(atributo(c, 'val')); if (cor) p.cor = cor; }
  return p;
}

/** Lê as propriedades de parágrafo de um w:pPr. Como faz: cada elemento (jc, outlineLvl, numPr, pStyle, ind, spacing) só é lido se existir; medidas vêm em twips e viram pontos. */
function propPar(pp: No | undefined): PropPar {
  const p: PropPar = {};
  if (!pp) return p;
  const jc = elemento(pp, 'jc'); if (jc) p.jc = alinhamentoOoxml(atributo(jc, 'val'));
  const ol = elemento(pp, 'outlineLvl');
  if (ol) { const v = numeroOu(atributo(ol, 'val'), NaN); if (Number.isInteger(v) && v >= 0 && v <= MAX_OUTLINE) p.outline = v; }
  const np = elemento(pp, 'numPr');
  if (np) {
    const ni = elemento(np, 'numId'); if (ni) p.numId = atributo(ni, 'val');
    const il = elemento(np, 'ilvl'); p.ilvl = il ? numeroOu(atributo(il, 'val'), 0) : 0;
  }
  const ps = elemento(pp, 'pStyle'); if (ps) p.estilo = atributo(ps, 'val');
  const ind = elemento(pp, 'ind');
  if (ind) {
    const r: { esquerda?: number; primeira?: number } = {};
    const esq = atributo(ind, 'left') ?? atributo(ind, 'start');
    if (esq !== undefined) r.esquerda = twipsPt(numeroOu(esq, 0));
    const fl = atributo(ind, 'firstLine'), hg = atributo(ind, 'hanging');
    if (fl !== undefined) r.primeira = twipsPt(numeroOu(fl, 0));
    else if (hg !== undefined) r.primeira = -twipsPt(numeroOu(hg, 0));
    if (Object.keys(r).length) p.recuo = r;
  }
  const sp = elemento(pp, 'spacing');
  if (sp) {
    const b = atributo(sp, 'before'), a = atributo(sp, 'after');
    if (b !== undefined) p.antes = twipsPt(numeroOu(b, 0));
    if (a !== undefined) p.depois = twipsPt(numeroOu(a, 0));
  }
  return p;
}

/** Carrega os estilos do styles.xml. Como faz: o padrão do documento (docDefaults) vai para a chave vazia; cada estilo guarda nome, base e propriedades; o número de estilos é limitado. */
function lerEstilos(e: Est, raiz: No): void {
  // Padrões do documento (docDefaults) ficam sob a chave vazia; toda cadeia termina nela.
  const dd = elemento(raiz, 'docDefaults');
  const rprDef = dd ? elemento(elemento(dd, 'rPrDefault') ?? dd, 'rPr') : undefined;
  e.estilos.set('', { pPr: {}, rPr: propTexto(rprDef) });
  for (const st of elementos(raiz, 'style')) {
    const id = atributo(st, 'styleId');
    if (!id || e.estilos.size > MAX_ESTILOS) continue;
    const nomeEl = elemento(st, 'name'), base = elemento(st, 'basedOn');
    e.estilos.set(id, {
      nome: nomeEl ? atributo(nomeEl, 'val') : undefined,
      base: base ? atributo(base, 'val') : undefined,
      pPr: propPar(elemento(st, 'pPr')),
      rPr: propTexto(elemento(st, 'rPr')),
    });
  }
}

/** Cadeia de estilos do próprio para a base (com teto de 16 níveis: evita laço). */
function cadeia(e: Est, id: string | undefined): Estilo[] {
  const saida: Estilo[] = [];
  let atual = id;
  for (let k = 0; atual !== undefined && k < MAX_NIVEIS_BASE; k++) {
    const est = e.estilos.get(atual);
    if (!est) break;
    saida.push(est);
    atual = est.base;
  }
  return saida;
}

/** Propriedades de texto herdadas de um estilo. Como faz: junta o padrão do documento e a cadeia de base, do topo até o estilo mais específico. */
function rPrDoEstilo(e: Est, id: string | undefined): PropTexto {
  const r: PropTexto = {};
  const ordem = [e.estilos.get('')?.rPr ?? {}, ...cadeia(e, id).map(x => x.rPr).reverse()];
  for (const x of ordem) Object.assign(r, x);
  return r;
}

/** Propriedades de parágrafo herdadas de um estilo, pela cadeia de base: o estilo mais específico vence. */
function pPrDoEstilo(e: Est, id: string | undefined): PropPar {
  const r: PropPar = {};
  for (const x of cadeia(e, id).map(x => x.pPr).reverse()) Object.assign(r, x);
  return r;
}

/** Carrega a numeração do numbering.xml. Como faz: cada abstractNum guarda o formato de cada nível; cada num aponta para o seu abstractNum, e assim o numId recebe os formatos dos níveis. */
function lerNumeracao(e: Est, raiz: No): void {
  const porAbstrato = new Map<string, Map<number, string>>();
  for (const an of elementos(raiz, 'abstractNum')) {
    const id = atributo(an, 'abstractNumId');
    if (id === undefined) continue;
    const niveis = new Map<number, string>();
    for (const lvl of elementos(an, 'lvl')) {
      const il = numeroOu(atributo(lvl, 'ilvl'), NaN);
      const nf = elemento(lvl, 'numFmt');
      if (Number.isInteger(il) && nf) niveis.set(il, atributo(nf, 'val') ?? '');
    }
    porAbstrato.set(id, niveis);
  }
  for (const n of elementos(raiz, 'num')) {
    const id = atributo(n, 'numId');
    const ref = elemento(n, 'abstractNumId');
    if (id === undefined || !ref) continue;
    const niveis = porAbstrato.get(atributo(ref, 'val') ?? '');
    if (niveis) e.numeracao.set(id, niveis);
  }
}

/** Diz se o item é ordenado: o formato do nível não é marcador (bullet) nem none. */
function ehOrdenada(e: Est, numId: string, ilvl: number): boolean {
  const fmt = e.numeracao.get(numId)?.get(ilvl);
  return fmt !== undefined && fmt !== 'bullet' && fmt !== 'none';
}

/** Nível de título: pelo outlineLvl (direto ou do estilo); se não houver, pelo nome do estilo (pt-BR ou inglês). */
function nivelDeTitulo(pp: PropPar, nomes: string[]): number | undefined {
  if (pp.outline !== undefined) return pp.outline <= MAX_OUTLINE_TITULO ? pp.outline + 1 : undefined;
  for (const n of nomes) {
    const m = /^(heading|título|titulo|ttulo)\s*(\d)$/i.exec(n.trim());
    if (m) { const v = parseInt(m[2], 10); return v >= 1 && v <= MAX_NIVEL_TITULO ? v : undefined; }
    if (/^(title|título|titulo|ttulo)$/i.test(n.trim())) return 1;
  }
  return undefined;
}

/** Filhos de um bloco; `sdt` (controle de conteúdo) é aberto para o seu conteúdo. */
function itensDeBloco(no: No, saida: No[] = []): No[] {
  for (const f of elementos(no)) {
    if (nomeLocal(f.nome) === 'sdt') {
      const c = elemento(f, 'sdtContent');
      if (c) itensDeBloco(c, saida);
    } else saida.push(f);
  }
  return saida;
}

/** Cria um trecho com o texto e as propriedades herdadas. */
function trecho(texto: string, p: PropTexto): Trecho {
  return Object.assign({ texto }, p);
}

/** Lê a imagem de uma relação. Como faz: relação externa vira aviso sem buscar nada; o caminho é resolvido dentro do pacote e o tamanho é limitado; formato sem decodificador vira aviso e segue sem a imagem. */
async function imagemDoRel(e: Est, rid: string): Promise<ImagemDoc | undefined> {
  const rel = e.rels.get(rid);
  // Relação externa (URL) não é buscada: a imagem fica de fora e o aviso avisa.
  if (!rel || rel.externo) { e.ctx.aviso('RECURSO_EXTERNO_IGNORADO'); return undefined; }
  let bytes: Uint8Array;
  try {
    const caminho = resolverNoPacote('word/document.xml', rel.alvo);
    if (!e.zip.tem(caminho)) { e.ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return undefined; }
    bytes = e.zip.ler(caminho, { maximo: LIMITES.imagem.bytes, conferir: e.ctx.conferir });
  } catch (err) {
    if (ehConvertError(err) && err.codigo === 'INVALIDO') { e.ctx.aviso('RECURSO_EXTERNO_IGNORADO'); return undefined; }
    throw err;
  }
  let img: ImagemDoc;
  try { img = await e.ctx.imagem(bytes); }
  catch (err) {
    // Formato que ainda não decodificamos (EMF, GIF sem decodificador...): segue sem a imagem.
    if (ehConvertError(err) && err.codigo === 'NAO_SUPORTADO') { e.ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return undefined; }
    throw err;
  }
  e.imagens.set(img.id, img);
  return img;
}

/** Figura de um desenho (w:drawing). Como faz: pega o blip (a imagem), lê o tamanho do extent (EMU para pontos) e o texto alternativo; sem tamanho, usa o da imagem em pixels convertido para pontos. */
async function figuraDe(e: Est, d: No): Promise<Figura | undefined> {
  const blip = buscar(d, 'blip');
  const rid = blip ? atributo(blip, 'embed') : undefined;
  if (!rid) return undefined;
  const img = await imagemDoRel(e, rid);
  if (!img) return undefined;
  const ext = buscar(d, 'extent');
  const cx = ext ? emuPt(numeroOu(atributo(ext, 'cx'), 0)) : 0;
  const cy = ext ? emuPt(numeroOu(atributo(ext, 'cy'), 0)) : 0;
  const doc = buscar(d, 'docPr');
  const alt = doc ? atributo(doc, 'descr') : undefined;
  const f: Figura = { tipo: 'imagem', imagem: img.id, largura: cx > 0 ? cx : img.largura * PT_POR_PX, altura: cy > 0 ? cy : img.altura * PT_POR_PX };
  if (alt) f.alt = alt.slice(0, MAX_ALT_IMAGEM);
  return f;
}

/** Junta o texto de um parágrafo. Como faz: entra em corridas, hiperlink, campo simples e conteúdo de controle; deleções e marcadores não entram. */
async function coletar(e: Est, no: No, base: PropTexto, saida: Saida): Promise<void> {
  for (const f of elementos(no)) {
    const n = nomeLocal(f.nome);
    if (n === 'r') await correr(e, f, base, saida);
    else if (n === 'hyperlink' || n === 'fldSimple' || n === 'ins' || n === 'smartTag' || n === 'customXml' || n === 'dir' || n === 'bdo') {
      await coletar(e, f, base, saida);
    } else if (n === 'sdt') {
      const c = elemento(f, 'sdtContent');
      if (c) await coletar(e, c, base, saida);
    }
    // del, moveFrom, pPr, marcadores: não entram no texto
  }
}

/** Lê uma corrida (w:r). Como faz: monta o texto (tab, hífen, quebra de linha e de página) e as figuras na ordem; cada mudança de formatação encerra um trecho. */
async function correr(e: Est, r: No, base: PropTexto, saida: Saida): Promise<void> {
  const rPr = elemento(r, 'rPr');
  const rs = rPr ? elemento(rPr, 'rStyle') : undefined;
  const props: PropTexto = { ...base, ...rPrDoEstilo(e, rs ? atributo(rs, 'val') : undefined), ...propTexto(rPr) };
  let buf = '';
  const descarregar = () => { if (buf) { saida.trechos.push(trecho(buf, props)); buf = ''; } };
  for (const c of elementos(r)) {
    const n = nomeLocal(c.nome);
    if (n === 't') buf += textoDe(c);
    else if (n === 'tab') buf += '\t';
    else if (n === 'noBreakHyphen') buf += '-';
    else if (n === 'br' || n === 'cr') {
      const tipo = atributo(c, 'type');
      if (tipo === 'page' || tipo === 'column') { descarregar(); saida.quebra = true; }
      else buf += '\n';
    } else if (n === 'drawing') {
      descarregar();
      const fig = await figuraDe(e, c);
      if (fig) saida.figuras.push(fig);
    }
  }
  descarregar();
}

/** Parágrafo já lido, antes de virar bloco: título, item de lista (com o numId) ou bloco simples, mais as figuras e a quebra. */
interface ParDocx { bloco?: Titulo | Paragrafo; item?: Paragrafo; ilvl: number; numId?: string; figuras: Figura[]; quebra: boolean }

/** Converte um parágrafo. Como faz: junta as propriedades diretas e as do estilo; se o nível de título bate, vira título; se tem numId diferente de 0, vira item de lista; senão, parágrafo. */
async function paragrafoDe(e: Est, p: No): Promise<ParDocx> {
  const pPr = elemento(p, 'pPr');
  const direto = propPar(pPr);
  const herdado = pPrDoEstilo(e, direto.estilo);
  const pp: PropPar = { ...herdado, ...direto };
  const base = rPrDoEstilo(e, direto.estilo);
  const saida: Saida = { trechos: [], figuras: [], quebra: false };
  await coletar(e, p, base, saida);
  const tr = saida.trechos.filter(t => t.texto.length > 0);
  const nomes: string[] = [];
  if (direto.estilo) { const est = e.estilos.get(direto.estilo); if (est?.nome) nomes.push(est.nome); nomes.push(direto.estilo); }
  const nivel = nivelDeTitulo(pp, nomes);
  const res: ParDocx = { ilvl: pp.ilvl ?? 0, figuras: saida.figuras, quebra: saida.quebra };
  if (nivel !== undefined) {
    const t: Titulo = { tipo: 'titulo', nivel: nivel as Titulo['nivel'], trechos: tr };
    if (pp.jc) t.alinhamento = pp.jc;
    res.bloco = t;
    return res;
  }
  const par: Paragrafo = { tipo: 'p', trechos: tr };
  if (pp.jc) par.alinhamento = pp.jc;
  if (pp.recuo) par.recuo = pp.recuo;
  if (pp.antes !== undefined) par.antes = pp.antes;
  if (pp.depois !== undefined) par.depois = pp.depois;
  if (pp.numId !== undefined && pp.numId !== '0') { res.item = par; res.numId = pp.numId; }
  else res.bloco = par;
  return res;
}

/** Converte uma tabela. Como faz: a largura vem do tblGrid; gridSpan vira colunas mescladas; vMerge de continuação soma uma linha à célula que começou; tblHeader no início vira cabeçalho repetido. Linha com colunas demais é cortada com aviso. */
async function tabelaDe(e: Est, tbl: No, prof: number): Promise<Tabela> {
  const grade = elemento(tbl, 'tblGrid');
  const larguras = grade ? elementos(grade, 'gridCol').map(g => twipsPt(numeroOu(atributo(g, 'w'), 0))) : [];
  const linhas: Celula[][] = [];
  const porColuna: (Celula | undefined)[] = [];   // célula que inicia a mesclagem vertical em cada coluna
  let cabecalho = 0, ainda = true;
  for (const tr of elementos(tbl, 'tr')) {
    const trPr = elemento(tr, 'trPr');
    if (trPr && elemento(trPr, 'tblHeader') && ainda) cabecalho++; else ainda = false;
    const linha: Celula[] = [];
    let col = 0;
    for (const tc of elementos(tr, 'tc')) {
      const tcPr = elemento(tc, 'tcPr');
      const gs = tcPr ? elemento(tcPr, 'gridSpan') : undefined;
      const span = Math.max(1, Math.min(MAX_COLUNAS, Math.floor(numeroOu(gs ? atributo(gs, 'val') : undefined, 1))));
      if (col + span > MAX_COLUNAS) { e.ctx.aviso('TABELA_INCERTA'); break; }   // linha com colunas demais: corta
      const vm = tcPr ? elemento(tcPr, 'vMerge') : undefined;
      if (vm && atributo(vm, 'val') !== 'restart') {
        // continuação de mesclagem vertical: soma uma linha à célula que começou
        const topo = porColuna[col];
        if (topo) topo.linhas = (topo.linhas ?? 1) + 1;
        col += span;
        continue;
      }
      e.ctx.conferir();
      await e.ctx.ceder();
      const blocos = await blocosDe(e, tc, prof);
      const cel: Celula = { blocos: blocos.length ? blocos : [{ tipo: 'p', trechos: [] }] };
      if (span > 1) cel.colunas = span;
      const shd = tcPr ? elemento(tcPr, 'shd') : undefined;
      const fundo = shd ? corHex(atributo(shd, 'fill')) : undefined;
      if (fundo) cel.fundo = fundo;
      for (let c = col; c < col + span; c++) porColuna[c] = vm ? cel : undefined;
      linha.push(cel);
      col += span;
    }
    linhas.push(linha);
  }
  const t: Tabela = { tipo: 'tabela', larguras, linhas };
  if (cabecalho > 0) t.cabecalho = cabecalho;
  return t;
}

/** Blocos de um contêiner (corpo, célula): parágrafos, tabelas, listas agrupadas por numId. */
async function blocosDe(e: Est, no: No, prof: number): Promise<Bloco[]> {
  if (prof > LIMITES.profundidade) invalido();
  const out: Bloco[] = [];
  let lista: Lista | undefined;
  let numAtual: string | undefined;
  for (const f of itensDeBloco(no)) {
    e.ctx.conferir();
    await e.ctx.ceder();
    const n = nomeLocal(f.nome);
    if (n === 'p') {
      const r = await paragrafoDe(e, f);
      if (r.item && r.numId !== undefined) {
        if (!lista || numAtual !== r.numId) {
          lista = { tipo: 'lista', ordenada: ehOrdenada(e, r.numId, r.ilvl), itens: [] };
          out.push(lista);
          numAtual = r.numId;
        }
        lista.itens.push({ nivel: r.ilvl, blocos: [r.item] });
      } else {
        lista = undefined; numAtual = undefined;
        if (r.bloco) out.push(r.bloco);
      }
      if (r.figuras.length || r.quebra) { lista = undefined; numAtual = undefined; }
      out.push(...r.figuras);
      if (r.quebra) out.push({ tipo: 'quebra-pagina' });
    } else if (n === 'tbl') {
      lista = undefined; numAtual = undefined;
      out.push(await tabelaDe(e, f, prof + 1));
    }
  }
  return out;
}

/** Tamanho e margens da seção (sectPr). Como faz: sem seção, ou com medida fora de 0 a MAX_DIM_PAGINA, vale o A4 com margem de 2,5 cm; margem inválida ou acima de MAX_MARGEM_PT cai para o padrão. */
function paginaDeSecao(s: No | undefined): Pagina {
  const padrao: Pagina = { ...PAGINA_A4, margem: { ...(PAGINA_A4.margem ?? { cima: MARGEM_PADRAO_PT, direita: MARGEM_PADRAO_PT, baixo: MARGEM_PADRAO_PT, esquerda: MARGEM_PADRAO_PT }) } };
  if (!s) return padrao;
  const sz = elemento(s, 'pgSz'), mar = elemento(s, 'pgMar');
  const w = sz ? twipsPt(numeroOu(atributo(sz, 'w'), NaN)) : NaN;
  const h = sz ? twipsPt(numeroOu(atributo(sz, 'h'), NaN)) : NaN;
  if (!(w > 0 && h > 0 && w <= MAX_DIM_PAGINA && h <= MAX_DIM_PAGINA)) return padrao;
  const m = (nome: string) => (mar ? twipsPt(numeroOu(atributo(mar, nome), NaN)) : NaN);
  const margem = { cima: m('top'), direita: m('right'), baixo: m('bottom'), esquerda: m('left') };
  const ok = (v: number) => (Number.isFinite(v) && v >= 0 && v <= MAX_MARGEM_PT ? v : MARGEM_PADRAO_PT);
  return { largura: w, altura: h, margem: { cima: ok(margem.cima), direita: ok(margem.direita), baixo: ok(margem.baixo), esquerda: ok(margem.esquerda) } };
}

/** Título do docProps/core.xml. Como faz: lê o elemento title e corta em MAX_TITULO caracteres; qualquer erro vira ausência de título (metadado opcional). */
function tituloDoCore(bytes: Uint8Array): string | undefined {
  // Metadado é opcional: se não ler, o documento segue sem título.
  try {
    const el = elemento(xmlDe(bytes), 'title');
    const t = el ? textoDe(el).trim().slice(0, MAX_TITULO) : '';
    return t || undefined;
  } catch { return undefined; }
}

/** Leitor de DOCX. Como faz: recusa o arquivo cifrado (PROTEGIDO); abre o ZIP; lê document.xml, estilos, numeração e relações; escolhe a seção; converte o corpo em blocos e lê o título dos metadados. Não baixa nada: relações externas viram aviso. */
export const leitor: Leitor = {
  formato: 'docx',
  reconhece(inicio, nome) {
    return inicio.length >= 4 && ZIP_PK.every((b, i) => inicio[i] === b) && /\.(docx|docm)$/i.test(nome);
  },
  async ler(bytes, _opcoes, ctx) {
    if (bytes.length >= 4 && CFB.every((b, i) => bytes[i] === b)) {
      // OOXML cifrado é um contêiner OLE com EncryptionInfo/EncryptedPackage; OLE sem isso não é senha
      let cifrado = false;
      try { const cfb = abrirCfb(bytes); cifrado = cfb.existe('EncryptionInfo') || cfb.existe('EncryptedPackage'); }
      catch { cifrado = false; }
      throw new ConvertError(cifrado ? 'PROTEGIDO' : 'INVALIDO');
    }
    const zip = abrirZip(bytes);
    if (!zip.tem('word/document.xml')) invalido();
    const parte = (nome: string) => zip.ler(nome, { conferir: ctx.conferir });
    const e: Est = { zip, ctx, rels: new Map(), imagens: new Map(), estilos: new Map(), numeracao: new Map() };

    const raiz = xmlDe(parte('word/document.xml'));
    const corpo = elemento(raiz, 'body');
    if (!corpo) invalido();
    if (zip.tem('word/styles.xml')) lerEstilos(e, xmlDe(parte('word/styles.xml')));
    if (zip.tem('word/numbering.xml')) lerNumeracao(e, xmlDe(parte('word/numbering.xml')));
    if (zip.tem('word/_rels/document.xml.rels')) {
      for (const r of elementos(xmlDe(parte('word/_rels/document.xml.rels')), 'Relationship')) {
        const id = atributo(r, 'Id'), alvo = atributo(r, 'Target');
        if (id !== undefined && alvo !== undefined) e.rels.set(id, { alvo, externo: atributo(r, 'TargetMode') === 'External' });
      }
    }

    // Seção: a do fim do corpo; se não houver, a primeira que aparece num parágrafo.
    let secao = elemento(corpo, 'sectPr');
    if (!secao) for (const p of elementos(corpo, 'p')) { const pp = elemento(p, 'pPr'); const s = pp ? elemento(pp, 'sectPr') : undefined; if (s) { secao = s; break; } }
    const pagina = paginaDeSecao(secao);

    const blocos = await blocosDe(e, corpo, 0);
    const meta: DocModel['meta'] = {};
    if (zip.tem('docProps/core.xml')) {
      const t = tituloDoCore(parte('docProps/core.xml'));
      if (t) meta.titulo = t;
    }
    const doc = docVazio('fluxo', pagina);
    doc.meta = meta;
    doc.conteudo = { forma: 'fluxo', pagina, blocos };
    doc.imagens = e.imagens;
    return doc;
  },
};

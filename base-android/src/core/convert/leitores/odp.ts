/**
 * Fase C (C13, Flora): leitor de ODP (OpenDocument Apresentação) → DocModel de forma 'fixo'.
 *
 * Lê mimetype (tem de ser de apresentação), META-INF/manifest.xml (cifrado → PROTEGIDO), styles.xml (mestres,
 * tamanho da página, estilos) e content.xml (uma página por slide, na ordem do documento). Notas são ignoradas.
 *
 * Segurança: mesmo leitor XML (recusa DOCTYPE/ENTITY, profundidade 256); referência externa (URL) nunca é
 * buscada e vira aviso RECURSO_EXTERNO_IGNORADO; imagens só entram pelo ctx.imagem; arquivo cifrado é
 * recusado como PROTEGIDO.
 *
 * Simplificações assumidas (o aviso SLIDE_SIMPLIFICADO vale para o documento todo): gráficos, tabelas, objetos,
 * linhas, conectores e formas vetoriais viram aviso CONTEUDO_NAO_SUPORTADO; a rotação vem de draw:transform
 * (o deslocamento do transform não é usado: a posição vem de svg:x/svg:y); notas de rodapé não entram;
 * alinhamento, espaçamento interno e fundo com imagem não são lidos (só fundo de cor sólida da página ou do mestre).
 * Os nomes de atributo são os prefixos padrão do ODF (draw:, fo:, style:, svg:, presentation:, text:).
 */
import type { Caixa, Ctx, Leitor, Pagina, PaginaFixa, RGB, Trecho, ImagemPosta, IdImagem } from '../contrato.ts';
import { ConvertError, foiCancelado } from '../erros.ts';
import { abrirZip } from '../zip/ler.ts';
import type { ArquivoZip } from '../zip/ler.ts';
import { elemento, elementos, lerXml, nomeLocal, textoDe } from '../xml/sax.ts';
import type { No } from '../xml/sax.ts';
import { buscar, corHex, medidaPt, numeroOu } from './comum-word.ts';
import { caixaDe, conferirQuantidade, fundoCor, imagemDeRel, imagemPosta, invalido, montarDoc, novoAcervo, recusarOle, rotacaoDe, temTexto, textoUtf8, trecho } from './comum-slide.ts';
import type { Acervo, Props, Retangulo, Rotacao } from './comum-slide.ts';

/** Tipo que o arquivo mimetype de um ODP tem de começar com (apresentação OpenDocument). */
const MIME_APRESENTACAO = 'application/vnd.oasis.opendocument.presentation';
/** Níveis seguidos de herança de estilo (evita laço), negrito a partir de 600 de peso, espaços seguidos (text:s) até 1000 e 180 graus (meia-volta, para converter radianos). */
const MAX_NIVEIS_ESTILO = 16;
const PESO_NEGRITO = 600;
const MAX_ESPACOS = 1000;
const GRAUS_MEIA_VOLTA = 180;
/** 28 × 15,75 cm: a página de apresentação padrão do LibreOffice e do OpenOffice. */
const ODP_PADRAO: Pagina = { largura: 793.7, altura: 446.5 };
/** Elementos de texto que não aparecem no slide. */
const IGNORADOS_NO_TEXTO = new Set(['note', 'annotation', 'bookmark', 'bookmark-start', 'bookmark-end', 'reference-mark', 'reference-mark-start', 'reference-mark-end', 'soft-page-break', 'sequence-decls', 'variable-decls', 'user-field-decls', 'sequence']);
/** Formas que o modelo não desenha (só a caixa de texto delas, quando tem texto). */
const FORMAS = new Set(['rect', 'custom-shape', 'ellipse', 'circle', 'regular-polygon']);
/** Objetos que não são texto nem imagem (gráfico, tabela, OLE, mídia, linha, conector, caminho...). */
const NAO_SUPORTADOS = new Set(['line', 'connector', 'path', 'polygon', 'polyline', 'measure', 'caption', 'control', 'plugin', 'applet', 'object', 'object-ole']);

/** Estado de uma leitura: pacote, contexto, acervo de imagens, estilos, layouts de página, mestres e cache de propriedades. */
interface Est {
  zip: ArquivoZip;
  ctx: Ctx;
  a: Acervo;
  estilos: Map<string, No>;
  layouts: Map<string, No>;
  mestres: Map<string, No>;
  props: Map<string, Props>;
}
/** Caixas de texto e imagens colhidas de um slide. */
interface Saida { caixas: Caixa[]; imagens: ImagemPosta[] }
/** Acumulador de texto de uma caixa: linhas prontas e a linha atual em montagem. */
interface Acumulador { linhas: Trecho[][]; atual: Trecho[] }

/** Lê uma parte XML do pacote, decodificando em UTF-8 estrito (erro vira INVALIDO) e passando pelo leitor próprio. */
function lerParte(e: Est, caminho: string): No {
  return lerXml(textoUtf8(e.zip.ler(caminho, { conferir: e.ctx.conferir })));
}

/** Guarda estilos (automáticos sobrepõem os comuns, como no ODT), layouts de página e mestres. */
function indexar(e: Est, raiz: No): void {
  for (const bloco of elementos(raiz)) {
    const nome = nomeLocal(bloco.nome);
    if (nome === 'automatic-styles' || nome === 'styles') {
      for (const st of elementos(bloco)) {
        const n = st.atributos['style:name'];
        if (n === undefined) continue;
        const tipo = nomeLocal(st.nome);
        if (tipo === 'style') e.estilos.set(n, st);
        else if (tipo === 'page-layout') e.layouts.set(n, st);
      }
    } else if (nome === 'master-styles') {
      for (const m of elementos(bloco, 'master-page')) {
        const n = m.atributos['style:name'];
        if (n !== undefined) e.mestres.set(n, m);
      }
    }
  }
}

/** Propriedades de texto pela cadeia de estilos pais (até 16 níveis); o primeiro que define vence. */
function acumularEstilo(e: Est, nome: string, p: Props, prof: number): void {
  if (prof > MAX_NIVEIS_ESTILO) return;
  const st = e.estilos.get(nome);
  if (!st) return;
  const tp = elemento(st, 'text-properties');
  if (tp) {
    const at = tp.atributos;
    if (p.tamanho === undefined) { const v = medidaPt(at['fo:font-size']); if (v !== undefined && v > 0) p.tamanho = v; }
    if (p.negrito === undefined && at['fo:font-weight'] !== undefined) { const w = at['fo:font-weight']; p.negrito = w === 'bold' || numeroOu(w, 0) >= PESO_NEGRITO; }
    if (p.italico === undefined && at['fo:font-style'] !== undefined) { const s = at['fo:font-style']; p.italico = s === 'italic' || s === 'oblique'; }
    if (p.sublinhado === undefined && at['style:text-underline-style'] !== undefined) p.sublinhado = at['style:text-underline-style'] !== 'none';
    if (p.riscado === undefined && at['style:text-line-through-style'] !== undefined) p.riscado = at['style:text-line-through-style'] !== 'none';
    if (p.cor === undefined && at['fo:color'] !== undefined) { const c = corHex(at['fo:color']); if (c) p.cor = c; }
    if (p.fonte === undefined) {
      const f = at['style:font-name'] ?? at['fo:font-family'];
      if (f) p.fonte = f.replace(/^['"]|['"]$/g, '');
    }
  }
  const pai = st.atributos['style:parent-style-name'];
  if (pai !== undefined) acumularEstilo(e, pai, p, prof + 1);
}

/** Propriedades de texto de uma lista de nomes de estilo, com cache por combinação. Como faz: junta as propriedades pela cadeia de cada estilo; o primeiro que define cada campo vence. */
function propsDe(e: Est, nomes: (string | undefined)[]): Props {
  const validos = nomes.filter((n): n is string => typeof n === 'string' && n.length > 0);
  const chave = validos.join('\u0000');
  const pronto = e.props.get(chave);
  if (pronto) return pronto;
  const p: Props = {};
  for (const n of validos) acumularEstilo(e, n, p, 0);
  e.props.set(chave, p);
  return p;
}

/** Nomes de estilo de um elemento de slide ou de mestre (desenho e apresentação). */
const nomesDe = (no: No): (string | undefined)[] => [no.atributos['draw:style-name'], no.atributos['presentation:style-name']];

/** Acrescenta texto à linha atual com as propriedades dos estilos. Texto vazio não entra. */
function pushTexto(e: Est, acc: Acumulador, texto: string, nomes: (string | undefined)[]): void {
  if (texto.length) acc.atual.push(trecho(texto, propsDe(e, nomes)));
}

/** Fecha a linha atual (uma linha vazia recebe um trecho vazio, para manter a altura) e começa outra. */
function quebrar(acc: Acumulador): void {
  acc.linhas.push(acc.atual.length ? acc.atual : [trecho('', {})]);
  acc.atual = [];
}

/** Conteúdo de um parágrafo: texto, espaços (text:s), quebras (text:line-break) e campos/vãos (span, a...). */
function emInline(e: Est, no: No, nomes: (string | undefined)[], acc: Acumulador): void {
  for (const f of no.filhos) {
    if (typeof f === 'string') { pushTexto(e, acc, f.replace(/[\t\n\r ]+/g, ' '), nomes); continue; }
    const nome = nomeLocal(f.nome);
    if (IGNORADOS_NO_TEXTO.has(nome)) continue;
    switch (nome) {
      case 'line-break': quebrar(acc); break;
      case 's': pushTexto(e, acc, ' '.repeat(Math.min(MAX_ESPACOS, Math.max(1, numeroOu(f.atributos['text:c'], 1)))), nomes); break;
      case 'tab': pushTexto(e, acc, ' ', nomes); break;
      case 'span': emInline(e, f, [f.atributos['text:style-name'], ...nomes], acc); break;
      default: emInline(e, f, nomes, acc);
    }
  }
}

/** Blocos de texto de uma forma ou caixa: parágrafos, títulos e listas (itens ao nível de parágrafo). */
function blocos(e: Est, no: No, nomes: (string | undefined)[], acc: Acumulador): void {
  for (const f of elementos(no)) {
    const nome = nomeLocal(f.nome);
    if (nome === 'p' || nome === 'h') {
      emInline(e, f, [f.atributos['text:style-name'], ...nomes], acc);
      quebrar(acc);
    } else if (nome === 'list' || nome === 'list-item') {
      blocos(e, f, nomes, acc);
    }
  }
}

/** Acumulador novo: sem linhas e com a linha atual vazia. */
function acumuladorVazio(): Acumulador { return { linhas: [], atual: [] }; }

/** Retângulo com as medidas do próprio elemento; sem elas, as do elemento do mestre (placeholder). */
function lerRect(no: No): Retangulo | undefined {
  const x = medidaPt(no.atributos['svg:x']), y = medidaPt(no.atributos['svg:y']);
  const w = medidaPt(no.atributos['svg:width']), h = medidaPt(no.atributos['svg:height']);
  if (x === undefined || y === undefined || w === undefined || h === undefined || !(w > 0) || !(h > 0)) return undefined;
  return { x, y, largura: w, altura: h };
}
/** Retângulo do próprio elemento; se faltar medida, usa o do placeholder do mestre. */
function rectOdp(no: No, mestre?: No): Retangulo | undefined {
  return lerRect(no) ?? (mestre ? lerRect(mestre) : undefined);
}

/** Rotação do draw:transform (rotate, em radianos) convertida para graus e limitada a 0, 90, 180 ou 270; sem rotate, 0. */
function rotacaoDoTransform(t: string | undefined): Rotacao {
  const m = t ? /rotate\s*\(\s*([-+]?\d+(?:\.\d+)?)\s*\)/.exec(t) : null;
  return m ? rotacaoDe(parseFloat(m[1]) * GRAUS_MEIA_VOLTA / Math.PI) : 0;
}

/** Primeiro quadro (placeholder) do mestre para cada tipo de apresentação (title, outline, subtitle...). */
function quadrosDoMestre(mestre: No): Map<string, No> {
  const m = new Map<string, No>();
  for (const f of elementos(mestre)) {
    const cls = f.atributos['presentation:class'];
    if (cls !== undefined && !m.has(cls)) m.set(cls, f);
  }
  return m;
}

/** Imagem de um elemento. Sem caixa ou sem href, aviso; com imagem válida, ela é guardada e posta na página. */
async function imagemDoElemento(e: Est, no: No, r: Retangulo | undefined, saida: Saida): Promise<void> {
  const href = no.atributos['xlink:href'];
  if (!r || href === undefined) { e.ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return; }
  const img = await imagemDeRel(e.a, e.zip, 'content.xml', { alvo: href, tipo: '', externo: false });
  if (img) saida.imagens.push(imagemPosta(img, r));
}

/** Quadro (draw:frame) do slide. Como faz: imagem vai para imagemDoElemento; caixa de texto vira caixa (sem texto, some; sem posição, aviso); placeholder sem conteúdo some; tabela, gráfico, objeto ou mídia viram aviso. */
async function lerQuadro(e: Est, f: No, quadros: Map<string, No>, saida: Saida): Promise<void> {
  const cls = f.atributos['presentation:class'];
  const mestreQ = cls !== undefined ? quadros.get(cls) : undefined;
  const r = rectOdp(f, mestreQ);
  const imagem = elemento(f, 'image');
  if (imagem) { await imagemDoElemento(e, imagem, r, saida); return; }
  const tb = elemento(f, 'text-box');
  if (tb) {
    const acc = acumuladorVazio();
    blocos(e, tb, [...nomesDe(f), ...(mestreQ ? nomesDe(mestreQ) : [])], acc);
    if (acc.atual.length) quebrar(acc);
    if (!temTexto(acc.linhas)) return;                       // caixa vazia (placeholder): nada a mostrar
    if (!r) { e.ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return; }
    saida.caixas.push(caixaDe(r, acc.linhas, rotacaoDoTransform(f.atributos['draw:transform'])));
    return;
  }
  if (f.atributos['presentation:placeholder'] === 'true') return;   // espaço reservado sem conteúdo
  e.ctx.aviso('CONTEUDO_NAO_SUPORTADO');                    // tabela, gráfico, objeto ou mídia
}

/** Forma com texto. Como faz: junta o texto; forma que não é placeholder gera aviso (a geometria e o preenchimento não saem); sem texto não há caixa; com texto e posição, vira caixa. */
async function lerForma(e: Est, f: No, quadros: Map<string, No>, saida: Saida): Promise<void> {
  const cls = f.atributos['presentation:class'];
  const mestreQ = cls !== undefined ? quadros.get(cls) : undefined;
  const ph = f.atributos['presentation:placeholder'] === 'true' || cls !== undefined;
  const acc = acumuladorVazio();
  blocos(e, f, [...nomesDe(f), ...(mestreQ ? nomesDe(mestreQ) : [])], acc);
  if (acc.atual.length) quebrar(acc);
  if (!ph) e.ctx.aviso('CONTEUDO_NAO_SUPORTADO');           // forma: a geometria e o preenchimento não saem
  if (!temTexto(acc.linhas)) return;
  const r = rectOdp(f, mestreQ);
  if (!r) { e.ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return; }
  saida.caixas.push(caixaDe(r, acc.linhas, rotacaoDoTransform(f.atributos['draw:transform'])));
}

/** Percorre os filhos do slide: quadro, grupo (entra em cada filho), imagem solta, forma e objeto não suportado (aviso). Notas, anotações e animações não entram. */
async function percorrer(e: Est, no: No, quadros: Map<string, No>, saida: Saida): Promise<void> {
  for (const f of elementos(no)) {
    e.ctx.conferir();
    const nome = nomeLocal(f.nome);
    if (nome === 'frame') await lerQuadro(e, f, quadros, saida);
    else if (nome === 'g') await percorrer(e, f, quadros, saida);
    else if (nome === 'image') await imagemDoElemento(e, f, rectOdp(f), saida);
    else if (FORMAS.has(nome)) await lerForma(e, f, quadros, saida);
    else if (NAO_SUPORTADOS.has(nome)) e.ctx.aviso('CONTEUDO_NAO_SUPORTADO');
    // presentation:notes, office:annotation, animações e demais: nada a desenhar
  }
}

/** Tamanho, mestre e fundo de uma página (slide). */
async function configurarPagina(e: Est, pg: No): Promise<{ pagina: Pagina; quadros: Map<string, No>; fundo?: IdImagem }> {
  const mestreNome = pg.atributos['draw:master-page-name'];
  const mestre = mestreNome !== undefined ? e.mestres.get(mestreNome) : undefined;
  const layoutNome = mestre ? mestre.atributos['style:page-layout-name'] : undefined;
  const layout = layoutNome !== undefined ? e.layouts.get(layoutNome) : undefined;
  const pr = layout ? elemento(layout, 'page-layout-properties') : undefined;
  const w = pr ? medidaPt(pr.atributos['fo:page-width']) : undefined;
  const h = pr ? medidaPt(pr.atributos['fo:page-height']) : undefined;
  const pagina: Pagina = w !== undefined && h !== undefined && w > 0 && h > 0 ? { largura: w, altura: h } : ODP_PADRAO;
  const quadros = mestre ? quadrosDoMestre(mestre) : new Map<string, No>();

  let fundo: IdImagem | undefined;
  for (const nome of [pg.atributos['draw:style-name'], mestre ? mestre.atributos['draw:style-name'] : undefined]) {
    const st = nome !== undefined ? e.estilos.get(nome) : undefined;
    const dp = st ? elemento(st, 'drawing-page-properties') : undefined;
    if (!dp || dp.atributos['draw:fill'] !== 'solid') continue;
    const cor: RGB | undefined = corHex(dp.atributos['draw:fill-color']);
    if (cor) { fundo = await fundoCor(e.a, cor); break; }
  }
  return fundo !== undefined ? { pagina, quadros, fundo } : { pagina, quadros };
}

/** Leitor de ODP. Como faz: recusa OLE e o arquivo cifrado (PROTEGIDO), confere o mimetype de apresentação, lê estilos e conteúdo, monta uma página por slide na ordem do documento, põe o aviso SLIDE_SIMPLIFICADO e lê o título do meta.xml (opcional). */
export const leitor: Leitor = {
  formato: 'odp',
  reconhece(inicio, nome) {
    return inicio.length >= 4 && inicio[0] === 0x50 && inicio[1] === 0x4b && /\.odp$/i.test(nome);
  },
  async ler(bytes, _opcoes, ctx) {
    recusarOle(bytes);
    const zip = abrirZip(bytes);
    if (zip.tem('META-INF/manifest.xml')) {
      if (buscar(lerXml(textoUtf8(zip.ler('META-INF/manifest.xml', { conferir: ctx.conferir }))), 'encryption-data')) {
        throw new ConvertError('PROTEGIDO');
      }
    }
    if (zip.tem('mimetype')) {
      const tipo = textoUtf8(zip.ler('mimetype', { conferir: ctx.conferir })).trim();
      if (tipo !== MIME_APRESENTACAO) invalido();
    }
    if (!zip.tem('content.xml')) invalido();

    const e: Est = { zip, ctx, a: novoAcervo(ctx), estilos: new Map(), layouts: new Map(), mestres: new Map(), props: new Map() };
    if (zip.tem('styles.xml')) indexar(e, lerParte(e, 'styles.xml'));
    const conteudo = lerParte(e, 'content.xml');
    indexar(e, conteudo);

    const corpo = elemento(conteudo, 'body');
    const apres = corpo ? elemento(corpo, 'presentation') : undefined;
    if (!apres) invalido();
    const slides = elementos(apres, 'page');
    if (slides.length === 0) invalido();
    conferirQuantidade(slides.length);

    const paginas: PaginaFixa[] = [];
    let primeira: Pagina | undefined;
    for (const pg of slides) {
      const { pagina, quadros, fundo } = await configurarPagina(e, pg);
      const saida: Saida = { caixas: [], imagens: [] };
      await percorrer(e, pg, quadros, saida);
      const pf: PaginaFixa = { pagina, caixas: saida.caixas, imagens: saida.imagens };
      if (fundo !== undefined) pf.fundo = fundo;
      paginas.push(pf);
      primeira ??= pagina;
      ctx.progresso(paginas.length, slides.length);
      ctx.conferir();
      await ctx.ceder();
    }
    ctx.aviso('SLIDE_SIMPLIFICADO');

    let titulo: string | undefined;
    try {
      if (zip.tem('meta.xml')) {
        const t = buscar(lerXml(textoUtf8(zip.ler('meta.xml', { conferir: ctx.conferir }))), 'title');
        const s = t ? textoDe(t).trim() : '';
        titulo = s || undefined;
      }
    } catch (err) {
      if (foiCancelado(err)) throw err;      // metadado opcional: nunca impede a conversão
    }
    return montarDoc(paginas, e.a, primeira ?? ODP_PADRAO, titulo);
  },
};

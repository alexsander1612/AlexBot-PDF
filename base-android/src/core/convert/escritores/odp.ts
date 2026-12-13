/**
 * Fase C (C08, Lia): escritor ODP (apresentação OpenDocument 1.2). Forma: fixo. Sem biblioteca: ZIP com fflate e XML próprio.
 *
 * Um `draw:page` por página do PDF, com a mesma geometria do PPTX (slides-comum.ts), mas SEM encaixe: cada página
 * guarda o próprio tamanho. Cada tamanho distinto ganha um `style:master-page` com seu `style:page-layout`.
 * Em cada página: `draw:frame` com a imagem da página (fundo), as imagens postas e, por cima, `draw:frame` com
 * `draw:text-box` para as caixas de texto. Posições em cm.
 *
 * Pacote: `mimetype` PRIMEIRA entrada, sem compressão (EscritorZip); Pictures/ sem compressão (já é JPEG ou PNG);
 * content.xml; styles.xml; META-INF/manifest.xml (com uma entrada por imagem). O texto passa por `odtTexto`
 * (escapa, tabulação, quebra de linha, espaços repetidos), o mesmo tratamento do ODT.
 */
import type { Ctx, Escritor, Saida } from '../contrato.ts';
import type { DocModel, IdImagem, PaginaFixa } from '../modelo.ts';
import { PAGINA_A4 } from '../modelo.ts';
import { ConvertError } from '../erros.ts';
import { EscritorXml } from '../xml/escrever.ts';
import { EscritorZip } from '../zip/escrever.ts';
import { extensaoImagem } from './comum.ts';
import { odtTexto } from './odt.ts';
import { type CaixaNorm, cmDePt, type ImagemNorm, normalizarPaginas, type PaginaNorm, partesDoTexto, type Run } from './slides-comum.ts';

/** Tipo MIME do ODP (primeira entrada do ZIP, sem compressão). */
const MIME = 'application/vnd.oasis.opendocument.presentation';
/** Deslocamento do sobrescrito e do subscrito: 58% do tamanho (valor padrão do ODF). */
const POSICAO_SOBRESCRITO = 'super 58%';
const POSICAO_SUBSCRITO = 'sub 58%';
/** Namespaces do content.xml do ODP (office, style, text, draw, fo, svg, xlink), concatenados num único texto. */
const NS_CONTEUDO = ' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"'
  + ' xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"'
  + ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"'
  + ' xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"'
  + ' xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"'
  + ' xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"'
  + ' xmlns:xlink="http://www.w3.org/1999/xlink"';
/** Namespace do manifest.xml. */
const NS_MANIFESTO = 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0';
/** Declaração XML que abre cada parte (UTF-8). */
const DECLARACAO = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
/** Codificador UTF-8 para as partes XML entrarem no ZIP. */
const codificador = new TextEncoder();
/** Texto → bytes UTF-8, para gravar uma parte XML no ZIP. */
const enc = (s: string): Uint8Array => codificador.encode(s);

/** Estilos automáticos: um estilo de texto por combinação de atributos, e os dois de quadro (imagem e caixa). */
class Estilos {
  readonly xml = new EscritorXml().abrir('office:automatic-styles');
  private porChave = new Map<string, string>();

  constructor() {
    this.xml.abrir('style:style', { 'style:name': 'Gimagem', 'style:family': 'graphic' })
      .vazio('style:graphic-properties', { 'draw:stroke': 'none', 'draw:fill': 'none' }).fechar('style:style');
    this.xml.abrir('style:style', { 'style:name': 'Gcaixa', 'style:family': 'graphic' })
      .vazio('style:graphic-properties', {
        'draw:stroke': 'none', 'draw:fill': 'none', 'fo:padding': '0cm', 'fo:wrap-option': 'no-wrap',
        'draw:textarea-horizontal-align': 'left', 'draw:textarea-vertical-align': 'top', 'draw:auto-grow-height': 'false',
      }).fechar('style:style');
  }

  texto(r: Run): string {
    const attrs: Record<string, string> = {
      'fo:font-size': `${r.tamanho.toFixed(2)}pt`,
      'fo:font-weight': r.negrito ? 'bold' : 'normal',
      'fo:font-style': r.italico ? 'italic' : 'normal',
      'fo:color': `#${r.cor}`,
      'fo:font-family': `'${r.fonte}'`,
    };
    if (r.sublinhado) {
      attrs['style:text-underline-style'] = 'solid';
      attrs['style:text-underline-width'] = 'auto';
      attrs['style:text-underline-color'] = 'font-color';
    }
    if (r.riscado) attrs['style:text-line-through-style'] = 'solid';
    if (r.sobrescrito) attrs['style:text-position'] = POSICAO_SOBRESCRITO;
    else if (r.subscrito) attrs['style:text-position'] = POSICAO_SUBSCRITO;
    const chave = JSON.stringify(attrs);
    const achado = this.porChave.get(chave);
    if (achado) return achado;
    const nome = `T${this.porChave.size + 1}`;
    this.porChave.set(chave, nome);
    this.xml.abrir('style:style', { 'style:name': nome, 'style:family': 'text' }).vazio('style:text-properties', attrs).fechar('style:style');
    return nome;
  }
}

/** Imagem posicionada como draw:frame com o estilo sem contorno e sem preenchimento; a posição e o tamanho vão em cm. */
function figuraOdp(e: EscritorXml, nome: string, im: ImagemNorm, caminho: string): void {
  e.abrir('draw:frame', { 'draw:style-name': 'Gimagem', 'draw:name': nome, 'svg:x': cmDePt(im.x), 'svg:y': cmDePt(im.y),
    'svg:width': cmDePt(im.largura), 'svg:height': cmDePt(im.altura) });
  e.vazio('draw:image', { 'xlink:href': caminho, 'xlink:type': 'simple', 'xlink:show': 'embed', 'xlink:actuate': 'onLoad' });
  e.fechar('draw:frame');
}

/** Escreve um trecho de texto como text:span com o seu estilo. Se o trecho tem link seguro, envolve o span em text:a. */
function trechoOdp(e: EscritorXml, r: Run, estilos: Estilos): void {
  const span = (): void => {
    e.abrir('text:span', { 'text:style-name': estilos.texto(r) });
    e.bruto(odtTexto(r.texto));
    e.fechar('text:span');
  };
  if (r.link) {
    e.abrir('text:a', { 'xlink:type': 'simple', 'xlink:href': r.link });
    span();
    e.fechar('text:a');
  } else {
    span();
  }
}

/** Caixa de texto como draw:frame com draw:text-box. Como faz: cada linha vira text:p; quebras de linha dentro do trecho viram text:line-break. */
function caixaOdp(e: EscritorXml, nome: string, c: CaixaNorm, estilos: Estilos): void {
  e.abrir('draw:frame', { 'draw:style-name': 'Gcaixa', 'draw:name': nome, 'svg:x': cmDePt(c.x), 'svg:y': cmDePt(c.y),
    'svg:width': cmDePt(c.largura), 'svg:height': cmDePt(c.altura) });
  e.abrir('draw:text-box');
  for (const linha of c.linhas) {
    e.abrir('text:p');
    for (const r of linha) {
      partesDoTexto(r.texto).forEach((pedaco, i) => {
        if (i > 0) e.vazio('text:line-break');
        if (pedaco.length > 0) trechoOdp(e, { ...r, texto: pedaco }, estilos);
      });
    }
    e.fechar('text:p');
  }
  e.fechar('draw:text-box');
  e.fechar('draw:frame');
}

/** Tamanhos distintos viram mestres: chave `largura x altura` em cm. */
class Mestres {
  readonly lista: { nome: string; largura: number; altura: number }[] = [];
  private porChave = new Map<string, string>();

  nomePara(largura: number, altura: number): string {
    const chave = `${cmDePt(largura)}x${cmDePt(altura)}`;
    const achado = this.porChave.get(chave);
    if (achado) return achado;
    const nome = `Padrao${this.lista.length + 1}`;
    this.porChave.set(chave, nome);
    this.lista.push({ nome, largura, altura });
    return nome;
  }
}

/** Arquivo styles.xml: um page-layout e um master-page por tamanho de página distinto, com margem zero (a imagem cobre a página toda). */
function estilosDoDocumento(mestres: Mestres): string {
  const e = new EscritorXml().declaracao().abrir('office:document-styles', { 'xmlns:office': 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
    'xmlns:style': 'urn:oasis:names:tc:opendocument:xmlns:style:1.0', 'xmlns:fo': 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0',
    'xmlns:draw': 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0', 'office:version': '1.2' });
  e.vazio('office:styles');
  e.abrir('office:automatic-styles');
  mestres.lista.forEach((m, i) => {
    e.abrir('style:page-layout', { 'style:name': `PM${i + 1}` })
      .vazio('style:page-layout-properties', { 'fo:page-width': cmDePt(m.largura), 'fo:page-height': cmDePt(m.altura),
        'fo:margin-top': '0cm', 'fo:margin-bottom': '0cm', 'fo:margin-left': '0cm', 'fo:margin-right': '0cm' })
      .fechar('style:page-layout');
  });
  e.fechar('office:automatic-styles');
  e.abrir('office:master-styles');
  mestres.lista.forEach((m, i) => e.vazio('style:master-page', { 'style:name': m.nome, 'style:page-layout-name': `PM${i + 1}` }));
  e.fechar('office:master-styles');
  return e.fechar('office:document-styles').resultado();
}

/** Arquivo META-INF/manifest.xml: a raiz do pacote, content.xml, styles.xml e uma entrada por imagem. */
function manifesto(imagens: { caminho: string; tipo: string }[]): string {
  const e = new EscritorXml().declaracao().abrir('manifest:manifest', { 'xmlns:manifest': NS_MANIFESTO, 'manifest:version': '1.2' });
  e.vazio('manifest:file-entry', { 'manifest:full-path': '/', 'manifest:version': '1.2', 'manifest:media-type': MIME });
  e.vazio('manifest:file-entry', { 'manifest:full-path': 'content.xml', 'manifest:media-type': 'text/xml' });
  e.vazio('manifest:file-entry', { 'manifest:full-path': 'styles.xml', 'manifest:media-type': 'text/xml' });
  for (const im of imagens) e.vazio('manifest:file-entry', { 'manifest:full-path': im.caminho, 'manifest:media-type': im.tipo });
  return e.fechar('manifest:manifest').resultado();
}

/** Escritor de ODP. Como faz: normaliza as páginas (sem encaixe), grava cada imagem uma vez em Pictures/, monta um draw:page por página (fundo, imagens e caixas de texto) e grava content.xml, styles.xml e o manifesto num ZIP com mimetype primeiro. */
export const escritor: Escritor = {
  formato: 'odp',
  aceita: ['fixo'],
  async escrever(doc: DocModel, _opcoes, ctx: Ctx, saida: Saida): Promise<void> {
    ctx.conferir();
    const c = doc.conteudo;
    if (c.forma !== 'fixo') throw new ConvertError('INTERNO');
    const origem: PaginaFixa[] = c.paginas.length > 0 ? c.paginas : [{ pagina: PAGINA_A4, caixas: [], imagens: [] }];
    const paginas = await normalizarPaginas(doc, origem, ctx);
    const n = paginas.length;

    ctx.gravando?.();
    const zip = await EscritorZip.criar(saida.arquivo(`${ctx.nomeBase}.odp`, MIME), { mimetype: MIME, conferir: () => ctx.conferir() });
    const estilos = new Estilos();
    const mestres = new Mestres();
    const corpo = new EscritorXml().abrir('office:body').abrir('office:presentation');
    const caminhos = new Map<IdImagem, string>();
    const imagens: { caminho: string; tipo: string }[] = [];

    const caminhoDe = async (im: ImagemNorm): Promise<string> => {
      const achado = caminhos.get(im.img.id);
      if (achado) return achado;
      const caminho = `Pictures/imagem${caminhos.size + 1}.${extensaoImagem(im.img)}`;
      caminhos.set(im.img.id, caminho);
      imagens.push({ caminho, tipo: im.img.mime });
      await zip.adicionar(caminho, im.img.bytes, { armazenar: true });
      return caminho;
    };

    for (let i = 0; i < n; i++) {
      ctx.conferir();
      const pg: PaginaNorm = paginas[i];
      const mestre = mestres.nomePara(pg.largura, pg.altura);
      corpo.abrir('draw:page', { 'draw:name': `Página ${i + 1}`, 'draw:master-page-name': mestre });
      if (pg.fundo) figuraOdp(corpo, 'Imagem da página', pg.fundo, await caminhoDe(pg.fundo));
      for (const im of pg.imagens) figuraOdp(corpo, 'Imagem', im, await caminhoDe(im));
      pg.caixas.forEach((cx, k) => caixaOdp(corpo, `Texto ${k + 1}`, cx, estilos));
      corpo.fechar('draw:page');
      ctx.progresso(i + 1, n);
      await ctx.ceder();
    }
    corpo.fechar('office:presentation').fechar('office:body');
    ctx.paginas(n);

    const conteudo = DECLARACAO + `<office:document-content${NS_CONTEUDO} office:version="1.2">`
      + estilos.xml.fechar('office:automatic-styles').resultado()
      + corpo.resultado()
      + '</office:document-content>';
    await zip.adicionar('content.xml', enc(conteudo));
    await zip.adicionar('styles.xml', enc(estilosDoDocumento(mestres)));
    await zip.adicionar('META-INF/manifest.xml', enc(manifesto(imagens)));
    await zip.fechar();
  },
};

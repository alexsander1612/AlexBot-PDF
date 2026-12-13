/**
 * Fase C (C05, Nina): escritor de ODT (OpenDocument Texto 1.2). Forma: fluxo.
 *
 * Pacote ZIP: `mimetype` PRIMEIRA entrada e sem compressão; depois META-INF/manifest.xml, content.xml, styles.xml,
 * meta.xml e Pictures/ (imagens sem compressão). Cabeçalho e rodapé do documento viram o cabeçalho e o rodapé da
 * página-mestra (estilo Standard). Listas aninhadas com estilos de nível; tabelas com bordas finas e larguras de
 * coluna; quebra de página como parágrafo com `fo:break-before`.
 */
import type { Ctx, Escritor, OpcoesSaida, Saida, Trecho } from '../contrato.ts';
import { linkSeguro } from '../contrato.ts';
import type { Bloco, DocModel, ImagemDoc, Pagina, Tabela } from '../modelo.ts';
import { PAGINA_A4 } from '../modelo.ts';
import { EscritorXml } from '../xml/escrever.ts';
import { EscritorZip } from '../zip/escrever.ts';
import { arvoreDeItens, cedo, emLinha, extensaoImagem, fluxoDe, hexCor, imagensUsadas, normalizar, papeis, passo, textoDeTrechos, tituloDoc } from './comum.ts';
import type { NoItem, Papeis } from './comum.ts';

/** Tipo MIME do ODT (vai na primeira entrada do ZIP, sem compressão). */
const MIME = 'application/vnd.oasis.opendocument.text';
/** Codificador UTF-8 para os XML antes de entrar no ZIP. */
const codificador = new TextEncoder();
/** Níveis de título (Heading 1 a 6) e de lista (1 a 8) que o ODT define. */
const NIVEIS_DE_TITULO = 6;
const NIVEIS_DE_LISTA = 8;
/** Recuo de cada nível de lista, em cm (0,635 cm = 1/4 de polegada). */
const RECUO_NIVEL_CM = 0.635;
/** Tamanho máximo de fonte aceito (pt) e margem padrão de 2,5 cm (em pt) quando a página não informa. */
const TAMANHO_MAX_FONTE_PT = 400;
const MARGEM_PADRAO_PT = 70.87;
/** Largura útil mínima (pt) da tabela; abaixo disso usa o mínimo. */
const UTIL_MINIMA_PT = 100;
/** Deslocamento padrão do texto sobrescrito e subscrito (58% do tamanho, valor padrão do ODF). */
const ELEVACAO_SOBRESCRITO = 'super 58%';
const ABAIXAMENTO_SUBSCRITO = 'sub 58%';
/** Pontos por polegada e centímetros por polegada, para converter pt em cm (ODF usa cm). */
const PONTOS_POR_POLEGADA = 72;
const CM_POR_POLEGADA = 2.54;

/** Namespaces XML do ODF, colocados no elemento raiz de cada parte (content, styles, meta, manifest). */
const NS: Record<string, string> = {
  'xmlns:office': 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
  'xmlns:style': 'urn:oasis:names:tc:opendocument:xmlns:style:1.0',
  'xmlns:text': 'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
  'xmlns:table': 'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
  'xmlns:draw': 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0',
  'xmlns:fo': 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0',
  'xmlns:svg': 'urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0',
  'xmlns:xlink': 'http://www.w3.org/1999/xlink',
  'xmlns:meta': 'urn:oasis:names:tc:opendocument:xmlns:meta:1.0',
  'xmlns:dc': 'http://purl.org/dc/elements/1.1/',
  'xmlns:manifest': 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0',
};

/** Fonte de cada família do modelo no ODT (as mesmas usadas no DOCX, para o resultado ser parecido). */
const FONTE: Record<string, string> = { 'sem-serifa': 'Arial', serifa: 'Times New Roman', mono: 'Courier New' };
/** Alinhamento do modelo para o valor de fo:text-align do ODF. */
const ALINHA: Record<string, string> = { esquerda: 'start', centro: 'center', direita: 'end', justificado: 'justify' };
/** Tamanho de fonte (pt) de cada nível de título, do 1 ao 6. */
const TAMANHO_TITULO = [20, 16, 14, 12, 11, 11];

/** Pontos → centímetros com 3 casas e a unidade (ex.: `2.540cm`). Como faz: pt ÷ 72 = polegadas, × 2,54 = cm. */
const cm = (pt: number): string => `${(pt * CM_POR_POLEGADA / PONTOS_POR_POLEGADA).toFixed(3)}cm`;

/** Texto para dentro de um elemento: escapa, troca quebras e tabulações e preserva espaços repetidos. */
export function odtTexto(s: string): string {
  return normalizar(s).split('\n').map(linha => linha.split('\t')
    .map(p => escaparOdt(p))
    .join('<text:tab/>')).join('<text:line-break/>');
}

/** Escapa &, < e > e troca espaços repetidos por <text:s/>: o ODF junta espaços seguidos se não forem marcados assim. */
function escaparOdt(p: string): string {
  return p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/ {2,}/g, m => ` <text:s text:c="${m.length - 1}"/>`);
}

/** Estilos automáticos (content.xml): cada combinação de propriedades vira um nome curto, sem repetir. */
class Autos {
  private mapa = new Map<string, string>();
  private x = new EscritorXml();
  private n = 0;

  constructor() {
    this.x.abrir('office:automatic-styles');
    this.listas();
  }

  obter(prefixo: string, familia: 'text' | 'paragraph' | 'table' | 'table-column' | 'table-cell', props: Record<string, string | undefined>): string {
    const limpas: Record<string, string> = {};
    for (const k of Object.keys(props).sort()) if (props[k] !== undefined) limpas[k] = props[k] as string;
    if (Object.keys(limpas).length === 0) return '';
    const chave = `${familia}|${JSON.stringify(limpas)}`;
    const ja = this.mapa.get(chave);
    if (ja) return ja;
    const nome = `${prefixo}${++this.n}`;
    this.mapa.set(chave, nome);
    this.x.abrir('style:style', { 'style:name': nome, 'style:family': familia });
    this.x.vazio(`style:${familia}-properties`, limpas);
    this.x.fechar();
    return nome;
  }

  private listas(): void {
    for (const [nome, ordenada] of [['L_bul', false], ['L_num', true]] as const) {
      this.x.abrir('text:list-style', { 'style:name': nome });
      for (let n = 1; n <= NIVEIS_DE_LISTA; n++) {
        const recuo = `${(RECUO_NIVEL_CM * n).toFixed(3)}cm`;
        if (ordenada) this.x.abrir('text:list-level-style-number', { 'text:level': n, 'style:num-format': '1', 'style:num-suffix': '.' });
        else this.x.abrir('text:list-level-style-bullet', { 'text:level': n, 'text:bullet-char': '•' });
        this.x.abrir('style:list-level-properties', { 'text:list-level-position-and-space-mode': 'label-alignment' });
        this.x.vazio('style:list-level-label-alignment', { 'text:label-followed-by': 'listtab', 'text:list-tab-stop-position': recuo, 'fo:text-indent': `-${RECUO_NIVEL_CM}cm`, 'fo:margin-left': recuo });
        this.x.fechar().fechar();
      }
      this.x.fechar();
    }
  }

  /** Fecha a seção e devolve o XML completo. */
  fim(): string {
    this.x.fechar('office:automatic-styles');
    return this.x.resultado();
  }
}

/** Estado da escrita do corpo: o escritor XML, o gerenciador de estilos automáticos, o documento, o contexto de execução, os caminhos das imagens, a página e o contador de figuras e tabelas. */
interface Contexto {
  x: EscritorXml;
  autos: Autos;
  doc: DocModel;
  ctx: Ctx;
  caminhos: Map<string, string>;
  pagina: Pagina;
  figuras: { n: number };
}

/** Estilo de um trecho (negrito, itálico, sublinhado, riscado, sobrescrito, tamanho, fonte, cor). Como faz: monta o conjunto de propriedades e pede o nome do estilo automático; propriedade ausente não entra no estilo. */
function spanEstilo(c: Contexto, t: Trecho): string {
  const pt = t.tamanho && Number.isFinite(t.tamanho) ? `${Math.min(TAMANHO_MAX_FONTE_PT, Math.max(1, t.tamanho))}pt` : undefined;
  return c.autos.obter('T', 'text', {
    'fo:font-weight': t.negrito ? 'bold' : undefined,
    'fo:font-style': t.italico ? 'italic' : undefined,
    'style:text-underline-style': t.sublinhado ? 'solid' : undefined,
    'style:text-underline-width': t.sublinhado ? 'auto' : undefined,
    'style:text-underline-color': t.sublinhado ? 'font-color' : undefined,
    'style:text-line-through-style': t.riscado ? 'solid' : undefined,
    'style:text-position': t.sobrescrito ? ELEVACAO_SOBRESCRITO : t.subscrito ? ABAIXAMENTO_SUBSCRITO : undefined,
    'fo:font-size': pt,
    'style:font-name': t.familia ? FONTE[t.familia] : undefined,
    'fo:color': t.cor ? hexCor(t.cor) : undefined,
  });
}

/** Trechos dentro de um parágrafo (ou item, ou célula). */
function trechosOdt(c: Contexto, trechos: Trecho[]): void {
  for (const t of trechos) {
    const texto = normalizar(t.texto);
    if (!texto) continue;
    const estilo = spanEstilo(c, t);
    const url = linkSeguro(t.link);
    if (url) c.x.abrir('text:a', { 'xlink:type': 'simple', 'xlink:href': url });
    if (estilo) c.x.abrir('text:span', { 'text:style-name': estilo }).bruto(odtTexto(texto)).fechar();
    else c.x.bruto(odtTexto(texto));
    if (url) c.x.fechar();
  }
}

/** Diz se um parágrafo tem texto que não seja só espaço (parágrafo vazio não é escrito). */
function temTexto(trechos: Trecho[]): boolean {
  return textoDeTrechos(trechos).trim().length > 0;
}

/** Escreve um bloco do corpo em ODT. Como faz: parágrafo e título com o seu estilo; lista e tabela pelas funções próprias; código com quebras de linha; imagem em draw:frame com o caminho do arquivo; quebra de página como parágrafo com fo:break-before. */
async function blocoOdt(c: Contexto, b: Bloco): Promise<void> {
  switch (b.tipo) {
    case 'p': {
      if (!temTexto(b.trechos)) return;
      const alinha = b.alinhamento ? ALINHA[b.alinhamento] : undefined;
      const estilo = alinha ? c.autos.obter('P', 'paragraph', { 'fo:text-align': alinha }) : '';
      c.x.abrir('text:p', estilo ? { 'text:style-name': estilo } : {});
      trechosOdt(c, b.trechos);
      c.x.fechar();
      return;
    }
    case 'titulo': {
      if (!temTexto(b.trechos)) return;
      const n = Math.min(NIVEIS_DE_TITULO, Math.max(1, b.nivel));
      c.x.abrir('text:h', { 'text:style-name': `Heading_20_${n}`, 'text:outline-level': n });
      trechosOdt(c, b.trechos);
      c.x.fechar();
      return;
    }
    case 'lista':
      await listaOdt(c, arvoreDeItens(b.itens), b.ordenada);
      return;
    case 'tabela':
      await tabelaOdt(c, b);
      return;
    case 'codigo': {
      const estilo = c.autos.obter('C', 'text', { 'style:font-name': 'Courier New', 'fo:font-size': '10pt' });
      c.x.abrir('text:p');
      normalizar(b.texto).split('\n').forEach((linha, i) => {
        if (i > 0) c.x.vazio('text:line-break');
        if (linha) c.x.abrir('text:span', { 'text:style-name': estilo }).bruto(odtTexto(linha)).fechar();
      });
      c.x.fechar();
      return;
    }
    case 'imagem': {
      const img = c.doc.imagens.get(b.imagem);
      const caminho = img ? c.caminhos.get(img.id) : undefined;
      if (!img || !caminho) return;
      const largura = b.largura > 0 ? cm(b.largura) : '1cm';
      const altura = b.altura > 0 ? cm(b.altura) : '1cm';
      c.figuras.n++;
      c.x.abrir('text:p');
      c.x.abrir('draw:frame', { 'draw:name': `Imagem${c.figuras.n}`, 'text:anchor-type': 'as-char', 'svg:width': largura, 'svg:height': altura, 'draw:z-index': 0 });
      if (b.alt) c.x.abrir('svg:desc').texto(emLinha(b.alt)).fechar();
      c.x.vazio('draw:image', { 'xlink:href': caminho, 'xlink:type': 'simple', 'xlink:show': 'embed', 'xlink:actuate': 'onLoad' });
      c.x.fechar('draw:frame');
      c.x.fechar('text:p');
      return;
    }
    case 'quebra-pagina': {
      const estilo = c.autos.obter('Q', 'paragraph', { 'fo:break-before': 'page' });
      c.x.vazio('text:p', { 'text:style-name': estilo });
      return;
    }
  }
}

/** Escreve uma lista em text:list, com o estilo de lista (bolinha ou número) e os filhos dentro do próprio item. Cede o processador a cada item. */
async function listaOdt(c: Contexto, nos: NoItem[], ordenada: boolean): Promise<void> {
  c.x.abrir('text:list', { 'text:style-name': ordenada ? 'L_num' : 'L_bul' });
  let k = 0;
  for (const no of nos) {
    await cedo(c.ctx, ++k);
    c.x.abrir('text:list-item');
    if (no.blocos.length === 0) c.x.vazio('text:p');
    for (const b of no.blocos) {
      if (b.tipo === 'p' || b.tipo === 'titulo') {
        c.x.abrir('text:p');
        trechosOdt(c, b.trechos);
        c.x.fechar();
      } else {
        await blocoOdt(c, b);
      }
    }
    if (no.filhos.length) await listaOdt(c, no.filhos, ordenada);
    c.x.fechar('text:list-item');
  }
  c.x.fechar('text:list');
}

/** Escreve uma tabela em table:table. Como faz: as larguras pedidas (ou iguais) dão a largura de cada coluna dentro da área útil; cada célula ocupa a próxima posição livre e as posições cobertas por uma mescla saem como table:covered-table-cell. */
async function tabelaOdt(c: Contexto, t: Tabela): Promise<void> {
  const cols = t.linhas.reduce((m, l) => Math.max(m, l.length), 0);
  if (cols === 0) return;
  const margem = c.pagina.margem;
  const util = Math.max(UTIL_MINIMA_PT, c.pagina.largura - (margem ? margem.esquerda + margem.direita : 2 * MARGEM_PADRAO_PT));
  const pedidas = t.larguras && t.larguras.length >= cols && t.larguras.slice(0, cols).every(v => v > 0) ? t.larguras.slice(0, cols) : null;
  const pesos = pedidas ?? Array.from({ length: cols }, () => util / cols);
  const total = pesos.reduce((s, v) => s + v, 0);
  const estiloTabela = c.autos.obter('TB', 'table', { 'style:width': cm(total), 'table:align': 'left' });
  c.x.abrir('table:table', { 'table:name': `Tabela${++c.figuras.n}`, 'table:style-name': estiloTabela || undefined });
  for (const w of pesos) c.x.vazio('table:table-column', { 'table:style-name': c.autos.obter('TC', 'table-column', { 'style:column-width': cm(w) }) || undefined });
  // Mesclagem (PDF PC, Lia): cada célula ocupa a posição da grade que lhe cabe; as posições cobertas por uma mescla
  // saem como table:covered-table-cell (o ODF exige), com number-columns-spanned e number-rows-spanned na âncora.
  const ocupadas = new Set<string>();
  let n = 0;
  for (let ln = 0; ln < t.linhas.length; ln++) {
    const linha = t.linhas[ln];
    await cedo(c.ctx, ++n);
    c.x.abrir('table:table-row');
    let k = 0;
    for (let col = 0; col < cols;) {
      if (ocupadas.has(`${ln},${col}`)) { c.x.vazio('table:covered-table-cell'); col++; continue; }
      const cel = linha[k++];
      const cs = Math.max(1, Math.min(cols - col, Math.floor(cel?.colunas ?? 1)));
      const rs = Math.max(1, Math.min(t.linhas.length - ln, Math.floor(cel?.linhas ?? 1)));
      for (let y = ln; y < ln + rs; y++) for (let x = col; x < col + cs; x++) if (y !== ln || x !== col) ocupadas.add(`${y},${x}`);
      const estilo = c.autos.obter('TD', 'table-cell', {
        'fo:border': '0.5pt solid #888888',
        'fo:padding': '0.1cm',
        'fo:background-color': cel?.fundo ? hexCor(cel.fundo) : undefined,
      });
      c.x.abrir('table:table-cell', {
        'table:style-name': estilo || undefined,
        'table:number-columns-spanned': cs > 1 ? String(cs) : undefined,
        'table:number-rows-spanned': rs > 1 ? String(rs) : undefined,
      });
      let escreveu = false;
      for (const b of cel?.blocos ?? []) {
        if (b.tipo === 'p' || b.tipo === 'titulo') {
          if (!temTexto(b.trechos)) continue;
          c.x.abrir('text:p');
          trechosOdt(c, b.trechos);
          c.x.fechar();
          escreveu = true;
        } else {
          await blocoOdt(c, b);
          escreveu = true;
        }
      }
      if (!escreveu) c.x.vazio('text:p');
      c.x.fechar('table:table-cell');
      for (let x = col + 1; x < col + cs; x++) c.x.vazio('table:covered-table-cell');   // as colunas cobertas nesta linha
      col += cs;
    }
    c.x.fechar('table:table-row');
  }
  c.x.fechar('table:table');
}

/** Cabeçalho, rodapé e estilos básicos: styles.xml. */
function stylesXml(pagina: Pagina, papeisDoc: Papeis): string {
  const x = new EscritorXml().declaracao();
  x.abrir('office:document-styles', { ...NS, 'office:version': '1.2' });
  x.abrir('office:font-face-decls');
  for (const [nome, generica, pitch] of [['Arial', 'swiss', 'variable'], ['Times New Roman', 'roman', 'variable'], ['Courier New', 'modern', 'fixed']] as const) {
    x.vazio('style:font-face', { 'style:name': nome, 'svg:font-family': `'${nome}'`, 'style:font-family-generic': generica, 'style:font-pitch': pitch });
  }
  x.fechar();
  x.abrir('office:styles');
  x.abrir('style:default-style', { 'style:family': 'paragraph' });
  x.vazio('style:text-properties', { 'style:font-name': 'Arial', 'fo:font-size': '11pt', 'fo:language': 'pt', 'fo:country': 'BR' });
  x.fechar();
  x.abrir('style:style', { 'style:name': 'Standard', 'style:family': 'paragraph', 'style:class': 'text' });
  x.vazio('style:paragraph-properties', { 'fo:margin-bottom': '0.212cm' });
  x.fechar();
  TAMANHO_TITULO.forEach((tam, i) => {
    const n = i + 1;
    x.abrir('style:style', {
      'style:name': `Heading_20_${n}`, 'style:display-name': `Heading ${n}`, 'style:family': 'paragraph',
      'style:parent-style-name': 'Standard', 'style:next-style-name': 'Standard', 'style:default-outline-level': n,
    });
    x.vazio('style:paragraph-properties', { 'fo:margin-top': '0.423cm', 'fo:margin-bottom': '0.212cm', 'fo:keep-with-next': 'always' });
    x.vazio('style:text-properties', { 'fo:font-size': `${tam}pt`, 'fo:font-weight': 'bold' });
    x.fechar();
  });
  x.fechar();
  x.abrir('office:automatic-styles');
  const m = pagina.margem ?? { cima: MARGEM_PADRAO_PT, direita: MARGEM_PADRAO_PT, baixo: MARGEM_PADRAO_PT, esquerda: MARGEM_PADRAO_PT };
  x.abrir('style:page-layout', { 'style:name': 'pm1' });
  x.vazio('style:page-layout-properties', {
    'fo:page-width': cm(pagina.largura), 'fo:page-height': cm(pagina.altura),
    'fo:margin-top': cm(m.cima), 'fo:margin-bottom': cm(m.baixo), 'fo:margin-left': cm(m.esquerda), 'fo:margin-right': cm(m.direita),
  });
  if (papeisDoc.cabecalho.length) {
    x.abrir('style:header-style');
    x.vazio('style:header-footer-properties', { 'fo:min-height': '0.5cm', 'fo:margin-bottom': '0.3cm' });
    x.fechar();
  }
  if (papeisDoc.rodape.length) {
    x.abrir('style:footer-style');
    x.vazio('style:header-footer-properties', { 'fo:min-height': '0.5cm', 'fo:margin-top': '0.3cm' });
    x.fechar();
  }
  x.fechar();
  x.fechar();
  x.abrir('office:master-styles');
  x.abrir('style:master-page', { 'style:name': 'Standard', 'style:page-layout-name': 'pm1' });
  if (papeisDoc.cabecalho.length) {
    x.abrir('style:header');
    for (const t of papeisDoc.cabecalho) x.abrir('text:p', { 'text:style-name': 'Standard' }).bruto(odtTexto(t)).fechar();
    x.fechar();
  }
  if (papeisDoc.rodape.length) {
    x.abrir('style:footer');
    for (const t of papeisDoc.rodape) x.abrir('text:p', { 'text:style-name': 'Standard' }).bruto(odtTexto(t)).fechar();
    x.fechar();
  }
  x.fechar();
  x.fechar();
  x.fechar();
  return x.resultado();
}

/** Arquivo meta.xml: título e data de criação do documento. */
function metaXml(titulo: string, agora: string): string {
  const x = new EscritorXml().declaracao();
  x.abrir('office:document-meta', { 'xmlns:office': NS['xmlns:office'], 'xmlns:meta': NS['xmlns:meta'], 'xmlns:dc': NS['xmlns:dc'], 'office:version': '1.2' });
  x.abrir('office:meta');
  x.abrir('dc:title').texto(titulo).fechar();
  x.abrir('meta:creation-date').texto(agora).fechar();
  x.fechar();
  x.fechar();
  return x.resultado();
}

/** Arquivo META-INF/manifest.xml: lista de todas as partes do pacote (raiz, content, styles, meta e as imagens), com o tipo de cada uma. */
function manifestoXml(imgs: ImagemDoc[], caminhos: Map<string, string>): string {
  const x = new EscritorXml().declaracao();
  x.abrir('manifest:manifest', { 'xmlns:manifest': NS['xmlns:manifest'], 'manifest:version': '1.2' });
  x.vazio('manifest:file-entry', { 'manifest:full-path': '/', 'manifest:version': '1.2', 'manifest:media-type': MIME });
  for (const nome of ['content.xml', 'styles.xml', 'meta.xml']) x.vazio('manifest:file-entry', { 'manifest:full-path': nome, 'manifest:media-type': 'text/xml' });
  for (const img of imgs) x.vazio('manifest:file-entry', { 'manifest:full-path': caminhos.get(img.id), 'manifest:media-type': img.mime });
  x.fechar();
  return x.resultado();
}

/** Escritor de ODT. Como faz: tira cabeçalho e rodapé do corpo (vão para a página-mestra), escreve o corpo, depois o styles.xml, o meta.xml, o manifesto e as imagens; grava tudo num ZIP com mimetype primeiro e sem compactação. */
export const escritor: Escritor = {
  formato: 'odt',
  aceita: ['fluxo'],
  async escrever(doc: DocModel, _opcoes: OpcoesSaida, ctx: Ctx, saida: Saida): Promise<void> {
    const { pagina, blocos } = fluxoDe(doc);
    const destino: Papeis = { cabecalho: [], rodape: [] };
    const corpo = papeis(blocos, null, destino);
    const imgs = imagensUsadas(corpo, doc);
    const caminhos = new Map<string, string>();
    imgs.forEach((img, i) => caminhos.set(img.id, `Pictures/imagem-${i + 1}.${extensaoImagem(img)}`));
    const autos = new Autos();
    const c: Contexto = { x: new EscritorXml(), autos, doc, ctx, caminhos, pagina: pagina ?? PAGINA_A4, figuras: { n: 0 } };
    c.x.abrir('office:text');
    let feito = 0;
    for (const b of corpo) {
      await passo(ctx, ++feito, corpo.length);
      await blocoOdt(c, b);
    }
    c.x.fechar('office:text');
    const corpoXml = c.x.drenar();

    const titulo = tituloDoc(doc, ctx);
    const agora = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const cabeca = new EscritorXml().declaracao();
    cabeca.abrir('office:document-content', { ...NS, 'office:version': '1.2' });
    cabeca.bruto(autos.fim());
    cabeca.abrir('office:body');
    const cabecaXml = cabeca.drenar();
    const conteudoXml = cabecaXml + corpoXml + '</office:body>\n</office:document-content>\n';

    const estilosXml = stylesXml(pagina ?? PAGINA_A4, destino);
    const zip = await EscritorZip.criar(saida.arquivo(`${ctx.nomeBase}.odt`, MIME), {
      mimetype: MIME,
      conferir: () => ctx.conferir(),
    });
    await zip.adicionar('META-INF/manifest.xml', codificador.encode(manifestoXml(imgs, caminhos)));
    await zip.adicionar('content.xml', codificador.encode(conteudoXml));
    await zip.adicionar('styles.xml', codificador.encode(estilosXml));
    await zip.adicionar('meta.xml', codificador.encode(metaXml(titulo, agora)));
    for (const img of imgs) await zip.adicionar(caminhos.get(img.id) ?? '', img.bytes, { armazenar: true });
    await zip.fechar();
  },
};

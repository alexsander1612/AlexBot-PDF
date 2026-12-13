/**
 * Fase C (C08, Lia): escritor DOCX (Word) com a biblioteca `docx` 9.16.2 (aprovada na D121). RODA NO WORKER: sem DOM.
 *
 *  - forma 'fluxo' (modo "Texto editável", padrão): títulos, parágrafos com estilo, listas, tabelas com mesclagem,
 *    figuras e cabeçalho/rodapé deduplicados (cada um sai uma vez, no cabeçalho ou rodapé do documento);
 *  - forma 'fixo' (modo "Aparência idêntica"): uma seção por página, sem margens; o fundo é uma imagem flutuante
 *    atrás do texto; cada caixa é um quadro absoluto (w:framePr) ancorado na página. As linhas da caixa são parágrafos
 *    com o mesmo quadro, que o Word junta num só.
 *
 * Unidades do docx: página, margens, recuos e quadros em twips (pt × 20); tamanho de fonte em meios-pontos (pt × 2);
 * imagens em px a 96 dpi (pt × 96/72); posições flutuantes em EMU (pt × 12 700).
 * Texto: sempre por `limparXml` (controle e surrogate solto deixam o XML inválido, e o Word recusa o arquivo).
 * Limites honestos: caixa girada sai reta (aviso); fonte só pelo nome, sem embutir; o pacote inteiro é montado em
 * memória e só depois gravado em pedaços de 3 MB; número de página no cabeçalho sai fixo (sem campo PAGE).
 */
import * as d from 'docx';
import type { Alinhamento, Bloco, Caixa, Celula, DocModel, Familia, Figura, ImagemDoc, Lista, Paragrafo, Pagina, PaginaFixa, RGB, Tabela, Titulo, Trecho } from '../modelo.ts';
import type { Ctx, Escritor, Saida } from '../contrato.ts';
import { linkSeguro } from '../contrato.ts';
import { ConvertError, ehConvertError } from '../erros.ts';
import { LIMITES } from '../limites.ts';
import { SAIDAS } from '../formatos.ts';
import { limparXml } from '../xml/escrever.ts';

/** O que pode entrar dentro de um parágrafo: texto, hiperlink externo ou imagem em linha. */
type Corrida = d.TextRun | d.ExternalHyperlink | d.ImageRun;
/** O que pode estar no corpo, numa célula ou num cabeçalho: parágrafo ou tabela. */
type Filho = d.Paragraph | d.Table;
/** Tira o readonly de um tipo, para montar as opções do docx passo a passo. */
type Mut<T> = { -readonly [K in keyof T]: T[K] };
/** Opções de estilo de um trecho (negrito, tamanho, fonte, cor...), sem a forma de texto puro. */
type EstiloRun = Exclude<ConstructorParameters<typeof d.TextRun>[0], string>;
/** Opções de um parágrafo do docx, para montá-las aos poucos. */
type OpcoesParagrafo = ConstructorParameters<typeof d.Paragraph>[0];
/** Ligação de um parágrafo à numeração do Word: a referência (marcadores ou números), o nível e a instância (cada lista ordenada tem a sua, para recomeçar do 1). */
type Numeracao = { reference: string; level: number; instance: number };

/** Contexto de uma passagem: o modelo, o ctx do worker e a largura útil onde o conteúdo cabe (pt). */
interface Cx {
  doc: DocModel;
  ctx: Ctx;
  largura: number;
  /** Contador compartilhado (células são cópias do Cx): cada lista ordenada ganha uma instância própria de numeração. */
  contadores: { listas: number };
}

/** Fonte usada quando o trecho não informa uma família (Calibri, a padrão do Word). */
const FONTE_PADRAO = 'Calibri';
/** Fonte de substituição de cada família do modelo. */
const FONTE_DE_FAMILIA: Record<Familia, string> = { 'sem-serifa': 'Calibri', serifa: 'Times New Roman', mono: 'Courier New' };
/** Maior medida (pt) aceita para posição, tamanho e largura: acima disso o valor é cortado (documento hostil). */
const MAX_DIM = 5000;
/** Conversões de unidade do DOCX (ver o cabeçalho do arquivo). */
const TWIPS_POR_PONTO = 20;
const MEIOS_PONTOS_POR_PONTO = 2;
const PX_POR_POLEGADA = 96;
const PONTOS_POR_POLEGADA = 72;
const EMU_POR_PONTO = 12_700;
/** Maior valor de canal de cor (0 a 255). */
const MAXIMO_CANAL_COR = 255;
/** Tamanho de fonte (pt) quando o modelo não informa, e o limite superior aceito. */
const TAMANHO_PADRAO_PT = 11;
const TAMANHO_MAX_FONTE_PT = 400;
/** Limite (pt) de recuo, e de espaço antes e depois de parágrafo: acima disso o valor é cortado (documento hostil). */
const RECUO_MAX_PT = 1000;
const ESPACO_MAX_PT = 1000;
/** Pontos por pixel (72/96 = 0,75): converte a medida em pixels de uma imagem para pontos. */
const PT_POR_PX = PONTOS_POR_POLEGADA / PX_POR_POLEGADA;
/** Textos que vão para o XML de imagem e de título: cortados para não inflar o arquivo. */
const MAX_ALT_IMAGEM = 500;
const MAX_TITULO_IMAGEM = 200;
const MAX_TITULO_DOCUMENTO = 200;
/** Tamanho (pt) do texto de bloco de código. */
const TAMANHO_CODIGO_PT = 10;
/** Teto de colunas e de linhas que uma célula pode mesclar. */
const MAX_MESCLA = 1000;
/** Tamanho (pt) padrão de caixa de texto e de imagem fixa quando o modelo não informa, e a folga da largura. */
const PADRAO_LARGURA_CAIXA_PT = 10;
const PADRAO_ALTURA_CAIXA_PT = 12;
const FOLGA_LARGURA_CAIXA_PT = 4;
const PADRAO_DIM_IMAGEM_PT = 1;
/** Espaçamentos do estilo Normal e dos títulos, em twips (120 = 6 pt; 240 = 12 pt); entrelinha 276 = 1,15 linha. */
const ESPACO_APOS_PADRAO_TW = 120;
const ENTRELINHA_PADRAO = 276;
const ESPACO_ANTES_TITULO_TW = 240;
const ESPACO_APOS_TITULO_TW = 120;
/** Menor medida de página aceita (72 pt = 1 pol.), menor largura útil e maior margem aceita (pt). */
const DIM_MINIMA_PAGINA_PT = 72;
const MIN_LARGURA_UTIL_PT = 72;
const MARGEM_MAX_PT = 400;
/** Divisor da folga de cabeçalho e rodapé em relação à margem (metade). */
const DIVISOR_FOLGA = 2;

/* ───────────────────────── unidades e números ───────────────────────── */

/** Número finito limitado a [min, max]; senão o padrão. */
function numero(v: unknown, min: number, max: number, padrao = min): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : padrao;
}
/** Pontos → twips (1/20 de ponto). Valor inválido vira 0. */
const TW = (pt: number): number => Math.round(numero(pt, 0, MAX_DIM, 0) * TWIPS_POR_PONTO);
/** Como TW, mas aceita valor negativo (posição do quadro pode ficar fora da página). */
const TW_COM_SINAL = (pt: number): number => Math.round(numero(pt, -MAX_DIM, MAX_DIM, 0) * TWIPS_POR_PONTO);
/** Pontos → meios-pontos (unidade do tamanho de fonte no DOCX). */
const MEIOS = (pt: number): number => Math.round(numero(pt, 1, TAMANHO_MAX_FONTE_PT, TAMANHO_PADRAO_PT) * MEIOS_PONTOS_POR_PONTO);
/** Pontos → pixels a 96 dpi (as imagens do DOCX são em pixels). */
const PX = (pt: number): number => Math.round(numero(pt, 0, MAX_DIM, 0) * PX_POR_POLEGADA / PONTOS_POR_POLEGADA);
/** Pontos → EMU (posição de imagem flutuante). */
const EMU = (pt: number): number => Math.round(numero(pt, -MAX_DIM, MAX_DIM, 0) * EMU_POR_PONTO);
/** Cor 0..1 por canal → RRGGBB em maiúsculas. */
const hex = (c: RGB): string => c.map(v => Math.round(numero(v, 0, 1, 0) * MAXIMO_CANAL_COR).toString(16).padStart(2, '0')).join('').toUpperCase();
/** Texto para o XML: sem caracteres de controle. */
const txt = (s: string | undefined): string => limparXml(String(s ?? ''));

/* ───────────────────────── texto ───────────────────────── */

/** Estilo de um trecho: só as marcas que estão ligadas (negrito, itálico, sublinhado...), tamanho em meios-pontos, fonte e cor. Campo ausente não entra. */
function estiloDoTrecho(t: Trecho): EstiloRun {
  const e: Mut<EstiloRun> = {};
  if (t.negrito) e.bold = true;
  if (t.italico) e.italics = true;
  if (t.sublinhado) e.underline = { type: d.UnderlineType.SINGLE };
  if (t.riscado) e.strike = true;
  if (t.sobrescrito) e.superScript = true;
  if (t.subscrito) e.subScript = true;
  if (t.tamanho !== undefined) e.size = MEIOS(t.tamanho);
  if (t.familia) e.font = FONTE_DE_FAMILIA[t.familia];
  if (t.cor) e.color = hex(t.cor);
  return e as EstiloRun;
}

/** Um trecho vira uma ou mais corridas (uma por linha, com quebra); link seguro vira hiperlink. */
function corridasDoTrecho(t: Trecho): Corrida[] {
  const partes = txt(t.texto).split(/\r\n|\r|\n/);
  const base = estiloDoTrecho(t);
  const corridas: d.TextRun[] = partes.map((p, i) => new d.TextRun({ ...base, text: p, break: i > 0 ? 1 : undefined }));
  const link = linkSeguro(t.link);
  return link ? [new d.ExternalHyperlink({ children: corridas, link })] : corridas;
}

/** Junta as corridas de vários trechos, na mesma ordem. */
function corridas(trechos: readonly Trecho[]): Corrida[] {
  const saida: Corrida[] = [];
  for (const t of trechos) for (const c of corridasDoTrecho(t)) saida.push(c);
  return saida;
}

/** Alinhamento do modelo para o tipo de alinhamento do docx (justificado vira BOTH). */
const ALINHAMENTO: Record<Alinhamento, (typeof d.AlignmentType)[keyof typeof d.AlignmentType]> = {
  esquerda: d.AlignmentType.LEFT, centro: d.AlignmentType.CENTER, direita: d.AlignmentType.RIGHT, justificado: d.AlignmentType.BOTH,
};

/** Recuo do parágrafo: a esquerda sempre; primeira linha positiva vira firstLine e negativa vira hanging (deslocamento para dentro ou para fora). */
function recuoDo(r: { esquerda?: number; primeira?: number } | undefined): { left: number; firstLine?: number; hanging?: number } | undefined {
  if (!r) return undefined;
  const pri = numero(r.primeira, -RECUO_MAX_PT, RECUO_MAX_PT, 0);
  const esq = { left: TW(numero(r.esquerda, 0, RECUO_MAX_PT, 0)) };
  if (pri > 0) return { ...esq, firstLine: TW(pri) };
  if (pri < 0) return { ...esq, hanging: TW(-pri) };
  return esq;
}

/* ───────────────────────── estilos e numeração ───────────────────────── */

/** Nível de título do modelo (1 a 6) para o estilo Heading do Word, para o Word reconhecer os títulos no sumário. */
const TITULOS: (typeof d.HeadingLevel)[keyof typeof d.HeadingLevel][] = [d.HeadingLevel.HEADING_1, d.HeadingLevel.HEADING_2, d.HeadingLevel.HEADING_3,
  d.HeadingLevel.HEADING_4, d.HeadingLevel.HEADING_5, d.HeadingLevel.HEADING_6];
/** Tamanho (pt) de cada nível de título do Heading 1 ao 6. */
const TAMANHO_TITULO = [16, 14, 12, 11, 11, 10];
/** Estilos Heading1..Heading6: negrito, fonte padrão, preto, e espaço antes (240 = 12 pt) e depois (120 = 6 pt). */
const ESTILOS_TITULO = TAMANHO_TITULO.map((pt, i) => ({
  id: `Heading${i + 1}`, name: `Heading ${i + 1}`, basedOn: 'Normal', next: 'Normal', quickFormat: true,
  run: { bold: true, size: pt * MEIOS_PONTOS_POR_PONTO, font: FONTE_PADRAO, color: '000000' },
  paragraph: { keepNext: true, spacing: { before: ESPACO_ANTES_TITULO_TW, after: ESPACO_APOS_TITULO_TW } },
}));

/** Níveis de lista do Word (0 a 8) e os símbolos de cada tipo, que se repetem de três em três níveis. */
const NIVEIS = Array.from({ length: 9 }, (_, i) => i);
const MARCADORES = ['•', '◦', '▪'];
const NUMEROS = [d.LevelFormat.DECIMAL, d.LevelFormat.LOWER_LETTER, d.LevelFormat.LOWER_ROMAN];
/** Recuo de cada nível: 360 twips (0,25 pol) por nível, com a marca pendurada em 360. */
const RECUO_MARCA_TW = 360;
/** Recuo do nível i de lista: avança um passo por nível, com a marca pendurada no mesmo passo. */
const RECUO_NIVEL = (i: number) => ({ paragraph: { indent: { left: RECUO_MARCA_TW * (i + 1), hanging: RECUO_MARCA_TW } } });

/** Definição da numeração do Word: a referência 'marcadores' (bolinhas) e a 'numeros' (decimal, letras, romanos), com 9 níveis cada. */
const NUMERACAO = {
  config: [
    { reference: 'marcadores', levels: NIVEIS.map(i => ({ level: i, format: d.LevelFormat.BULLET, text: MARCADORES[i % MARCADORES.length], alignment: d.AlignmentType.LEFT, style: RECUO_NIVEL(i) })) },
    { reference: 'numeros', levels: NIVEIS.map(i => ({ level: i, format: NUMEROS[i % NUMEROS.length], text: `%${i + 1}.`, alignment: d.AlignmentType.LEFT, style: RECUO_NIVEL(i) })) },
  ],
};

/** Borda fina cinza das tabelas (size 4 = 0,5 pt; cor 808080). */
const BORDA = { style: d.BorderStyle.SINGLE, size: 4, color: '808080' };
/** Bordas da tabela: a mesma borda fina nos quatro lados e entre as células. */
const BORDAS = { top: BORDA, bottom: BORDA, left: BORDA, right: BORDA, insideHorizontal: BORDA, insideVertical: BORDA };

/* ───────────────────────── blocos ───────────────────────── */

/** Profundidade máxima de blocos aninhados (limite de segurança de limites.ts). */
const MAX_NIVEL = LIMITES.profundidade;
/** A cada quantos itens o escritor cede o processador (cancelamento e tela). */
const BLOCOS_ENTRE_PAUSA = 50;
/** Nível máximo de lista do Word (0 a 8). */
const MAX_NIVEL_LISTA = 8;
/** Folga (pt) de cada lado da célula, descontada da largura do conteúdo. */
const PADDING_CELULA_PT = 10;
/** A4 em pontos (usado quando a página não informa tamanho). */
const A4_LARGURA_PT = 595.28;
const A4_ALTURA_PT = 841.89;
/** Largura útil padrão (pt) de uma página A4 com margens normais. */
const LARGURA_UTIL_PADRAO_PT = 451;
/** Limite (pt) da folga do cabeçalho e do rodapé em relação à margem. */
const TETO_FOLGA_PT = 36;

/** Parágrafo do modelo: trechos, alinhamento (ou o padrão da célula), recuo e espaço antes e depois (em twips, limitados), e a numeração quando é item de lista. */
function paragrafo(p: Pick<Paragrafo, 'trechos' | 'alinhamento' | 'recuo' | 'antes' | 'depois'>, extra: { numbering?: Numeracao } = {}, alinhamentoPadrao?: Alinhamento): d.Paragraph {
  const o: Mut<OpcoesParagrafo> = { children: corridas(p.trechos), ...extra };
  const al = p.alinhamento ?? alinhamentoPadrao;
  if (al) o.alignment = ALINHAMENTO[al];
  const rc = recuoDo(p.recuo);
  if (rc) o.indent = rc;
  if (p.antes !== undefined || p.depois !== undefined) {
    o.spacing = { before: TW(numero(p.antes, 0, ESPACO_MAX_PT, 0)), after: TW(numero(p.depois, 0, ESPACO_MAX_PT, 0)) };
  }
  return new d.Paragraph(o);
}

/** Título com o estilo Heading do nível (limitado de 1 a 6) e alinhamento opcional. */
function titulo(t: Titulo): d.Paragraph {
  const o: Mut<OpcoesParagrafo> = { heading: TITULOS[numero(t.nivel, 1, 6, 1) - 1], children: corridas(t.trechos) };
  if (t.alinhamento) o.alignment = ALINHAMENTO[t.alinhamento];
  return new d.Paragraph(o);
}

/** Figura em pt: se passa da largura disponível, encolhe mantendo a proporção. */
function dimensoesDaFigura(largura: number | undefined, altura: number | undefined, im: ImagemDoc, maximo: number): { w: number; h: number } {
  let w = numero(largura, 0, MAX_DIM, 0) || im.largura * PT_POR_PX;
  let h = numero(altura, 0, MAX_DIM, 0) || im.altura * PT_POR_PX;
  if (w > maximo && w > 0) { h = h * (maximo / w); w = maximo; }
  return { w: Math.max(1, w), h: Math.max(1, h) };
}

/** Imagem do docx: bytes, tamanho em pixels a 96 dpi e texto alternativo (limitado a 500 caracteres). Com `flutuante`, fica solta atrás do texto (fundo da página). */
function imagemRun(im: ImagemDoc, w: number, h: number, alt?: string, flutuante?: d.IFloating): d.ImageRun {
  const a = txt(alt).slice(0, MAX_ALT_IMAGEM);
  const tipo: 'png' | 'jpg' = im.mime === 'image/png' ? 'png' : 'jpg';
  const base = {
    type: tipo, data: im.bytes,
    transformation: { width: PX(w), height: PX(h) },
    altText: { name: 'Imagem', title: a.slice(0, MAX_TITULO_IMAGEM), description: a },
  };
  return flutuante ? new d.ImageRun({ ...base, floating: flutuante }) : new d.ImageRun(base);
}

/** Diz se a célula termina com tabela. O Word exige um parágrafo depois de tabela dentro de célula, então quem chama acrescenta um. */
function ultimoEhTabela(filhos: readonly Filho[]): boolean {
  return filhos.length === 0 || filhos[filhos.length - 1] instanceof d.Table;
}

/** Converte uma sequência de blocos. Recusa profundidade acima do limite (INVALIDO), confere o cancelamento e cede o processador a cada BLOCOS_ENTRE_PAUSA. */
async function blocos(bs: readonly Bloco[], cx: Cx, nivel: number, alinhamento?: Alinhamento): Promise<Filho[]> {
  if (nivel > MAX_NIVEL) throw new ConvertError('INVALIDO');
  const saida: Filho[] = [];
  let n = 0;
  for (const b of bs) {
    cx.ctx.conferir();
    if (++n % BLOCOS_ENTRE_PAUSA === 0) await cx.ctx.ceder();
    for (const f of await bloco(b, cx, nivel, alinhamento)) saida.push(f);
  }
  return saida;
}

/** Converte um bloco do modelo no equivalente do docx: parágrafo, título, lista, tabela, imagem, quebra de página ou bloco de código (fonte mono, tamanho 10 pt, uma linha por quebra). */
async function bloco(b: Bloco, cx: Cx, nivel: number, alinhamento?: Alinhamento, numeracao?: Numeracao): Promise<Filho[]> {
  switch (b.tipo) {
    case 'p':
      return [paragrafo(b, numeracao ? { numbering: numeracao } : {}, alinhamento)];
    case 'titulo':
      return [titulo(b)];
    case 'lista':
      return listaParaFilhos(b, cx, nivel);
    case 'tabela': {
      const t = await tabela(b, cx, nivel);
      return t ? [t] : [];
    }
    case 'imagem':
      return imagemParaFilhos(b, cx);
    case 'quebra-pagina':
      return [new d.Paragraph({ children: [new d.PageBreak()] })];
    case 'codigo': {
      const linhas = txt(b.texto).split(/\r\n|\r|\n/);
      return [new d.Paragraph({
        children: linhas.map((l, i) => new d.TextRun({ text: l, font: FONTE_DE_FAMILIA.mono, size: TAMANHO_CODIGO_PT * MEIOS_PONTOS_POR_PONTO, break: i > 0 ? 1 : undefined })),
      })];
    }
  }
}

/** Converte uma lista. Como faz: cada lista ordenada ganha uma instância nova de numeração (para recomeçar do 1); só o primeiro parágrafo de cada item recebe a numeração, e o nível vem limitado a 0..8. */
async function listaParaFilhos(l: Lista, cx: Cx, nivel: number): Promise<Filho[]> {
  const instancia = l.ordenada ? ++cx.contadores.listas : 1;
  const referencia = l.ordenada ? 'numeros' : 'marcadores';
  const saida: Filho[] = [];
  let n = 0;
  for (const item of l.itens) {
    cx.ctx.conferir();
    if (++n % BLOCOS_ENTRE_PAUSA === 0) await cx.ctx.ceder();
    const nv = Math.min(MAX_NIVEL_LISTA, Math.max(0, Math.floor(numero(item.nivel, 0, MAX_NIVEL_LISTA, 0))));
    let primeiro = true;
    for (const b of item.blocos) {
      const num = primeiro ? { reference: referencia, level: nv, instance: instancia } : undefined;
      primeiro = false;
      for (const f of await bloco(b, cx, nivel + 1, undefined, num)) saida.push(f);
    }
  }
  return saida;
}

/** Figura do modelo: imagem em um parágrafo, encolhida se passa da largura útil (com a proporção). Imagem que não existe no documento vira aviso. */
function imagemParaFilhos(f: Figura, cx: Cx): Filho[] {
  const im = cx.doc.imagens.get(f.imagem);
  if (!im) { cx.ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return []; }
  const { w, h } = dimensoesDaFigura(f.largura, f.altura, im, cx.largura);
  return [new d.Paragraph({ children: [imagemRun(im, w, h, f.alt)] })];
}

/* ───────────────────────── tabelas ───────────────────────── */

/**
 * Tabela do modelo → tabela do Word. O modelo omite as células cobertas por `linhas` (mesclagem vertical) e por
 * `colunas` (mesclagem horizontal); aqui cada linha recebe a célula de continuação (vMerge) que o Word exige, com a
 * largura de quantas colunas o grupo cobre. Nenhuma célula é deixada sem conteúdo (cada uma tem ao menos um parágrafo).
 */
async function tabela(t: Tabela, cx: Cx, nivel: number): Promise<d.Table | null> {
  if (t.linhas.length === 0) return null;
  let larg = t.larguras.map(v => numero(v, 1, MAX_DIM, 1));
  if (larg.length === 0) {
    const cols = Math.max(1, ...t.linhas.map(l => l.reduce((s, c) => s + numero(c.colunas, 1, MAX_MESCLA, 1), 0)));
    larg = Array.from({ length: cols }, () => cx.largura / cols);
  }
  const soma = larg.reduce((s, v) => s + v, 0);
  const k = soma > cx.largura ? cx.largura / soma : 1;
  const colTw = larg.map(v => Math.max(1, TW(v * k)));
  const nCols = colTw.length;
  const nLin = t.linhas.length;
  const larguraDe = (col: number, span: number): number => colTw.slice(col, col + span).reduce((s, v) => s + v, 0);
  const cobertos: Map<number, number>[] = Array.from({ length: nLin }, () => new Map());
  const rows: d.TableRow[] = [];
  for (let r = 0; r < nLin; r++) {
    cx.ctx.conferir();
    if (r % LIMITES.tempo.linhasPorConferencia === 0 && r > 0) await cx.ctx.ceder();
    const celulas = t.linhas[r] ?? [];
    const filhos: d.TableCell[] = [];
    let col = 0, k2 = 0;
    while (col < nCols && (k2 < celulas.length || cobertos[r].has(col))) {
      const continuacao = cobertos[r].get(col);
      if (continuacao !== undefined) {
        filhos.push(new d.TableCell({
          columnSpan: continuacao > 1 ? continuacao : undefined,
          verticalMerge: d.VerticalMergeType.CONTINUE,
          width: { size: larguraDe(col, continuacao), type: d.WidthType.DXA },
          children: [new d.Paragraph({})],
        }));
        col += continuacao;
        continue;
      }
      const cel = celulas[k2++];
      const span = Math.min(nCols - col, Math.max(1, Math.floor(numero(cel.colunas, 1, MAX_MESCLA, 1))));
      const rs = Math.min(nLin - r, Math.max(1, Math.floor(numero(cel.linhas, 1, MAX_MESCLA, 1))));
      for (let rr = r + 1; rr < r + rs; rr++) cobertos[rr].set(col, span);
      filhos.push(await celula(cel, cx, nivel, larguraDe(col, span), {
        span, vMerge: rs > 1 ? d.VerticalMergeType.RESTART : undefined,
      }));
      col += span;
    }
    if (col < nCols) {
      filhos.push(new d.TableCell({
        columnSpan: nCols - col > 1 ? nCols - col : undefined,
        width: { size: larguraDe(col, nCols - col), type: d.WidthType.DXA },
        children: [new d.Paragraph({})],
      }));
    }
    rows.push(new d.TableRow({ children: filhos, ...(r === 0 && t.cabecalho === 1 ? { tableHeader: true } : {}) }));
  }
  const total = colTw.reduce((s, v) => s + v, 0);
  return new d.Table({
    rows, width: { size: total, type: d.WidthType.DXA }, columnWidths: colTw,
    layout: d.TableLayoutType.FIXED, borders: BORDAS,
  });
}

/** Célula da tabela: o conteúdo com a largura útil descontada do padding, o mesclar horizontal (columnSpan), o mesclar vertical e a cor de fundo. */
async function celula(cel: Celula, cx: Cx, nivel: number, larguraTw: number, m: { span: number; vMerge?: (typeof d.VerticalMergeType)[keyof typeof d.VerticalMergeType] }): Promise<d.TableCell> {
  const larguraPt = larguraTw / TWIPS_POR_PONTO;
  const sub: Cx = { ...cx, largura: Math.max(PADDING_CELULA_PT, larguraPt - PADDING_CELULA_PT) };
  const filhos = await blocos(cel.blocos, sub, nivel + 1, cel.alinhamento);
  if (ultimoEhTabela(filhos)) filhos.push(new d.Paragraph({}));
  return new d.TableCell({
    children: filhos,
    width: { size: larguraTw, type: d.WidthType.DXA },
    ...(m.span > 1 ? { columnSpan: m.span } : {}),
    ...(m.vMerge ? { verticalMerge: m.vMerge } : {}),
    ...(cel.fundo ? { shading: { type: d.ShadingType.CLEAR, color: 'auto', fill: hex(cel.fundo) } } : {}),
  });
}

/* ───────────────────────── fluxo ───────────────────────── */

/** Cabeçalho e rodapé: parágrafos marcados com `papel`, sem repetição (texto igual, com números trocados por #). */
function separarCabecalhos(blocos: readonly Bloco[]): { corpo: Bloco[]; cabecalho: Paragrafo[]; rodape: Paragrafo[] } {
  const corpo: Bloco[] = [], cabecalho: Paragrafo[] = [], rodape: Paragrafo[] = [];
  const vistos = { cabecalho: new Set<string>(), rodape: new Set<string>() };
  for (const b of blocos) {
    if (b.tipo === 'p' && (b.papel === 'cabecalho' || b.papel === 'rodape')) {
      const chave = b.trechos.map(t => t.texto).join('').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
      if (chave === '') continue;
      const ehCabecalho = b.papel === 'cabecalho';
      const usados = ehCabecalho ? vistos.cabecalho : vistos.rodape;
      if (!usados.has(chave)) { usados.add(chave); (ehCabecalho ? cabecalho : rodape).push(b); }
      continue;
    }
    corpo.push(b);
  }
  return { corpo, cabecalho, rodape };
}

/** Margem padrão de 2,5 cm (70,87 pt) em cada lado, quando a página não informa. */
const MARGEM_PADRAO = { cima: 70.87, direita: 70.87, baixo: 70.87, esquerda: 70.87 };

/** Tamanho e margens da página do fluxo, com padrão de A4 e margem de 2,5 cm onde o modelo não informa; cada margem é limitada a 400 pt. */
function paginaDoFluxo(pg: Pagina): { largura: number; altura: number; m: typeof MARGEM_PADRAO } {
  const largura = numero(pg.largura, DIM_MINIMA_PAGINA_PT, MAX_DIM, A4_LARGURA_PT);
  const altura = numero(pg.altura, DIM_MINIMA_PAGINA_PT, MAX_DIM, A4_ALTURA_PT);
  const mg = pg.margem;
  const m = {
    cima: numero(mg?.cima, 0, MARGEM_MAX_PT, MARGEM_PADRAO.cima), direita: numero(mg?.direita, 0, MARGEM_MAX_PT, MARGEM_PADRAO.direita),
    baixo: numero(mg?.baixo, 0, MARGEM_MAX_PT, MARGEM_PADRAO.baixo), esquerda: numero(mg?.esquerda, 0, MARGEM_MAX_PT, MARGEM_PADRAO.esquerda),
  };
  return { largura, altura, m };
}

/** Seção única do modo fluxo: tira cabeçalho e rodapé (eles vão para o cabeçalho e o rodapé do Word), converte o corpo com a largura útil e monta a página com as margens. */
async function secoesDoFluxo(doc: DocModel, pagina: Pagina, conteudo: readonly Bloco[], cx: Cx): Promise<d.ISectionOptions> {
  const { largura, altura, m } = paginaDoFluxo(pagina);
  const util = Math.max(MIN_LARGURA_UTIL_PT, largura - m.esquerda - m.direita);
  const { corpo, cabecalho, rodape } = separarCabecalhos(conteudo);
  const cxCorpo: Cx = { ...cx, doc, largura: util };
  const children = await blocos(corpo, cxCorpo, 0);
  if (children.length === 0) children.push(new d.Paragraph({}));
  const folga = { header: TW(Math.min(m.cima / DIVISOR_FOLGA, TETO_FOLGA_PT)), footer: TW(Math.min(m.baixo / DIVISOR_FOLGA, TETO_FOLGA_PT)) };
  return {
    properties: { page: { size: { width: TW(largura), height: TW(altura) }, margin: {
      top: TW(m.cima), right: TW(m.direita), bottom: TW(m.baixo), left: TW(m.esquerda), ...folga,
    } } },
    children,
    ...(cabecalho.length ? { headers: { default: new d.Header({ children: cabecalho.map(p => paragrafo(p)) }) } } : {}),
    ...(rodape.length ? { footers: { default: new d.Footer({ children: rodape.map(p => paragrafo(p)) }) } } : {}),
  };
}

/* ───────────────────────── fixo ───────────────────────── */

/** Quadro absoluto ancorado na página: cada linha da caixa é um parágrafo com o mesmo quadro (o Word junta). */
function caixaParagrafos(c: Caixa, cx: Cx, pagina: number): Filho[] {
  if (c.linhas.length === 0) return [];
  if (c.rotacao !== undefined && c.rotacao !== 0) cx.ctx.aviso('CONTEUDO_NAO_SUPORTADO', pagina);
  const quadro: d.IFrameOptions = {
    type: 'absolute',
    position: { x: TW_COM_SINAL(c.x), y: TW_COM_SINAL(c.y) },
    width: TW(numero(c.largura, 1, MAX_DIM, PADRAO_LARGURA_CAIXA_PT) + FOLGA_LARGURA_CAIXA_PT),
    height: TW(numero(c.altura, 1, MAX_DIM, PADRAO_ALTURA_CAIXA_PT)),
    anchor: { horizontal: d.FrameAnchorType.PAGE, vertical: d.FrameAnchorType.PAGE },
    rule: d.HeightRule.ATLEAST,
  };
  return c.linhas.map(linha => new d.Paragraph({
    frame: quadro,
    spacing: { before: 0, after: 0 },
    children: corridas(linha),
  }));
}

/** Posição flutuante de uma imagem em relação à página (em EMU), atrás do texto e sem quebra. Usada no fundo e nas imagens do modo fixo. */
function flutuante(x: number, y: number): d.IFloating {
  return {
    horizontalPosition: { relative: d.HorizontalPositionRelativeFrom.PAGE, offset: EMU(x) },
    verticalPosition: { relative: d.VerticalPositionRelativeFrom.PAGE, offset: EMU(y) },
    behindDocument: true, allowOverlap: true,
    wrap: { type: d.TextWrappingType.NONE },
  };
}

/** Seção do modo fixo (uma por página, sem margens). Como faz: o fundo e as imagens viram imagens flutuantes atrás do texto; as caixas de texto vêm depois como quadros absolutos. */
async function secaoFixa(p: PaginaFixa, indice: number, cx: Cx): Promise<d.ISectionOptions> {
  const largura = numero(p.pagina.largura, DIM_MINIMA_PAGINA_PT, MAX_DIM, A4_LARGURA_PT);
  const altura = numero(p.pagina.altura, DIM_MINIMA_PAGINA_PT, MAX_DIM, A4_ALTURA_PT);
  const ancora: Corrida[] = [];
  if (p.fundo) {
    const im = cx.doc.imagens.get(p.fundo);
    if (im) ancora.push(imagemRun(im, largura, altura, '', flutuante(0, 0)));
    else cx.ctx.aviso('CONTEUDO_NAO_SUPORTADO', indice + 1);
  }
  for (const im of p.imagens) {
    const doc = cx.doc.imagens.get(im.imagem);
    if (!doc) { cx.ctx.aviso('CONTEUDO_NAO_SUPORTADO', indice + 1); continue; }
    ancora.push(imagemRun(doc, numero(im.largura, 0, MAX_DIM, PADRAO_DIM_IMAGEM_PT), numero(im.altura, 0, MAX_DIM, PADRAO_DIM_IMAGEM_PT), '', flutuante(im.x, im.y)));
  }
  const children: Filho[] = [new d.Paragraph({ children: ancora, spacing: { before: 0, after: 0 } })];
  for (const c of p.caixas) for (const f of caixaParagrafos(c, cx, indice + 1)) children.push(f);
  return {
    properties: { page: { size: { width: TW(largura), height: TW(altura) }, margin: { top: 0, right: 0, bottom: 0, left: 0, header: 0, footer: 0 } } },
    children,
  };
}

/* ───────────────────────── escritor ───────────────────────── */

/** Escritor de DOCX. Como faz: monta o documento com o estilo padrão, os títulos e a numeração, grava todas as seções num pacote em memória e depois o escreve em pedaços de LIMITES.pedacoGravacao. */
export const escritor: Escritor = {
  formato: 'docx',
  aceita: ['fluxo', 'fixo'],
  async escrever(doc, _opcoes, ctx, saida: Saida) {
    ctx.conferir();
    const cx: Cx = { doc, ctx, largura: LARGURA_UTIL_PADRAO_PT, contadores: { listas: 0 } };
    const c = doc.conteudo;
    let secoes: d.ISectionOptions[];
    if (c.forma === 'fluxo') {
      secoes = [await secoesDoFluxo(doc, c.pagina, c.blocos, cx)];
    } else if (c.forma === 'fixo') {
      secoes = [];
      for (let i = 0; i < c.paginas.length; i++) {
        ctx.conferir();
        secoes.push(await secaoFixa(c.paginas[i], i, cx));
        ctx.progresso(i + 1, c.paginas.length);
        await ctx.ceder();
      }
      if (secoes.length === 0) secoes.push({ children: [new d.Paragraph({})] });
      ctx.paginas(c.paginas.length);
    } else {
      throw new ConvertError('INTERNO');
    }
    ctx.conferir();
    const titulo = txt(doc.meta.titulo).slice(0, MAX_TITULO_DOCUMENTO);
    let bytes: Uint8Array;
    try {
      const documento = new d.Document({
        creator: 'Leitor de PDF',
        ...(titulo ? { title: titulo } : {}),
        styles: {
          default: { document: { run: { font: FONTE_PADRAO, size: TAMANHO_PADRAO_PT * MEIOS_PONTOS_POR_PONTO }, paragraph: { spacing: { after: ESPACO_APOS_PADRAO_TW, line: ENTRELINHA_PADRAO } } } },
          paragraphStyles: ESTILOS_TITULO,
        },
        numbering: NUMERACAO,
        sections: secoes,
      });
      bytes = await d.Packer.pack(documento, 'uint8array');
    } catch (e) {
      throw ehConvertError(e) ? e : new ConvertError('INTERNO');
    }
    ctx.conferir();
    const arquivo = saida.arquivo(`${ctx.nomeBase}.docx`, SAIDAS.docx.mime);
    const tam = LIMITES.pedacoGravacao;
    for (let off = 0; off < bytes.length; off += tam) {
      ctx.conferir();
      await arquivo.escrever(bytes.subarray(off, Math.min(bytes.length, off + tam)));
    }
    await arquivo.fechar();
  },
};

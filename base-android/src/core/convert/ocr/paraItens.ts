/**
 * Saída do tesseract → formato do modelo das conversões (C03, Íris). Puro: roda no node.
 *
 * Duas camadas:
 *  1. `deTesseract`: a página do tesseract (blocos › parágrafos › linhas › palavras, caixas em PIXELS da imagem)
 *     vira uma `PaginaOcr` enxuta e conferida (nada de NaN, caixa fora da página, palavra vazia).
 *  2. `paraItens`: a `PaginaOcr` vira `ItemTexto[]` em PONTOS (1/72 pol), origem no canto superior esquerdo,
 *     no mesmo formato dos itens que saem do pdf.js (plano do Atlas, 6.2: `ItemTexto`), com `confianca`.
 *     Assim a análise (linhas, colunas, parágrafos, tabelas) é a MESMA para PDF com texto e PDF escaneado.
 *
 * O texto reconhecido é DADO do usuário: nunca vai para log, rede nem innerHTML.
 */

/* ───────── o que lemos do tesseract (só os campos usados; tudo opcional porque vem de fora) ───────── */
export interface CaixaTess { x0: number; y0: number; x1: number; y1: number }
export interface PalavraTess { text?: string; confidence?: number; bbox?: CaixaTess }
export interface LinhaTess { text?: string; confidence?: number; bbox?: CaixaTess; baseline?: CaixaTess; rowAttributes?: { rowHeight?: number; row_height?: number; ascenders?: number; descenders?: number }; words?: PalavraTess[] }
export interface ParagrafoTess { lines?: LinhaTess[] }
export interface BlocoTess { paragraphs?: ParagrafoTess[] }
export interface PaginaTess { text?: string; confidence?: number; blocks?: BlocoTess[] | null; rotateRadians?: number | null }

/* ───────── o nosso formato ───────── */
/** Caixa em pixels da imagem reconhecida, origem no canto superior esquerdo. */
export interface CaixaPx { x: number; y: number; largura: number; altura: number }
export interface PalavraOcr { texto: string; caixa: CaixaPx; /** 0 a 100 */ confianca: number; /** índice em `linhas` */ linha: number }
export interface LinhaOcr {
  texto: string; caixa: CaixaPx; confianca: number;
  /** Altura estimada da letra (px): base do tamanho da fonte. */
  alturaLetra: number;
  /** Posição vertical da linha de base (px), quando o tesseract informa. */
  base?: number;
  bloco: number; paragrafo: number;
  palavras: PalavraOcr[];
}
export interface PaginaOcr {
  /** Tamanho da imagem reconhecida (px) e resolução usada. */
  largura: number; altura: number; dpi: number;
  texto: string;
  /** Confiança média da página (0 a 100), ponderada pelo tamanho das palavras. */
  confianca: number;
  linhas: LinhaOcr[];
  palavras: PalavraOcr[];
  /** Palavras com confiança abaixo de LIMIAR_CONFIANCA: são mantidas e contadas (aviso OCR_BAIXA_CONFIANCA). */
  baixaConfianca: number;
  /** Inclinação corrigida pelo tesseract (rad), se pedida. */
  inclinacao: number;
}

/** Igual ao `ItemTexto` do contrato (plano 6.2). Declarado aqui de forma estrutural para o pacote não depender da ordem de entrega. */
export interface ItemTextoOcr {
  texto: string; x: number; y: number; largura: number; altura: number; tamanho: number;
  fonte: string; negrito: boolean; italico: boolean; rotacao: number; confianca: number;
}

/** Plano 3.7: abaixo de 50 a palavra "pode estar errada". */
export const LIMIAR_CONFIANCA = 50;
/** Nome de fonte dos itens vindos do OCR (o tesseract LSTM não informa fonte, negrito nem itálico). */
export const FONTE_OCR = 'ocr';
const MAX_PALAVRAS = 20_000; // uma página A4 cheia tem ~1.000; acima disso é ruído (página pontilhada, textura)
const MAX_TEXTO_PALAVRA = 200;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const limitar = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

function caixa(b: CaixaTess | undefined, largura: number, altura: number): CaixaPx | null {
  if (!b) return null;
  const x0 = num(b.x0), y0 = num(b.y0), x1 = num(b.x1), y1 = num(b.y1);
  if (x0 === null || y0 === null || x1 === null || y1 === null) return null;
  const ex = limitar(Math.min(x0, x1), 0, largura), dx = limitar(Math.max(x0, x1), 0, largura);
  const ey = limitar(Math.min(y0, y1), 0, altura), dy = limitar(Math.max(y0, y1), 0, altura);
  if (dx - ex < 1 || dy - ey < 1) return null;
  return { x: ex, y: ey, largura: dx - ex, altura: dy - ey };
}

/** Tira controles e espaços das pontas; o tesseract às vezes devolve "\n" no fim da palavra. */
function limpar(t: unknown): string {
  if (typeof t !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return t.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029\ufeff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXTO_PALAVRA).normalize('NFC');
}

const mediana = (v: number[]) => { if (!v.length) return 0; const o = [...v].sort((a, b) => a - b); const m = o.length >> 1; return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2; };

/**
 * Converte a página do tesseract. `largura`/`altura` são as da imagem ENTREGUE (px) e `dpi` a resolução do raster.
 * Nunca lança por causa de dado estranho: o que não dá para aproveitar é descartado.
 */
export function deTesseract(dados: PaginaTess | null | undefined, imagem: { largura: number; altura: number; dpi: number }): PaginaOcr {
  const { largura, altura } = imagem;
  const dpi = imagem.dpi > 0 && Number.isFinite(imagem.dpi) ? imagem.dpi : 72;
  const linhas: LinhaOcr[] = [];
  const palavras: PalavraOcr[] = [];
  const blocos = Array.isArray(dados?.blocks) ? dados!.blocks! : [];
  blocos.forEach((bloco, iBloco) => {
    (Array.isArray(bloco?.paragraphs) ? bloco.paragraphs : []).forEach((par, iPar) => {
      for (const l of Array.isArray(par?.lines) ? par.lines : []) {
        if (palavras.length >= MAX_PALAVRAS) return;
        const indice = linhas.length;
        const daLinha: PalavraOcr[] = [];
        for (const p of Array.isArray(l?.words) ? l.words : []) {
          const texto = limpar(p?.text);
          const cx = caixa(p?.bbox, largura, altura);
          if (!texto || !cx) continue;
          daLinha.push({ texto, caixa: cx, confianca: limitar(num(p?.confidence) ?? 0, 0, 100), linha: indice });
          if (palavras.length + daLinha.length >= MAX_PALAVRAS) break;
        }
        if (!daLinha.length) continue;
        // caixa da linha: a do tesseract, ou a união das palavras
        const x0 = Math.min(...daLinha.map(p => p.caixa.x)), y0 = Math.min(...daLinha.map(p => p.caixa.y));
        const x1 = Math.max(...daLinha.map(p => p.caixa.x + p.caixa.largura)), y1 = Math.max(...daLinha.map(p => p.caixa.y + p.caixa.altura));
        const cl = caixa(l?.bbox, largura, altura) ?? { x: x0, y: y0, largura: x1 - x0, altura: y1 - y0 };
        // altura da letra: a caixa da linha vai do topo das ascendentes ao pé das descendentes, ou seja, é ≈ o corpo da fonte.
        // Uma linha sem ascendente nem descendente ("mar sem asas") fica mais baixa; a mediana das palavras segura o exagero de uma capitular.
        const alturaLetra = Math.max(1, Math.min(cl.altura, mediana(daLinha.map(p => p.caixa.altura)) * 1.6));
        const b = l?.baseline;
        const base = b && num(b.y0) !== null && num(b.y1) !== null ? limitar((b.y0 + b.y1) / 2, 0, altura) : undefined;
        const somaTam = daLinha.reduce((s, p) => s + p.texto.length, 0);
        linhas.push({
          texto: daLinha.map(p => p.texto).join(' '), caixa: cl,
          confianca: daLinha.reduce((s, p) => s + p.confianca * p.texto.length, 0) / somaTam,
          alturaLetra, ...(base !== undefined ? { base } : {}), bloco: iBloco, paragrafo: iPar, palavras: daLinha,
        });
        palavras.push(...daLinha);
      }
    });
  });
  const total = palavras.reduce((s, p) => s + p.texto.length, 0);
  return {
    largura, altura, dpi,
    texto: linhas.map(l => l.texto).join('\n'),
    confianca: total ? palavras.reduce((s, p) => s + p.confianca * p.texto.length, 0) / total : 0,
    linhas, palavras,
    baixaConfianca: palavras.filter(p => p.confianca < LIMIAR_CONFIANCA).length,
    inclinacao: num(dados?.rotateRadians) ?? 0,
  };
}

/**
 * Palavras do OCR como itens de texto em PONTOS (px × 72 / dpi), origem no canto superior esquerdo da página.
 * Um item por PALAVRA (a análise junta em linhas, como faz com o pdf.js). `y` é o TOPO da linha e `altura` a altura
 * da linha: palavras da mesma linha saem alinhadas, o que a caixa justa de cada palavra ("a" × "pág.") não daria.
 * `deslocamento` soma a posição do recorte, quando só um pedaço da página foi reconhecido.
 */
export function paraItens(pagina: PaginaOcr, deslocamento: { x: number; y: number } = { x: 0, y: 0 }): ItemTextoOcr[] {
  const k = 72 / pagina.dpi;
  const r = (v: number) => Math.round(v * 100) / 100;
  const itens: ItemTextoOcr[] = [];
  for (const linha of pagina.linhas) {
    for (const p of linha.palavras) {
      itens.push({
        texto: p.texto,
        x: r(p.caixa.x * k + deslocamento.x), y: r(linha.caixa.y * k + deslocamento.y),
        largura: r(p.caixa.largura * k), altura: r(linha.caixa.altura * k),
        tamanho: r(linha.alturaLetra * k),
        fonte: FONTE_OCR, negrito: false, italico: false, rotacao: 0,
        confianca: Math.round(p.confianca),
      });
    }
  }
  return itens;
}

/** Tamanho da página em pontos, a partir da imagem reconhecida. */
export function tamanhoEmPontos(pagina: Pick<PaginaOcr, 'largura' | 'altura' | 'dpi'>): { largura: number; altura: number } {
  const k = 72 / pagina.dpi;
  return { largura: Math.round(pagina.largura * k * 100) / 100, altura: Math.round(pagina.altura * k * 100) / 100 };
}

/**
 * PDF → página crua (C02, Fase C; plano do Atlas, seção 3.1). Dona: Lia.
 *
 * RODA NA JANELA. O pdf.js lê o PDF no worker dele; aqui só se pede página por página e se traduz o que ele devolve
 * para o formato do contrato (`PaginaCrua`, em pontos, origem no canto superior esquerdo, y para baixo).
 *
 * A biblioteca do pdf.js ENTRA POR INJEÇÃO (`criarFontePdf`): este arquivo não a importa. Assim os testes rodam no
 * node com o build legacy, e o app passa a biblioteca real com o worker já configurado (`GlobalWorkerOptions`).
 *
 * Abertura própria: os bytes são TRANSFERIDOS ao pdf.js (sem cópia). Quem chama não pode mais usar o array depois.
 *
 * Por página, o que sai:
 *  - itens de texto com posição, tamanho, fonte, negrito e itálico (`commonObjs` do pdf.js, depois do getOperatorList);
 *  - traços: segmentos retos de caminhos que são PINTADOS (contorno ou preenchimento); curvas não viram traço;
 *  - imagens: bytes PNG (pixels crus do pdf.js, codificados aqui), sob os tetos de limites.ts;
 *  - links: só URLs que passam por `linkSeguro` (http, https, mailto);
 *  - etiquetas: papéis da árvore de estrutura, quando o PDF é etiquetado (senão fica fora);
 *  - fundo JPEG: a página renderizada, sem o texto (modo "sem-texto") ou inteira (modo "inteira"), pelo rasterizador.
 *
 * Limites honestos: rotação de texto e caixa de texto girado são aproximadas; máscaras de imagem e imagens em linha
 * sem pixels ficam de fora (aviso CONTEUDO_NAO_SUPORTADO); a cor do texto não é lida (fica preta na V1).
 */
import type { PDFPageProxy } from 'pdfjs-dist';
import pako from 'pako';
import { ConvertError, paraConvertError } from '../erros.ts';
import { linkSeguro } from '../contrato.ts';
import type {
  CtxJanela, FonteDePaginas, FormatoEntrada, ImagemPosta, ItemTexto, LinkPosto, OpcoesEntrada, PaginaCrua,
  PaginaExtraida, PaginasAbertas, PedidoPagina, Traco,
} from '../contrato.ts';
import type { ImagemDoc } from '../modelo.ts';
import { FRASES_LIMITE, LIMITES, conferirPaginas, conferirTamanho, decisaoImagem } from '../limites.ts';
import { precisaDeOcr } from '../ocr/detectar.ts';
import { criarRasterizador, type Rasterizador } from './raster.ts';

/* ───────────────────────── tipos mínimos do pdf.js (só o que usamos) ───────────────────────── */

/** Matriz afim 2×3 do PDF (a b c d e f): transforma (x, y) em (a·x + c·y + e, b·x + d·y + f). */
export type Matriz = [number, number, number, number, number, number];

/** Imagem como o pdf.js entrega: dimensões, tipo (kind: 1 bit, 2 RGB, 3 RGBA), os pixels crus (data) ou um ImageBitmap (bitmap, só no navegador). */
export interface ObjetoImagemPdfJs { width?: number; height?: number; kind?: number; data?: ArrayLike<number>; bitmap?: unknown }

/** Vista da página do pdf.js: tamanho em pontos e a matriz que leva o PDF para a tela (inclui a rotação). */
interface VistaPdfJs { width: number; height: number; transform: number[] }
/** Item de texto cru do pdf.js: o texto (str), a matriz de posição (transform), largura, altura e o nome interno da fonte. Tudo opcional, porque vem sem garantia. */
interface ItemBrutoPdfJs { str?: unknown; transform?: unknown; width?: unknown; height?: unknown; fontName?: unknown }
/** Estilo da fonte no pdf.js: ascendente, descendente e família, usados para estimar a caixa do texto. */
interface EstiloPdfJs { ascent?: number; descent?: number; fontFamily?: string }
/** Anotação da página (usada para links): subtipo, endereço e retângulo. */
interface AnotacaoPdfJs { subtype?: string; url?: string; rect?: number[] }
/** Nó da árvore de estrutura do PDF (etiquetas): papel (H1, P, Table...) e filhos. */
interface NoEstruturaPdfJs { role?: unknown; children?: unknown }
/** Lista de operadores da página: o código de cada operador (fnArray) e os seus argumentos (argsArray), na mesma ordem. */
interface OperadoresPdfJs { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }

/** Contrato mínimo de uma página do pdf.js que este arquivo usa: viewport, texto, operadores, anotações, estrutura e objetos. Só o que é usado; o resto da API fica de fora. */
export interface PaginaPdfJs {
  getViewport(o: { scale: number }): VistaPdfJs;
  getTextContent(): Promise<{ items: ItemBrutoPdfJs[]; styles?: Record<string, EstiloPdfJs> }>;
  getOperatorList(): Promise<OperadoresPdfJs>;
  getAnnotations(): Promise<AnotacaoPdfJs[]>;
  getStructTree(): Promise<NoEstruturaPdfJs | null>;
  commonObjs: { has(id: string): boolean; get(id: string): unknown };
  objs: { get(id: string, callback: (valor: unknown) => void): unknown };
  cleanup(): unknown;
}
/** Contrato mínimo do documento do pdf.js: número de páginas, acesso a cada página e destruição (libera o worker). */
export interface DocumentoPdfJs {
  numPages: number;
  getPage(numero: number): Promise<PaginaPdfJs>;
  destroy(): Promise<void>;
}
/** Tarefa de abertura do pdf.js: a promessa do documento e o modo de cancelar a abertura. */
export interface TarefaPdfJs { promise: Promise<DocumentoPdfJs>; destroy?: () => Promise<void> }
/** A biblioteca do pdf.js como o app a entrega (`import * as pdfjs`), só com `getDocument`. */
export interface BibliotecaPdfJs { getDocument(parametros: Record<string, unknown>): TarefaPdfJs }

/** Opções da fonte de PDF: a biblioteca injetada, as URLs locais de CMaps e fontes padrão e, opcionalmente, o rasterizador da janela. */
export interface OpcoesFontePdf {
  biblioteca: BibliotecaPdfJs;
  /** URLs LOCAIS (o app passa as suas; sem elas o pdf.js não carrega CMaps nem fontes padrão). */
  cMapUrl?: string;
  standardFontDataUrl?: string;
  /** Rasterizador da janela. Padrão: `criarRasterizador()`, que só cria o canvas quando precisa. */
  rasterizador?: () => Rasterizador;
}

/* ───────────────────────── constantes ───────────────────────── */

/** Números dos operadores do pdf.js 4.10.38 (o teste confere cada nome com `pdfjs.OPS`). */
export const OPS_EXTRAIR = {
  save: 10, restore: 11, transform: 12, moveTo: 13, lineTo: 14, curveTo: 15, curveTo2: 16, curveTo3: 17, closePath: 18,
  rectangle: 19, stroke: 20, closeStroke: 21, fill: 22, eoFill: 23, fillStroke: 24, eoFillStroke: 25, closeFillStroke: 26,
  closeEOFillStroke: 27, endPath: 28, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75, beginGroup: 76, endGroup: 77,
  beginAnnotation: 80, endAnnotation: 81, paintImageXObject: 85, paintInlineImageXObject: 86, constructPath: 91,
} as const;

/** Profundidade máxima da pilha de estados gráficos (q/Q). Acima disso, o empilhar para (proteção contra PDF hostil). */
const PILHA_MAX = 100_000;
/** Teto de traços por página; passar disso ignora o resto dos traços da página (proteção de memória). */
const TRACOS_MAX = 100_000;
/** Pixels por megapixel (1 milhão): unidade dos limites de imagem em limites.ts. */
const PIXELS_POR_MEGAPIXEL = 1_000_000;
/** Graus de uma volta e de meia volta, para converter o ângulo do texto (atan2 devolve radianos). */
const VOLTA_GRAUS = 360;
const MEIA_VOLTA_GRAUS = 180;
/** Qualidade do JPEG do fundo da página (0 a 1): alta, porque o fundo é a página inteira. */
const QUALIDADE_FUNDO_JPEG = 0.9;
/** Bytes fixos de um bloco PNG: tamanho (4) + tipo (4) + CRC (4). Os dados ficam entre o tipo e o CRC. */
const BYTES_FIXOS_PEDACO_PNG = 12;
/** Quanto esperar pelos pixels de uma imagem (o pdf.js os envia depois da lista de operadores). */
const TEMPO_IMAGEM_MS = 20_000;
/** Ascendente e descendente padrão da fonte (fração do tamanho), quando o pdf.js não informa. Aproximação comum. */
const ASCENTE_PADRAO = 0.8, DESCENTE_PADRAO = -0.2;

/* ───────────────────────── matrizes ───────────────────────── */

/** `a` e depois `b`: a matriz de quem aplica `a` primeiro (PDF: cm = novo × atual). Verificada no teste. */
export function multiplicar(a: Matriz, b: Matriz): Matriz {
  return [
    a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

export function aplicar(m: Matriz, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** Matriz identidade: não muda nada. Ponto de partida da pilha de transformações. */
const IDENTIDADE: Matriz = [1, 0, 0, 1, 0, 0];

/** Lê uma matriz de 6 números de um valor de fora. Devolve null se não tem 6 números finitos (dado ruim não passa). */
function comoMatriz(v: unknown): Matriz | null {
  if (!Array.isArray(v) || v.length < 6) return null;
  const m = v.slice(0, 6).map(Number);
  return m.every(Number.isFinite) ? (m as Matriz) : null;
}

/* ───────────────────────── operadores → traços e imagens (PURO) ───────────────────────── */

/** Imagem encontrada na lista de operadores: id do objeto (se referenciada) ou o próprio objeto (se em linha), e a caixa na página. */
export interface ImagemNaPagina { objId?: string; obj?: ObjetoImagemPdfJs; caixa: { x: number; y: number; largura: number; altura: number } }
/** Resultado de interpretar a página: os traços e as imagens posicionadas. */
export interface Interpretacao { tracos: Traco[]; imagens: ImagemNaPagina[] }

/** Caixa da imagem na página: leva os quatro cantos do quadrado unitário (0,0 a 1,1) pela matriz e devolve a caixa que os envolve. */
function caixaDaUnidade(M: Matriz): ImagemNaPagina['caixa'] {
  const pts = [aplicar(M, 0, 0), aplicar(M, 1, 0), aplicar(M, 0, 1), aplicar(M, 1, 1)];
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, largura: Math.max(...xs) - x, altura: Math.max(...ys) - y };
}

/** Segmentos retos (em pontos, já no sistema da página) de um `constructPath`. Curvas só movem o ponto atual. */
export function segmentosDoCaminho(ops: ArrayLike<number>, coords: ArrayLike<number>, M: Matriz): Traco[] {
  const out: Traco[] = [];
  let j = 0, cx = 0, cy = 0, sx = 0, sy = 0;
  const liga = (ax: number, ay: number, bx: number, by: number) => { if (ax !== bx || ay !== by) out.push({ x1: ax, y1: ay, x2: bx, y2: by }); };
  const cabe = (n: number) => j + n <= coords.length;
  for (let i = 0; i < ops.length; i++) {
    const k = ops[i] | 0;
    if (k === OPS_EXTRAIR.moveTo) {
      if (!cabe(2)) break;
      [cx, cy] = aplicar(M, coords[j], coords[j + 1]); j += 2; sx = cx; sy = cy;
    } else if (k === OPS_EXTRAIR.lineTo) {
      if (!cabe(2)) break;
      const [x, y] = aplicar(M, coords[j], coords[j + 1]); j += 2;
      liga(cx, cy, x, y); cx = x; cy = y;
    } else if (k === OPS_EXTRAIR.rectangle) {
      if (!cabe(4)) break;
      const x = coords[j], y = coords[j + 1], w = coords[j + 2], h = coords[j + 3]; j += 4;
      const c0 = aplicar(M, x, y), c1 = aplicar(M, x + w, y), c2 = aplicar(M, x + w, y + h), c3 = aplicar(M, x, y + h);
      liga(c0[0], c0[1], c1[0], c1[1]); liga(c1[0], c1[1], c2[0], c2[1]);
      liga(c2[0], c2[1], c3[0], c3[1]); liga(c3[0], c3[1], c0[0], c0[1]);
      cx = c0[0]; cy = c0[1]; sx = cx; sy = cy;
    } else if (k === OPS_EXTRAIR.closePath) {
      liga(cx, cy, sx, sy); cx = sx; cy = sy;
    } else if (k === OPS_EXTRAIR.curveTo || k === OPS_EXTRAIR.curveTo2 || k === OPS_EXTRAIR.curveTo3) {
      const n = k === OPS_EXTRAIR.curveTo ? 6 : 4;
      if (!cabe(n)) break;
      [cx, cy] = aplicar(M, coords[j + n - 2], coords[j + n - 1]); j += n;
    } else {
      break;   // operador desconhecido dentro do caminho: não dá para continuar com segurança
    }
  }
  return out;
}

/**
 * Percorre a lista de operadores de UMA página (puro: sem pdf.js). `V` é a matriz do viewport (escala 1, rotação
 * e recorte já aplicados). Só caminhos PINTADOS viram traço; caminho só de recorte (`n`) é descartado.
 */
export function interpretarOperadores(fn: ArrayLike<number>, args: ArrayLike<unknown>, V: Matriz): Interpretacao {
  const tracos: Traco[] = [];
  const imagens: ImagemNaPagina[] = [];
  const pilha: Matriz[] = [];
  let ctm: Matriz = IDENTIDADE;
  let pendente: Traco[] | null = null;
  const n = Math.min(fn.length, args.length);
  for (let i = 0; i < n; i++) {
    const op = fn[i] | 0;
    const a = args[i];
    switch (op) {
      case OPS_EXTRAIR.save: case OPS_EXTRAIR.beginGroup: case OPS_EXTRAIR.beginAnnotation:
        if (pilha.length < PILHA_MAX) pilha.push(ctm);
        break;
      case OPS_EXTRAIR.restore: case OPS_EXTRAIR.endGroup: case OPS_EXTRAIR.endAnnotation:
        if (pilha.length) ctm = pilha.pop()!;
        break;
      case OPS_EXTRAIR.transform: {
        const m = comoMatriz(a);
        if (m) ctm = multiplicar(m, ctm);
        break;
      }
      case OPS_EXTRAIR.paintFormXObjectBegin: {
        if (pilha.length < PILHA_MAX) pilha.push(ctm);
        const m = Array.isArray(a) ? comoMatriz(a[0]) : null;
        if (m) ctm = multiplicar(m, ctm);
        break;
      }
      case OPS_EXTRAIR.paintFormXObjectEnd:
        if (pilha.length) ctm = pilha.pop()!;
        break;
      case OPS_EXTRAIR.constructPath:
        pendente = Array.isArray(a) ? segmentosDoCaminho(a[0] as ArrayLike<number>, a[1] as ArrayLike<number>, multiplicar(ctm, V)) : [];
        break;
      case OPS_EXTRAIR.endPath:
        pendente = null;
        break;
      case OPS_EXTRAIR.stroke: case OPS_EXTRAIR.closeStroke: case OPS_EXTRAIR.fill: case OPS_EXTRAIR.eoFill:
      case OPS_EXTRAIR.fillStroke: case OPS_EXTRAIR.eoFillStroke: case OPS_EXTRAIR.closeFillStroke: case OPS_EXTRAIR.closeEOFillStroke:
        if (pendente) {
          for (const t of pendente) { if (tracos.length >= TRACOS_MAX) break; tracos.push(t); }
          pendente = null;
        }
        break;
      case OPS_EXTRAIR.paintImageXObject: {
        const id = Array.isArray(a) ? a[0] : undefined;
        if (typeof id === 'string') imagens.push({ objId: id, caixa: caixaDaUnidade(multiplicar(ctm, V)) });
        break;
      }
      case OPS_EXTRAIR.paintInlineImageXObject: {
        const o = Array.isArray(a) ? a[0] : undefined;
        if (o && typeof o === 'object') imagens.push({ obj: o as ObjetoImagemPdfJs, caixa: caixaDaUnidade(multiplicar(ctm, V)) });
        break;
      }
      default:
        break;
    }
  }
  return { tracos, imagens };
}

/* ───────────────────────── fontes: negrito e itálico ───────────────────────── */

/** Nome e estilo da fonte: se é negrito e se é itálico. */
export interface InfoFonte { nome: string; negrito: boolean; italico: boolean }

/** Nome da fonte (sem o prefixo de subconjunto "ABCDEF+") e estilo pelo nome e pelas marcas do pdf.js. */
export function infoDeNome(nomeBruto: string, negritoMarca: boolean, italicoMarca: boolean): InfoFonte {
  const nome = nomeBruto.replace(/^[A-Z]{6}\+/, '').slice(0, 120);
  return {
    nome,
    negrito: negritoMarca || /bold|black|heavy|semibold|demi/i.test(nome),
    italico: italicoMarca || /italic|oblique/i.test(nome),
  };
}

/** Busca o nome e as marcas de negrito e itálico da fonte. Como faz: lê o objeto comum da fonte (commonObjs); se não estiver pronto ou der erro, usa a família do estilo; sem nada, 'desconhecida'. */
function infoDaFonte(page: PaginaPdfJs, id: string, estilos: Record<string, EstiloPdfJs>): InfoFonte {
  let sinais: { name?: unknown; bold?: unknown; italic?: unknown } | undefined;
  try {
    if (page.commonObjs.has(id)) sinais = page.commonObjs.get(id) as typeof sinais;
  } catch { sinais = undefined; }
  const nome = typeof sinais?.name === 'string' && sinais.name ? sinais.name : (estilos[id]?.fontFamily ?? 'desconhecida');
  return infoDeNome(nome, sinais?.bold === true, sinais?.italic === true);
}

/* ───────────────────────── pixels → PNG (PURO) ───────────────────────── */

/** Pixels crus: largura, altura, canais (1 cinza, 3 RGB, 4 RGBA) e os bytes, 8 bits por canal. */
export interface Pixels { largura: number; altura: number; canais: 1 | 3 | 4; dados: Uint8Array }

/** Converte os dados da imagem em Uint8Array sem cópia quando já é um, ou quando é uma visão sobre um buffer. */
function bytesDe(d: ArrayLike<number>): Uint8Array {
  if (d instanceof Uint8Array) return d;
  if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
  return Uint8Array.from(d);
}

/** Pixels crus do objeto de imagem do pdf.js (kind: 1 = 1 bit, 2 = RGB, 3 = RGBA). null se não há pixels. */
export function pixelsDoObjeto(o: ObjetoImagemPdfJs): Pixels | null {
  const w = Math.floor(Number(o.width)), h = Math.floor(Number(o.height));
  if (!(w > 0 && h > 0) || !o.data || !Number.isFinite(w * h)) return null;
  const d = bytesDe(o.data), n = w * h;
  if (o.kind === 3 || (o.kind === undefined && d.length >= n * 4)) return d.length >= n * 4 ? { largura: w, altura: h, canais: 4, dados: d.subarray(0, n * 4) } : null;
  if (o.kind === 2 || (o.kind === undefined && d.length >= n * 3)) return d.length >= n * 3 ? { largura: w, altura: h, canais: 3, dados: d.subarray(0, n * 3) } : null;
  if (o.kind === 1 && d.length >= Math.ceil(w / 8) * h && d.length < n) {
    // 1 bit por pixel, linhas alinhadas em byte; 1 = branco
    const linha = Math.ceil(w / 8), out = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = (d[y * linha + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0;
    return { largura: w, altura: h, canais: 1, dados: out };
  }
  if (d.length >= n) return { largura: w, altura: h, canais: 1, dados: d.subarray(0, n) };
  return null;
}

/** Reduz por amostragem (vizinho mais próximo) até caber em `alvoMp` milhões de pixels. */
export function reduzirPixels(p: Pixels, alvoMp: number): Pixels {
  const mp = (p.largura * p.altura) / PIXELS_POR_MEGAPIXEL;
  if (mp <= alvoMp) return p;
  const f = Math.ceil(Math.sqrt(mp / alvoMp));
  const w2 = Math.max(1, Math.floor(p.largura / f)), h2 = Math.max(1, Math.floor(p.altura / f));
  const c = p.canais, out = new Uint8Array(w2 * h2 * c);
  for (let y = 0; y < h2; y++) {
    for (let x = 0; x < w2; x++) {
      const src = ((y * f) * p.largura + x * f) * c, dst = (y * w2 + x) * c;
      for (let k = 0; k < c; k++) out[dst + k] = p.dados[src + k];
    }
  }
  return { largura: w2, altura: h2, canais: p.canais, dados: out };
}

/** Tabela de CRC-32 (polinômio 0xEDB88320, padrão do PNG), calculada uma vez ao carregar o módulo. */
const TABELA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 dos bytes, exigido pelo PNG em cada bloco. Usa a tabela e devolve um número sem sinal. */
function crc32(b: Uint8Array): number {
  let x = 0xffffffff;
  for (let i = 0; i < b.length; i++) x = TABELA_CRC[(x ^ b[i]) & 255] ^ (x >>> 8);
  return (x ^ 0xffffffff) >>> 0;
}

/** Monta um bloco PNG: tamanho (4 bytes), tipo (4 letras), dados e CRC do tipo mais os dados. */
function pedaco(tipo: string, dados: Uint8Array): Uint8Array {
  const out = new Uint8Array(BYTES_FIXOS_PEDACO_PNG + dados.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, dados.length);
  for (let i = 0; i < 4; i++) out[4 + i] = tipo.charCodeAt(i);
  out.set(dados, 8);
  dv.setUint32(8 + dados.length, crc32(out.subarray(4, 8 + dados.length)));
  return out;
}

/** PNG de 8 bits por canal (cinza, RGB ou RGBA), sem filtros (filtro 0 em cada linha). */
export function codificarPng(largura: number, altura: number, canais: 1 | 3 | 4, dados: Uint8Array): Uint8Array {
  const linha = largura * canais;
  const bruto = new Uint8Array(altura * (linha + 1));
  for (let y = 0; y < altura; y++) bruto.set(dados.subarray(y * linha, (y + 1) * linha), y * (linha + 1) + 1);
  const idat = pako.deflate(bruto);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, largura); dv.setUint32(4, altura);
  // IHDR: profundidade 8 bits; tipo de cor (0 cinza, 2 RGB, 6 RGBA); compressão 0, filtro 0, sem entrelaçamento.
  ihdr[8] = 8; ihdr[9] = canais === 1 ? 0 : canais === 3 ? 2 : 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  // Assinatura fixa do PNG (bytes 137, "PNG", CR LF, SUB, LF), seguida de IHDR (cabeçalho), IDAT (pixels) e IEND (fim).
  const partes = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    pedaco('IHDR', ihdr), pedaco('IDAT', idat), pedaco('IEND', new Uint8Array(0)),
  ];
  const total = partes.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of partes) { out.set(p, o); o += p.length; }
  return out;
}

/** Identificador de conteúdo: SHA-256 dos bytes em hexadecimal. Assim a mesma imagem tem o mesmo id e não é guardada duas vezes. */
async function idDe(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(d), b => b.toString(16).padStart(2, '0')).join('');
}

/** Só na janela, quando o pdf.js entrega o ImageBitmap em vez dos pixels (o caminho do navegador). */
function pixelsDeBitmap(bm: ImageBitmap): Pixels {
  const c = document.createElement('canvas');
  c.width = bm.width; c.height = bm.height;
  const g = c.getContext('2d');
  if (!g) throw new ConvertError('SEM_MEMORIA');
  g.drawImage(bm, 0, 0);
  const px = g.getImageData(0, 0, c.width, c.height).data;
  c.width = 0; c.height = 0;
  return { largura: bm.width, altura: bm.height, canais: 4, dados: new Uint8Array(px.buffer, px.byteOffset, px.byteLength) };
}

/* ───────────────────────── etiquetas, links, objetos ───────────────────────── */

/** Etiqueta da estrutura: o papel (H1, P, Table...) e os filhos, em forma de árvore. */
export interface Etiqueta { papel: string; filhos: Etiqueta[] }

/** Só os papéis (H1, P, Table…) em ordem, com teto de nós e de profundidade. Conteúdo e textos não são copiados. */
export function sanearEtiquetas(raiz: unknown): Etiqueta[] {
  let nos = 0;
  const visita = (no: unknown, prof: number): Etiqueta[] => {
    const out: Etiqueta[] = [];
    if (!no || typeof no !== 'object' || prof > LIMITES.profundidade) return out;
    const filhos = (no as { children?: unknown }).children;
    if (!Array.isArray(filhos)) return out;
    for (const f of filhos) {
      if (++nos > LIMITES.xml.nosNaArvore) break;
      if (!f || typeof f !== 'object') continue;
      const papel = (f as { role?: unknown }).role;
      if (typeof papel !== 'string') continue;   // referências de conteúdo e de objeto não têm papel
      out.push({ papel: papel.slice(0, 64), filhos: visita(f, prof + 1) });
    }
    return out;
  };
  return visita(raiz, 0);
}

/** Caixa de um retângulo de anotação (link) já na tela. Devolve null se o retângulo não tem 4 números finitos. */
function caixaDoRetangulo(r: number[], V: Matriz): { x: number; y: number; largura: number; altura: number } | null {
  if (!Array.isArray(r) || r.length < 4 || !r.slice(0, 4).every(Number.isFinite)) return null;
  const pts = [aplicar(V, r[0], r[1]), aplicar(V, r[2], r[1]), aplicar(V, r[2], r[3]), aplicar(V, r[0], r[3])];
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, largura: Math.max(...xs) - x, altura: Math.max(...ys) - y };
}

/** Objeto de imagem do pdf.js (chega depois da lista de operadores). null se não chegar no tempo. */
function objetoDaPagina(page: PaginaPdfJs, id: string, ms: number): Promise<ObjetoImagemPdfJs | null> {
  return new Promise(resolve => {
    const t = setTimeout(() => resolve(null), ms);
    try {
      page.objs.get(id, valor => { clearTimeout(t); resolve((valor ?? null) as ObjetoImagemPdfJs | null); });
    } catch {
      clearTimeout(t);
      resolve(null);
    }
  });
}

/** Página escaneada (pouco texto e uma imagem cobrindo quase tudo): o OCR entra. Mesma regra de ocr/detectar.ts. */
export function ehEscaneada(p: PaginaCrua): boolean {
  return precisaDeOcr(p, 'auto');
}

/* ───────────────────────── erros ───────────────────────── */

/** Frases fixas do pdf.js para estrutura danificada (conferidas em pdf.mjs/pdf.worker.mjs, 4.10). */
const MENSAGENS_PDF_DANIFICADO = ['Pages tree contains circular reference'];

/** Traduz o erro do pdf.js para o código de erro do app. Senha errada (com senha informada) vira SENHA_INCORRETA; sem senha, PROTEGIDO; estrutura danificada, INVALIDO; o resto passa pela tradução geral, sem expor a mensagem da biblioteca. */
function erroDeAbertura(e: unknown, temSenha: boolean): ConvertError {
  const x = e as { name?: unknown; code?: unknown; message?: unknown } | null;
  const nome = typeof x?.name === 'string' ? x.name : '';
  if (nome === 'PasswordException') return new ConvertError(temSenha && x?.code === 2 ? 'SENHA_INCORRETA' : 'PROTEGIDO');
  if (nome === 'InvalidPDFException' || nome === 'MissingPDFException' || nome === 'UnexpectedResponseException') return new ConvertError('INVALIDO');
  // O pdf.js recusa a estrutura com FormatError; pela ponte (worker) chega como UnknownErrorException com a mensagem dele.
  // Só as mensagens FIXAS da biblioteca (não o texto do documento) contam: são PDF danificado, não bug nosso.
  const msg = typeof x?.message === 'string' ? x.message : '';
  if (nome === 'FormatError' || (nome === 'UnknownErrorException' && MENSAGENS_PDF_DANIFICADO.some(m => msg.includes(m)))) return new ConvertError('INVALIDO');
  return paraConvertError(e);   // a mensagem da biblioteca nunca sai (erros.ts)
}

/* ───────────────────────── o documento aberto ───────────────────────── */

/** Documento aberto: entrega as páginas uma a uma. Guarda o rasterizador (criado só quando preciso), conta as imagens para não passar dos limites e fecha tudo ao final. */
class PaginasPdf implements PaginasAbertas {
  paginas: number;
  private doc: DocumentoPdfJs;
  private biblioteca: OpcoesFontePdf;
  private rast: Rasterizador | null;
  private ids: Set<string>;
  private bytesImagens: number;
  private limiteImagemChecado: boolean;
  private fechado: boolean;

  constructor(doc: DocumentoPdfJs, o: OpcoesFontePdf) {
    this.doc = doc;
    this.paginas = doc.numPages;
    this.biblioteca = o;
    this.rast = null;
    this.ids = new Set();
    this.bytesImagens = 0;
    this.limiteImagemChecado = false;
    this.fechado = false;
  }

  private rasterizador(): Rasterizador {
    this.rast ??= (this.biblioteca.rasterizador ?? criarRasterizador)();
    return this.rast;
  }

  /** Conta imagens do PDF (por id, sem repetir) e bytes do modelo; estoura com a frase de limites.ts. */
  private contar(id: string, bytes: number, doPdf: boolean): void {
    if (!this.ids.has(id)) {
      this.ids.add(id);
      this.bytesImagens += bytes;
      if (doPdf && this.ids.size > LIMITES.imagem.porTrabalho) throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.imagensDemais);
      if (this.bytesImagens > LIMITES.imagem.somaNoModelo) throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.imagemGrande);
    }
  }

  async extrair(indice: number, pedido: PedidoPagina, ctx: CtxJanela): Promise<PaginaExtraida> {
    ctx.conferir();
    if (this.fechado) throw new ConvertError('INTERNO');
    if (!Number.isInteger(indice) || indice < 0 || indice >= this.paginas) throw new ConvertError('INVALIDO');
    if (pedido.modo !== 'texto' && !this.limiteImagemChecado) {
      conferirPaginas(this.paginas, 'imagem');
      this.limiteImagemChecado = true;
    }
    try {
      const page = await this.doc.getPage(indice + 1);
      try {
        return await this.extrairPagina(page, indice, pedido, ctx);
      } finally {
        try { page.cleanup(); } catch { /* já liberada */ }
      }
    } catch (e) {
      throw erroDeAbertura(e, false);   // mesma tradução da abertura: PDF danificado vira INVALIDO, não INTERNO
    }
  }

  private async extrairPagina(page: PaginaPdfJs, indice: number, pedido: PedidoPagina, ctx: CtxJanela): Promise<PaginaExtraida> {
    const vista = page.getViewport({ scale: 1 });
    const largura = vista.width, altura = vista.height;
    if (!(largura > 0 && altura > 0) || !Number.isFinite(largura * altura)) throw new ConvertError('INVALIDO');
    const V = comoMatriz(vista.transform);
    if (!V) throw new ConvertError('INVALIDO');
    const docs: ImagemDoc[] = [];

    // ordem: o fundo (que pode usar o filtro sem texto) vem ANTES da lista de operadores desta página
    let fundo: string | undefined;
    if (pedido.modo !== 'texto') {
      ctx.vivo();
      const c = await this.rasterizador().codificar(page as PDFPageProxy, 'image/jpeg', {
        dpi: pedido.dpi, semTexto: pedido.modo === 'sem-texto', sinal: ctx.sinal, qualidade: QUALIDADE_FUNDO_JPEG,
      });
      if (c.reduzido) ctx.aviso('DPI_REDUZIDO', indice);
      const id = await idDe(c.bytes);
      this.contar(id, c.bytes.length, false);
      docs.push({ id, mime: 'image/jpeg', bytes: c.bytes, largura: c.largura, altura: c.altura });
      fundo = id;
      page.cleanup();
    }

    ctx.vivo();
    ctx.conferir();
    const tc = await page.getTextContent();
    const estilos = tc.styles ?? {};

    let ops: OperadoresPdfJs | null = null;
    try {
      ops = await page.getOperatorList();
    } catch {
      ctx.aviso('CONTEUDO_NAO_SUPORTADO', indice);   // o texto ainda sai; traços e imagens não
    }

    const fontes = new Map<string, InfoFonte>();
    const itens: ItemTexto[] = [];
    for (const it of tc.items) {
      if (typeof it.str !== 'string' || it.str === '') continue;
      const t = comoMatriz(it.transform);
      if (!t) continue;
      let info = fontes.get(String(it.fontName));
      if (!info) { info = infoDaFonte(page, String(it.fontName), estilos); fontes.set(String(it.fontName), info); }
      const m = multiplicar(t, V);
      const tam = Math.hypot(m[2], m[3]) || Math.abs(Number(it.height)) || 1;
      const est = estilos[String(it.fontName)] ?? {};
      const asc = typeof est.ascent === 'number' && est.ascent > 0 ? est.ascent : ASCENTE_PADRAO;
      const desc = typeof est.descent === 'number' && est.descent < 0 ? est.descent : DESCENTE_PADRAO;
      const girosDeg = ((Math.atan2(m[1], m[0]) * MEIA_VOLTA_GRAUS) / Math.PI + VOLTA_GRAUS) % VOLTA_GRAUS;
      itens.push({
        texto: it.str,
        x: m[4],
        y: m[5] - asc * tam,
        largura: Number(it.width) || 0,
        altura: (asc - desc) * tam,
        tamanho: tam,
        fonte: info.nome,
        negrito: info.negrito,
        italico: info.italico,
        rotacao: Math.round(girosDeg) % 360,
        base: m[5],
      });
    }

    const { tracos, imagens: noPdf } = ops ? interpretarOperadores(ops.fnArray, ops.argsArray, V) : { tracos: [] as Traco[], imagens: [] as ImagemNaPagina[] };
    const imagens: ImagemPosta[] = [];
    const feitas = new Map<string, string | null>();   // objId → id (ou null se não deu)
    for (const im of noPdf) {
      ctx.vivo();
      ctx.conferir();
      const { caixa } = im;
      if (!(caixa.largura > 0 && caixa.altura > 0)) continue;
      let idImagem: string | null | undefined = im.objId !== undefined ? feitas.get(im.objId) : undefined;
      if (idImagem === undefined) {
        idImagem = await this.imagemDaPagina(page, im, indice, ctx, docs);
        if (im.objId !== undefined) feitas.set(im.objId, idImagem);
      }
      if (idImagem) imagens.push({ imagem: idImagem, x: caixa.x, y: caixa.y, largura: caixa.largura, altura: caixa.altura });
    }

    const links: LinkPosto[] = [];
    try {
      for (const a of await page.getAnnotations()) {
        if (a.subtype !== 'Link') continue;
        const url = linkSeguro(a.url);
        const caixa = caixaDoRetangulo(a.rect ?? [], V);
        if (url && caixa) links.push({ ...caixa, url });
      }
    } catch { /* sem links nesta página */ }

    let etiquetas: Etiqueta[] | undefined;
    try {
      const raiz = await page.getStructTree();
      if (raiz) etiquetas = sanearEtiquetas(raiz);
    } catch { /* PDF sem etiquetas */ }

    const crua: PaginaCrua = {
      indice, largura, altura, itens, tracos, imagens,
      ...(fundo !== undefined ? { fundo } : {}),
      links,
      ...(etiquetas !== undefined ? { etiquetas } : {}),
    };
    return { crua, imagens: docs };
  }

  /** Decodifica, reduz se preciso, codifica em PNG e guarda no conjunto da página. Devolve o id ou null. */
  private async imagemDaPagina(page: PaginaPdfJs, im: ImagemNaPagina, indice: number, ctx: CtxJanela, docs: ImagemDoc[]): Promise<string | null> {
    let obj: ObjetoImagemPdfJs | null = im.obj ?? null;
    if (!obj && im.objId !== undefined) obj = await objetoDaPagina(page, im.objId, TEMPO_IMAGEM_MS);
    if (!obj) { ctx.aviso('CONTEUDO_NAO_SUPORTADO', indice); return null; }
    let px = pixelsDoObjeto(obj);
    if (!px && obj.bitmap && typeof ImageBitmap !== 'undefined' && obj.bitmap instanceof ImageBitmap) px = pixelsDeBitmap(obj.bitmap);
    if (!px) { ctx.aviso('CONTEUDO_NAO_SUPORTADO', indice); return null; }
    const dec = decisaoImagem(px.largura, px.altura);
    if (dec === 'recusar') { ctx.aviso('CONTEUDO_NAO_SUPORTADO', indice); return null; }
    if (dec === 'reduzir') { px = reduzirPixels(px, LIMITES.imagem.megapixels); ctx.aviso('IMAGEM_REDUZIDA', indice); }
    const png = codificarPng(px.largura, px.altura, px.canais, px.dados);
    if (png.length > LIMITES.imagem.bytes) { ctx.aviso('IMAGEM_REDUZIDA', indice); return null; }
    const id = await idDe(png);
    this.contar(id, png.length, im.objId !== undefined);
    if (!docs.some(d => d.id === id)) docs.push({ id, mime: 'image/png', bytes: png, largura: px.largura, altura: px.altura });
    return id;
  }

  async fechar(): Promise<void> {
    if (this.fechado) return;
    this.fechado = true;
    try { this.rast?.liberar(); } catch { /* já liberado */ }
    this.rast = null;
    try { await this.doc.destroy(); } catch { /* já destruído */ }
  }
}

/* ───────────────────────── a fonte ───────────────────────── */

async function abrirPdf(o: OpcoesFontePdf, bytes: Uint8Array, opcoes: OpcoesEntrada, ctx: CtxJanela): Promise<PaginasAbertas> {
  conferirTamanho('pdf', bytes.byteLength);
  ctx.conferir();
  const temSenha = opcoes.senha !== undefined;
  // Bomba de descompressão (BOMB_LIMIT, 512 MB; estrutura, 64 MB) medida ANTES do pdf.js: um PDF que se expande além do
  // teto é recusado com a frase de bomba. Se o medidor falhar, quem decide é o pdf.js (que tem os próprios limites).
  // O módulo entra só ao abrir um PDF (import dinâmico): ele troca o parser do pdf-lib no realm inteiro, e o resto
  // (imagem → PDF, por exemplo) não deve carregar essa troca sem precisar.
  const { BOMB_LIMIT, bombReason, scanPdf } = await import('../../edit/handlers/bomb.ts');
  const medida = await scanPdf(bytes, BOMB_LIMIT, opcoes.senha).catch(() => null);
  ctx.conferir();
  if (medida?.over) throw new ConvertError('EXPANDE_DEMAIS', bombReason(medida));
  const parametros: Record<string, unknown> = {
    data: bytes,                       // transferido, sem cópia
    cMapPacked: true,
    enableXfa: false,
    isEvalSupported: false,
    maxImageSize: LIMITES.imagem.megapixelsRecusa * PIXELS_POR_MEGAPIXEL,
    verbosity: 0,
  };
  if (o.cMapUrl) parametros.cMapUrl = o.cMapUrl;
  if (o.standardFontDataUrl) parametros.standardFontDataUrl = o.standardFontDataUrl;
  if (temSenha) parametros.password = opcoes.senha;
  const tarefa = o.biblioteca.getDocument(parametros);
  const cancela = () => { void tarefa.destroy?.().catch(() => undefined); };
  ctx.sinal.addEventListener('abort', cancela, { once: true });
  let doc: DocumentoPdfJs;
  try {
    doc = await tarefa.promise;
  } catch (e) {
    throw erroDeAbertura(e, temSenha);
  } finally {
    ctx.sinal.removeEventListener('abort', cancela);
  }
  try {
    conferirPaginas(doc.numPages, 'texto');
  } catch (e) {
    await doc.destroy().catch(() => undefined);
    throw e;
  }
  return new PaginasPdf(doc, o);
}

/** Leitor de PDF da janela: entrega páginas cruas, uma por vez. Registrado em registro.ts pelo coordenador. */
export function criarFontePdf(o: OpcoesFontePdf): FonteDePaginas {
  const formato: FormatoEntrada = 'pdf';
  return { formato, abrir: (bytes, opcoes, ctx) => abrirPdf(o, bytes, opcoes, ctx) };
}

/**
 * Fase C (C10, Íris): decodificação de imagens (WEBP, GIF, BMP, HEIC via ponte, e reduções) com decodificador INJETÁVEL.
 *
 * - No app: `decodificarNoNavegador` (createImageBitmap + canvas; roda no worker e na janela).
 * - No node (testes): `definirDecodificador(falso)`. Sem decodificador definido, quem precisa dele diz NAO_SUPORTADO.
 *
 * Saída sempre JPEG (se a entrada era JPEG; qualidade 0,95) ou PNG (sem perda), já com a orientação EXIF aplicada
 * e reduzida se passou do teto de megapixels. Nenhum dado sai daqui: é tudo memória do próprio aparelho.
 */
import UTIF from 'utif2';
import type { IFD, TiffTag } from 'utif2';
import { ConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES, decisaoImagem } from '../limites.ts';
import { dimensoesDeImagem } from './cabecalho.ts';
import { codificarPng } from './png.ts';
import { reduzirRgb, rgbaParaRgb } from './pixels.ts';

export interface ImagemDecodificada { bytes: Uint8Array; mime: 'image/jpeg' | 'image/png'; largura: number; altura: number }
export interface OpcoesDecodificar {
  /** Orientação EXIF do JPEG (1 = nenhuma). Só informativo: o decodificador aplica a orientação. */
  orientacao?: number;
  /** Teto de megapixels da saída. Acima disto, reduz. */
  tetoMegapixels?: number;
}
export type DecodificarImagem = (bytes: Uint8Array, mime: string, opcoes: OpcoesDecodificar) => Promise<ImagemDecodificada>;

let atual: DecodificarImagem | null = null;

/** Troca o decodificador (testes, ou a ponte nativa). `null` remove. */
export function definirDecodificador(d: DecodificarImagem | null): void { atual = d; }

/** O injetado, ou o do navegador (padrão no app). No node, sem canvas, o do navegador diz NAO_SUPORTADO. */
export function decodificador(): DecodificarImagem {
  return atual ?? decodificarNoNavegador;
}

type Tela = { width: number; height: number; getContext(t: '2d'): unknown; convertToBlob?(o: { type: string; quality?: number }): Promise<Blob> };
type G = {
  createImageBitmap?: (b: Blob, o?: Record<string, unknown>) => Promise<{ width: number; height: number; close(): void }>;
  OffscreenCanvas?: new (w: number, h: number) => Tela;
  document?: { createElement(t: 'canvas'): Tela & { toBlob(cb: (b: Blob | null) => void, t: string, q?: number): void } };
};

/** Implementação do navegador/WebView. Não testada no node (depende de createImageBitmap e canvas): prova no PC. */
export async function decodificarNoNavegador(bytes: Uint8Array, mime: string, opcoes: OpcoesDecodificar = {}): Promise<ImagemDecodificada> {
  const g = globalThis as G;
  if (!g.createImageBitmap) throw new ConvertError('NAO_SUPORTADO', 'Este tipo de imagem ainda não pode ser convertido neste PC.');
  const ehJpeg = mime === 'image/jpeg';
  const bmp = await g.createImageBitmap(new Blob([bytes as BlobPart], { type: mime }), { imageOrientation: 'from-image' });
  const teto = (opcoes.tetoMegapixels ?? 40) * 1_000_000;
  let w = bmp.width, h = bmp.height;
  const reduzir = w * h > teto;
  if (reduzir) { const s = Math.sqrt(teto / (w * h)); w = Math.max(1, Math.floor(w * s)); h = Math.max(1, Math.floor(h * s)); }
  const tela: Tela = g.OffscreenCanvas ? new g.OffscreenCanvas(w, h) : (g.document!.createElement('canvas') as Tela);
  tela.width = w; tela.height = h;
  const ctx = tela.getContext('2d') as { drawImage(i: unknown, x: number, y: number, w: number, h: number): void };
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const tipo = ehJpeg ? 'image/jpeg' : 'image/png';
  const blob = tela.convertToBlob
    ? await tela.convertToBlob({ type: tipo, quality: 0.95 })
    : await new Promise<Blob>((ok, falha) => (/* Tela não declara toBlob (só o canvas do document tem): o cast é necessário */ tela as unknown as { toBlob(cb: (b: Blob | null) => void, t: string, q?: number): void }).toBlob(b => (b ? ok(b) : falha(new Error('toBlob'))), tipo, 0.95));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: tipo, largura: w, altura: h };
}

/* ───────── decodificador do CONTEXTO (imagens embutidas em DOCX, ODT, RTF, EPUB...) ───────── */

type Formato = 'webp' | 'gif' | 'bmp' | 'tiff' | 'heic';
const MIME_DE: Record<'webp' | 'gif' | 'bmp', string> = { webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' };

/** Identifica pelos bytes (a extensão não é confiável). `null` se não for um dos formatos que tratamos aqui. */
export function tipoPelosBytes(b: Uint8Array): Formato | null {
  const t = (i: number, j: number) => String.fromCharCode(...b.subarray(i, Math.min(j, b.length)));
  if (t(0, 4) === 'RIFF' && t(8, 12) === 'WEBP') return 'webp';
  if (t(0, 4) === 'GIF8') return 'gif';
  if (t(0, 2) === 'BM') return 'bmp';
  if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a)) return 'tiff';
  if (t(4, 8) === 'ftyp') return 'heic';
  return null;
}

/**
 * Primeiro valor de uma tag do IFD (o utif2 guarda cada tag como vetor). Valor solto (número) não tem o primeiro item: undefined.
 * Mesma regra de primeiroValorDaTag em leitores/tiff.ts.
 */
function primeiroValorDaTag(v: TiffTag | number | Uint8Array | undefined): number | undefined {
  if (typeof v !== 'object') return undefined;
  const x = v[0];
  return typeof x === 'number' ? x : undefined;
}

/** TIFF embutido: a primeira página, decodificada pelo utif2 (só leitura) e convertida em PNG sem perda. */
function decodificarTiffPrimeira(bytes: Uint8Array): ImagemDecodificada {
  const buf = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : (bytes.slice().buffer as ArrayBuffer);
  let ifd: IFD | undefined;
  try { ifd = UTIF.decode(buf).find(f => f.t256 !== undefined); } catch { throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura); }
  if (!ifd) throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura);
  const w = primeiroValorDaTag(ifd.t256) ?? 0, h = primeiroValorDaTag(ifd.t257) ?? 0;
  if (!(w > 0 && h > 0) || decisaoImagem(w, h) === 'recusar') throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.imagemGrande);
  UTIF.decodeImage(buf, ifd);
  let rgb = rgbaParaRgb(UTIF.toRGBA8(ifd), w, h);
  let lw = w, lh = h;
  if (decisaoImagem(w, h) === 'reduzir') ({ rgb, largura: lw, altura: lh } = reduzirRgb(rgb, w, h, LIMITES.imagem.megapixels));
  return { bytes: codificarPng(lw, lh, 3, rgb), mime: 'image/png', largura: lw, altura: lh };
}

/**
 * Adaptador para `Ctx.imagem` (o `DECODIFICADOR` do registro): recebe bytes de imagem que não são JPEG nem PNG e devolve
 * JPEG ou PNG. Confere o cabeçalho ANTES de decodificar (acima de 100 MP recusa; acima de 40 MP o decodificador reduz).
 * HEIC não passa daqui: a ponte nativa é da janela (leitores/heic.ts).
 */
export async function decodificarParaCtx(bytes: Uint8Array): Promise<ImagemDecodificada> {
  const tipo = tipoPelosBytes(bytes);
  if (tipo === null) throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura);
  if (tipo === 'heic') throw new ConvertError('NAO_SUPORTADO', 'Fotos HEIC dentro de um documento ainda não podem ser convertidas neste PC.');
  if (tipo === 'tiff') return decodificarTiffPrimeira(bytes);
  const dim = dimensoesDeImagem(bytes, tipo);
  if (!dim) throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura);
  if (decisaoImagem(dim.largura, dim.altura) === 'recusar') throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.imagemGrande);
  return decodificador()(bytes, MIME_DE[tipo], { tetoMegapixels: LIMITES.imagem.megapixels });
}

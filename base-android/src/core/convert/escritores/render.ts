/**
 * Fase C (C10, Íris): desenho de uma página FIXA em pixels, para os escritores de imagem e de TIFF.
 *
 * `RasterizarPagina` é INJETÁVEL: no app, `rasterizarNoNavegador` (OffscreenCanvas: fundo, imagens e caixas de texto);
 * nos testes do node, um rasterizador falso. A página sai como `Tela`: RGB para o TIFF e `codificar` para JPG/PNG/WEBP.
 * O texto das caixas usa a fonte de sistema (Carlito só entra quando o canvas recebe a fonte; ver a Luna/Ritmo).
 */
import type { IdImagem, ImagemDoc, PaginaFixa } from '../modelo.ts';
import { ConvertError } from '../erros.ts';
import { dpiQueCabe } from '../limites.ts';
import { codificarPng } from '../imagem/png.ts';
import { rgbaParaRgb } from '../imagem/pixels.ts';

export type MimeImagemSaida = 'image/jpeg' | 'image/png' | 'image/webp';
export interface Tela {
  readonly largura: number;
  readonly altura: number;
  /** RGB, 3 bytes por pixel, linhas de cima para baixo. */
  rgb(): Promise<Uint8Array>;
  codificar(mime: MimeImagemSaida, qualidade: number): Promise<Uint8Array>;
}
/** Função que desenha uma página fixa no dpi pedido e devolve a tela (injetável: navegador no app, falso no node). */
export type RasterizarPagina = (p: PaginaFixa, imagens: ReadonlyMap<IdImagem, ImagemDoc>, dpi: number) => Promise<Tela>;

/** Pontos PDF por polegada (1 pol = 72 pt): converte o dpi em escala. */
const PONTOS_POR_POLEGADA = 72;
/** Tamanho mínimo da fonte (px) do texto desenhado: caixa muito baixa não gera fonte de tamanho zero ou negativo. */
const FONTE_MINIMA_PX = 4;
/** Altura da fonte como fração da altura da linha (80%, deixa espaço entre linhas). */
const FATOR_FONTE = 0.8;
/** Posição da linha de base dentro da altura da linha (80%, aproximação de texto comum). */
const BASE_DA_LINHA = 0.8;
/** Piso da qualidade pedida ao codificador do navegador (0 a 1): valor menor vira este piso. */
const QUALIDADE_MINIMA = 0.1;

/** Tela a partir de RGB puro (qualquer ambiente). PNG sai pelo codificador próprio; JPG/WEBP precisam do navegador. */
export function telaDeRgb(largura: number, altura: number, rgb: Uint8Array): Tela {
  return {
    largura, altura,
    async rgb() { return rgb; },
    async codificar(mime: MimeImagemSaida) {
      if (mime !== 'image/png') throw new ConvertError('NAO_SUPORTADO', 'Este formato de imagem ainda não pode ser gravado neste PC.');
      return codificarPng(largura, altura, 3, rgb);
    },
  };
}

/** Pixels da página no dpi pedido, reduzidos se a página passar de 16 MP (dpiQueCabe). */
export function tamanhoDaPagina(p: PaginaFixa, dpi: number): { largura: number; altura: number; dpi: number; reduzido: boolean } {
  const { dpi: d, reduzido } = dpiQueCabe(p.pagina.largura, p.pagina.altura, dpi);
  const esc = d / PONTOS_POR_POLEGADA;
  return { largura: Math.max(1, Math.round(p.pagina.largura * esc)), altura: Math.max(1, Math.round(p.pagina.altura * esc)), dpi: d, reduzido };
}

/** Forma mínima do OffscreenCanvas que este arquivo usa (contexto 2D e conversão para Blob). */
type CanvasLike = { width: number; height: number; getContext(t: '2d'): unknown; convertToBlob(o: { type: string; quality?: number }): Promise<Blob> };
/** Forma mínima do contexto 2D usado para desenhar fundo, imagens e texto. */
type Ctx2D = {
  fillStyle: string; font: string; textBaseline: string;
  fillRect(x: number, y: number, w: number, h: number): void;
  drawImage(i: unknown, x: number, y: number, w: number, h: number): void;
  fillText(t: string, x: number, y: number): void;
  getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray };
};

/** Implementação do navegador/WebView (OffscreenCanvas). Não testada no node: prova no PC. */
export const rasterizarNoNavegador: RasterizarPagina = async (p, imagens, dpi) => {
  const g = globalThis as { OffscreenCanvas?: new (w: number, h: number) => CanvasLike; createImageBitmap?: (b: Blob) => Promise<{ width: number; height: number; close(): void }> };
  if (!g.OffscreenCanvas || !g.createImageBitmap) throw new ConvertError('NAO_SUPORTADO', 'Este formato de imagem ainda não pode ser gravado neste PC.');
  const t = tamanhoDaPagina(p, dpi);
  const c = new g.OffscreenCanvas(t.largura, t.altura);
  const ctx = c.getContext('2d') as Ctx2D;
  const esc = t.largura / p.pagina.largura;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, t.largura, t.altura);
  const desenhar = async (id: IdImagem, x: number, y: number, w: number, h: number) => {
    const im = imagens.get(id);
    if (!im) return;
    const bmp = await g.createImageBitmap!(new Blob([im.bytes as BlobPart], { type: im.mime }));
    ctx.drawImage(bmp, x * esc, y * esc, w * esc, h * esc);
    bmp.close();
  };
  if (p.fundo) await desenhar(p.fundo, 0, 0, p.pagina.largura, p.pagina.altura);
  for (const im of p.imagens) await desenhar(im.imagem, im.x, im.y, im.largura, im.altura);
  ctx.fillStyle = '#000000';
  for (const cx of p.caixas) {
    const corpo = cx.linhas.map(l => l.map(tr => tr.texto).join(''));
    const alt = Math.max(FONTE_MINIMA_PX, cx.altura / Math.max(1, corpo.length));
    ctx.font = `${Math.max(FONTE_MINIMA_PX, alt * FATOR_FONTE) * esc}px sans-serif`;
    ctx.textBaseline = 'alphabetic';
    corpo.forEach((linha, i) => ctx.fillText(linha, cx.x * esc, (cx.y + alt * (i + BASE_DA_LINHA)) * esc));
  }
  const dados = (): Uint8Array => {
    const px = ctx.getImageData(0, 0, t.largura, t.altura).data;
    return rgbaParaRgb(new Uint8Array(px.buffer, px.byteOffset, px.byteLength), t.largura, t.altura);
  };
  return {
    largura: t.largura, altura: t.altura,
    async rgb() { return dados(); },
    async codificar(mime, qualidade) {
      const blob = await c.convertToBlob({ type: mime, quality: Math.min(1, Math.max(QUALIDADE_MINIMA, qualidade)) });
      return new Uint8Array(await blob.arrayBuffer());
    },
  };
};

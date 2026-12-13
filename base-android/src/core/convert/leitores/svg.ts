/**
 * Fase C (C10, Íris): SVG na JANELA. Vira IMAGEM (não vetor): o navegador desenha o SVG num <img> e o canvas o
 * transforma em PNG. Regras: recusa <!DOCTYPE> e <!ENTITY> (ataque por entidade), limite de 5 MB, lado máximo 4 096 px
 * (o desenho é reduzido, nunca ampliado acima de 4 096). Um <img> de SVG não roda script nem busca recurso externo.
 */
import type { FonteDePaginas } from '../contrato.ts';
import { ConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES } from '../limites.ts';
import { criarFonteDeImagemUnica, type ImagemConvertida } from '../imagem/unica.ts';

/** Pixels a 96 dpi, a referência do SVG (CSS). */
const PX_POR_POLEGADA = 96;
/** Fator de cada unidade de medida do SVG para pixels (CSS: 1 pt = 4/3 px, 1 pc = 16 px, 1 em = 16 px por padrão). */
const PX_POR_UNIDADE: Record<string, number> = { '': 1, px: 1, pt: 4 / 3, pc: 16, in: PX_POR_POLEGADA, cm: PX_POR_POLEGADA / 2.54, mm: PX_POR_POLEGADA / 25.4, em: 16 };
/** Limites do lado maior do desenho (px): nunca menos que o mínimo nem mais que o máximo, para a imagem caber no canvas. */
const LADO_MINIMO_PX = 1024;
const LADO_MAXIMO_PX = 4096;
/** Tamanho assumido quando o SVG não informa largura, altura nem viewBox válidos. */
const TAMANHO_SEM_DIMENSAO_PX = 1024;

/** Lê o texto e confere: tamanho, declarações proibidas e raiz <svg>. Lança INVALIDO / GRANDE_DEMAIS. */
export function conferirTextoSvg(bytes: Uint8Array): string {
  if (bytes.length > LIMITES.svg.bytes) throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.imagemGrande);
  const texto = new TextDecoder('utf-8').decode(bytes);
  if (/<!DOCTYPE/i.test(texto) || /<!ENTITY/i.test(texto)) throw new ConvertError('INVALIDO', 'Este SVG tem declarações que não são permitidas por segurança.');
  if (!/<svg[\s>]/i.test(texto)) throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura);
  return texto;
}

/** Converte um atributo de tamanho (ex.: "10mm") em pixels. Porcentagem e unidade desconhecida viram null, para o tamanho cair no viewBox. */
function comprimento(valor: string | undefined): number | null {
  if (!valor) return null;
  const m = /^\s*([0-9]*\.?[0-9]+)\s*([a-z%]*)\s*$/i.exec(valor);
  if (!m) return null;
  const unidade = m[2].toLowerCase();
  if (unidade === '%' || !(unidade in PX_POR_UNIDADE)) return null;
  return parseFloat(m[1]) * PX_POR_UNIDADE[unidade];
}

/** Tamanho intrínseco em px: width/height do <svg>, ou a viewBox. `null` se nenhum servir. */
export function dimensoesSvg(texto: string): { largura: number; altura: number } | null {
  const raiz = /<svg\b[^>]*>/i.exec(texto)?.[0];
  if (!raiz) return null;
  const attr = (nome: string) => new RegExp(`\\s${nome}\\s*=\\s*["']([^"']*)["']`, 'i').exec(raiz)?.[1];
  const w = comprimento(attr('width')), h = comprimento(attr('height'));
  if (w && h && w > 0 && h > 0) return { largura: w, altura: h };
  const vb = attr('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if (vb && vb.length === 4 && vb[2] > 0 && vb[3] > 0) return { largura: vb[2], altura: vb[3] };
  return null;
}

/** Fator de desenho: o lado maior fica entre 1 024 e 4 096 px (nunca passa de 4 096). */
export function escalaSvg(largura: number, altura: number): number {
  const lado = Math.max(largura, altura);
  const alvo = Math.min(LADO_MAXIMO_PX, Math.max(LADO_MINIMO_PX, lado));
  return alvo / lado;
}

/** Desenha o SVG num canvas, com fundo branco, e devolve PNG. Como faz: o SVG vai como imagem (<img>), que não roda script nem busca recurso externo; a URL temporária é revogada no fim. */
async function converterSvg(bytes: Uint8Array): Promise<ImagemConvertida> {
  const texto = conferirTextoSvg(bytes);
  const dim = dimensoesSvg(texto) ?? { largura: TAMANHO_SEM_DIMENSAO_PX, altura: TAMANHO_SEM_DIMENSAO_PX };
  const s = escalaSvg(dim.largura, dim.altura);
  const w = Math.max(1, Math.round(dim.largura * s)), h = Math.max(1, Math.round(dim.altura * s));
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/svg+xml' }));
  try {
    const img = new Image(w, h);
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob>((ok, falha) => canvas.toBlob(b => (b ? ok(b) : falha(new Error('toBlob'))), 'image/png'));
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/png', largura: w, altura: h };
  } catch {
    throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Fonte de páginas para SVG, usada pelo roteador de formatos. Reaproveita a fonte de imagem única com o conversor acima. */
export function criarFonteSvg(): FonteDePaginas {
  return criarFonteDeImagemUnica({ formato: 'svg', converter: (bytes) => converterSvg(bytes) });
}

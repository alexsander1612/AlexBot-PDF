/**
 * Fase C (C10, Íris): dimensões e orientação EXIF de uma imagem, lidas pelos BYTES (sem decodificar). Puro: roda no node.
 * Usado para conferir os tetos ANTES de qualquer decodificação (uma imagem de 100 MP não chega a ser decodificada).
 */
import { cabecalhoImagem } from '../ctx.ts';

export interface Dimensoes { largura: number; altura: number }

const u16le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32le = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u32be = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const ascii = (b: Uint8Array, i: number, j: number) => String.fromCharCode(...b.subarray(i, Math.min(j, b.length)));

/**
 * Largura e altura pelo cabeçalho do formato (jpg, png, gif, bmp, webp). `null` se não der para ler.
 * TIFF não entra aqui: as páginas do TIFF são lidas pelo próprio leitor (várias IFDs).
 */
export function dimensoesDeImagem(b: Uint8Array, formato: string): Dimensoes | null {
  try {
    switch (formato) {
      case 'jpg': case 'png': {
        const c = cabecalhoImagem(b);
        return c && c.largura > 0 && c.altura > 0 ? { largura: c.largura, altura: c.altura } : null;
      }
      case 'gif': {
        if (b.length < 10 || !/^GIF8[79]a$/.test(ascii(b, 0, 6))) return null;
        return { largura: u16le(b, 6), altura: u16le(b, 8) };
      }
      case 'bmp': {
        if (b.length < 26 || ascii(b, 0, 2) !== 'BM') return null;
        const w = (b[18] | (b[19] << 8) | (b[20] << 16) | (b[21] << 24));
        const h = (b[22] | (b[23] << 8) | (b[24] << 16) | (b[25] << 24));
        return w > 0 && h !== 0 ? { largura: w, altura: Math.abs(h) } : null;
      }
      case 'webp': {
        if (b.length < 30 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 12) !== 'WEBP') return null;
        const tipo = ascii(b, 12, 16);
        if (tipo === 'VP8X') return { largura: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), altura: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
        if (tipo === 'VP8L') {
          if (b[20] !== 0x2f) return null;
          const v = u32le(b, 21);
          return { largura: (v & 0x3fff) + 1, altura: ((v >>> 14) & 0x3fff) + 1 };
        }
        if (tipo === 'VP8 ') {
          if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
          return { largura: u16le(b, 26) & 0x3fff, altura: u16le(b, 28) & 0x3fff };
        }
        return null;
      }
      default: return null;
    }
  } catch {
    return null;
  }
}

/**
 * Orientação EXIF de um JPEG (tag 0x0112, 1 a 8). Sem EXIF, ou se a estrutura estiver quebrada, devolve 1.
 * Nunca lança: uma orientação ilegível vira 1 (a foto sai como está, sem girar).
 */
export function orientacaoExif(b: Uint8Array): number {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return 1;
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return 1;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xda || m === 0xd9) return 1;
    const tam = (b[i + 2] << 8) | b[i + 3];
    if (m === 0xe1 && ascii(b, i + 4, i + 10) === 'Exif\0\0') return orientacaoDoTiffExif(b, i + 10, i + 2 + tam);
    if (tam < 2) return 1;
    i += 2 + tam;
  }
  return 1;
}

function orientacaoDoTiffExif(b: Uint8Array, t: number, fim: number): number {
  if (t + 8 > fim || t + 8 > b.length) return 1;
  const le = ascii(b, t, t + 2) === 'II';
  if (!le && ascii(b, t, t + 2) !== 'MM') return 1;
  const u16 = (o: number) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
  const u32 = (o: number) => (le ? u32le(b, o) : u32be(b, o));
  const ifd = t + u32(t + 4);
  if (ifd + 2 > fim || ifd + 2 > b.length) return 1;
  const n = u16(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > fim || e + 12 > b.length) return 1;
    if (u16(e) === 0x0112) {
      const v = u16(e + 8);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

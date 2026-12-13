/**
 * Conferência da imagem antes do OCR (C03, Íris). Puro: roda no node.
 * Regras do parecer do Elo: o `recognize` do tesseract NUNCA recebe texto (E-C6: ele faria uma busca de rede com o texto)
 * nem BMP (E-C5: cairia no bmp-js, decodificador antigo). Só PNG ou JPEG gerados por nós a partir da página.
 */
import { ErroOcr } from './erros.ts';
import { LIMITES_OCR } from './tempo.ts';

export type TipoImagemOcr = 'png' | 'jpeg';
export interface CabecalhoImagem { tipo: TipoImagemOcr; largura: number; altura: number }

const u16 = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

/** Lê tipo e dimensões pelos bytes (não confia no `type` do Blob). Lança ErroOcr('INVALIDO') para qualquer outra coisa. */
export function lerCabecalho(bytes: Uint8Array): CabecalhoImagem {
  const invalido = (d: string): never => { throw new ErroOcr('INVALIDO', undefined, d); };
  if (!(bytes instanceof Uint8Array) || bytes.length < 26) return invalido('imagem curta demais');
  let cab: CabecalhoImagem | null = null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    if (!(bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52)) return invalido('PNG sem IHDR');
    cab = { tipo: 'png', largura: u32(bytes, 16), altura: u32(bytes, 20) };
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    // JPEG: procura o primeiro SOF (C0..CF, menos C4, C8 e CC)
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const m = bytes[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { cab = { tipo: 'jpeg', altura: u16(bytes, i + 5), largura: u16(bytes, i + 7) }; break; }
      const tam = u16(bytes, i + 2);
      if (tam < 2) break;
      i += 2 + tam;
    }
    if (!cab) return invalido('JPEG sem dimensões');
  } else {
    return invalido('formato não aceito pelo OCR (só PNG ou JPEG)');
  }
  conferirDimensoes(cab.largura, cab.altura);
  return cab;
}

/** Dimensões inteiras, positivas e dentro do teto de pixels. */
export function conferirDimensoes(largura: number, altura: number): void {
  if (!Number.isInteger(largura) || !Number.isInteger(altura) || largura < 8 || altura < 8) throw new ErroOcr('INVALIDO', undefined, `dimensões inválidas: ${largura}x${altura}`);
  if (largura * altura > LIMITES_OCR.maxPixels) throw new ErroOcr('SEM_MEMORIA', undefined, `página grande demais para o OCR: ${largura}x${altura}`);
}

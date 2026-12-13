/**
 * Imagens para PDF. Dono: WP4.
 * JPEG entra como está (sem recodificar) e a orientação EXIF é aplicada pela matriz de desenho;
 * PNG entra pelo pdf-lib (com transparência). Outros formatos (WebP, HEIC…) são convertidos para JPEG
 * no worker quando o navegador sabe decodificá-los; no node, dão erro claro.
 */
import { PDFDocument, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState } from '@cantoo/pdf-lib';
import type { PDFImage } from '@cantoo/pdf-lib';

export interface ImagesOpts {
  pageSize: 'a4' | 'letter' | 'fit';
  /** Margem em pontos (1 cm ≈ 28 pt). Padrão: 0. */
  margin?: number;
}

const SIZES = { a4: [595.28, 841.89], letter: [612, 792] } as const;
const MAX_SIDE = 14400;
const PX_TO_PT = 0.75; // "ajustar à imagem": 96 px por polegada

/** Orientação EXIF (1–8) de um JPEG; 1 se não houver ou se o EXIF estiver malformado. */
export function jpegOrientation(b: Uint8Array): number {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 1;
  let p = 2;
  while (p + 4 <= b.length && b[p] === 0xff) {
    const m = b[p + 1];
    const len = (b[p + 2] << 8) | b[p + 3];
    if (m === 0xda || len < 2) break;
    if (m === 0xe1 && len >= 16 && b[p + 4] === 0x45 && b[p + 5] === 0x78 && b[p + 6] === 0x69 && b[p + 7] === 0x66 && b[p + 8] === 0 && b[p + 9] === 0) {
      const t = p + 10; // início do TIFF
      const end = Math.min(b.length, p + 2 + len);
      const le = b[t] === 0x49 && b[t + 1] === 0x49;
      if (!le && !(b[t] === 0x4d && b[t + 1] === 0x4d)) return 1;
      const u16 = (o: number) => (o + 2 > end ? -1 : le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
      const u32 = (o: number) => (o + 4 > end ? -1 : le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0 : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0);
      const ifd = u32(t + 4);
      if (ifd < 0) return 1;
      const count = u16(t + ifd);
      for (let i = 0; i >= 0 && i < count; i++) {
        const e = t + ifd + 2 + i * 12;
        if (u16(e) === 0x0112) { const v = u16(e + 8); return v >= 1 && v <= 8 ? v : 1; }
      }
      return 1;
    }
    p += 2 + len;
  }
  return 1;
}

/** Matriz que leva o quadrado unitário da imagem gravada para o quadrado unitário da imagem como deve ser vista. */
export function exifMatrix(o: number): [number, number, number, number, number, number] {
  switch (o) {
    case 2: return [-1, 0, 0, 1, 1, 0];
    case 3: return [-1, 0, 0, -1, 1, 1];
    case 4: return [1, 0, 0, -1, 0, 1];
    case 5: return [0, -1, -1, 0, 1, 1];
    case 6: return [0, -1, 1, 0, 0, 1];
    case 7: return [0, 1, 1, 0, 0, 0];
    case 8: return [0, 1, -1, 0, 1, 0];
    default: return [1, 0, 0, 1, 0, 0];
  }
}

const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let o = 0; for (const x of parts) { out.set(x, o); o += x.length; }
  return out;
};
const ascii = (b: Uint8Array, at: number, s: string) => { for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false; return true; };
const BAD_IMAGE = 'Imagem inválida.';

/**
 * G06/T8 + A-02 (privacidade): devolve só a imagem PRINCIPAL do JPEG, sem metadados.
 * - Segmentos: tira APP1 (EXIF/XMP), APP3–APP13 (IPTC/Photoshop…), APP15 e COM; do APP0 só fica o JFIF, do APP2
 *   só o perfil ICC (o MPF, que aponta para a 2ª imagem, sai) e o APP14 (Adobe) fica: sem ele, JPEG CMYK sai com as
 *   cores invertidas. Vale também para segmentos entre as varreduras de um JPEG progressivo.
 * - Fim: corta tudo depois do PRIMEIRO EOI (FFD9) do fluxo principal: a 2ª imagem MPF (com o EXIF dela), o vídeo
 *   das fotos com movimento e o trailer da Samsung. O EOI só é reconhecido FORA de segmento: depois de cada SOS os
 *   dados codificados são percorridos respeitando FF00 (byte escapado), RST0–7 e bytes de preenchimento FF, e o
 *   próximo marcador (DHT/SOS/DQT do progressivo, ou o EOI) volta para a leitura de segmentos.
 * - Malformado: antes do 1º SOS, erro (a imagem é recusada); depois dele, corta no ponto do defeito e fecha com
 *   EOI (nada do que vem depois do defeito entra no PDF). A orientação EXIF deve ser lida ANTES.
 */
export function stripJpegMeta(jpeg: Uint8Array): Uint8Array {
  const n = jpeg.length;
  if (n < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error(BAD_IMAGE);
  const keep = (m: number, body: number) => {
    if (m === 0xe0) return ascii(jpeg, body, 'JFIF\0');
    if (m === 0xe2) return ascii(jpeg, body, 'ICC_PROFILE\0');
    return !(m === 0xfe || m === 0xe1 || (m >= 0xe3 && m <= 0xed) || m === 0xef);
  };
  const parts: Uint8Array[] = [jpeg.subarray(0, 2)];
  let p = 2, sawScan = false;
  for (;;) {
    if (p + 1 >= n || jpeg[p] !== 0xff) break;          // fim inesperado ou lixo onde devia haver marcador
    while (p + 1 < n && jpeg[p + 1] === 0xff) p++;      // preenchimento antes do marcador
    if (p + 1 >= n) break;
    const m = jpeg[p + 1];
    if (m === 0xd9) { parts.push(jpeg.subarray(p, p + 2)); return concat(parts); } // EOI: o resto é descartado
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) { parts.push(jpeg.subarray(p, p + 2)); p += 2; continue; } // sem tamanho
    if (m === 0xd8 || m === 0x00) break;                // SOI repetido ou byte escapado fora da varredura: defeito
    if (p + 4 > n) break;
    const len = (jpeg[p + 2] << 8) | jpeg[p + 3];
    if (len < 2 || p + 2 + len > n) break;
    if (keep(m, p + 4)) parts.push(jpeg.subarray(p, p + 2 + len));
    p += 2 + len;
    if (m === 0xda) {
      // dados codificados da varredura: vão até o próximo marcador de verdade
      sawScan = true;
      let i = p;
      for (;;) {
        i = jpeg.indexOf(0xff, i);
        if (i < 0 || i + 1 >= n) { i = n; break; }
        const x = jpeg[i + 1];
        if (x === 0x00 || (x >= 0xd0 && x <= 0xd7)) { i += 2; continue; }
        if (x === 0xff) { i++; continue; }
        break;
      }
      parts.push(jpeg.subarray(p, i));
      p = i;
    }
  }
  if (!sawScan) throw new Error(BAD_IMAGE);
  parts.push(new Uint8Array([0xff, 0xd9]));
  return concat(parts);
}

/** Chunks de PNG que ficam: os críticos, a transparência e os de cor/densidade. Todo o resto (eXIf, tEXt, iTXt, zTXt, tIME…) sai. */
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'iCCP', 'sRGB', 'gAMA', 'cHRM', 'pHYs', 'sBIT']);

/**
 * A-02 (privacidade): PNG só com os chunks de PNG_KEEP e nada depois do IEND. O pdf-lib hoje decodifica o PNG e
 * grava só os pixels, mas a limpeza aqui não depende disso. Chunk malformado ou sem IEND = imagem recusada.
 * Os chunks são copiados inteiros (com o CRC original).
 */
export function stripPngMeta(png: Uint8Array): Uint8Array {
  const n = png.length;
  if (n < 8 || !ascii(png, 1, 'PNG')) throw new Error(BAD_IMAGE);
  const parts: Uint8Array[] = [png.subarray(0, 8)];
  let p = 8;
  while (p + 12 <= n) {
    const len = ((png[p] << 24) | (png[p + 1] << 16) | (png[p + 2] << 8) | png[p + 3]) >>> 0;
    if (len > n - p - 12) break;
    const type = String.fromCharCode(png[p + 4], png[p + 5], png[p + 6], png[p + 7]);
    if (!/^[A-Za-z]{4}$/.test(type)) break;
    if (PNG_KEEP.has(type)) parts.push(png.subarray(p, p + 12 + len));
    p += 12 + len;
    if (type === 'IEND') return concat(parts);
  }
  throw new Error(BAD_IMAGE);
}

const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const isPng = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;

/** Converte outro formato para JPEG no navegador (aplica a orientação na decodificação). */
async function toJpeg(blob: Blob): Promise<Uint8Array | null> {
  const g = globalThis as unknown as { OffscreenCanvas?: typeof OffscreenCanvas; createImageBitmap?: typeof createImageBitmap };
  if (typeof g.OffscreenCanvas !== 'function' || typeof g.createImageBitmap !== 'function') return null;
  let bmp: ImageBitmap | undefined;
  try {
    bmp = await g.createImageBitmap!(blob);
    const c = new g.OffscreenCanvas!(bmp.width, bmp.height);
    const x = c.getContext('2d'); if (!x) return null;
    x.fillStyle = '#fff'; x.fillRect(0, 0, bmp.width, bmp.height);
    x.drawImage(bmp, 0, 0);
    return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer());
  } catch { return null; } finally { bmp?.close(); }
}

export async function imagesToPdfImpl(images: Blob[], o: ImagesOpts): Promise<Uint8Array> {
  if (!Array.isArray(images) || images.length === 0) throw new Error('Escolha pelo menos uma imagem.');
  const size = o?.pageSize ?? 'a4';
  if (size !== 'fit' && !(size in SIZES)) throw new Error('Tamanho de página inválido.');
  const margin = Math.max(0, Math.min(144, Number(o?.margin) || 0));
  // G53: sem 'pdf-lib (URL)' como produtor nem datas (updateMetadata: false); nada que identifique o aparelho
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setProducer('leitorpdf'); doc.setCreator('leitorpdf');

  for (let i = 0; i < images.length; i++) {
    const blob = images[i];
    let bytes = new Uint8Array(await blob.arrayBuffer());
    let img: PDFImage; let orient = 1;
    try {
      if (isJpeg(bytes)) { orient = jpegOrientation(bytes); bytes = stripJpegMeta(bytes); img = await doc.embedJpg(bytes); }
      else if (isPng(bytes)) img = await doc.embedPng(stripPngMeta(bytes));
      else {
        const jpg = await toJpeg(blob);
        if (!jpg) throw new Error('formato');
        bytes = stripJpegMeta(jpg); img = await doc.embedJpg(bytes);
      }
    } catch {
      throw new Error(`A imagem ${i + 1} não pôde ser lida. Use fotos JPEG ou PNG.`);
    }
    const swap = orient >= 5;
    const dw = swap ? img.height : img.width; // tamanho como a foto deve ser vista
    const dh = swap ? img.width : img.height;

    let pw: number, ph: number;
    if (size === 'fit') {
      // mantém a proporção: lado maior entre 1 polegada e o limite do PDF
      const big = Math.max(dw, dh) * PX_TO_PT;
      const k = Math.min(Math.max(1, 72 / big), (MAX_SIDE - 2 * margin) / big);
      pw = dw * PX_TO_PT * k + 2 * margin;
      ph = dh * PX_TO_PT * k + 2 * margin;
    } else {
      const [a, b] = SIZES[size];
      [pw, ph] = dw > dh ? [b, a] : [a, b]; // página deitada para foto deitada
    }
    const s = Math.min((pw - 2 * margin) / dw, (ph - 2 * margin) / dh);
    const w = dw * s, h = dh * s;
    const x = (pw - w) / 2, y = (ph - h) / 2;

    const page = doc.addPage([pw, ph]);
    const name = page.node.newXObject('Im', img.ref);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(w, 0, 0, h, x, y),
      concatTransformationMatrix(...exifMatrix(orient)),
      drawObject(name),
      popGraphicsState(),
    );
  }
  return doc.save({ useObjectStreams: true });
}

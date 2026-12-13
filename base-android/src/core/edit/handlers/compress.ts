/**
 * Comprimir PDF. Dono: WP4.
 * 1) Fotos JPEG grandes são reduzidas para ~resolução-alvo e recodificadas (só no worker: OffscreenCanvas +
 *    createImageBitmap; no node a etapa é pulada). A resolução efetiva é estimada pelo tamanho da página onde a
 *    imagem aparece (supondo que ocupe no máximo a página inteira: estimativa conservadora, nunca reduz demais).
 * 2) Objetos inalcançáveis saem e o arquivo é salvo com object streams.
 * A-17: devolve SEMPRE a saída regravada e saneada (pode ser maior que o original); a tela compara os tamanhos e só
 * oferece salvar se diminuiu (senão avisa e não salva).
 */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from '@cantoo/pdf-lib';
import type { PDFObject } from '@cantoo/pdf-lib';
import type { ApplyOpts } from '../ops.ts';
import { openSrc, pruneUnreachable } from './source.ts';
import { stripActive } from './sanitize.ts';
import { saveKeepingPassword } from './security.ts';

export type CompressLevel = 'low' | 'medium' | 'high';

/** Alvo por nível: dpi máximo, qualidade JPEG e bytes por pixel acima dos quais vale recodificar mesmo sem reduzir. */
export const LEVELS: Record<CompressLevel, { dpi: number; quality: number; maxBpp: number }> = {
  low: { dpi: 200, quality: 0.85, maxBpp: Infinity },
  medium: { dpi: 150, quality: 0.72, maxBpp: 0.3 },
  high: { dpi: 110, quality: 0.55, maxBpp: 0.18 },
};
const MIN_BYTES = 20_000; // imagens menores que isso não compensam
/**
 * G11 (Corvo C3): teto de pixels por imagem (D53: 40 MP, o mesmo do engine). O createImageBitmap decodifica a foto
 * INTEIRA antes de reduzir: uma imagem que declara 60000×60000 pediria um bitmap de gigabytes e derrubaria o WebView.
 * Acima do teto (pelo dicionário OU pelo cabeçalho SOF do JPEG, o que for maior) a imagem fica como está.
 */
export const MAX_IMAGE_PIXELS = 40_000_000;

/** Largura e altura gravadas no cabeçalho SOF do JPEG (null se não achar). Só lê os marcadores, não decodifica. */
export function jpegSize(jpeg: Uint8Array): { w: number; h: number } | null {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return null;
  let p = 2;
  while (p + 4 <= jpeg.length) {
    if (jpeg[p] !== 0xff) return null;
    const m = jpeg[p + 1];
    if (m === 0xff) { p++; continue; } // preenchimento
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { p += 2; continue; } // marcadores sem tamanho
    if (m === 0xd9 || m === 0xda) return null; // fim ou início dos dados sem SOF antes
    const len = (jpeg[p + 2] << 8) | jpeg[p + 3];
    if (len < 2) return null;
    // SOF0..SOF15, menos DHT (C4), JPG (C8) e DAC (CC)
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (p + 9 > jpeg.length) return null;
      return { h: (jpeg[p + 5] << 8) | jpeg[p + 6], w: (jpeg[p + 7] << 8) | jpeg[p + 8] };
    }
    p += 2 + len;
  }
  return null;
}

/** true se a imagem cabe no teto (dicionário e SOF). Sem SOF legível, vale só o dicionário. */
export function withinPixelCap(w: number, h: number, jpeg: Uint8Array): boolean {
  if (!(w * h <= MAX_IMAGE_PIXELS)) return false;
  const sof = jpegSize(jpeg);
  return !sof || sof.w * sof.h <= MAX_IMAGE_PIXELS;
}

/** Recodificador de JPEG: recebe o JPEG original e o tamanho final; devolve outro JPEG (ou null se não conseguir). */
export type JpegCodec = (jpeg: Uint8Array, width: number, height: number, quality: number) => Promise<Uint8Array | null>;

/** Remove os segmentos APP1 (EXIF/XMP): o PDF ignora a orientação EXIF, e o decodificador do navegador não pode aplicá-la. */
export function stripApp1(jpeg: Uint8Array): Uint8Array {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;
  const parts: Uint8Array[] = [jpeg.subarray(0, 2)];
  let p = 2;
  while (p + 4 <= jpeg.length && jpeg[p] === 0xff) {
    const m = jpeg[p + 1];
    if (m === 0xda || m === 0xd9) break; // início dos dados: copia o resto como está
    const len = (jpeg[p + 2] << 8) | jpeg[p + 3];
    if (len < 2 || p + 2 + len > jpeg.length) return jpeg;
    if (m !== 0xe1) parts.push(jpeg.subarray(p, p + 2 + len));
    p += 2 + len;
  }
  parts.push(jpeg.subarray(p));
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let o = 0; for (const x of parts) { out.set(x, o); o += x.length; }
  return out;
}

/** Codec do navegador (worker). Undefined fora do navegador (node). */
export function browserCodec(): JpegCodec | undefined {
  const g = globalThis as unknown as { OffscreenCanvas?: typeof OffscreenCanvas; createImageBitmap?: typeof createImageBitmap };
  if (typeof g.OffscreenCanvas !== 'function' || typeof g.createImageBitmap !== 'function') return undefined;
  return async (jpeg, width, height, quality) => {
    let bmp: ImageBitmap | undefined;
    try {
      const blob = new Blob([stripApp1(jpeg) as BlobPart], { type: 'image/jpeg' });
      bmp = await g.createImageBitmap!(blob, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
      const canvas = new g.OffscreenCanvas!(width, height);
      const c2d = canvas.getContext('2d');
      if (!c2d) return null;
      c2d.fillStyle = '#fff'; c2d.fillRect(0, 0, width, height);
      c2d.drawImage(bmp, 0, 0, width, height);
      const out = await canvas.convertToBlob({ type: 'image/jpeg', quality });
      return new Uint8Array(await out.arrayBuffer());
    } catch { return null; } finally { bmp?.close(); }
  };
}

const num = (o: PDFObject | undefined) => (o instanceof PDFNumber ? o.asNumber() : undefined);

/** Imagem JPEG que dá para recodificar sem mudar o aspecto: RGB/cinza 8 bits, sem máscara de cor nem /Decode. */
function recodable(s: PDFRawStream): boolean {
  const d = s.dict;
  if (d.get(PDFName.of('Subtype')) !== PDFName.of('Image')) return false;
  let f = d.lookup(PDFName.of('Filter'));
  if (f instanceof PDFArray) f = f.size() === 1 ? f.lookup(0) : undefined;
  if (f !== PDFName.of('DCTDecode')) return false;
  if (d.has(PDFName.of('Decode')) || d.has(PDFName.of('Mask')) || d.has(PDFName.of('SMaskInData')) || d.has(PDFName.of('DecodeParms'))) return false;
  if (d.lookup(PDFName.of('ImageMask'))?.toString() === 'true') return false;
  if (num(d.lookup(PDFName.of('BitsPerComponent'))) !== 8) return false;
  const cs = d.lookup(PDFName.of('ColorSpace'));
  if (cs === PDFName.of('DeviceRGB') || cs === PDFName.of('DeviceGray')) return true;
  if (cs instanceof PDFArray && cs.lookup(0) === PDFName.of('ICCBased')) {
    const icc = cs.lookup(1);
    const n = icc instanceof PDFRawStream ? num(icc.dict.lookup(PDFName.of('N'))) : undefined;
    return n === 1 || n === 3;
  }
  return false;
}

/** Para cada imagem, o maior tamanho de página (pt) em que ela é usada (direto ou dentro de Form XObjects). */
function imageUsage(doc: PDFDocument): Map<PDFRef, [number, number]> {
  const usage = new Map<PDFRef, [number, number]>();
  const ctx = doc.context;
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    const seen = new Set<PDFRef>();
    const walk = (res: PDFObject | undefined, depth: number) => {
      if (!(res instanceof PDFDict) || depth > 8) return;
      const xo = res.lookup(PDFName.of('XObject'));
      if (!(xo instanceof PDFDict)) return;
      for (const [, v] of xo.entries()) {
        if (!(v instanceof PDFRef) || seen.has(v)) continue;
        seen.add(v);
        const s = ctx.lookup(v);
        if (!(s instanceof PDFRawStream)) continue;
        const st = s.dict.get(PDFName.of('Subtype'));
        if (st === PDFName.of('Image')) {
          const old = usage.get(v);
          usage.set(v, old ? [Math.max(old[0], width), Math.max(old[1], height)] : [width, height]);
        } else if (st === PDFName.of('Form')) walk(s.dict.lookup(PDFName.of('Resources')), depth + 1);
      }
    };
    walk(page.node.Resources(), 0);
  }
  return usage;
}

async function recodeImages(doc: PDFDocument, level: CompressLevel, codec: JpegCodec): Promise<number> {
  const { dpi, quality, maxBpp } = LEVELS[level];
  const ctx = doc.context;
  const usage = imageUsage(doc);
  let maxPage: [number, number] = [612, 792];
  for (const p of doc.getPages()) { const s = p.getSize(); maxPage = [Math.max(maxPage[0], s.width), Math.max(maxPage[1], s.height)]; }
  let changed = 0;
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.contents.length < MIN_BYTES || !recodable(obj)) continue;
    const w = num(obj.dict.lookup(PDFName.of('Width'))), h = num(obj.dict.lookup(PDFName.of('Height')));
    if (!w || !h) continue;
    if (!withinPixelCap(w, h, obj.contents)) continue; // G11
    const [pw, ph] = usage.get(ref) ?? maxPage;
    const eff = Math.max((w * 72) / pw, (h * 72) / ph); // dpi efetivo mínimo
    const scale = Math.min(1, dpi / eff);
    const bpp = obj.contents.length / (w * h);
    if (scale > 0.9 && bpp <= maxBpp) continue;
    const nw = Math.max(1, Math.round(w * (scale > 0.9 ? 1 : scale)));
    const nh = Math.max(1, Math.round(h * (scale > 0.9 ? 1 : scale)));
    const jpeg = await codec(obj.contents, nw, nh, quality);
    if (!jpeg || jpeg.length >= obj.contents.length * 0.9) continue;
    const d = obj.dict.clone(ctx);
    d.set(PDFName.of('Width'), PDFNumber.of(nw));
    d.set(PDFName.of('Height'), PDFNumber.of(nh));
    d.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
    d.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
    d.delete(PDFName.of('Length'));
    // o canvas sempre gera JPEG colorido: mantém o perfil ICC só se for de 3 componentes
    const cs = d.lookup(PDFName.of('ColorSpace'));
    const keepIcc = cs instanceof PDFArray && (() => { const icc = cs.lookup(1); return icc instanceof PDFRawStream && num(icc.dict.lookup(PDFName.of('N'))) === 3; })();
    if (!keepIcc) d.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
    ctx.assign(ref, PDFRawStream.of(d, jpeg));
    changed++;
  }
  return changed;
}

/** Versão com codec injetável (testes). */
export async function compressWith(bytes: Uint8Array, level: CompressLevel, o: ApplyOpts = {}, codec?: JpegCodec): Promise<Uint8Array> {
  if (!(level in LEVELS)) throw new Error('Nível de compressão inválido.');
  const doc = await openSrc(bytes, o.password);
  if (codec) await recodeImages(doc, level, codec);
  // A-17 (Sentinela, D49): a saída é SEMPRE a regravada e saneada (stripActive + recifragem D14/D36), mesmo que fique
  // maior. Devolver o original quando "nada mudou" dependia de enxergar todo sinal ativo nos bytes crus, e uma
  // definição ativa escondida num ObjStm comprimido (CV7 em ObjStm) passava. Quem decide se vale salvar é a tela
  // (tools/compress/index.tsx: só oferece salvar se diminuiu).
  stripActive(doc); // antes do prune: o que o saneamento solta também sai do arquivo
  pruneUnreachable(doc);
  return saveKeepingPassword(doc, o.password, () => doc.save({ useObjectStreams: true })); // D14/D36; saneia (D29)
}

export async function compressImpl(bytes: Uint8Array, level: CompressLevel, o: ApplyOpts = {}): Promise<Uint8Array> {
  return compressWith(bytes, level, o, browserCodec());
}

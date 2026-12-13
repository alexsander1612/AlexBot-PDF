/**
 * Assinaturas e rubricas salvas (db.signatures, só no IndexedDB do PC). Nunca são exportadas soltas:
 * só saem do PC dentro do PDF que o usuário salva. Máximo de 3 de cada tipo.
 * Também: recorte automático do PNG (tira as bordas vazias) e remoção do fundo claro de imagens importadas.
 */
import { db, type SignatureRow } from '../../../core/db';

export type SigKind = SignatureRow['kind'];
export const MAX_SAVED = 3;
export const kindLabel = (k: SigKind) => (k === 'signature' ? 'assinatura' : 'rubrica');

/** Resultado de uma assinatura pronta para usar. */
export interface SigImage { png: Uint8Array; dataUrl: string; width: number; height: number; paths: number[][][] }

export async function listSignatures(kind: SigKind): Promise<SignatureRow[]> {
  return (await db.signatures.where('kind').equals(kind).toArray()).sort((a, b) => b.createdAt - a.createdAt);
}
export async function saveSignature(kind: SigKind, sig: SigImage): Promise<void> {
  await db.transaction('rw', db.signatures, async () => {
    const n = await db.signatures.where('kind').equals(kind).count();
    if (n >= MAX_SAVED) throw new Error(`Você já tem ${MAX_SAVED} ${kind === 'signature' ? 'assinaturas' : 'rubricas'} salvas. Apague uma para salvar outra.`);
    await db.signatures.add({ id: crypto.randomUUID(), kind, createdAt: Date.now(), paths: sig.paths, png: sig.dataUrl });
  });
}
export const deleteSignature = (id: string) => db.signatures.delete(id);

/**
 * Quantas assinaturas/rubricas estão guardadas no PC (sem `kind`: as duas somadas).
 * Para a seção "Assinaturas" de Configurações (G21, @luna).
 */
export async function countSignatures(kind?: SigKind): Promise<number> {
  return kind ? db.signatures.where('kind').equals(kind).count() : db.signatures.count();
}
/**
 * Apaga do PC as assinaturas/rubricas guardadas (sem `kind`: todas) e devolve quantas saíram.
 * Só mexe em db.signatures: PDFs já salvos com a assinatura dentro não mudam.
 */
export async function clearSignatures(kind?: SigKind): Promise<number> {
  return db.transaction('rw', db.signatures, async () => {
    const n = await countSignatures(kind);
    if (n) { if (kind) await db.signatures.where('kind').equals(kind).delete(); else await db.signatures.clear(); }
    return n;
  });
}

/* ---------- PNG ---------- */

export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Imagem inválida.')); i.src = src; });
}
/** Linha salva → imagem pronta para colocar. */
export async function rowToImage(row: SignatureRow): Promise<SigImage> {
  const img = await loadImage(row.png);
  return { png: dataUrlToBytes(row.png), dataUrl: row.png, width: img.naturalWidth, height: img.naturalHeight, paths: row.paths };
}

/**
 * Recorta o canvas na caixa dos pixels com tinta (alfa > 8), com uma margem pequena, e devolve o PNG.
 * Sem tinta nenhuma: null.
 */
export function cropToPng(src: HTMLCanvasElement, paths: number[][][] = [], pad = 6): SigImage | null {
  const ctx = src.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const { width: W, height: H } = src;
  const data = ctx.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (data[(y * W + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W - 1, x1 + pad); y1 = Math.min(H - 1, y1 + pad);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d')!.drawImage(src, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  const dataUrl = out.toDataURL('image/png');
  return { png: dataUrlToBytes(dataUrl), dataUrl, width: out.width, height: out.height, paths };
}

/**
 * Imagem importada (foto de uma assinatura no papel): reduz para no máximo 1200 px, torna transparente o fundo claro
 * (com borda suave) e recorta. A cor da tinta é mantida.
 */
export async function importImage(file: Blob): Promise<SigImage | null> {
  if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) throw new Error('Escolha uma imagem PNG ou JPEG.');
  if (file.size > 20 * 1024 * 1024) throw new Error('Imagem grande demais (máximo 20 MB).');
  const bmp = await createImageBitmap(file).catch(() => { throw new Error('Não foi possível ler esta imagem.'); });
  const k = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  // fundo: luminância acima de 200 vira transparente; entre 150 e 200, transparência gradual
  for (let i = 0; i < d.length; i += 4) {
    const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const a = l >= 200 ? 0 : l <= 150 ? 1 : (200 - l) / 50;
    d[i + 3] = Math.round(d[i + 3] * a);
  }
  ctx.putImageData(img, 0, 0);
  return cropToPng(c);
}

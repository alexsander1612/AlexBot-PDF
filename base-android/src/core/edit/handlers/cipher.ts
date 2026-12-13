/**
 * Criptografia de baixo nível do PDF (padrão "Standard", ISO 32000-2 7.6.4). Dono: WP4 (Tito).
 * Só o necessário para ler o /Encrypt de um PDF e descobrir COMO a senha informada o abre (D20) e qual é a chave do
 * arquivo (D14/D36), sem depender de partes internas do pdf-lib (o crypto.js dele não é exportado).
 * - R2–R4 (RC4/AES-128): algoritmos 2, 6 e 7 (MD5 + RC4). O RC4 aqui serve só para CONFERIR senhas: nada é
 *   gravado com ele (a saída é sempre AES-256 R6).
 * - R5/R6 (AES-256): hash SHA-256 (R5) ou 2.B (R6) e AES-256 para abrir /UE e /OE, via WebCrypto (worker e node).
 * Nenhuma senha é guardada nem registrada; os bytes ficam só na memória do processo de edição.
 */
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFString } from '@cantoo/pdf-lib';
import type { PDFContext, PDFObject } from '@cantoo/pdf-lib';

export const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('Criptografia indisponível neste ambiente.');
  return s;
};
export const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
export const random = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n));
export const digest = async (alg: string, data: Uint8Array) => new Uint8Array(await subtle().digest(alg, data as BufferSource));
export const same = (a: Uint8Array, b: Uint8Array, n = a.length) => { if (a.length < n || b.length < n) return false; let d = 0; for (let i = 0; i < n; i++) d |= a[i] ^ b[i]; return d === 0; };

/** AES-CBC sem padding (dados múltiplos de 16): o WebCrypto sempre põe PKCS#7, então o último bloco é descartado. */
export async function aesCbcNoPad(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await subtle().importKey('raw', key as BufferSource, { name: 'AES-CBC' }, false, ['encrypt']);
  const out = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: iv as BufferSource }, k, data as BufferSource));
  return out.subarray(0, data.length);
}

/**
 * Decifra AES-CBC sem padding. O WebCrypto exige PKCS#7 na decifração; então acrescentamos o bloco de padding que
 * corresponderia ao fim (cifrar "nada" com IV = último bloco dá exatamente E(último ⊕ 0x10…)) e ele sai sozinho.
 */
export async function aesCbcDecryptNoPad(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  if (data.length === 0 || data.length % 16) throw new Error('Bloco AES inválido.');
  const ek = await subtle().importKey('raw', key as BufferSource, { name: 'AES-CBC' }, false, ['encrypt']);
  const pad = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: data.subarray(data.length - 16) as BufferSource }, ek, new Uint8Array(0)));
  const dk = await subtle().importKey('raw', key as BufferSource, { name: 'AES-CBC' }, false, ['decrypt']);
  return new Uint8Array(await subtle().decrypt({ name: 'AES-CBC', iv: iv as BufferSource }, dk, cat(data, pad) as BufferSource));
}

/** Algoritmo 2.B (ISO 32000-2, 7.6.4.3.4): hash do R6. `udata` é vazio para a senha do usuário e /U (48 bytes) para a do dono. */
export async function hashR6(password: Uint8Array, salt: Uint8Array, udata: Uint8Array): Promise<Uint8Array> {
  let k = await digest('SHA-256', cat(password, salt, udata));
  for (let round = 0; ; ) {
    const block = cat(password, k, udata);
    const k1 = new Uint8Array(block.length * 64);
    for (let i = 0; i < 64; i++) k1.set(block, i * block.length);
    const e = await aesCbcNoPad(k.subarray(0, 16), k.subarray(16, 32), k1);
    let sum = 0; for (let i = 0; i < 16; i++) sum += e[i];
    k = await digest(['SHA-256', 'SHA-384', 'SHA-512'][sum % 3], e);
    round++;
    if (round >= 64 && e[e.length - 1] <= round - 32) break;
  }
  return k.subarray(0, 32);
}

/* ---------- MD5 (RFC 1321) e RC4: só para conferir senhas de PDFs antigos ---------- */
const MD5_S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
export function md5(data: Uint8Array): Uint8Array {
  const n = data.length;
  const total = (((n + 8) >> 6) + 1) * 64;
  const m = new Uint8Array(total);
  m.set(data); m[n] = 0x80;
  const bits = n * 8;
  for (let i = 0; i < 8; i++) m[total - 8 + i] = Math.floor(bits / 2 ** (8 * i)) & 0xff;
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const w = new Uint32Array(16);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = m[off + i * 4] | (m[off + i * 4 + 1] << 8) | (m[off + i * 4 + 2] << 16) | (m[off + i * 4 + 3] << 24);
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number, g: number;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const t = d; d = c; c = b;
      const x = (a + f + MD5_K[i] + w[g]) >>> 0;
      const s = MD5_S[(i >> 4) * 4 + (i & 3)];
      b = (b + ((x << s) | (x >>> (32 - s)))) >>> 0;
      a = t;
    }
    a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
  }
  const out = new Uint8Array(16);
  [a0, b0, c0, d0].forEach((v, i) => { for (let j = 0; j < 4; j++) out[i * 4 + j] = (v >>> (8 * j)) & 0xff; });
  return out;
}
export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 0xff; [s[i], s[j]] = [s[j], s[i]]; }
  const out = new Uint8Array(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k++) {
    i = (i + 1) & 0xff; j = (j + s[i]) & 0xff; [s[i], s[j]] = [s[j], s[i]];
    out[k] = data[k] ^ s[(s[i] + s[j]) & 0xff];
  }
  return out;
}

/** Preenchimento padrão de senha dos algoritmos 2–7. */
const PAD = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);
const padPw = (pw: Uint8Array) => { const o = new Uint8Array(32); const n = Math.min(32, pw.length); o.set(pw.subarray(0, n)); o.set(PAD.subarray(0, 32 - n), n); return o; };
const le32 = (p: number) => new Uint8Array([p & 0xff, (p >> 8) & 0xff, (p >> 16) & 0xff, (p >>> 24) & 0xff]);

/* ---------- leitura do /Encrypt ---------- */
export interface CipherDict {
  V: number; R: number; P: number;
  keyBytes: number;          // tamanho da chave do arquivo
  O: Uint8Array; U: Uint8Array; OE?: Uint8Array; UE?: Uint8Array;
  encryptMetadata: boolean;
  id0: Uint8Array;           // primeiro elemento do /ID do trailer
}

const bytesOf = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.asBytes() : undefined);
const numOf = (o: PDFObject | undefined) => (o instanceof PDFNumber ? o.asNumber() : undefined);

/** Lê o /Encrypt (de um documento carregado SEM decifrar). Tipos de proteção que o app não sabe tratar viram erro em pt. */
export function readCipherDict(ctx: PDFContext, dict: PDFDict): CipherDict {
  const unsupported = () => new Error('Este PDF usa um tipo de proteção que o app não consegue abrir para edição.');
  const filter = dict.lookup(PDFName.of('Filter'));
  if (!(filter instanceof PDFName) || filter.asString() !== '/Standard') throw unsupported();
  const V = numOf(dict.lookup(PDFName.of('V'))) ?? 0;
  const R = numOf(dict.lookup(PDFName.of('R'))) ?? 0;
  const P = numOf(dict.lookup(PDFName.of('P')));
  const O = bytesOf(dict.lookup(PDFName.of('O'))); const U = bytesOf(dict.lookup(PDFName.of('U')));
  if (![1, 2, 4, 5].includes(V) || ![2, 3, 4, 5, 6].includes(R) || P === undefined || !O || !U) throw unsupported();
  let bits = numOf(dict.lookup(PDFName.of('Length')));
  if (V === 4) {
    const cf = dict.lookup(PDFName.of('CF')); const stmf = dict.lookup(PDFName.of('StmF'));
    const h = cf instanceof PDFDict && stmf instanceof PDFName ? cf.lookup(PDFName.of(stmf.asString().slice(1))) : undefined;
    const l = h instanceof PDFDict ? numOf(h.lookup(PDFName.of('Length'))) : undefined;
    bits = l ? (l < 40 ? l * 8 : l) : bits ?? 128;
  }
  if (V === 5) bits = 256;
  if (V === 1) bits = 40;
  bits = bits ?? 40;
  if (!Number.isInteger(bits) || bits < 40 || bits > 256 || bits % 8) throw unsupported();
  const em = dict.lookup(PDFName.of('EncryptMetadata'));
  const idArr = ctx.lookup(ctx.trailerInfo.ID);
  const id0 = idArr instanceof PDFArray ? bytesOf(idArr.lookup(0)) ?? new Uint8Array(0) : new Uint8Array(0);
  const c: CipherDict = { V, R, P: P | 0, keyBytes: bits / 8, O, U, encryptMetadata: em?.toString() !== 'false', id0 };
  if (V === 5) {
    c.OE = bytesOf(dict.lookup(PDFName.of('OE'))); c.UE = bytesOf(dict.lookup(PDFName.of('UE')));
    if (!c.OE || !c.UE || c.O.length < 48 || c.U.length < 48 || c.OE.length < 32 || c.UE.length < 32) throw unsupported();
  } else if (c.O.length < 32 || c.U.length < 16) throw unsupported();
  return c;
}

/**
 * Bytes da senha como o pdf-lib os usa ao decifrar (o arquivo só abre para edição se o pdf-lib aceitar):
 * R6 = UTF-8; R2–R5 = um byte por caractere (Latin-1).
 */
export function pdfLibPwBytes(pw: string, R: number): Uint8Array {
  const b = R === 6 ? new TextEncoder().encode(pw) : Uint8Array.from(pw, ch => ch.charCodeAt(0) & 0xff);
  return b.subarray(0, R >= 5 ? 127 : 32);
}

/** PDFDocEncoding nas faixas em que difere do Latin-1 (0x18–0x1F e 0x80–0xA0; 0x9F e 0xAD não têm caractere). */
const PDFDOC_HIGH = '\u2022\u2020\u2021\u2026\u2014\u2013\u0192\u2044\u2039\u203a\u2212\u2030\u201e\u201c\u201d\u2018'
  + '\u2019\u201a\u2122\ufb01\ufb02\u0141\u0152\u0160\u0178\u017d\u0131\u0142\u0153\u0161\u017e\ufffd\u20ac';
const PDFDOC_LOW = '\u02d8\u02c7\u02c6\u02d9\u02dd\u02db\u02da\u02dc';
/**
 * Bytes de uma senha R2–R4 → texto (A-01). A norma diz que essas senhas são PDFDocEncoding; no que coincide com o
 * Latin-1 (quase tudo, inclusive "ç", "ã", "é") o resultado é o mesmo que o pdf.js e o pdf-lib usam ao digitar.
 * Serve para a senha de usuário RECUPERADA pela de dono (algoritmo 7), que só existe em bytes.
 */
export function pdfDocDecode(b: Uint8Array): string {
  return Array.from(b, x => (x >= 0x80 && x <= 0xa0 ? PDFDOC_HIGH[x - 0x80] : x >= 0x18 && x <= 0x1f ? PDFDOC_LOW[x - 0x18] : String.fromCharCode(x))).join('');
}

/** Algoritmo 2: chave do arquivo a partir da senha de USUÁRIO (R2–R4). */
function keyR4(c: CipherDict, userPw: Uint8Array): Uint8Array {
  const parts = [padPw(userPw), c.O.subarray(0, 32), le32(c.P), c.id0];
  if (c.R >= 4 && !c.encryptMetadata) parts.push(new Uint8Array([0xff, 0xff, 0xff, 0xff]));
  let h = md5(cat(...parts));
  if (c.R >= 3) for (let i = 0; i < 50; i++) h = md5(h.subarray(0, c.keyBytes));
  return h.slice(0, c.keyBytes);
}
/** Algoritmos 4/5 (conferência do /U): a chave abre como usuário? */
function userOkR4(c: CipherDict, key: Uint8Array): boolean {
  if (c.R === 2) return same(rc4(key, PAD), c.U, 32);
  let x = rc4(key, md5(cat(PAD, c.id0)));
  for (let i = 1; i <= 19; i++) x = rc4(key.map(b => b ^ i), x);
  return same(x, c.U, 16);
}
/** Algoritmo 7: a senha de dono decifra o /O e devolve a senha de usuário (com o preenchimento retirado). */
function userFromOwnerR4(c: CipherDict, ownerPw: Uint8Array): Uint8Array {
  let h = md5(padPw(ownerPw));
  if (c.R >= 3) for (let i = 0; i < 50; i++) h = md5(h);
  const key = h.subarray(0, c.R === 2 ? 5 : c.keyBytes);
  let x = c.O.subarray(0, 32);
  if (c.R === 2) x = rc4(key, x);
  else for (let i = 19; i >= 0; i--) x = rc4(key.map(b => b ^ i), x);
  // tira o preenchimento padrão do fim (a senha original tem de 0 a 32 bytes)
  for (let len = 0; len <= 32; len++) if (same(x.subarray(len), PAD, 32 - len)) return x.slice(0, len);
  return x.slice();
}

async function hashR5or6(c: CipherDict, pw: Uint8Array, salt: Uint8Array, udata: Uint8Array) {
  return c.R === 6 ? hashR6(pw, salt, udata) : (await digest('SHA-256', cat(pw, salt, udata))).subarray(0, 32);
}

export interface CipherCheck {
  kind: 'user' | 'owner';
  fileKey: Uint8Array;
  /** Senha de usuário conhecida (R2–R4: a digitada ou a recuperada pela de dono; vazia no "só dono"). */
  userPw?: Uint8Array;
  /** Senha de dono conhecida (só quando foi ela que abriu). */
  ownerPw?: Uint8Array;
}

/** Confere a senha: devolve como ela abre o arquivo e a chave; null se não abre de jeito nenhum. */
export async function checkPassword(c: CipherDict, password: string): Promise<CipherCheck | null> {
  const pw = pdfLibPwBytes(password, c.R);
  if (c.V === 5) {
    const U48 = c.U.subarray(0, 48), zero = new Uint8Array(16);
    if (same(await hashR5or6(c, pw, c.U.subarray(32, 40), new Uint8Array(0)), c.U, 32)) {
      const k = await hashR5or6(c, pw, c.U.subarray(40, 48), new Uint8Array(0));
      return { kind: 'user', fileKey: await aesCbcDecryptNoPad(k, zero, c.UE!.subarray(0, 32)), userPw: pw };
    }
    if (pw.length && same(await hashR5or6(c, pw, c.O.subarray(32, 40), U48), c.O, 32)) {
      const k = await hashR5or6(c, pw, c.O.subarray(40, 48), U48);
      return { kind: 'owner', fileKey: await aesCbcDecryptNoPad(k, zero, c.OE!.subarray(0, 32)), ownerPw: pw };
    }
    return null;
  }
  const asUser = keyR4(c, pw);
  if (userOkR4(c, asUser)) return { kind: 'user', fileKey: asUser, userPw: pw };
  if (!pw.length) return null;
  const recovered = userFromOwnerR4(c, pw);
  const key = keyR4(c, recovered);
  return userOkR4(c, key) ? { kind: 'owner', fileKey: key, userPw: recovered, ownerPw: pw } : null;
}

/** Algoritmo 10: /Perms (AES-256 ECB de um bloco com /P) para a chave do arquivo. */
export async function permsEntry(fileKey: Uint8Array, P: number, encryptMetadata: boolean): Promise<Uint8Array> {
  const block = cat(le32(P), new Uint8Array([0xff, 0xff, 0xff, 0xff]), new Uint8Array([encryptMetadata ? 0x54 : 0x46, 0x61, 0x64, 0x62]), random(4));
  return aesCbcNoPad(fileKey, new Uint8Array(16), block); // um bloco com IV zero = ECB
}

/**
 * /P para o R6 a partir do /P original: mantém as restrições do autor (bits 3–6 e 9–12) e acerta os bits fixos.
 * No R2 os bits 9–12 não existiam: herdam o sentido do bit correspondente (imprimir, alterar, copiar, anotar).
 */
export function permsForR6(P: number, R: number): number {
  let p = P;
  if (R === 2) {
    const bit = (n: number) => (P >> (n - 1)) & 1;
    p &= ~(0xf << 8);
    p |= bit(6) << 8 | bit(5) << 9 | bit(4) << 10 | bit(3) << 11;
  }
  return ((p | 0xfffff0c0) & ~3) | 0;
}

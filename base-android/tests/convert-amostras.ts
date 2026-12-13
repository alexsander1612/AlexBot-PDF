// tests/convert-amostras.ts : GERADORES de amostras para a matriz e o corpus hostil do conversor (C15, Teo).
// Não é suíte (o run-tests.mjs só roda *.test.ts). Tudo é montado à mão em memória, sem arquivo e sem rede:
//   - DOC (OLE/CFB) com um piece ANSI e um UTF-16 (copiado de tests/convert-leitores-word.test.ts, que não exporta);
//   - JPEG, WEBP (VP8L) e BMP com as dimensões certas no cabeçalho (copiados de tests/convert-imagens.test.ts);
//   - HEIC mínimo (a caixa 'ftyp'): só serve para mostrar que no node a ponte nativa não existe;
//   - ZIP "cru" (nomes repetidos, '..', entradas guardadas ou comprimidas à vontade), que um escritor honesto não produz.
// Também traz o DECODIFICADOR DE TESTE de imagens (gif, bmp, webp): devolve pixels constantes do tamanho do cabeçalho.
// Ele prova o ENCADEAMENTO do conversor (dimensões, tetos, PNG de saída), NÃO a decodificação real: a matriz marca isso.
import { deflateSync } from 'fflate';
import { codificarPng } from '../src/core/convert/pdf/extrair.ts';
import { dimensoesDeImagem } from '../src/core/convert/imagem/cabecalho.ts';
import { definirDecodificador, type DecodificarImagem } from '../src/core/convert/imagem/decodificar.ts';

const enc = new TextEncoder();
const latin1 = (s: string): Uint8Array => Uint8Array.from(s, c => c.charCodeAt(0) & 0xff);
const FIM = 0xfffffffe, LIVRE = 0xffffffff;

// ───────── DOC (OLE/CFB) ─────────
function criarCfb(fluxos: { nome: string; dados: Uint8Array }[]): Uint8Array {
  const T = 512;
  let prox = 2;
  const cadeias: number[][] = [];
  for (const f of fluxos) {
    const n = Math.ceil(f.dados.length / T);
    const ids: number[] = [];
    for (let k = 0; k < n; k++) ids.push(prox++);
    cadeias.push(ids);
  }
  const fat = new Uint32Array(128).fill(LIVRE);
  fat[0] = 0xfffffffd; fat[1] = FIM;
  cadeias.forEach(ids => ids.forEach((s, k) => { fat[s] = k + 1 < ids.length ? ids[k + 1] : FIM; }));
  const out = new Uint8Array(512 + prox * T);
  const dv = new DataView(out.buffer);
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  dv.setUint16(0x1a, 3, true); dv.setUint16(0x1c, 0xfffe, true); dv.setUint16(0x1e, 9, true); dv.setUint16(0x20, 6, true);
  dv.setUint32(0x2c, 1, true); dv.setUint32(0x30, 1, true); dv.setUint32(0x38, 4096, true);
  dv.setUint32(0x3c, FIM, true); dv.setUint32(0x44, FIM, true);
  for (let k = 0; k < 109; k++) dv.setUint32(0x4c + 4 * k, k === 0 ? 0 : LIVRE, true);
  for (let i = 0; i < 128; i++) dv.setUint32(512 + 4 * i, fat[i], true);
  const entradas = [{ nome: 'Root Entry', tipo: 5, ini: FIM, tam: 0 }, ...fluxos.map((f, k) => ({ nome: f.nome, tipo: 2, ini: cadeias[k][0] ?? FIM, tam: f.dados.length }))];
  entradas.forEach((e, idx) => {
    const o = 1024 + 128 * idx;
    for (let c = 0; c < e.nome.length; c++) dv.setUint16(o + 2 * c, e.nome.charCodeAt(c), true);
    dv.setUint16(o + 64, (e.nome.length + 1) * 2, true);
    out[o + 66] = e.tipo; out[o + 67] = 1;
    dv.setUint32(o + 68, LIVRE, true); dv.setUint32(o + 72, LIVRE, true); dv.setUint32(o + 76, LIVRE, true);
    dv.setUint32(o + 116, e.ini, true); dv.setUint32(o + 120, e.tam, true);
  });
  fluxos.forEach((f, k) => cadeias[k].forEach((s, j) => out.set(f.dados.subarray(j * T, (j + 1) * T), (s + 1) * T)));
  return out;
}

/** DOC mínimo: WordDocument + 0Table com um piece ANSI ("Olá mundo") e um UTF-16 ("Ação"). */
export function docMinimo(): Uint8Array {
  const wd = new Uint8Array(4608);
  const dvw = new DataView(wd.buffer);
  dvw.setUint16(0, 0xa5ec, true); dvw.setUint16(0x0a, 0, true);
  const ansi = latin1('Olá mundo\r');
  wd.set(ansi, 0x800);
  const uni = 'Ação\r';
  for (let i = 0; i < uni.length; i++) dvw.setUint16(0x900 + 2 * i, uni.charCodeAt(i), true);
  const tab = new Uint8Array(4096);
  const dvt = new DataView(tab.buffer);
  const cps = [0, ansi.length, ansi.length + uni.length];
  tab[0] = 0x02;
  dvt.setUint32(1, 4 * 3 + 8 * 2, true);
  let o = 5;
  for (const c of cps) { dvt.setUint32(o, c, true); o += 4; }
  dvt.setUint16(o, 0, true); dvt.setUint32(o + 2, (0x800 * 2) | 0x40000000, true); o += 8;
  dvt.setUint16(o, 0, true); dvt.setUint32(o + 2, 0x900, true);
  dvw.setUint32(0x1a2, 0, true);
  dvw.setUint32(0x1a6, 5 + 4 * 3 + 8 * 2, true);
  return criarCfb([{ nome: 'WordDocument', dados: wd }, { nome: '0Table', dados: tab }]);
}

// ───────── imagens ─────────
/** JPEG mínimo: SOI, SOF0 com 3 componentes, SOS e EOI (dimensões no cabeçalho; sem pixels reais). */
export function jpegComDimensoes(w: number, h: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xda, 0x00, 0x02, 0xaa, 0xaa, 0xff, 0xd9,
  ]);
}
/** WEBP VP8L com as dimensões (sem dados de pixel). */
export function webpVp8l(w: number, h: number): Uint8Array {
  const b = new Uint8Array(30);
  b.set(enc.encode('RIFF'), 0); b.set(enc.encode('WEBP'), 8); b.set(enc.encode('VP8L'), 12);
  b[20] = 0x2f;
  new DataView(b.buffer).setUint32(21, ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14), true);
  return b;
}
/** BMP 24 bits, 2 × 2 (linhas de baixo para cima, 8 bytes por linha por causa do preenchimento). */
export function bmpMinimo(): Uint8Array {
  const b = new Uint8Array(54 + 16);
  const v = new DataView(b.buffer);
  b[0] = 0x42; b[1] = 0x4d; v.setUint32(2, b.length, true); v.setUint32(10, 54, true);
  v.setUint32(14, 40, true); v.setInt32(18, 2, true); v.setInt32(22, 2, true); v.setUint16(26, 1, true); v.setUint16(28, 24, true);
  v.setUint32(34, 16, true); v.setInt32(38, 2835, true); v.setInt32(42, 2835, true);
  b.set([255, 0, 0, 0, 255, 0, 0, 0], 54); b.set([0, 0, 255, 255, 255, 0, 0, 0], 62);
  return b;
}
/** GIF 1 × 1 (bytes fixos). */
export function gifMinimo(): Uint8Array {
  return new Uint8Array(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'));
}
/** HEIC mínimo: só a caixa 'ftyp' com a marca heic. No node não há decodificador (a ponte é do aparelho). */
export function heicMinimo(): Uint8Array {
  const b = new Uint8Array(24);
  b.set([0, 0, 0, 24], 0); b.set(enc.encode('ftypheic'), 4); b.set(enc.encode('mif1heic'), 16);
  return b;
}

/**
 * Decodificador de TESTE (gif, bmp, webp): tamanho pelo cabeçalho, pixels constantes, saída PNG. Só para o node.
 * Não é decodificação: serve para o pipeline seguir e para o tamanho/teto valerem. A matriz marca esses pares.
 */
export const decodificadorDeTeste: DecodificarImagem = async (bytes, mime) => {
  const formato = mime === 'image/gif' ? 'gif' : mime === 'image/bmp' ? 'bmp' : mime === 'image/webp' ? 'webp' : null;
  if (!formato) throw new Error(`decodificador de teste: ${mime}`);
  const dim = dimensoesDeImagem(bytes, formato);
  if (!dim) throw new Error('cabeçalho sem dimensões');
  const px = new Uint8Array(dim.largura * dim.altura * 3).fill(200);
  return { bytes: codificarPng(dim.largura, dim.altura, 3, px), mime: 'image/png', largura: dim.largura, altura: dim.altura };
};
/** Liga/desliga o decodificador de teste no processo (a matriz liga; o corpus hostil não usa). */
export function usarDecodificadorDeTeste(ligado: boolean): void { definirDecodificador(ligado ? decodificadorDeTeste : null); }

// ───────── ZIP cru ─────────
const TABELA_CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(b: Uint8Array): number { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABELA_CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export interface EntradaZip { nome: string; dados: Uint8Array; comprimir?: boolean }
/** ZIP à mão: nomes repetidos e '..' são aceitos aqui (é o ponto do teste). Método 0 ou 8. */
export function zipCru(entradas: EntradaZip[]): Uint8Array {
  const partes: Uint8Array[] = []; const centrais: Uint8Array[] = []; let off = 0;
  for (const e of entradas) {
    const nome = enc.encode(e.nome);
    const dados = e.comprimir ? deflateSync(e.dados, { level: 9 }) : e.dados;
    const metodo = e.comprimir ? 8 : 0;
    const loc = new Uint8Array(30 + nome.length); const v = new DataView(loc.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(8, metodo, true); v.setUint16(10, 0, true); v.setUint16(12, 0x21, true);
    v.setUint32(14, crc32(e.dados), true); v.setUint32(18, dados.length, true); v.setUint32(22, e.dados.length, true);
    v.setUint16(26, nome.length, true); loc.set(nome, 30);
    const cen = new Uint8Array(46 + nome.length); const c = new DataView(cen.buffer);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(10, metodo, true); c.setUint16(14, 0x21, true);
    c.setUint32(16, crc32(e.dados), true); c.setUint32(20, dados.length, true); c.setUint32(24, e.dados.length, true);
    c.setUint16(28, nome.length, true); c.setUint32(42, off, true); cen.set(nome, 46);
    partes.push(loc, dados); centrais.push(cen); off += loc.length + dados.length;
  }
  const cdTam = centrais.reduce((s, x) => s + x.length, 0);
  const fim = new Uint8Array(22); const f = new DataView(fim.buffer);
  f.setUint32(0, 0x06054b50, true); f.setUint16(8, entradas.length, true); f.setUint16(10, entradas.length, true);
  f.setUint32(12, cdTam, true); f.setUint32(16, off, true);
  const todas = [...partes, ...centrais, fim];
  const out = new Uint8Array(todas.reduce((s, x) => s + x.length, 0)); let o = 0;
  for (const p of todas) { out.set(p, o); o += p.length; }
  return out;
}

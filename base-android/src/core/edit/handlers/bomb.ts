/**
 * D24/D38: defesa contra bomba de descompressão (Fase A, rodada 2: CV5 do Corvo, I2 do Otto, A-04 do parecer).
 * Dono: WP4 (Tito).
 *
 * A versão anterior varria os bytes atrás de "stream" com expressões regulares e foi contornada de 14 jeitos
 * (string "(<<)" no dicionário, dicionário > 64 KB, "stream" sem fim de linha, comentário antes de "stream",
 * /Length e /Filter indiretos, cadeias [/Fl /RL] e [/AHx /Fl], LZW, PDF cifrado...). Agora não há mais regex:
 *
 * 1) PARSER DO PRÓPRIO pdf-lib. A medida usa o PDFParser do pdf-lib, então lê o arquivo exatamente como ele
 *    (tokenização, comentários, /Length indireto, procura do "endstream").
 * 2) NADA CHEGA AO pdf-lib SEM SER MEDIDO. O pdf-lib descomprime os object streams (/ObjStm) e os streams de
 *    referência cruzada (/XRef) já ao abrir. Este módulo troca esse passo (PDFParser.prototype.parseIndirectObject)
 *    em TODA abertura (PDFDocument.load também): o stream é decodificado pelos decodificadores daqui, que contam os
 *    bytes em streaming com teto (primeiro só conta, sem guardar; só se couber ele é decodificado de verdade).
 *    Estourou o teto: nada mais é descomprimido e a abertura termina com a mensagem de bomba, em português.
 * 3) CADEIA INTEIRA de filtros, resolvendo /Filter e /DecodeParms indiretos: Flate, LZW (com /EarlyChange),
 *    ASCII85, ASCIIHex e RunLength, em qualquer ordem.
 * 4) PDF CIFRADO: depois do parse, a chave é obtida pela senha informada (ou pela vazia, o "só dono" que abre sem
 *    pedir senha), cada stream é DECIFRADO (RC4, AES-128 ou AES-256, chave por objeto) e medido. Os object streams
 *    são medidos duas vezes: cifrados (o pdf-lib faz um parse sem decifrar antes do parse decifrado) e decifrados.
 * 5) TETO GLOBAL de 512 MB (D24) para a soma de tudo; o teto de cada stream é o que sobra do global.
 * 6) TETO DA ESTRUTURA de 64 MB (A-10) para a soma dos /ObjStm e /XRef de cada parse, que o pdf-lib monta na
 *    memória; a 2ª passada decodifica direto num buffer do tamanho medido (o stream não fica duas vezes na memória).
 * 7) CUSTO (A-09): os /ObjStm e /XRef são medidos em streaming assíncrono (DecompressionStream). Os demais streams,
 *    que o worker nunca expande, são medidos por uma cadeia SÍNCRONA (pako, o Flate que o pdf-lib já traz), só
 *    contando, com o mesmo teto. Os decodificadores são os mesmos nos dois caminhos.
 *
 * Filtros desconhecidos e de imagem (comportamento escolhido e por quê):
 *  - Em /ObjStm e /XRef: igual ao pdf-lib, que recusa o filtro (UnsupportedEncodingError) e trata o objeto como
 *    inválido, sem descomprimir nada. Não há o que medir, porque ninguém expande. Os nomes abreviados (/Fl, /AHx...)
 *    também são recusados ali, como no pdf-lib.
 *  - Nos demais streams (conteúdo, imagens, fontes): a cadeia é medida até o primeiro filtro de imagem (DCT, JPX,
 *    CCITT, JBIG2) ou desconhecido, e conta o que entra nele. Esses filtros nunca são expandidos pelo pdf-lib ao
 *    abrir; só o leitor (pdf.js) os decodifica, página a página, ao desenhar (família G10–G14). Recusar o arquivo
 *    quebraria todo PDF escaneado legítimo. Aqui os abreviados (/Fl, /LZW, /A85, /AHx, /RL) contam como os nomes
 *    completos, porque o pdf.js os aceita.
 */
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFObjectStreamParser, PDFParser, PDFRawStream, PDFRef, PDFXRefStreamParser } from '@cantoo/pdf-lib';
import type { PDFContext, PDFObject } from '@cantoo/pdf-lib';
import pako from 'pako';
import { aesCbcDecryptNoPad, cat, checkPassword, md5, rc4, readCipherDict } from './cipher.ts';

/** Teto de bytes descomprimidos (somando todos os streams, decifrados) para o PDF entrar no processador de edição. */
export const BOMB_LIMIT = 512 * 1024 * 1024;
export const BOMB_MESSAGE = 'Este PDF se expande para mais de 512 MB quando descomprimido e poderia travar o app. Por segurança, ele não pode ser alterado aqui.';
export const bombMessage = (limit: number) => limit === BOMB_LIMIT ? BOMB_MESSAGE
  : `Este PDF se expande para mais de ${Math.max(1, Math.round(limit / 1048576))} MB quando descomprimido e não pode ser alterado aqui.`;
/**
 * A-10: teto PRÓPRIO para a soma dos /ObjStm e /XRef descomprimidos (cada parse tem o seu). Esses dois tipos são os
 * únicos que o pdf-lib expande na memória ao abrir, e cada objeto lido vira objetos JavaScript que ocupam várias
 * vezes o tamanho do texto. Escolha: 64 MB. Os reais têm poucos MB (um PDF de 10 mil páginas fica perto de 5 MB);
 * 64 MB de texto de objetos já viram centenas de MB de objetos no worker do WebView, que num celular modesto tem
 * de 256 a 512 MB. Com 128 MB o pico, somado à cópia do arquivo e à saída, passaria desse limite.
 */
export const STRUCT_LIMIT = 64 * 1024 * 1024;
export const STRUCT_MESSAGE = 'Este PDF se expande para mais de 64 MB só na estrutura interna (fluxos de objetos) quando descomprimido e poderia travar o app. Por segurança, ele não pode ser alterado aqui.';
/** O erro é a recusa por bomba (para não virar "PDF inválido" nos catch de quem abre). */
export const isBombError = (e: unknown) => /^Este PDF se expande para mais de \d+ MB/.test((e as Error)?.message ?? '');
/** Mensagem da recusa: a do teto global (ou do teto de teste) ou a do teto da estrutura (A-10). */
export const bombReason = (r: { limit: number; struct?: boolean }) => r.struct ? STRUCT_MESSAGE : bombMessage(r.limit);

/* ---------- decodificadores: transformações síncronas, empurradas pedaço a pedaço ---------- */

/**
 * Cada etapa recebe pedaços (push), entrega a saída para a etapa seguinte em blocos de até 64 KB (emit) e termina
 * com end(). Como tudo é empurrado na hora, a memória fica limitada a poucos blocos por etapa, seja qual for a
 * expansão. Quem mede lança OVER dentro do emit ao passar do teto: a cadeia inteira para no mesmo instante.
 * As mesmas transformações servem às duas medidas: a síncrona (streams comuns, A-09) e a assíncrona (ObjStm/XRef).
 */
type Emit = (c: Uint8Array) => void;
interface Xform { push(c: Uint8Array): void; end(): void; done: boolean }
type Chunks = AsyncGenerator<Uint8Array, void, undefined>;
/** Tamanho dos pedaços de ENTRADA no caminho assíncrono (LZW expande até ~2700×: no máximo ~2,7 MB por pedaço). */
const SLICE = 1024;
const OUT = 65536;

/** Acumula a saída de uma etapa em blocos de 64 KB e entrega cada bloco cheio (copiado: nada fica preso a ele). */
class Sink {
  private buf = new Uint8Array(OUT);
  private n = 0;
  private emit: Emit;
  constructor(emit: Emit) { this.emit = emit; }
  flush() { if (this.n) { const b = this.buf.slice(0, this.n); this.n = 0; this.emit(b); } }
  byte(b: number) { if (this.n === OUT) this.flush(); this.buf[this.n++] = b; }
  run(b: number, k: number) {
    while (k > 0) { if (this.n === OUT) this.flush(); const m = Math.min(k, OUT - this.n); this.buf.fill(b, this.n, this.n + m); this.n += m; k -= m; }
  }
  bytes(a: Uint8Array) {
    for (let i = 0; i < a.length;) { if (this.n === OUT) this.flush(); const m = Math.min(a.length - i, OUT - this.n); this.buf.set(a.subarray(i, i + m), this.n); this.n += m; i += m; }
  }
}

/**
 * FlateDecode síncrono pelo pako (o mesmo que o pdf-lib já traz). Z_SYNC_FLUSH em cada push: toda a saída
 * disponível sai na hora, em blocos novos de 64 KB (o pako não reaproveita um bloco já entregue). Dado corrompido:
 * vale o que saiu até ali (como no caminho do DecompressionStream).
 */
const Z_SYNC_FLUSH = 2;
function flateX(emit: Emit, chunkSize = OUT): Xform {
  const inf = new pako.Inflate({ chunkSize });
  const x: Xform = {
    done: false,
    push(c) { if (x.done || inf.ended) { x.done = true; return; } if (!inf.push(c, Z_SYNC_FLUSH) || inf.ended) x.done = true; },
    end() { x.done = true; },
  };
  inf.onData = (c: Uint8Array) => emit(c);
  inf.onEnd = () => {};
  return x;
}

/** ASCIIHexDecode, com a mesma semântica do pdf-lib (ignora o que não é dígito; ">" encerra). */
function asciiHexX(emit: Emit): Xform {
  const s = new Sink(emit); let first = -1;
  const x: Xform = {
    done: false,
    push(c) {
      if (x.done) return;
      for (let i = 0; i < c.length; i++) {
        const ch = c[i]; let d: number;
        if (ch >= 0x30 && ch <= 0x39) d = ch & 0x0f;
        else if ((ch >= 0x41 && ch <= 0x46) || (ch >= 0x61 && ch <= 0x66)) d = (ch & 0x0f) + 9;
        else if (ch === 0x3e) { if (first >= 0) s.byte(first << 4); x.done = true; s.flush(); return; }
        else continue;
        if (first < 0) first = d; else { s.byte((first << 4) | d); first = -1; }
      }
      s.flush();
    },
    end() { x.done = true; s.flush(); },
  };
  return x;
}

/** RunLengthDecode: n < 128 copia n+1 bytes; n > 128 repete o próximo byte 257−n vezes; 128 encerra. */
function runLengthX(emit: Emit): Xform {
  const s = new Sink(emit); let hdr = -1, copy = 0;
  const x: Xform = {
    done: false,
    push(c) {
      if (x.done) return;
      for (let i = 0; i < c.length; i++) {
        if (copy > 0) { const m = Math.min(copy, c.length - i); s.bytes(c.subarray(i, i + m)); copy -= m; i += m - 1; continue; }
        const b = c[i];
        if (hdr < 0) { if (b === 128) { x.done = true; s.flush(); return; } hdr = b; continue; }
        if (hdr < 128) { s.byte(b); copy = hdr; } else s.run(b, 257 - hdr);
        hdr = -1;
      }
      s.flush();
    },
    end() { x.done = true; s.flush(); },
  };
  return x;
}

/** ASCII85Decode ("z" = 4 zeros só no começo de um grupo; "~" encerra; grupo final parcial = n−1 bytes). */
function ascii85X(emit: Emit): Xform {
  const s = new Sink(emit); const inp = new Uint8Array(5); let k = 0;
  const group = (n: number) => {
    for (let j = n; j < 5; j++) inp[j] = 0x21 + 84;
    let t = 0; for (let j = 0; j < 5; j++) t = t * 85 + (inp[j] - 0x21);
    const o = [0, 0, 0, 0]; for (let j = 3; j >= 0; j--) { o[j] = t & 0xff; t >>= 8; }
    for (let j = 0; j < n - 1; j++) s.byte(o[j]);
  };
  const x: Xform = {
    done: false,
    push(c) {
      if (x.done) return;
      for (let i = 0; i < c.length; i++) {
        const ch = c[i];
        if (ch === 0x20 || ch === 0x09 || ch === 0x0d || ch === 0x0a) continue;
        if (k === 0 && ch === 0x7a) { s.run(0, 4); continue; }
        if (ch === 0x7e) { if (k > 0) group(k); k = 0; x.done = true; s.flush(); return; }
        inp[k++] = ch;
        if (k === 5) { group(5); k = 0; }
      }
      s.flush();
    },
    end() { if (!x.done && k > 0) group(k); k = 0; x.done = true; s.flush(); },
  };
  return x;
}

/** LZWDecode (mesma lógica do pdf-lib/pdf.js, com a tabela limitada a 4096 entradas). */
function lzwX(emit: Emit, earlyChange: number): Xform {
  const s = new Sink(emit);
  const vals = new Uint8Array(4096), lens = new Uint16Array(4096), prevs = new Uint16Array(4096), seq = new Uint8Array(4097);
  for (let i = 0; i < 256; i++) { vals[i] = i; lens[i] = 1; }
  let codeLength = 9, nextCode = 258, prevCode = 0, seqLen = 0, cache = 0, bits = 0;
  const x: Xform = {
    done: false,
    push(c) {
      if (x.done) return;
      for (let i = 0; i < c.length; i++) {
        cache = ((cache & 0xffff) << 8) | c[i]; bits += 8;
        while (bits >= codeLength) {
          bits -= codeLength;
          const code = (cache >>> bits) & ((1 << codeLength) - 1);
          const hasPrev = seqLen > 0;
          if (code < 256) { seq[0] = code; seqLen = 1; }
          else if (code >= 258) {
            if (code < nextCode) { seqLen = lens[code]; for (let j = seqLen - 1, q = code; j >= 0; j--) { seq[j] = vals[q]; q = prevs[q]; } }
            else if (seqLen < 4097) seq[seqLen++] = seq[0];
          } else if (code === 256) { codeLength = 9; nextCode = 258; seqLen = 0; continue; }
          else { x.done = true; s.flush(); return; } // 257 = fim dos dados
          if (hasPrev) {
            if (nextCode < 4096) { prevs[nextCode] = prevCode; lens[nextCode] = lens[prevCode] + 1; vals[nextCode] = seq[0]; }
            nextCode++;
            const xx = nextCode + earlyChange;
            codeLength = xx & (xx - 1) ? codeLength : Math.min(Math.log(xx) / 0.6931471805599453 + 1, 12) | 0;
          }
          prevCode = code;
          s.bytes(seq.subarray(0, Math.min(seqLen, 4096)));
        }
      }
      s.flush();
    },
    end() { x.done = true; s.flush(); },
  };
  return x;
}

/** FlateDecode pelo zlib da plataforma (DecompressionStream), alimentado aos poucos: só no caminho assíncrono. */
async function* flate(src: AsyncIterable<Uint8Array>): Chunks {
  const it = slices(src);
  const rs = new ReadableStream<Uint8Array>({
    async pull(ctl) { const r = await it.next(); if (r.done) ctl.close(); else ctl.enqueue(r.value); },
    async cancel() { await it.return(undefined); },
  }, { highWaterMark: 0 });
  const reader = rs.pipeThrough(new DecompressionStream('deflate') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
  try {
    for (;;) { const { done, value } = await reader.read(); if (done) return; yield value; }
  } catch { return; /* dado corrompido: vale o que saiu até aqui */ } finally { reader.cancel().catch(() => {}); }
}

async function* fromBytes(data: Uint8Array): Chunks {
  for (let i = 0; i < data.length; i += SLICE) yield data.subarray(i, Math.min(i + SLICE, data.length));
}
async function* slices(src: AsyncIterable<Uint8Array>): Chunks {
  for await (const c of src) for (let i = 0; i < c.length; i += SLICE) yield c.subarray(i, Math.min(i + SLICE, c.length));
}
/** Etapa síncrona no caminho assíncrono: cada pedaço de entrada de 1 KB vira os blocos que ele produzir. */
async function* viaX(src: AsyncIterable<Uint8Array>, make: (emit: Emit) => Xform): Chunks {
  const q: Uint8Array[] = [];
  const t = make(c => q.push(c));
  for await (const c of slices(src)) {
    t.push(c);
    while (q.length) yield q.shift()!;
    if (t.done) return;
  }
  t.end();
  while (q.length) yield q.shift()!;
}

/* ---------- cadeia de filtros ---------- */

interface Stage { name: string; parms?: PDFDict }
const FULL = new Set(['FlateDecode', 'LZWDecode', 'ASCII85Decode', 'ASCIIHexDecode', 'RunLengthDecode']);
const ABBREV: Record<string, string> = { Fl: 'FlateDecode', LZW: 'LZWDecode', A85: 'ASCII85Decode', AHx: 'ASCIIHexDecode', RL: 'RunLengthDecode' };
const nameOf = (o: PDFObject | undefined) => (o instanceof PDFName ? o.decodeText() : undefined);
const safeLookup = (ctx: PDFContext, o: PDFObject | undefined): PDFObject | undefined => {
  try { return o instanceof PDFRef ? ctx.lookup(o) : o; } catch { return undefined; }
};

/**
 * Lê /Filter e /DecodeParms (resolvendo referências) como o pdf-lib (decode.js). `strict` = semântica do pdf-lib:
 * só os 5 nomes completos; outro nome ou tipo errado lança erro (o pdf-lib também lança e trata o objeto como
 * inválido, sem descomprimir). Sem `strict`: abreviados valem, e a cadeia para no primeiro filtro de imagem ou
 * desconhecido (o que entra nele é o que se conta).
 */
function chainOf(dict: PDFDict, strict: boolean): Stage[] {
  const ctx = dict.context;
  const F = safeLookup(ctx, dict.get(PDFName.of('Filter')));
  const P = safeLookup(ctx, dict.get(PDFName.of('DecodeParms')));
  const list: { f: PDFObject | undefined; p: PDFObject | undefined }[] = [];
  if (F instanceof PDFName) list.push({ f: F, p: P });
  else if (F instanceof PDFArray) {
    for (let i = 0; i < F.size(); i++) list.push({ f: safeLookup(ctx, F.get(i)), p: P instanceof PDFArray ? safeLookup(ctx, P.get(i)) : undefined });
  } else if (F !== undefined) {
    if (strict) throw new Error('D24: /Filter de tipo inválido');
    return [];
  }
  const out: Stage[] = [];
  for (const { f, p } of list) {
    let name = nameOf(f);
    if (!strict && name && ABBREV[name]) name = ABBREV[name];
    if (!name || !FULL.has(name)) {
      if (strict) throw new Error('D24: filtro que o pdf-lib não decodifica');
      break;
    }
    out.push({ name, parms: p instanceof PDFDict ? p : undefined });
  }
  return out;
}

function makeX(st: Stage, emit: Emit, chunkSize?: number): Xform {
  if (st.name === 'FlateDecode') return flateX(emit, chunkSize);
  if (st.name === 'LZWDecode') {
    const ec = st.parms?.lookup(PDFName.of('EarlyChange'));
    return lzwX(emit, ec instanceof PDFNumber ? ec.asNumber() : 1);
  }
  if (st.name === 'ASCII85Decode') return ascii85X(emit);
  if (st.name === 'ASCIIHexDecode') return asciiHexX(emit);
  return runLengthX(emit);
}

/** Caminho assíncrono (ObjStm/XRef): Flate pelo DecompressionStream, as outras etapas pelas transformações acima. */
function pipeline(data: Uint8Array, chain: Stage[]): Chunks {
  let g: Chunks = fromBytes(data);
  for (const st of chain) {
    const prev = g;
    g = st.name === 'FlateDecode' ? flate(prev) : viaX(prev, emit => makeX(st, emit));
  }
  return g;
}

const OVER = new Error('D24: teto');
/**
 * A-09: medida SÍNCRONA, só conta (nada é guardado), para os streams que não são ObjStm/XRef. Sem async generator
 * nem DecompressionStream por stream: 20 mil streams pequenos caíram de ~10 s para ~1 s neste celular.
 * O teto vale igual: passou de `cap`, a cadeia para no mesmo bloco de 64 KB.
 */
function measureSync(data: Uint8Array, chain: Stage[], cap: number): { n: number; over: boolean } {
  let n = 0;
  let emit: Emit = c => { n += c.length; if (n > cap) throw OVER; };
  const xs: Xform[] = [];
  // bloco de saída proporcional à entrada (de 1 a 64 KB): com milhares de streams pequenos, alocar 64 KB para cada
  // um custava mais que a própria descompressão
  const chunk = Math.min(OUT, Math.max(1024, data.length * 8));
  for (let i = chain.length - 1; i >= 0; i--) {
    const t = makeX(chain[i], emit, chunk);
    xs.unshift(t);
    emit = c => { if (!t.done) t.push(c); };
  }
  try {
    xs[0].push(data);
    for (const t of xs) t.end();
  } catch (e) {
    if (e === OVER) return { n, over: true };
    throw e;
  }
  return { n, over: false };
}

/** Consome a cadeia só contando bytes (nada é guardado); para assim que passar de `cap`. */
async function drain(g: Chunks, cap: number): Promise<{ n: number; over: boolean }> {
  let n = 0;
  for await (const c of g) {
    n += c.length;
    if (n > cap) return { n, over: true }; // o "return" do for-await cancela todas as etapas
  }
  return { n, over: false };
}

/* ---------- troca do passo de object stream / xref stream do pdf-lib (vale para toda abertura) ---------- */

interface Special { ref: PDFRef; stream: PDFRawStream; objStm: boolean; decoded?: boolean }
interface BombState { limit: number; used: number; struct: number; over: boolean; overStruct: boolean; specials: Special[]; top?: Set<PDFRawStream> }
const newState = (limit: number): BombState => ({ limit, used: 0, struct: 0, over: false, overStruct: false, specials: [] });

/** Partes internas do PDFParser que a troca usa (iguais nas builds cjs e es do @cantoo/pdf-lib 2.3.2, versão fixa). */
interface ParserInternals {
  __d24?: BombState;
  context: PDFContext;
  shouldWaitForTick: () => boolean;
  parseIndirectObjectHeader(): PDFRef;
  skipWhitespaceAndComments(): void;
  parseObject(ref?: PDFRef): PDFObject;
  matchKeyword(k: number[]): boolean;
  parseDocument(): Promise<PDFContext>;
}
const ENDOBJ = [0x65, 0x6e, 0x64, 0x6f, 0x62, 0x6a];
const T_OBJSTM = PDFName.of('ObjStm'), T_XREF = PDFName.of('XRef'), K_TYPE = PDFName.of('Type');

function withoutFilters(dict: PDFDict): PDFDict {
  const d = dict.clone(dict.context);
  d.delete(PDFName.of('Filter')); d.delete(PDFName.of('DecodeParms'));
  return d;
}

/**
 * Decodifica um /ObjStm ou /XRef para o pdf-lib: mede primeiro (só conta, nada guardado), e só se couber no que
 * sobra do teto global E do teto da estrutura (A-10) decodifica de verdade. null = estourou (st.over).
 * A-10: a 2ª passada escreve direto num buffer do tamanho medido (sem guardar os pedaços e depois juntá-los, que
 * deixava o stream duas vezes na memória). Filtro que o pdf-lib não conhece: lança, como ele.
 */
async function decodeSpecial(stream: PDFRawStream, st: BombState): Promise<Uint8Array | null> {
  const chain = chainOf(stream.dict, true);
  if (!chain.length) return stream.contents;
  const global = st.limit - st.used, struct = STRUCT_LIMIT - st.struct;
  const cap = Math.min(global, struct);
  const m = await drain(pipeline(stream.contents, chain), cap);
  st.used += m.n; st.struct += m.n;
  if (m.over) { st.over = true; st.overStruct = struct < global; return null; }
  return fill(pipeline(stream.contents, chain), m.n);
}

/** Decodifica de novo uma cadeia já medida direto num buffer de `size` bytes (a mesma entrada dá a mesma saída). */
async function fill(g: Chunks, size: number): Promise<Uint8Array> {
  const out = new Uint8Array(size); let n = 0;
  for await (const c of g) {
    const m = Math.min(c.length, size - n);
    out.set(c.subarray(0, m), n); n += m;
    if (n >= size) break;
  }
  return n === size ? out : out.subarray(0, n);
}

const proto = PDFParser.prototype as unknown as ParserInternals & { __d24patched?: boolean; parseIndirectObject(): Promise<PDFRef> };
if (!proto.__d24patched) {
  proto.__d24patched = true;
  const origParseDocument = proto.parseDocument;
  // Mesmo corpo do PDFParser.parseIndirectObject do pdf-lib 2.3.2; muda só a decodificação de /ObjStm e /XRef.
  proto.parseIndirectObject = async function (this: ParserInternals): Promise<PDFRef> {
    const st = (this.__d24 ??= newState(BOMB_LIMIT));
    const ref = this.parseIndirectObjectHeader();
    this.skipWhitespaceAndComments();
    const object = this.parseObject(ref);
    this.skipWhitespaceAndComments();
    this.matchKeyword(ENDOBJ);
    if (object instanceof PDFRawStream) {
      const type = object.dict.lookup(K_TYPE);
      const objStm = type === T_OBJSTM;
      if (objStm || type === T_XREF) {
        const sp: Special = { ref, stream: object, objStm };
        st.specials.push(sp);
        if (st.over) return ref; // já estourou: nada mais é descomprimido
        const plain = await decodeSpecial(object, st);
        if (!plain) return ref;
        sp.decoded = plain !== object.contents;
        const clean = PDFRawStream.of(withoutFilters(object.dict), plain);
        if (objStm) await PDFObjectStreamParser.forStream(clean, this.shouldWaitForTick).parseIntoContext();
        else PDFXRefStreamParser.forStream(boundedXRef(clean)).parseIntoContext();
        return ref;
      }
      st.top?.add(object);
    }
    this.context.assign(ref, object);
    return ref;
  };
  proto.parseDocument = async function (this: ParserInternals): Promise<PDFContext> {
    const st = (this.__d24 ??= newState(BOMB_LIMIT));
    let ctx: PDFContext;
    try { ctx = await origParseDocument.call(this); } catch (e) { if (st.over) throw new Error(bombReason({ limit: st.limit, struct: st.overStruct })); throw e; }
    if (st.over) throw new Error(bombReason({ limit: st.limit, struct: st.overStruct }));
    return ctx;
  };
}

/* ---------- G10: xref stream com /Size ou /Index maiores que os dados ---------- */

/**
 * Teto de entradas lidas de UM xref stream. O PDFXRefStreamParser do pdf-lib cria um objeto por entrada declarada,
 * sem olhar se os dados existem (passado o fim, lê "undefined" e segue): /Size 2147483647 = 2³¹ objetos e o app
 * morre por falta de memória. Um PDF real com mais de 1 milhão de objetos não é viável num celular.
 */
export const MAX_XREF_ENTRIES = 1_000_000;

const intIn = (o: PDFObject | undefined, max: number) => {
  const n = o instanceof PDFNumber ? o.asNumber() : NaN;
  return Number.isInteger(n) && n >= 0 && n <= max ? n : undefined;
};

/**
 * Devolve o xref stream com /W, /Size e /Index limitados ao que os dados comportam (linhas inteiras de largura
 * soma(/W)) e a MAX_XREF_ENTRIES. Não recusa o arquivo: o pdf-lib não usa os deslocamentos da xref (lê o arquivo
 * em sequência) e o pdf.js tolera xref ruim, então cortar o excesso não muda o que se vê. Entradas com número ou
 * largura inválidos (negativos, fracionários, absurdos) também saem. Puro: não mexe no stream original.
 */
export function boundedXRef(stream: PDFRawStream): PDFRawStream {
  const d = stream.dict.clone(stream.dict.context);
  const ctx = d.context;
  const w = safeLookup(ctx, d.get(PDFName.of('W')));
  const widths = w instanceof PDFArray ? Array.from({ length: Math.min(w.size(), 3) }, (_, i) => intIn(safeLookup(ctx, w.get(i)), 8) ?? 0) : [];
  while (widths.length < 3) widths.push(0);
  const row = widths[0] + widths[1] + widths[2];
  let room = row ? Math.min(Math.floor(stream.contents.length / row), MAX_XREF_ENTRIES) : 0;
  const pairs: [number, number][] = [];
  const idx = safeLookup(ctx, d.get(PDFName.of('Index')));
  if (idx instanceof PDFArray) {
    for (let i = 0; i + 1 < idx.size() && room > 0; i += 2) {
      const first = intIn(safeLookup(ctx, idx.get(i)), 2 ** 31 - 1), len = intIn(safeLookup(ctx, idx.get(i + 1)), 2 ** 31 - 1);
      if (first === undefined || len === undefined) break; // daqui em diante as linhas já não casam com a lista
      const n = Math.min(len, room);
      pairs.push([first, n]); room -= n;
    }
  } else {
    const size = intIn(safeLookup(ctx, d.get(PDFName.of('Size'))), 2 ** 31 - 1) ?? 0;
    pairs.push([0, Math.min(size, room)]);
  }
  d.set(PDFName.of('W'), ctx.obj(widths));
  d.set(PDFName.of('Index'), ctx.obj(pairs.flat()));
  d.set(PDFName.of('Size'), PDFNumber.of(pairs.reduce((m, [f, n]) => Math.max(m, f + n), 0)));
  return PDFRawStream.of(d, stream.contents);
}

/* ---------- decifrar para medir (A-04) ---------- */

type Decrypt = (ref: PDFRef, data: Uint8Array) => Promise<Uint8Array>;

async function aesDecrypt(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  if (data.length < 32) return new Uint8Array(0);
  const body = data.subarray(16, 16 + ((data.length - 16) & ~15));
  const p = await aesCbcDecryptNoPad(key, data.subarray(0, 16), body);
  const pad = p[p.length - 1];
  return pad >= 1 && pad <= 16 && pad <= p.length ? p.subarray(0, p.length - pad) : p;
}

/** Chave por objeto (algoritmo 1 da norma) e método do /StmF. undefined = não dá para decifrar com essa senha. */
async function makeDecrypt(ctx: PDFContext, enc: PDFDict, password?: string): Promise<Decrypt | undefined> {
  try {
    const cd = readCipherDict(ctx, enc);
    const ck = await checkPassword(cd, password ?? '');
    if (!ck) return undefined;
    let method: 'rc4' | 'aes128' | 'aes256' | 'none' = cd.V === 5 ? 'aes256' : 'rc4';
    if (cd.V >= 4) {
      const stmf = nameOf(safeLookup(ctx, enc.get(PDFName.of('StmF')))) ?? 'Identity';
      if (stmf === 'Identity') method = 'none';
      else {
        const cf = safeLookup(ctx, enc.get(PDFName.of('CF')));
        const h = cf instanceof PDFDict ? safeLookup(ctx, cf.get(PDFName.of(stmf))) : undefined;
        const cfm = h instanceof PDFDict ? nameOf(safeLookup(ctx, h.get(PDFName.of('CFM')))) : undefined;
        if (cfm === 'None') method = 'none';
        else if (cfm === 'V2') method = 'rc4';
        else if (cfm === 'AESV2') method = 'aes128';
        else if (cfm === 'AESV3') method = 'aes256';
        else if (cfm !== undefined || cd.V !== 5) return undefined; // método desconhecido: o pdf-lib também não abre
      }
    }
    const key = ck.fileKey;
    return async (ref, data) => {
      if (method === 'none') return data;
      if (method === 'aes256') return aesDecrypt(key, data);
      const n = ref.objectNumber, g = ref.generationNumber;
      const extra = [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, g & 0xff, (g >> 8) & 0xff, ...(method === 'aes128' ? [0x73, 0x41, 0x6c, 0x54] : [])];
      const k = md5(cat(key, Uint8Array.from(extra))).subarray(0, Math.min(key.length + 5, 16));
      return method === 'rc4' ? rc4(k, data) : aesDecrypt(k, data);
    };
  } catch { return undefined; }
}

/** /Filter com /Crypt /Identity (ou /Crypt sem nome): o stream não é cifrado, mesmo num PDF cifrado. */
function cryptIdentity(dict: PDFDict): boolean {
  const ctx = dict.context;
  const F = safeLookup(ctx, dict.get(PDFName.of('Filter')));
  const P = safeLookup(ctx, dict.get(PDFName.of('DecodeParms')));
  const names = F instanceof PDFName ? [F] : F instanceof PDFArray ? Array.from({ length: F.size() }, (_, i) => safeLookup(ctx, F.get(i))) : [];
  return names.some((f, i) => {
    if (nameOf(f) !== 'Crypt') return false;
    const p = safeLookup(ctx, P instanceof PDFArray ? P.get(i) : P);
    const nm = p instanceof PDFDict ? nameOf(safeLookup(ctx, p.get(PDFName.of('Name')))) : undefined;
    return !nm || nm === 'Identity';
  });
}

/* ---------- medida completa ---------- */

export interface ScanResult {
  over: boolean;
  inflated: number;
  limit: number;
  /** a recusa veio do teto da estrutura (ObjStm/XRef, A-10), não do teto global */
  struct?: boolean;
  /** contexto do parse (o mesmo que o PDFDocument.load montaria sem decifrar); ausente se o parse falhou */
  ctx?: PDFContext;
}

/**
 * Faz o parse com o pdf-lib (com a troca acima, então os object streams já são medidos e limitados) e mede, com o
 * mesmo teto global: os object streams decifrados (se houver /Encrypt e a senha, ou a vazia, abrir) e todos os
 * outros streams (decifrados quando for o caso). Para no primeiro byte acima do teto, sem guardar o que mediu.
 * ObjStm/XRef: medida assíncrona e teto da estrutura (A-10). Demais streams: medida síncrona (A-09).
 */
export async function scanPdf(bytes: Uint8Array, limit = BOMB_LIMIT, password?: string): Promise<ScanResult> {
  const parser = PDFParser.forBytesWithOptions(bytes, 100, false, false, false) as unknown as ParserInternals;
  const st = newState(limit); st.top = new Set(); parser.__d24 = st;
  let ctx: PDFContext | undefined;
  try { ctx = await parser.parseDocument(); } catch { if (st.over) return { over: true, inflated: st.used, limit, struct: st.overStruct }; }
  const c = ctx ?? parser.context; // parse que falhou: mede o que deu para ler (a abertura vai recusar depois)
  let total = st.used;
  let struct = st.struct; // teto da estrutura do parse sem decifrar
  const fail = (s = false) => ({ over: true, inflated: total, limit, struct: s });
  /** mede um ObjStm/XRef contra o que sobra do teto global e do teto da estrutura */
  const measureStruct = async (data: Uint8Array, chain: Stage[]) => {
    const global = limit - total, rest = STRUCT_LIMIT - struct;
    const m = await drain(pipeline(data, chain), Math.min(global, rest));
    total += m.n; struct += m.n;
    return { ...m, struct: m.over && rest < global };
  };

  // /Filter indireto definido DEPOIS do object stream: na hora do parse o pdf-lib não o resolve (não expande), mas
  // com o arquivo todo lido ele resolve. Por cautela, mede também com o contexto completo (só conta).
  for (const sp of st.specials) {
    if (sp.decoded) continue;
    const chain = chainOf(sp.stream.dict, false);
    if (!chain.length) continue;
    const m = await measureStruct(sp.stream.contents, chain);
    if (m.over) return fail(m.struct);
  }

  const encObj = safeLookup(c, c.trailerInfo.Encrypt);
  const decrypt = encObj instanceof PDFDict ? await makeDecrypt(c, encObj, password) : undefined;
  if (decrypt) {
    // o pdf-lib refaz o parse decifrando: os object streams são descomprimidos de novo, agora com o texto claro
    // (outro parse, então o teto da estrutura recomeça)
    struct = 0;
    for (const sp of st.specials) {
      let chain: Stage[];
      try { chain = chainOf(sp.stream.dict, true); } catch { continue; } // o pdf-lib também não decodifica
      if (!chain.length) continue;
      const data = await decrypt(sp.ref, sp.stream.contents);
      const m = await measureStruct(data, chain);
      if (m.over) return fail(m.struct);
      if (!sp.objStm) continue;
      try {
        const plain = await fill(pipeline(data, chain), m.n); // já medido: cabe
        await PDFObjectStreamParser.forStream(PDFRawStream.of(withoutFilters(sp.stream.dict), plain)).parseIntoContext();
      } catch { /* object stream inválido: o pdf-lib também o descarta */ }
    }
  }
  const META = PDFName.of('Metadata');
  for (const [ref, obj] of c.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const chain = chainOf(obj.dict, false);
    if (!chain.length) continue;
    const variants: Uint8Array[] = [];
    if (decrypt && st.top.has(obj) && !cryptIdentity(obj.dict)) {
      variants.push(await decrypt(ref, obj.contents));
      // /EncryptMetadata false: o XMP pode estar em claro; mede também como está
      if (obj.dict.lookup(K_TYPE) === META) variants.push(obj.contents);
    } else variants.push(obj.contents);
    for (const data of variants) {
      const m = measureSync(data, chain, limit - total);
      total += m.n;
      if (m.over) return fail();
    }
  }
  return { over: false, inflated: total, limit, ctx };
}

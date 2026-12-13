/**
 * Fase C (C12, Nina): auxiliares dos leitores web (TXT, MD, HTML, EPUB). Puro: roda no worker e no node.
 * Sem DOM, sem innerHTML, sem rede. Nenhuma imagem é buscada: só `data:` de JPEG ou PNG passa.
 */
import type { Ctx, IdImagem, ImagemDoc, Trecho } from '../contrato.ts';
import { ConvertError, ehConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES } from '../limites.ts';
import { decodificarCp1252 } from './comum-word.ts';

/** Recuo (pontos) de cada nível de citação. */
export const RECUO_CITACAO = 18;

/** Resolve o `src` de uma imagem para o modelo; `undefined` quando não há imagem (o texto alternativo fica). */
export type ResolverImagem = (src: string) => Promise<ImagemDoc | undefined>;

/**
 * Texto do arquivo: BOM UTF-8 e UTF-16 (LE e BE) são respeitados. Sem BOM: UTF-8 estrito; se não for UTF-8 válido,
 * Windows-1252 (o que o Bloco de Notas do Windows gravava).
 */
export function decodificarTexto(b: Uint8Array): string {
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  const semBom = b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(semBom); }
  catch { return decodificarCp1252(semBom); }
}

/** Quebras de linha para `\n` (CRLF e CR soltos). */
export const normalizarFinais = (t: string): string => t.replace(/\r\n?/g, '\n');

/** Tira o que não pode ir ao PDF: controles (exceto tab e quebra de linha). */
export const limparControles = (t: string): string => t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');

// Entidades nomeadas mais comuns em HTML e em português. Desconhecida = fica como está.
const ENTIDADES = new Map<string, number>(Object.entries({
  amp: 0x26, lt: 0x3c, gt: 0x3e, quot: 0x22, apos: 0x27, nbsp: 0xa0, iexcl: 0xa1, cent: 0xa2, pound: 0xa3, curren: 0xa4,
  yen: 0xa5, brvbar: 0xa6, sect: 0xa7, uml: 0xa8, copy: 0xa9, ordf: 0xaa, laquo: 0xab, not: 0xac, shy: 0xad, reg: 0xae,
  macr: 0xaf, deg: 0xb0, plusmn: 0xb1, sup2: 0xb2, sup3: 0xb3, acute: 0xb4, micro: 0xb5, para: 0xb6, middot: 0xb7,
  cedil: 0xb8, sup1: 0xb9, ordm: 0xba, raquo: 0xbb, frac14: 0xbc, frac12: 0xbd, frac34: 0xbe, iquest: 0xbf,
  Agrave: 0xc0, Aacute: 0xc1, Acirc: 0xc2, Atilde: 0xc3, Auml: 0xc4, Aring: 0xc5, AElig: 0xc6, Ccedil: 0xc7,
  Egrave: 0xc8, Eacute: 0xc9, Ecirc: 0xca, Euml: 0xcb, Igrave: 0xcc, Iacute: 0xcd, Icirc: 0xce, Iuml: 0xcf, ETH: 0xd0,
  Ntilde: 0xd1, Ograve: 0xd2, Oacute: 0xd3, Ocirc: 0xd4, Otilde: 0xd5, Ouml: 0xd6, times: 0xd7, Oslash: 0xd8,
  Ugrave: 0xd9, Uacute: 0xda, Ucirc: 0xdb, Uuml: 0xdc, Yacute: 0xdd, THORN: 0xde, szlig: 0xdf, agrave: 0xe0,
  aacute: 0xe1, acirc: 0xe2, atilde: 0xe3, auml: 0xe4, aring: 0xe5, aelig: 0xe6, ccedil: 0xe7, egrave: 0xe8,
  eacute: 0xe9, ecirc: 0xea, euml: 0xeb, igrave: 0xec, iacute: 0xed, icirc: 0xee, iuml: 0xef, eth: 0xf0, ntilde: 0xf1,
  ograve: 0xf2, oacute: 0xf3, ocirc: 0xf4, otilde: 0xf5, ouml: 0xf6, divide: 0xf7, oslash: 0xf8, ugrave: 0xf9,
  uacute: 0xfa, ucirc: 0xfb, uuml: 0xfc, yacute: 0xfd, thorn: 0xfe, yuml: 0xff, OElig: 0x152, oelig: 0x153,
  Scaron: 0x160, scaron: 0x161, fnof: 0x192, circ: 0x2c6, tilde: 0x2dc, ensp: 0x2002, emsp: 0x2003, thinsp: 0x2009,
  ndash: 0x2013, mdash: 0x2014, lsquo: 0x2018, rsquo: 0x2019, sbquo: 0x201a, ldquo: 0x201c, rdquo: 0x201d,
  bdquo: 0x201e, dagger: 0x2020, Dagger: 0x2021, bull: 0x2022, hellip: 0x2026, permil: 0x2030, lsaquo: 0x2039,
  rsaquo: 0x203a, euro: 0x20ac, trade: 0x2122, larr: 0x2190, uarr: 0x2191, rarr: 0x2192, darr: 0x2193, harr: 0x2194,
}));

/**
 * Decodifica uma entidade SEM o `&` e o `;` (ex.: `amp`, `#233`, `#xE9`). Desconhecida ou fora do Unicode: `undefined`.
 * Surrogates e zero são recusados (viram U+FFFD).
 */
export function decodificarEntidade(corpo: string): string | undefined {
  if (corpo.charCodeAt(0) === 35 /* # */) {
    const hex = corpo.charCodeAt(1) === 120 || corpo.charCodeAt(1) === 88;
    const cp = hex ? parseInt(corpo.slice(2), 16) : parseInt(corpo.slice(1), 10);
    if (!(cp > 0 && cp <= 0x10ffff) || (cp >= 0xd800 && cp <= 0xdfff)) return '�';
    return String.fromCodePoint(cp);
  }
  const cp = ENTIDADES.get(corpo);
  return cp === undefined ? undefined : String.fromCodePoint(cp);
}

/** Troca todas as entidades de um texto. As desconhecidas ficam como estão. */
export function decodificarEntidades(t: string): string {
  if (t.indexOf('&') < 0) return t;
  return t.replace(/&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{1,31});/g, (m: string, corpo: string) => decodificarEntidade(corpo) ?? m);
}

/** Alfabeto base64 padrão (RFC 4648), na ordem que dá o valor de 0 a 63 de cada caractere. */
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Tabela inversa do alfabeto: código ASCII do caractere → valor de 0 a 63; -1 para o que não é base64. */
const TAB64 = new Int16Array(128).fill(-1);
for (let i = 0; i < B64.length; i++) TAB64[B64.charCodeAt(i)] = i;

/**
 * Base64 (com ou sem quebras e espaços) para bytes. `null` se for inválido ou passar do `teto` em bytes.
 * Como faz: cada 4 caracteres dão 3 bytes (por isso o teto em caracteres é o teto em bytes × 4/3). Aceita `=` só no fim;
 * junta 6 bits por caractere num acumulador e grava cada byte completo. Um caractere a mais que sobra (resto 1) é inválido.
 */
export function base64Para(texto: string, teto: number): Uint8Array | null {
  const limpo = texto.replace(/\s+/g, '');
  if (limpo.length === 0 || limpo.length > Math.ceil(teto / 3) * 4 + 4) return null;
  const pad = limpo.indexOf('=');
  const corpo = pad < 0 ? limpo : limpo.slice(0, pad);
  if (pad >= 0 && !/^=+$/.test(limpo.slice(pad))) return null;
  if (corpo.length % 4 === 1) return null;
  const tamanho = Math.floor(corpo.length * 3 / 4);
  if (tamanho > teto) return null;
  const out = new Uint8Array(tamanho);
  let o = 0, acc = 0, bits = 0;
  for (let i = 0; i < corpo.length; i++) {
    const code = corpo.charCodeAt(i);
    const v = code < 128 ? TAB64[code] : -1;
    if (v < 0) return null;
    acc = ((acc << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) { bits -= 8; out[o++] = (acc >> bits) & 0xff; }
  }
  return out;
}

/** Assinatura de JPEG ou PNG (os dois únicos formatos que entram sem decodificador). */
export function ehJpegOuPng(b: Uint8Array): boolean {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true;
  return b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
}

/**
 * Imagem embutida (`data:image/...;base64,`) → ImagemDoc pelo ctx (confere tetos e tira metadados).
 * Qualquer outro `src` (http, file, javascript:, caminho) NÃO é buscado: vira aviso e fica o texto alternativo.
 */
export async function imagemDeDados(src: string, ctx: Ctx, imagens: Map<IdImagem, ImagemDoc>): Promise<ImagemDoc | undefined> {
  const s = src.trim();
  const m = /^data:image\/[a-z0-9.+-]+(?:;[a-z0-9=._-]+)*;base64,/i.exec(s);
  if (!m) {
    if (s !== '') ctx.aviso('RECURSO_EXTERNO_IGNORADO');
    return undefined;
  }
  const bytes = base64Para(s.slice(m[0].length), LIMITES.imagem.bytes);
  if (!bytes || !ehJpegOuPng(bytes)) { ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return undefined; }
  let img: ImagemDoc;
  try { img = await ctx.imagem(bytes); }
  catch (err) {
    if (ehConvertError(err) && (err.codigo === 'NAO_SUPORTADO' || err.codigo === 'INVALIDO')) { ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return undefined; }
    throw err;
  }
  imagens.set(img.id, img);
  return img;
}

/** Resolvedor que só aceita `data:` (HTML e MD avulsos, que não têm pasta de apoio). */
export function resolverDeDados(ctx: Ctx, imagens: Map<IdImagem, ImagemDoc>): ResolverImagem {
  return (src: string) => imagemDeDados(src, ctx, imagens);
}

/** Campos de estilo que decidem se dois trechos seguidos podem ser juntados num só. */
const CHAVES_ESTILO = ['negrito', 'italico', 'sublinhado', 'riscado', 'sobrescrito', 'subscrito', 'tamanho', 'familia', 'link'] as const;

/** Diz se dois trechos têm o mesmo estilo: todos os campos de CHAVES_ESTILO iguais. */
function mesmoEstilo(a: Trecho, b: Trecho): boolean {
  for (const k of CHAVES_ESTILO) if (a[k] !== b[k]) return false;
  return true;
}

/** Junta trechos seguidos com o mesmo estilo e tira os vazios. */
export function juntarTrechos(ts: Trecho[]): Trecho[] {
  const out: Trecho[] = [];
  for (const t of ts) {
    if (t.texto === '') continue;
    const ult = out[out.length - 1];
    if (ult && mesmoEstilo(ult, t)) ult.texto += t.texto;
    else out.push({ ...t });
  }
  return out;
}

/**
 * Espaços das bordas de um parágrafo: sai o espaço antes de quebra forçada, o espaço repetido entre trechos colados
 * e o espaço no início e no fim. Não mexe no conteúdo dos trechos.
 */
export function limparBordas(ts: Trecho[]): Trecho[] {
  const r: Trecho[] = [];
  let ultimo = '\n';
  for (const t of ts) {
    let s = t.texto.replace(/[ \t]*\n[ \t]*/g, '\n');
    if (ultimo === ' ' || ultimo === '\n') s = s.replace(/^ +/, '');
    if (s === '') continue;
    r.push({ ...t, texto: s });
    ultimo = s[s.length - 1];
  }
  const fim = r[r.length - 1];
  if (fim) {
    fim.texto = fim.texto.replace(/ +$/, '');
    if (fim.texto === '') r.pop();
  }
  return r;
}

/**
 * Caminho de um recurso DENTRO do pacote (EPUB), vindo de um arquivo de manifesto: recusa '..', absoluto, esquema
 * e barra invertida. Lança INVALIDO. (Caminhos relativos de capítulo são resolvidos com resolverNoPacote, em zip/ler.ts.)
 */
export function caminhoSeguro(alvo: string): string {
  const invalido = (): never => { throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura); };
  if (typeof alvo !== 'string' || alvo.length === 0 || alvo.length > 1024) invalido();
  if (/^[a-z][a-z0-9+.-]*:/i.test(alvo) || alvo.startsWith('/') || alvo.includes('\\') || /[\u0000-\u001f]/.test(alvo)) invalido();
  let c = alvo.split(/[?#]/)[0];
  try { c = decodeURIComponent(c); } catch { invalido(); }
  if (/[\\\u0000-\u001f]/.test(c) || c.startsWith('/')) invalido();
  const partes = c.split('/');
  for (const p of partes) if (p === '..') invalido();
  return partes.filter(p => p !== '' && p !== '.').join('/');
}


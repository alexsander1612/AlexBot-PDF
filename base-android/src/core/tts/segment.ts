/**
 * Leitura em voz (D18): texto de uma página do pdf.js → frases para o motor de voz. Puro (sem DOM): testado em tests/tts.test.ts.
 *
 * Parte do PageText da busca (core/pdf/search.ts), então cada frase guarda a faixa [start, end) em `PageText.str`
 * e o `rangeRects()` da busca dá o realce sem conta nova. O texto falado (`text`) é limpo à parte:
 * - une a palavra hifenizada no fim da linha ("contra-" + "tante" → "contratante");
 * - desfaz ligaduras (ﬁ → fi), tira hífen invisível e troca pontilhados de sumário ("Introdução ...... 5") por uma pausa;
 * - corta em . ! ? … seguidos de maiúscula, número ou aspas, mas não depois de abreviação (Sr., art., nº, pág.),
 *   de inicial ("J. Silva"), nem em número (3,5 · 1.000 · 2.1);
 * - linha curta sem pontuação seguida de maiúscula (título) e linha de sumário viram frase própria;
 * - frase com mais de MAX_SENTENCE caracteres é cortada em ; : , ou espaço;
 * - cabeçalho e rodapé repetidos (findBoilerplate) e número de página sozinho na borda da página não são lidos.
 */
import type { PageText } from '../pdf/search.ts';
import type { Rect } from '../edit/ops.ts';

export interface Sentence {
  pageIndex: number;
  /** faixa [start, end) em PageText.str (para o realce) */
  start: number; end: number;
  /** o que o motor de voz fala */
  text: string;
  /** retângulos no espaço do PDF (preenchidos por quem tem o PageText; ver source.ts) */
  rects?: Rect[];
}
export interface Line { start: number; end: number; text: string }
type PageTextLike = Pick<PageText, 'str' | 'items'>;

export const MAX_SENTENCE = 300;
const MIN_CUT = 60;

/** Abreviações comuns em português (sem o ponto, minúsculas): depois delas o ponto não encerra a frase. */
const ABBR = new Set([
  'sr', 'sra', 'srs', 'sras', 'srta', 'dr', 'dra', 'drs', 'dras', 'prof', 'profa', 'profs', 'exmo', 'exma', 'ilmo', 'ilma', 'sto', 'sta', 'jr',
  'art', 'arts', 'inc', 'incs', 'par', 'al', 'cap', 'caps', 'fig', 'figs', 'tab', 'vol', 'vols', 'ed', 'eds', 'p', 'pp', 'pag', 'pág', 'pags', 'págs',
  'n', 'nº', 'no', 'nos', 'núm', 'num', 'ex', 'obs', 'cf', 'vs', 'aprox', 'min', 'máx', 'max', 'tel', 'av', 'dept', 'depto', 'séc', 'sec', 'ltda', 'cia',
  'doc', 'docs', 'proc', 'dec', 'reg', 'ref', 'refs', 'op', 'cit', 'ibid', 'id', 'trad', 'org', 'orgs', 'coord', 'apud', 'et',
  'jan', 'fev', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez',
]);

const COMBINING = /[̀-ͯ]/g;
const isWs = (c: string) => /\s/.test(c);
const isLetter = (c: string) => /\p{L}/u.test(c);
const isLower = (c: string) => /\p{Ll}/u.test(c);
const isUpperOrDigit = (c: string) => /[\p{Lu}\p{N}]/u.test(c);
const TERMINAL = '.!?…';
const CLOSERS = ')]"\'»”’';
const OPENERS = '"\'“«([–—•¿¡';
const LEADER = '.·_…-–—';
/** Linha de sumário: pontilhado (4+ sinais, com ou sem espaço) e talvez o número da página no fim. */
const TOC_LINE = /(?:[.·_…] ?){4,}\s*[\divxlc]{0,6}$/i;
const BULLET = /^[•▪◦●■□►‣∙]\s*|^[-–—]\s+/;

/** Chave para comparar linhas entre páginas: sem acento, minúscula, números viram '#', espaços colapsados. */
export function lineKey(text: string): string {
  return text.normalize('NFKD').replace(COMBINING, '').toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
}

/** Linha que é só o número da página ("12", "- 12 -", "Página 3 de 10", "3/10", "iv"). */
export function isPageNumberLine(text: string): boolean {
  const t = text.trim();
  return /^(p(á|a)g(ina)?\.?\s*)?[-–—\s]*\d{1,4}[-–—\s]*((de|\/|of)\s*\d{1,4})?$/i.test(t) || /^[ivxlc]{1,6}$/i.test(t);
}

/** Linhas da página: o buildPageText põe um espaço depois de cada item com fim de linha, então há quebra onde há buraco entre itens. */
export function splitLines(pt: PageTextLike): Line[] {
  const lines: Line[] = [];
  let s = -1;
  for (let k = 0; k < pt.items.length; k++) {
    const it = pt.items[k];
    if (s < 0) s = it.start;
    const next = pt.items[k + 1];
    if (!next || next.start > it.end) {
      const text = pt.str.slice(s, it.end);
      if (text.trim()) lines.push({ start: s, end: it.end, text });
      s = -1;
    }
  }
  return lines;
}

/** Até 2 linhas do topo e 2 do pé de cada página: é onde ficam cabeçalho e rodapé. */
function edgeKeys(lines: Line[]): string[] {
  const ks = new Set<string>();
  const n = lines.length;
  for (let i = 0; i < n; i++) if (i < 2 || i >= n - 2) ks.add(lineKey(lines[i].text));
  return [...ks];
}

/**
 * Cabeçalhos e rodapés: chaves de linha que aparecem na borda de pelo menos 3 páginas e de 40 % da amostra
 * (40 % cobre cabeçalho diferente em página par e ímpar). Amostra com menos de 3 páginas não acha nada.
 */
export function findBoilerplate(pages: Line[][]): Set<string> {
  const count = new Map<string, number>();
  for (const lines of pages) for (const k of edgeKeys(lines)) if (k && k.length <= 160) count.set(k, (count.get(k) ?? 0) + 1);
  const min = Math.max(3, Math.ceil(pages.length * 0.4));
  const out = new Set<string>();
  for (const [k, c] of count) if (c >= min) out.add(k);
  return out;
}

/** Fluxo de caracteres falados com o índice de origem em PageText.str de cada um. '\n' marca fim de frase forçado. */
interface Stream { s: string[]; m: number[] }

function emitText(st: Stream, str: string, from: number, to: number) {
  let i = from;
  while (i < to) {
    const cp = str.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    const len = ch.length;
    if (ch === '­') { i += len; continue; }                       // hífen invisível
    if (isWs(ch)) { pushSpace(st, i); i += len; continue; }
    const out = cp >= 0xfb00 && cp <= 0xfb4f ? ch.normalize('NFKC') : ch;   // só ligaduras (º e ª ficam)
    for (const c of out) { st.s.push(c); st.m.push(i); }
    i += len;
  }
}
function pushSpace(st: Stream, at: number) {
  const last = st.s[st.s.length - 1];
  if (st.s.length && last !== ' ' && last !== '\n') { st.s.push(' '); st.m.push(at); }
}
function trimEnd(st: Stream) {
  while (st.s.length && (st.s[st.s.length - 1] === ' ' || st.s[st.s.length - 1] === '\n')) { st.s.pop(); st.m.pop(); }
}

/** Troca pontilhado/sublinhado de 4+ caracteres (com ou sem espaços entre eles) por um espaço. */
function collapseLeaders(st: Stream): Stream {
  const { s, m } = st;
  const o: Stream = { s: [], m: [] };
  let i = 0;
  while (i < s.length) {
    if (LEADER.includes(s[i])) {
      let j = i, cnt = 0;
      while (j < s.length && (LEADER.includes(s[j]) || (s[j] === ' ' && cnt > 0 && j + 1 < s.length && LEADER.includes(s[j + 1])))) { if (s[j] !== ' ') cnt++; j++; }
      if (cnt >= 4) {
        const last = o.s[o.s.length - 1];
        if (o.s.length && last !== ' ' && last !== '\n') { o.s.push(' '); o.m.push(m[i]); }
        i = j;
        while (i < s.length && s[i] === ' ') i++;
        continue;
      }
    }
    o.s.push(s[i]); o.m.push(m[i]); i++;
  }
  return o;
}

/** Palavra imediatamente antes da posição i (letras, º e ª). */
function wordBefore(s: string[], i: number): string {
  let j = i - 1, w = '';
  while (j >= 0 && (isLetter(s[j]) || /\d/.test(s[j]))) { w = s[j] + w; j--; }
  return w;
}

/** Faixas [a, b) de frases no fluxo. */
function sentenceRanges(s: string[]): [number, number][] {
  const out: [number, number][] = [];
  const n = s.length;
  let a = 0;
  for (let i = 0; i < n; i++) {
    const c = s[i];
    if (c === '\n') { out.push([a, i]); a = i + 1; continue; }
    if (!TERMINAL.includes(c)) continue;
    let j = i + 1;
    while (j < n && TERMINAL.includes(s[j])) j++;
    while (j < n && CLOSERS.includes(s[j])) j++;
    if (j >= n) break;                                                   // o fim fecha a última frase
    if (s[j] !== ' ' && s[j] !== '\n') continue;                         // "3.5", "www.site.com", "a.m."
    if (s[j] === '\n') { out.push([a, j]); a = j + 1; i = j; continue; }
    const next = s[j + 1];
    if (next === undefined) break;
    if (!(isUpperOrDigit(next) || OPENERS.includes(next))) continue;     // "etc. e", "fl. 3"? segue
    if (c === '.' && j === i + 1) {
      const w = wordBefore(s, i);
      const lw = w.toLowerCase();
      if (ABBR.has(lw)) continue;                                        // Sr. Silva, art. 5º
      if (w.length === 1 && /\p{Lu}/u.test(w)) continue;                 // J. Silva
      if (/^[\d.\s]+$/.test(s.slice(a, i).join(''))) continue;           // "1. Introdução", "2.1. Objeto"
    }
    out.push([a, j]);
    a = j + 1;
    i = j;
  }
  if (a < n) out.push([a, n]);
  return out;
}

/** Corta uma faixa longa em pedaços de até MAX_SENTENCE, preferindo ; : depois , e por fim espaço. */
function splitLong(s: string[], a: number, b: number): [number, number][] {
  const out: [number, number][] = [];
  while (b - a > MAX_SENTENCE) {
    let cut = -1;
    for (const marks of [';:', ',', ' ']) {
      for (let k = a + MAX_SENTENCE - 1; k >= a + MIN_CUT; k--) {
        if (marks === ' ' ? s[k] === ' ' : (marks.includes(s[k]) && s[k + 1] === ' ')) { cut = marks === ' ' ? k : k + 1; break; }
      }
      if (cut > 0) break;
    }
    if (cut < 0) cut = a + MAX_SENTENCE;                                 // palavra gigante: corta seco
    out.push([a, cut]);
    a = cut;
    while (a < b && s[a] === ' ') a++;
  }
  if (a < b) out.push([a, b]);
  return out;
}

/**
 * Frases de uma página. `boiler` = chaves de findBoilerplate (cabeçalho/rodapé), só descartadas na borda da página.
 */
export function segmentPage(pt: PageTextLike, pageIndex: number, boiler: ReadonlySet<string> = new Set()): Sentence[] {
  const all = splitLines(pt);
  const n = all.length;
  const lines = all.filter((l, i) => {
    const edge = i < 2 || i >= n - 2;
    return !(edge && (boiler.has(lineKey(l.text)) || isPageNumberLine(l.text)));
  });
  if (!lines.length) return [];
  const lens = lines.map(l => l.text.trim().length).sort((x, y) => x - y);
  const median = lens[Math.floor(lens.length / 2)];
  const shortLen = Math.min(60, median * 0.6);

  let st: Stream = { s: [], m: [] };
  let prev: string | null = null;
  for (const l of lines) {
    const t = l.text.trim();
    if (prev !== null) {
      const firstCh = t[0];
      const p = prev.trimEnd();
      const hy = p.length > 1 && (p.endsWith('-') || p.endsWith('­')) && isLetter(p[p.length - 2]);
      if (hy && isLower(firstCh)) {
        trimEnd(st);
        if (st.s[st.s.length - 1] === '-') { st.s.pop(); st.m.pop(); }   // "contra-" + "tante"
      } else if (TOC_LINE.test(p) || (/\d$/.test(p) && /^\d+(\.\d+)*\.?\s/.test(t))) {
        trimEnd(st);                                                     // linha de sumário ("Introdução ..... 5") ou item numerado
        if (st.s.length) { st.s.push('\n'); st.m.push(l.start); }
      } else if (p.length < shortLen && !/[,;:(\-–—]$/.test(p) && !TERMINAL.includes(p[p.length - 1]) && isUpperOrDigit(firstCh)) {
        trimEnd(st);
        if (st.s.length) { st.s.push('\n'); st.m.push(l.start); }       // título: frase própria
      } else {
        pushSpace(st, l.start);
      }
    }
    emitText(st, pt.str, l.start, l.end);
    prev = t;
  }
  trimEnd(st);
  st = collapseLeaders(st);

  const out: Sentence[] = [];
  const { s, m } = st;
  for (const [ra, rb] of sentenceRanges(s)) {
    for (let [a, b] of splitLong(s, ra, rb)) {
      while (a < b && (s[a] === ' ' || s[a] === '\n')) a++;
      while (b > a && (s[b - 1] === ' ' || s[b - 1] === '\n')) b--;
      if (a >= b) continue;
      const text = s.slice(a, b).join('').replace(/\n/g, ' ').replace(BULLET, '').trim();
      if (!/[\p{L}\p{N}]/u.test(text)) continue;
      const last = m[b - 1];
      const cp = pt.str.codePointAt(last) ?? 0;
      out.push({ pageIndex, start: m[a], end: last + (cp > 0xffff ? 2 : 1), text });
    }
  }
  return out;
}

/** Índice da frase que contém o offset (ou a primeira depois dele); -1 se não houver. */
export function sentenceAt(list: readonly Sentence[], offset: number): number {
  for (let i = 0; i < list.length; i++) if (list[i].end > offset) return i;
  return -1;
}

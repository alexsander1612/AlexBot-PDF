/**
 * Fase C (C12, Nina): leitor de Markdown → DocModel 'fluxo'. Próprio, sem biblioteca. RODA NO WORKER.
 *
 * Subconjunto do CommonMark, com tabelas do GFM:
 *  - blocos: títulos (`#` e sublinhados `===`/`---`), parágrafos, citações (recuo), listas (aninhadas viram itens
 *    com nível), código cercado (``` ou ~~~) e código recuado, tabelas com alinhamento. Linha horizontal não gera bloco;
 *  - linha: *itálico*, _itálico_, **negrito**, __negrito__, ~~riscado~~, `código`, [texto](url "título"),
 *    [texto][id], [id] com definição [id]: url, <https://...>, <a@b.c>, escapes com \, entidades (&amp; &eacute;),
 *    quebra forçada (dois espaços ou \ no fim da linha);
 *  - HTML embutido NÃO é interpretado: aparece como texto, do jeito que foi escrito;
 *  - link só se for seguro (http, https, mailto); imagem só se for `data:` de JPEG ou PNG. Nada é buscado.
 * Tetos: profundidade de citação/lista e de colchetes; mais de 2 000 marcadores de ênfase numa linha viram texto.
 */
import type { Alinhamento, Bloco, Celula, Ctx, DocModel, Figura, ImagemDoc, Leitor, Lista, Tabela, Trecho } from '../contrato.ts';
import { linkSeguro } from '../contrato.ts';
import { reconhecer } from '../formatos.ts';
import { conferirTamanho } from '../limites.ts';
import { docVazio, PAGINA_A4 } from '../modelo.ts';
import { decodificarEntidade, decodificarTexto, juntarTrechos, limparBordas, limparControles, normalizarFinais, RECUO_CITACAO, resolverDeDados } from './comum-web.ts';
import type { ResolverImagem } from './comum-web.ts';

/** Profundidade máxima de citações e listas aninhadas: além disso o bloco vira parágrafo simples, sem estrutura. */
const MAX_PROF = 64;
/** Profundidade máxima de colchetes, links e imagens aninhados dentro de uma linha: além disso vira texto. */
const MAX_PROF_LINHA = 20;
/** Mais de 2000 marcadores de ênfase numa linha: nenhum é resolvido, e todos viram texto. */
const MAX_MARCADORES = 2000;
/** A cada 256 passos de bloco o leitor cede o processador, para a tela não travar. */
const CEDER_A_CADA = 256;
/** Tamanho (caracteres) do trecho olhado para autolink de URL (<esquema:...>) e de e-mail (<a@b.c>). */
const MAX_TAMANHO_AUTOLINK = 2100;
const MAX_TAMANHO_EMAIL = 400;
/** Recuo (espaços) de código recuado, e quantos espaços vale um tab convertido. */
const RECUO_CODIGO = 4;
const TAMANHO_TAB = 4;
/** Figura sem tamanho no texto: o tamanho em pixels a 96 dpi vira pontos (72/96 = 0,75). */
const PT_POR_PX = 0.75;
/** Regra dos três (CommonMark): com um marcador que abre ou fecha, se a soma das marcas originais é múltipla de 3 o par não casa, salvo se as duas origens são múltiplas de 3. */
const REGRA_DOS_TRES = 3;
/** Marcas consumidas por par: negrito 2, itálico 1, riscado (~~) 2. */
const MARCAS_NEGRITO = 2;
const MARCAS_ITALICO = 1;
const MARCAS_RISCADO = 2;
/** Título pelo sublinhado: linha de = é nível 1; linha de - é nível 2. */
const NIVEL_SETEXT_IGUAL = 1;
const NIVEL_SETEXT_TRACO = 2;
/** Espaços depois do marcador de item: mais de 4 contam como código, e o conteúdo começa 1 espaço depois do marcador. */
const ESPACOS_MAX_ITEM = 4;

/** Título com # (de um a seis), com espaço opcional depois do fechamento. */
const RE_ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*)|$)/;
/** Abertura de código cercado (três ou mais crases ou til), com até 3 espaços de recuo; captura a marca. */
const RE_FENCE_ABRE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
/** Fechamento de código cercado: a mesma marca sozinha na linha (só espaços depois). */
const RE_FENCE_FECHA = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
/** Linha horizontal: três ou mais de *, - ou _, com ou sem espaços. Não gera bloco. */
const RE_HR = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
/** Sublinhado de título: linha só de = ou só de -. */
const RE_SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;
/** Início de citação: sinal de maior com até 3 espaços antes. */
const RE_QUOTE = /^ {0,3}>/;
/** Item de lista: marcador (-, + ou *) ou número seguido de ponto ou parêntese. Captura o recuo, a marca, os espaços e o resto. */
const RE_ITEM = /^( {0,3})([-+*]|\d{1,9}[.)])(?:([ \t]+)(.*)|$)/;
/** Linha separadora de tabela (---, :--, --: e :-:), com barras opcionais nas pontas. */
const RE_DELIM = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
/** Definição de link [rótulo]: url, com título opcional entre aspas ou parênteses. */
const RE_DEF = /^ {0,3}\[((?:[^\]\\]|\\.)+)\]:[ \t]*(<[^<>\n]*>|[^\s<]\S*)(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*$/;
/** Pontuação ASCII que pode ser escapada com barra invertida (o escape some e o caractere fica). */
const PONTUACAO = new Set('!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~'.split(''));
/** Caracteres que podem começar uma marcação na linha. O resto é copiado de uma vez, para não andar caractere por caractere. */
const ESPECIAIS = new Set(['\\', '`', '*', '_', '~', '[', '!', '<', '&', '\n']);

/** Item de uma lista do modelo. */
type ItemLista = Lista['itens'][number];
/** Definições de link: rótulo normalizado para a URL. */
type Defs = Map<string, string>;
/** Contexto do leitor de Markdown: definições, ctx, resolvedor de imagens e contador de passos (para ceder). */
interface Mdc { defs: Defs; ctx: Ctx; resolver: ResolverImagem; passos: number }
/** Ênfase de um trecho: negrito, itálico e riscado. */
interface Flags { negrito?: boolean; italico?: boolean; riscado?: boolean }
/** Nó de uma linha antes de virar trecho: texto, código, quebra, imagem ou marcador de ênfase ainda não resolvido (del, com a contagem de marcas). */
type NoLinha =
  | { k: 'txt'; s: string; st: Flags; link?: string }
  | { k: 'mono'; s: string; st: Flags; link?: string }
  | { k: 'quebra' }
  | { k: 'img'; alt: string; src: string }
  | { k: 'del'; ch: string; n: number; orig: number; abre: boolean; fecha: boolean; morto: boolean; st: Flags };

/** Diz se a linha está vazia ou só tem espaços e tabs. */
const vazia = (l: string): boolean => /^[ \t]*$/.test(l);
/** Rótulo de link normalizado: sem espaços nas pontas, espaços internos únicos e minúsculas, para comparar. */
const normRotulo = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();
/** Diz se o caractere é espaço. Fora do texto (início ou fim) conta como espaço. */
const ehEspaco = (c: string | undefined): boolean => c === undefined || /\s/.test(c);
/** Diz se o caractere é pontuação ou símbolo Unicode (classes P e S). */
const ehPontuacao = (c: string | undefined): boolean => c !== undefined && /[\p{P}\p{S}]/u.test(c);

/** Quantos espaços iniciais tem a linha (tab já foi trocado por espaços). */
function indentoDe(l: string): number {
  let n = 0;
  while (n < l.length && l[n] === ' ') n++;
  return n;
}

/** Tira até w espaços do começo da linha, sem passar do que ela tem. */
function removerIndent(l: string, w: number): string {
  let k = 0;
  while (k < w && l[k] === ' ') k++;
  return l.slice(k);
}

/** Definições `[id]: url` (fora de código cercado, só no começo de um bloco). As linhas usadas viram vazias. */
function extrairDefinicoes(linhas: string[]): Defs {
  const defs: Defs = new Map();
  let inicioDeBloco = true;
  let cerca: string | null = null;
  for (let i = 0; i < linhas.length; i++) {
    const l = linhas[i];
    const c = /^ {0,3}(`{3,}|~{3,})/.exec(l);
    if (cerca !== null) {
      if (RE_FENCE_FECHA.test(l) && l.trim()[0] === cerca[0] && l.trim().length >= cerca.length) cerca = null;
      inicioDeBloco = false;
      continue;
    }
    if (c && !(c[1][0] === '`' && l.slice(c[0].length).includes('`'))) { cerca = c[1]; inicioDeBloco = false; continue; }
    const m = inicioDeBloco ? RE_DEF.exec(l) : null;
    if (m) {
      let url = m[2];
      if (url.startsWith('<')) url = url.slice(1, -1);
      const rotulo = normRotulo(m[1]);
      if (!defs.has(rotulo)) defs.set(rotulo, url);
      linhas[i] = '';
      continue;
    }
    inicioDeBloco = vazia(l);
  }
  return defs;
}

// ───────── linha: ênfase, código, links, imagens ─────────

/** Quantos caracteres iguais a ch seguidos existem a partir de p. */
function contar(s: string, p: number, ch: string): number {
  let q = p;
  while (q < s.length && s[q] === ch) q++;
  return q - p;
}

/** Posição do fechamento de `run` crases exatas, a partir de `de`; -1 se não houver. */
function fechamentoDeCodigo(s: string, de: number, run: number): number {
  let q = de;
  for (;;) {
    const k = s.indexOf('`', q);
    if (k < 0) return -1;
    const r = contar(s, k, '`');
    if (r === run) return k;
    q = k + r;
  }
}

/** Destino de um link `(url "título")`, começando depois do `(`. */
function lerDestino(s: string, p: number): { url: string; fim: number } | null {
  while (p < s.length && /\s/.test(s[p])) p++;
  let url = '';
  if (s[p] === '<') {
    const f = s.indexOf('>', p + 1);
    if (f < 0) return null;
    const dentro = s.slice(p + 1, f);
    if (/[\n<]/.test(dentro)) return null;
    url = dentro;
    p = f + 1;
  } else {
    const ini = p;
    let d = 0;
    while (p < s.length) {
      const ch = s[p];
      if (ch === '\\') { p += 2; continue; }
      if (/\s/.test(ch)) break;
      if (ch === '(') d++;
      else if (ch === ')') { if (d === 0) break; d--; }
      p++;
    }
    if (d !== 0) return null;
    url = s.slice(ini, Math.min(p, s.length));
  }
  while (p < s.length && /\s/.test(s[p])) p++;
  if (s[p] === '"' || s[p] === "'" || s[p] === '(') {
    const fechaAspas = s[p] === '(' ? ')' : s[p];
    const f = s.indexOf(fechaAspas, p + 1);
    if (f < 0) return null;
    p = f + 1;
    while (p < s.length && /\s/.test(s[p])) p++;
  }
  if (s[p] !== ')') return null;
  return { url: url.replace(/\\(.)/g, '$1'), fim: p + 1 };
}

/** Resultado de ler um link ou imagem: onde termina, o texto e a URL. */
interface Ligacao { fim: number; texto: string; url: string }

/** Link ou imagem começando no `[` de `p`: `[t](u)`, `[t][id]`, `[t][]`, `[t]`. `null` se não for link. */
function lerLigacao(s: string, p: number, defs: Defs): Ligacao | null {
  let d = 0, q = p + 1;
  for (; q < s.length; q++) {
    const ch = s[q];
    if (ch === '\\') { q++; continue; }
    if (ch === '[') d++;
    else if (ch === ']') { if (d === 0) break; d--; }
  }
  if (q >= s.length) return null;
  const texto = s.slice(p + 1, q);
  const apos = q + 1;
  if (s[apos] === '(') {
    const r = lerDestino(s, apos + 1);
    return r ? { fim: r.fim, texto, url: r.url } : null;
  }
  if (s[apos] === '[') {
    const f = s.indexOf(']', apos + 1);
    if (f > 0) {
      const rotulo = s.slice(apos + 1, f).trim() === '' ? texto : s.slice(apos + 1, f);
      const url = defs.get(normRotulo(rotulo));
      if (url !== undefined) return { fim: f + 1, texto, url };
      return null;
    }
  }
  const url = defs.get(normRotulo(texto));
  return url !== undefined ? { fim: q + 1, texto, url } : null;
}

/**
 * Quebra a linha (texto já sem `\n` de parágrafo, mas com `\n` de quebra) em nós: texto, código, links, imagens e
 * marcadores de ênfase. Os marcadores são resolvidos aqui mesmo; o que sobra vira texto.
 */
function linhaParaNos(s: string, defs: Defs, prof: number): NoLinha[] {
  const nos: NoLinha[] = [];
  let buf = '';
  const flush = (): void => { if (buf !== '') { nos.push({ k: 'txt', s: buf, st: {} }); buf = ''; } };
  const n = s.length;
  let p = 0;
  while (p < n) {
    const c = s[p];
    if (!ESPECIAIS.has(c)) {
      let q = p + 1;
      while (q < n && !ESPECIAIS.has(s[q])) q++;
      buf += s.slice(p, q);
      p = q;
      continue;
    }
    if (c === '\\') {
      const d = s[p + 1];
      if (d === '\n') {
        flush();
        nos.push({ k: 'quebra' });
        p += 2;
        while (s[p] === ' ') p++;
        continue;
      }
      if (d !== undefined && PONTUACAO.has(d)) { buf += d; p += 2; continue; }
      buf += '\\';
      p++;
      continue;
    }
    if (c === '`') {
      const run = contar(s, p, '`');
      const fim = fechamentoDeCodigo(s, p + run, run);
      if (fim >= 0) {
        flush();
        let codigo = s.slice(p + run, fim).replace(/\n/g, ' ');
        if (/^ .*[^ ].* $/.test(codigo)) codigo = codigo.slice(1, -1);
        nos.push({ k: 'mono', s: codigo, st: {} });
        p = fim + run;
      } else {
        buf += s.slice(p, p + run);
        p += run;
      }
      continue;
    }
    if (c === '*' || c === '_' || c === '~') {
      const run = contar(s, p, c);
      if (c === '~' && run !== 2) { buf += s.slice(p, p + run); p += run; continue; }
      const antes = p > 0 ? s[p - 1] : undefined;
      const depois = p + run < n ? s[p + run] : undefined;
      const esq = !ehEspaco(depois) && (!ehPontuacao(depois) || ehEspaco(antes) || ehPontuacao(antes));
      const dir = !ehEspaco(antes) && (!ehPontuacao(antes) || ehEspaco(depois) || ehPontuacao(depois));
      const abre = c === '_' ? esq && (!dir || ehPontuacao(antes)) : esq;
      const fecha = c === '_' ? dir && (!esq || ehPontuacao(depois)) : dir;
      if (abre || fecha) {
        flush();
        nos.push({ k: 'del', ch: c, n: run, orig: run, abre, fecha, morto: false, st: {} });
      } else {
        buf += s.slice(p, p + run);
      }
      p += run;
      continue;
    }
    if (c === '!' && s[p + 1] === '[' && prof < MAX_PROF_LINHA) {
      const r = lerLigacao(s, p + 1, defs);
      if (r) {
        flush();
        nos.push({ k: 'img', alt: textoSimples(linhaParaNos(r.texto, defs, prof + 1)), src: r.url });
        p = r.fim;
        continue;
      }
    }
    if (c === '[' && prof < MAX_PROF_LINHA) {
      const r = lerLigacao(s, p, defs);
      if (r) {
        flush();
        const seguro = linkSeguro(r.url);
        const filhos = linhaParaNos(r.texto, defs, prof + 1);
        if (seguro) for (const f of filhos) if ((f.k === 'txt' || f.k === 'mono') && f.link === undefined) f.link = seguro;
        nos.push(...filhos);
        p = r.fim;
        continue;
      }
    }
    if (c === '<') {
      const mU = /^<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>/.exec(s.slice(p, p + MAX_TAMANHO_AUTOLINK));
      const mE = mU ? null : /^<([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)>/.exec(s.slice(p, p + MAX_TAMANHO_EMAIL));
      const m = mU ?? mE;
      if (m) {
        flush();
        const url = m[1];
        const link = linkSeguro(mU ? url : `mailto:${url}`);
        const no: NoLinha = { k: 'txt', s: url, st: {} };
        if (link) no.link = link;
        nos.push(no);
        p += m[0].length;
        continue;
      }
    }
    if (c === '&') {
      const e = /^&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{1,31});/.exec(s.slice(p, p + 40));
      if (e) {
        buf += decodificarEntidade(e[1]) ?? e[0];
        p += e[0].length;
        continue;
      }
    }
    if (c === '\n') {
      const forcada = / {2,}$/.test(buf);
      buf = buf.replace(/ +$/, '');
      flush();
      nos.push(forcada ? { k: 'quebra' } : { k: 'txt', s: ' ', st: {} });
      p++;
      while (s[p] === ' ') p++;
      continue;
    }
    buf += c;
    p++;
  }
  flush();
  return resolverMarcadores(nos);
}

/** Aplica uma marca de ênfase a todos os nós de texto e código entre de (inclusive) e ate (exclusive). */
function aplicar(nos: NoLinha[], de: number, ate: number, f: Flags): void {
  for (let k = de; k < ate; k++) {
    const no = nos[k];
    if (no.k === 'txt' || no.k === 'mono' || no.k === 'del') Object.assign(no.st, f);
  }
}

/** Ênfase e riscado (regra dos três, como no CommonMark, simplificada). Ao fim, nenhum marcador sobra. */
function resolverMarcadores(nos: NoLinha[]): NoLinha[] {
  const marcadores = nos.filter(x => x.k === 'del').length;
  if (marcadores <= MAX_MARCADORES) {
    for (let c = 0; c < nos.length; c++) {
      const fe = nos[c];
      if (fe.k !== 'del' || !fe.fecha || fe.n <= 0) continue;
      let achou = -1;
      for (let o = c - 1; o >= 0; o--) {
        const ab = nos[o];
        if (ab.k !== 'del' || ab.ch !== fe.ch || !ab.abre || ab.n <= 0 || ab.morto) continue;
        if ((ab.fecha || fe.abre) && (ab.orig + fe.orig) % REGRA_DOS_TRES === 0 && !(ab.orig % REGRA_DOS_TRES === 0 && fe.orig % REGRA_DOS_TRES === 0)) continue;
        achou = o;
        break;
      }
      if (achou < 0) continue;
      const ab = nos[achou];
      if (ab.k !== 'del') continue;
      if (fe.ch === '~') {
        if (ab.n !== MARCAS_RISCADO || fe.n !== MARCAS_RISCADO) continue;
        aplicar(nos, achou + 1, c, { riscado: true });
        ab.n = 0;
        fe.n = 0;
      } else {
        const usar = ab.n >= MARCAS_NEGRITO && fe.n >= MARCAS_NEGRITO ? MARCAS_NEGRITO : MARCAS_ITALICO;
        aplicar(nos, achou + 1, c, usar === MARCAS_NEGRITO ? { negrito: true } : { italico: true });
        ab.n -= usar;
        fe.n -= usar;
      }
      for (let k = achou + 1; k < c; k++) {
        const d = nos[k];
        if (d.k === 'del') d.morto = true;
      }
      if (fe.n > 0) c--;
    }
  }
  // o que sobrou de marcador vira texto (inclusive dentro de links, que já foram resolvidos antes)
  return nos.map((no): NoLinha => (no.k === 'del' ? { k: 'txt', s: no.ch.repeat(no.n), st: no.st } : no));
}

/** Texto puro dos nós de texto e código, sem marcas. Usado como texto alternativo de imagem. */
function textoSimples(nos: NoLinha[]): string {
  let t = '';
  for (const no of nos) if (no.k === 'txt' || no.k === 'mono') t += no.s;
  return t;
}

/** Nós → trechos do modelo (imagens viram o texto alternativo; quem chama decide a figura). */
/** Nós para trechos do modelo: texto e código com a formatação; quebra forçada vira quebra de linha; imagem vira o texto alternativo (quem chama decide a figura). */
function trechosDe(nos: NoLinha[]): Trecho[] {
  const r: Trecho[] = [];
  for (const no of nos) {
    if (no.k === 'txt') {
      const t: Trecho = { texto: no.s, ...no.st };
      if (no.link !== undefined) t.link = no.link;
      r.push(t);
    } else if (no.k === 'mono') {
      const t: Trecho = { texto: no.s, ...no.st, familia: 'mono' };
      if (no.link !== undefined) t.link = no.link;
      r.push(t);
    } else if (no.k === 'quebra') {
      r.push({ texto: '\n' });
    } else if (no.k === 'img') {
      r.push({ texto: no.alt });
    }
  }
  return r;
}

/** Figura de uma imagem data: tamanho em pixels convertido para pontos (0,75) e texto alternativo sem espaços nas pontas. */
function figuraDe(img: ImagemDoc, alt: string): Figura {
  const f: Figura = { tipo: 'imagem', imagem: img.id, largura: img.largura * PT_POR_PX, altura: img.altura * PT_POR_PX };
  if (alt.trim() !== '') f.alt = alt.trim();
  return f;
}

/** Texto de um bloco de linhas → parágrafos e figuras (imagens data: entram como figura). */
async function paragrafosDe(texto: string, m: Mdc, recuo: number): Promise<Bloco[]> {
  const nos = linhaParaNos(texto, m.defs, 0);
  const out: Bloco[] = [];
  let acc: NoLinha[] = [];
  const emitir = (): void => {
    const ts = limparBordas(juntarTrechos(trechosDe(acc)));
    acc = [];
    if (ts.length === 0 || ts.every(t => t.texto.trim() === '')) return;
    const p: Bloco = recuo > 0 ? { tipo: 'p', trechos: ts, recuo: { esquerda: recuo } } : { tipo: 'p', trechos: ts };
    out.push(p);
  };
  for (const no of nos) {
    if (no.k === 'img') {
      emitir();
      const img = await m.resolver(no.src);
      if (img) out.push(figuraDe(img, no.alt));
      else if (no.alt !== '') acc.push({ k: 'txt', s: no.alt, st: {} });
    } else {
      acc.push(no);
    }
  }
  emitir();
  return out;
}

/** Título a partir do texto: nível do modelo e trechos com formatação. Título vazio não gera bloco. */
async function titulo(texto: string, nivel: number, m: Mdc): Promise<Bloco[]> {
  const trechos = limparBordas(juntarTrechos(trechosDe(linhaParaNos(texto, m.defs, 0))));
  if (trechos.length === 0) return [];
  return [{ tipo: 'titulo', nivel: nivel as 1 | 2 | 3 | 4 | 5 | 6, trechos }];
}

// ───────── blocos ─────────

/** Marcador de item: se é ordenado, o tipo (o marcador ou o terminador do número), a largura até o conteúdo (w) e o resto da linha. */
interface Marcador { ordenada: boolean; tipo: string; w: number; resto: string }

/** Lê o marcador de item da linha. Como faz: a largura vai até o conteúdo; com mais de ESPACOS_MAX_ITEM espaços depois do marcador, o conteúdo começa 1 espaço depois e o resto vira código. */
function marcadorDe(l: string): Marcador | null {
  const m = RE_ITEM.exec(l);
  if (!m) return null;
  const marca = m[2];
  const ordenada = /\d/.test(marca[0]);
  const tipo = ordenada ? marca.slice(-1) : marca;
  const espacos = m[3] ?? '';
  const resto0 = m[4] ?? '';
  let w = m[1].length + marca.length;
  let resto = resto0;
  if (resto0 === '') w += 1;
  else if (espacos.length > ESPACOS_MAX_ITEM) { w += 1; resto = espacos.slice(1) + resto0; }
  else w += espacos.length;
  return { ordenada, tipo, w, resto };
}

/** Linha que começa outro bloco (interrompe um parágrafo e fecha uma citação preguiçosa). */
function inicioDeBloco(l: string): boolean {
  if (RE_ATX.test(l) || RE_HR.test(l) || RE_QUOTE.test(l)) return true;
  const cerca = RE_FENCE_ABRE.exec(l);
  if (cerca && !(cerca[2][0] === '`' && cerca[3].includes('`'))) return true;
  const mk = marcadorDe(l);
  return mk !== null && mk.resto.trim() !== '';
}

/** Divide uma linha de tabela em células: tira as barras das pontas e separa pelas barras; barra invertida seguida de barra fica como texto. */
function celulasDe(l: string): string[] {
  let s = l.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const out: string[] = [];
  let atual = '';
  for (let k = 0; k < s.length; k++) {
    const ch = s[k];
    if (ch === '\\' && s[k + 1] === '|') { atual += '\\|'; k++; continue; }
    if (ch === '|') { out.push(atual.trim()); atual = ''; continue; }
    atual += ch;
  }
  out.push(atual.trim());
  return out;
}

/** Alinhamento da coluna pelo delimitador: dois-pontos dos dois lados é centro; só na direita, direita; só na esquerda, esquerda; sem nenhum, não define. */
function alinhamentoDoDelimitador(c: string): Alinhamento | undefined {
  const t = c.trim();
  const esq = t.startsWith(':'), dir = t.endsWith(':');
  if (esq && dir) return 'centro';
  if (dir) return 'direita';
  if (esq) return 'esquerda';
  return undefined;
}

/** Converte uma tabela. Como faz: a primeira linha é o cabeçalho; cada célula vira parágrafos com o alinhamento da coluna; a largura fica vazia (quem escreve distribui). */
async function tabelaDe(cabecalho: string[], alinhamentos: (Alinhamento | undefined)[], corpo: string[][], m: Mdc, recuo: number): Promise<Tabela> {
  const linhas: Celula[][] = [];
  for (const r of [cabecalho, ...corpo]) {
    await m.ctx.ceder();
    const celulas: Celula[] = [];
    for (let c = 0; c < cabecalho.length; c++) {
      const blocos = await paragrafosDe(r[c] ?? '', m, recuo);
      const cel: Celula = { blocos };
      const al = alinhamentos[c];
      if (al !== undefined) cel.alinhamento = al;
      celulas.push(cel);
    }
    linhas.push(celulas);
  }
  return { tipo: 'tabela', larguras: [], linhas, cabecalho: 1 };
}

/** Lista lida e a posição (índice da linha) onde ela termina. */
interface ListaLida { bloco: Lista; fim: number }

/** Lê uma lista a partir da linha i0. Como faz: junta as linhas de continuação ao item, aceita linhas em branco dentro dele e para quando começa outro bloco; cada item é lido como blocos, e os itens aninhados viram itens de nível maior. */
async function listaDe(linhas: string[], i0: number, m: Mdc, prof: number, recuo: number): Promise<ListaLida> {
  const primeiro = marcadorDe(linhas[i0]) as Marcador;
  const itens: { w: number; linhas: string[] }[] = [];
  let atual = { w: primeiro.w, linhas: [primeiro.resto] };
  itens.push(atual);
  let i = i0 + 1;
  let naoVaziaAnterior = primeiro.resto.trim() !== '';
  const L = linhas.length;
  const mesmoTipo = (mk: Marcador | null): boolean => mk !== null && mk.ordenada === primeiro.ordenada && mk.tipo === primeiro.tipo;
  while (i < L) {
    const l = linhas[i];
    if (vazia(l)) {
      let j = i + 1;
      while (j < L && vazia(linhas[j])) j++;
      if (j >= L) break;
      if (indentoDe(linhas[j]) >= atual.w) {
        for (let k = i; k < j; k++) atual.linhas.push('');
        i = j;
        naoVaziaAnterior = false;
        continue;
      }
      if (mesmoTipo(marcadorDe(linhas[j])) && indentoDe(linhas[j]) < atual.w) { i = j; continue; }
      break;
    }
    if (indentoDe(l) >= atual.w) { atual.linhas.push(removerIndent(l, atual.w)); naoVaziaAnterior = true; i++; continue; }
    const mk = marcadorDe(l);
    if (mesmoTipo(mk) && !RE_HR.test(l)) {
      atual = { w: (mk as Marcador).w, linhas: [(mk as Marcador).resto] };
      itens.push(atual);
      naoVaziaAnterior = (mk as Marcador).resto.trim() !== '';
      i++;
      continue;
    }
    if (naoVaziaAnterior && !inicioDeBloco(l)) { atual.linhas.push(l.trim()); i++; continue; }
    break;
  }
  const saida: ItemLista[] = [];
  for (const it of itens) {
    const blocosDoItem = await blocosMd(it.linhas, m, prof + 1, recuo);
    const item: ItemLista = { nivel: 0, blocos: [] };
    saida.push(item);
    for (const b of blocosDoItem) {
      if (b.tipo === 'lista') for (const sub of b.itens) saida.push({ nivel: sub.nivel + 1, blocos: sub.blocos });
      else item.blocos.push(b);
    }
  }
  return { bloco: { tipo: 'lista', ordenada: primeiro.ordenada, itens: saida }, fim: i };
}

/** Blocos de um conjunto de linhas (já sem o prefixo de citação ou de item). */
async function blocosMd(linhas: string[], m: Mdc, prof: number, recuo: number): Promise<Bloco[]> {
  if (prof > MAX_PROF) {
    const t = linhas.join('\n').trim();
    return t === '' ? [] : paragrafosDe(t, m, recuo);
  }
  const out: Bloco[] = [];
  let para: string[] | null = null;
  const L = linhas.length;
  let i = 0;
  while (i < L) {
    if (++m.passos % CEDER_A_CADA === 0) await m.ctx.ceder();
    const l = linhas[i];
    if (vazia(l)) {
      if (para !== null) { out.push(...await paragrafosDe(para.join('\n'), m, recuo)); para = null; }
      i++;
      continue;
    }
    if (para !== null && RE_SETEXT.test(l)) {
      const nivel = l.trim()[0] === '=' ? NIVEL_SETEXT_IGUAL : NIVEL_SETEXT_TRACO;
      out.push(...await titulo(para.join('\n'), nivel, m));
      para = null;
      i++;
      continue;
    }
    if (RE_HR.test(l)) {
      if (para !== null) { out.push(...await paragrafosDe(para.join('\n'), m, recuo)); para = null; }
      i++;
      continue;
    }
    if (para === null && indentoDe(l) >= RECUO_CODIGO) {
      const cod: string[] = [];
      let j = i;
      while (j < L && (vazia(linhas[j]) || indentoDe(linhas[j]) >= RECUO_CODIGO)) { cod.push(vazia(linhas[j]) ? '' : linhas[j].slice(RECUO_CODIGO)); j++; }
      while (cod.length > 0 && cod[cod.length - 1] === '') cod.pop();
      out.push({ tipo: 'codigo', texto: cod.join('\n') });
      i = j;
      continue;
    }
    const mF = RE_FENCE_ABRE.exec(l);
    if (mF && !(mF[2][0] === '`' && mF[3].includes('`'))) {
      if (para !== null) { out.push(...await paragrafosDe(para.join('\n'), m, recuo)); para = null; }
      const marca = mF[2];
      const cod: string[] = [];
      let j = i + 1;
      while (j < L && !(RE_FENCE_FECHA.test(linhas[j]) && linhas[j].trim()[0] === marca[0] && linhas[j].trim().length >= marca.length)) {
        cod.push(removerIndent(linhas[j], mF[1].length));
        j++;
      }
      out.push({ tipo: 'codigo', texto: cod.join('\n') });
      i = j + 1;
      continue;
    }
    const mA = RE_ATX.exec(l);
    if (mA) {
      if (para !== null) { out.push(...await paragrafosDe(para.join('\n'), m, recuo)); para = null; }
      const t = (mA[2] ?? '').replace(/(?:^|[ \t]+)#+[ \t]*$/, '').trim();
      out.push(...await titulo(t, mA[1].length, m));
      i++;
      continue;
    }
    if (RE_QUOTE.test(l)) {
      if (para !== null) { out.push(...await paragrafosDe(para.join('\n'), m, recuo)); para = null; }
      const sub: string[] = [];
      let j = i;
      let anteriorNaoVazia = false;
      while (j < L) {
        const x = linhas[j];
        if (RE_QUOTE.test(x)) {
          const t = x.replace(/^ {0,3}> ?/, '');
          sub.push(t);
          anteriorNaoVazia = !vazia(t);
          j++;
          continue;
        }
        if (!vazia(x) && anteriorNaoVazia && !inicioDeBloco(x)) { sub.push(x); j++; continue; }
        break;
      }
      out.push(...await blocosMd(sub, m, prof + 1, recuo + RECUO_CITACAO));
      i = j;
      continue;
    }
    if (para === null && l.includes('|') && i + 1 < L && RE_DELIM.test(linhas[i + 1])) {
      const cab = celulasDe(l);
      const alin = celulasDe(linhas[i + 1]).map(alinhamentoDoDelimitador);
      if (cab.length === alin.length) {
        const corpo: string[][] = [];
        let j = i + 2;
        while (j < L && !vazia(linhas[j]) && !inicioDeBloco(linhas[j])) { corpo.push(celulasDe(linhas[j])); j++; }
        out.push(await tabelaDe(cab, alin, corpo, m, recuo));
        i = j;
        continue;
      }
    }
    const mI = RE_ITEM.exec(l);
    if (mI && !RE_HR.test(l) && (para === null || ((mI[4] ?? '').trim() !== '' && (!/^\d/.test(mI[2]) || mI[2].startsWith('1'))))) {
      if (para !== null) { out.push(...await paragrafosDe(para.join('\n'), m, recuo)); para = null; }
      const lista = await listaDe(linhas, i, m, prof, recuo);
      out.push(lista.bloco);
      i = lista.fim;
      continue;
    }
    if (para === null) para = [l.trimStart()];
    else para.push(l.trimStart());
    i++;
  }
  if (para !== null) out.push(...await paragrafosDe(para.join('\n'), m, recuo));
  return out;
}

/** Leitor de Markdown. Como faz: confere o tamanho, normaliza as quebras de linha e troca tab por 4 espaços, tira controles, extrai as definições de link e lê os blocos. Imagem só entra se for data: JPEG ou PNG. */
export const leitor: Leitor = {
  formato: 'md',
  reconhece: (inicio, nome) => reconhecer(inicio, nome) === 'md',
  async ler(bytes, _opcoes, ctx): Promise<DocModel> {
    conferirTamanho('md', bytes.length);
    ctx.conferir();
    const texto = limparControles(normalizarFinais(decodificarTexto(bytes))).replace(/\t/g, ' '.repeat(TAMANHO_TAB));
    const linhas = texto.split('\n');
    const defs = extrairDefinicoes(linhas);
    const imagens = new Map<string, ImagemDoc>();
    const m: Mdc = { defs, ctx, resolver: resolverDeDados(ctx, imagens), passos: 0 };
    const blocos = await blocosMd(linhas, m, 0, 0);
    const doc = docVazio('fluxo');
    doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos };
    doc.imagens = imagens;
    return doc;
  },
};

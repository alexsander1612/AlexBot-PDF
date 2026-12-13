/**
 * Página SEM o texto (C02, Fase C): fundo do modo "Aparência idêntica" (plano do Atlas, seção 3.3).
 * Dona: Lia. Código PURO (sem DOM, sem pdf.js): roda no convert.worker e no node.
 *
 * Há DUAS técnicas no projeto, e esta é a segunda (a reserva):
 *  A) `raster.ts` → filtro da lista de operadores do pdf.js na hora de desenhar (barata: não reabre o PDF);
 *     depende de dois nomes internos do pdf.js 4.10.38 (`_renderPageChunk`, `_intentStates`).
 *  B) ESTE ARQUIVO → reescreve os fluxos de conteúdo com o pdf-lib tirando os operadores que mostram texto
 *     (`Tj`, `TJ`, `'`, `"`), inclusive dentro de Form XObjects e de padrões de ladrilho, e devolve um PDF pequeno
 *     só com as páginas pedidas. Não depende de nada interno do pdf.js, mas custa abrir o PDF no pdf-lib.
 *
 * O que fica de fora de propósito:
 *  - anotações (carimbos, campos de formulário, texto livre): continuam como estão, porque o `getTextContent` do
 *    pdf.js também não as devolve como texto. Elas ficam no fundo, como imagem;
 *  - máscaras suaves (/SMask) e fontes Type3: o desenho do glifo some junto com o operador de texto.
 *
 * Texto usado como RECORTE (modos 4 a 7 do operador `Tr`): tirar o operador soltaria o recorte e o que vem depois
 * apareceria inteiro. Por isso, no modo 7 o texto fica (ele não pinta nada) e nos modos 4 a 6 ele é trocado pelo
 * modo 7 só durante o operador. Esses casos são contados em `recortes`. Limite: o modo herdado por um Form XObject
 * de quem o chamou não é seguido (cada fluxo começa no modo 0).
 */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream, decodePDFRawStream } from '@cantoo/pdf-lib';
import type { PDFContext, PDFObject, PDFPage } from '@cantoo/pdf-lib';
import pako from 'pako';
import { openSrc } from '../../edit/handlers/source.ts';

/* ───────────────────────── 1. um fluxo de conteúdo ───────────────────────── */

export interface FluxoLimpo {
  bytes: Uint8Array;
  /** operadores de texto que deixaram de pintar */
  removidos: number;
  /** operadores de texto mantidos (ou trocados pelo modo 7) porque servem de recorte */
  recortes: number;
  /** imagem embutida (BI … ID … EI) sem fim reconhecível: o resto do fluxo foi copiado sem análise */
  incerto: boolean;
}

const ehBranco = (c: number) => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
// ( ) < > [ ] { } / %
const ehDelim = (c: number) => c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37;
const NUMERO = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const enc = new TextEncoder();

/** Índice logo depois do fim da string literal que começa em `i` (parênteses aninhados e barras de escape). */
function fimDaString(s: Uint8Array, i: number): number {
  let nivel = 1; i++;
  while (i < s.length && nivel > 0) {
    const c = s[i];
    if (c === 92) { i += 2; continue; }
    if (c === 40) nivel++; else if (c === 41) nivel--;
    i++;
  }
  return Math.min(i, s.length);
}

/**
 * Fim (índice logo depois do `EI`) dos dados de uma imagem embutida que começam em `i`; -1 se não achar.
 * Os dados são binários: o `EI` só vale entre brancos e seguido de algo com cara de operador (ASCII).
 */
function fimDaImagemEmbutida(s: Uint8Array, i: number): number {
  for (let k = i; k + 1 < s.length; k++) {
    if (s[k] !== 69 || s[k + 1] !== 73) continue;                       // "EI"
    if (k > i && !ehBranco(s[k - 1])) continue;
    if (k + 2 < s.length && !ehBranco(s[k + 2])) continue;
    let ascii = true;
    for (let j = k + 2; j < Math.min(s.length, k + 18); j++) {
      const c = s[j];
      if (!(ehBranco(c) || (c >= 32 && c < 127))) { ascii = false; break; }
    }
    if (ascii) return k + 2;
  }
  return -1;
}

/**
 * Tira de UM fluxo de conteúdo os operadores que mostram texto. Todo o resto é copiado byte a byte (nada é
 * reescrito nem normalizado), então um erro de leitura aqui nunca estraga traços nem imagens.
 */
export function tirarTextoDoFluxo(src: Uint8Array, modoInicial = 0): FluxoLimpo {
  const n = src.length;
  const partes: Uint8Array[] = [];
  let copiado = 0;               // tudo antes daqui já foi para `partes`
  let inicioOperandos = 0;       // fim do operador anterior
  let ultimoNumero = NaN;
  let modo = modoInicial;
  const pilha: number[] = [];
  let removidos = 0, recortes = 0, incerto = false, emImagem = false;
  let i = 0;
  while (i < n) {
    const c = src[i];
    if (ehBranco(c)) { i++; continue; }
    if (c === 37) { while (i < n && src[i] !== 10 && src[i] !== 13) i++; continue; }        // % comentário
    if (c === 40) { i = fimDaString(src, i); continue; }                                     // ( string )
    if (c === 60) {                                                                          // << ou <hex>
      if (src[i + 1] === 60) { i += 2; continue; }
      while (i < n && src[i] !== 62) i++;
      i++; continue;
    }
    if (c === 62) { i += src[i + 1] === 62 ? 2 : 1; continue; }
    if (c === 47) { i++; while (i < n && !ehBranco(src[i]) && !ehDelim(src[i])) i++; continue; }   // /Nome
    if (ehDelim(c)) { i++; continue; }                                                       // [ ] { } )
    const ini = i;
    while (i < n && !ehBranco(src[i]) && !ehDelim(src[i])) i++;
    let tk = '';
    for (let j = ini; j < i && j < ini + 12; j++) tk += String.fromCharCode(src[j]);
    if (i - ini <= 12 && NUMERO.test(tk)) { ultimoNumero = parseFloat(tk); continue; }
    if (tk === 'true' || tk === 'false' || tk === 'null') continue;
    // operador
    switch (tk) {
      case 'q': if (pilha.length < 4096) pilha.push(modo); break;
      case 'Q': if (pilha.length) modo = pilha.pop()!; break;
      case 'Tr': if (Number.isFinite(ultimoNumero)) modo = ultimoNumero | 0; break;
      case 'BI': emImagem = true; break;
      case 'ID': {
        if (!emImagem) break;
        emImagem = false;
        const fim = fimDaImagemEmbutida(src, Math.min(n, i + 1));
        if (fim < 0) { incerto = true; i = n; } else i = fim;
        break;
      }
      case 'Tj': case 'TJ': case "'": case '"': {
        if (modo === 7) { recortes++; break; }
        partes.push(src.subarray(copiado, inicioOperandos));
        if (modo >= 4 && modo <= 6) {
          partes.push(enc.encode('\n7 Tr\n'), src.subarray(inicioOperandos, i), enc.encode(`\n${modo} Tr\n`));
          recortes++;
        } else {
          partes.push(enc.encode('\n'));
        }
        removidos++;
        copiado = i;
        break;
      }
      default: break;
    }
    ultimoNumero = NaN;
    inicioOperandos = i;
  }
  if (removidos === 0) return { bytes: src, removidos, recortes, incerto };
  partes.push(src.subarray(copiado, n));
  let total = 0;
  for (const p of partes) total += p.length;
  const bytes = new Uint8Array(total);
  let o = 0;
  for (const p of partes) { bytes.set(p, o); o += p.length; }
  return { bytes, removidos, recortes, incerto };
}

/* ───────────────────────── 2. o documento ───────────────────────── */

/** Teto do conteúdo descomprimido de UMA página ou de UM formulário (acima disso a página é dada como falha). */
export const TETO_FLUXO = 64 * 1024 * 1024;
const MAX_FORMULARIOS = 4096;
const MAX_NIVEL = 24;

export interface RelatorioSemTexto {
  /** operadores de texto que deixaram de pintar */
  removidos: number;
  /** textos mantidos porque servem de recorte (ver o cabeçalho) */
  recortes: number;
  /** Form XObjects e padrões reescritos */
  formularios: number;
  /**
   * Fluxos que NÃO puderam ser limpos (filtro desconhecido, fluxo corrompido, teto, estrutura funda demais).
   * Com `falhas > 0` o texto pode continuar na página: quem chama deve usar o plano B naquela página.
   */
  falhas: number;
}

const N = (s: string) => PDFName.of(s);

function decodificar(s: PDFStream): Uint8Array {
  if (s instanceof PDFRawStream) return decodePDFRawStream(s).decode();
  const proprio = s as { getUnencodedContents?: () => Uint8Array };
  if (typeof proprio.getUnencodedContents === 'function') return proprio.getUnencodedContents();
  throw new Error('fluxo de tipo desconhecido');
}

class Limpador {
  private vistos = new Set<PDFRef>();
  rel: RelatorioSemTexto = { removidos: 0, recortes: 0, formularios: 0, falhas: 0 };
  private ctx: PDFContext;
  constructor(ctx: PDFContext) { this.ctx = ctx; }

  private busca(o: PDFObject | undefined): PDFObject | undefined {
    try { return o instanceof PDFRef ? this.ctx.lookup(o) : o; } catch { return undefined; }
  }

  pagina(pg: PDFPage) {
    const no = pg.node;
    const conteudo = this.busca(no.get(N('Contents')));
    const fluxos: PDFStream[] = [];
    if (conteudo instanceof PDFStream) fluxos.push(conteudo);
    else if (conteudo instanceof PDFArray) {
      for (let i = 0; i < conteudo.size(); i++) {
        const f = this.busca(conteudo.get(i));
        if (f instanceof PDFStream) fluxos.push(f);
      }
    }
    if (fluxos.length) {
      try {
        // os fluxos de uma página formam um só (um operador pode ter os operandos no fluxo anterior)
        const pedacos: Uint8Array[] = [];
        let total = 0;
        for (const f of fluxos) {
          const b = decodificar(f);
          total += b.length + 1;
          if (total > TETO_FLUXO) throw new Error('teto');
          pedacos.push(b);
        }
        const junto = new Uint8Array(total);
        let o = 0;
        for (const b of pedacos) { junto.set(b, o); o += b.length; junto[o++] = 10; }
        const limpo = tirarTextoDoFluxo(junto);
        this.soma(limpo);
        if (limpo.removidos > 0) no.set(N('Contents'), this.ctx.register(this.ctx.flateStream(limpo.bytes)));
      } catch { this.rel.falhas++; }
    }
    let recursos: PDFObject | undefined;
    try { recursos = no.Resources(); } catch { recursos = undefined; }
    if (recursos instanceof PDFDict) this.recursos(recursos, 0);
  }

  private soma(l: FluxoLimpo) {
    this.rel.removidos += l.removidos;
    this.rel.recortes += l.recortes;
    if (l.incerto) this.rel.falhas++;
  }

  private recursos(res: PDFDict, nivel: number) {
    for (const [chave, ehPadrao] of [['XObject', false], ['Pattern', true]] as const) {
      const grupo = this.busca(res.get(N(chave)));
      if (!(grupo instanceof PDFDict)) continue;
      for (const [, v] of grupo.entries()) {
        const alvo = this.busca(v);
        if (!(v instanceof PDFRef) || !(alvo instanceof PDFStream)) continue;
        const eForm = !ehPadrao && this.busca(alvo.dict.get(N('Subtype'))) === N('Form');
        const eLadrilho = ehPadrao && String(this.busca(alvo.dict.get(N('PatternType')))) === '1';
        if (eForm || eLadrilho) this.formulario(v, alvo, nivel + 1);
      }
    }
  }

  private formulario(ref: PDFRef, fluxo: PDFStream, nivel: number) {
    if (this.vistos.has(ref)) return;
    if (nivel > MAX_NIVEL || this.vistos.size >= MAX_FORMULARIOS) { this.rel.falhas++; return; }
    this.vistos.add(ref);
    try {
      const b = decodificar(fluxo);
      if (b.length > TETO_FLUXO) throw new Error('teto');
      const limpo = tirarTextoDoFluxo(b);
      this.soma(limpo);
      if (limpo.removidos > 0) {
        const d = fluxo.dict.clone(this.ctx);
        d.delete(N('Filter')); d.delete(N('DecodeParms')); d.delete(N('DL')); d.delete(N('Length'));
        d.set(N('Filter'), N('FlateDecode'));
        this.ctx.assign(ref, PDFRawStream.of(d, pako.deflate(limpo.bytes)));
        this.rel.formularios++;
      }
    } catch { this.rel.falhas++; }
    const res = this.busca(fluxo.dict.get(N('Resources')));
    if (res instanceof PDFDict) this.recursos(res, nivel);
  }
}

export interface SessaoSemTexto {
  /** páginas do PDF de origem */
  total: number;
  /**
   * PDF novo e pequeno só com as páginas pedidas (índices a partir de 0, na ordem dada), sem os operadores de texto.
   * Chame em lotes pequenos (1 a 10 páginas): a saída fica inteira na memória.
   */
  paginas(indices: number[]): Promise<{ bytes: Uint8Array; relatorio: RelatorioSemTexto }>;
}

/**
 * Abre o PDF uma vez (com a pré-checagem de bomba e a senha do `openSrc`, o mesmo caminho das ferramentas) e
 * devolve uma sessão para pedir as páginas sem texto em lotes. Erros de abertura vêm em português, do `openSrc`.
 */
export async function abrirSemTexto(bytes: Uint8Array, senha?: string): Promise<SessaoSemTexto> {
  const origem = await openSrc(bytes, senha);
  const total = origem.getPageCount();
  return {
    total,
    async paginas(indices: number[]) {
      for (const i of indices) if (!Number.isInteger(i) || i < 0 || i >= total) throw new RangeError(`Página fora do documento: ${i + 1}`);
      const saida = await PDFDocument.create({ updateMetadata: false });
      const copias = await saida.copyPages(origem, indices);
      const limpador = new Limpador(saida.context);
      for (const pg of copias) { saida.addPage(pg); limpador.pagina(pg); }
      const pronto = await saida.save({ useObjectStreams: true, updateFieldAppearances: false });
      return { bytes: pronto, relatorio: limpador.rel };
    },
  };
}

/** Atalho para poucos pedidos: abre, tira o texto das páginas pedidas e devolve o PDF pequeno. */
export async function paginasSemTexto(bytes: Uint8Array, indices: number[], senha?: string) {
  return (await abrirSemTexto(bytes, senha)).paginas(indices);
}

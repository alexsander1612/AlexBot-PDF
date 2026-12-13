/**
 * Fase C (C06, Flora): leitor de RTF → DocModel de forma 'fluxo'. Tokenizador próprio (sem biblioteca).
 *
 * Reconhece: grupos { } (profundidade 256), \b \i \ul \ulnone \strike \plain \fsN \cfN \pard \par \line \tab \page,
 * alinhamento \qc \ql \qr \qj, recuos \li \fi, espaçamento \sb \sa, estilos \sN (com o nome da folha de estilos),
 * \outlinelevelN, tabelas (\trowd \cellxN \intbl \cell \row), \'hh em Windows-1252, \uN com \ucN, \~ \- \_,
 * imagens \pict com \pngblip ou \jpegblip (outros formatos viram aviso), \paperw \paperh \margl \margr \margt \margb.
 * Destinos ignorados (fonttbl, info, cabeçalho, rodapé, notas, \* ...) não entram no texto.
 *
 * Segurança: arquivo que não começa com {\rtf é INVALIDO; \bin só pula o que cabe no arquivo; a imagem é guardada
 * pelo ctx.imagem (tetos e metadados); nada é executado nem buscado (campos e objetos OLE viram só o resultado).
 *
 * Simplificações assumidas: tabelas dentro de células são achatadas (linhas aninhadas viram linhas da tabela
 * externa); um cabeçalho de página e metadados (título) não são lidos.
 */
import type { Alinhamento, Bloco, Celula, Ctx, DocModel, Figura, ImagemDoc, Leitor, Pagina, Paragrafo, RGB, Tabela, Titulo, Trecho } from '../contrato.ts';
import { ConvertError, ehConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES } from '../limites.ts';
import { PAGINA_A4, docVazio } from '../modelo.ts';
import { cp1252, twipsPt } from './comum-word.ts';

/** Lança INVALIDO com a frase de estrutura. Tipo `never`: serve dentro de expressões. */
const invalido = (): never => { throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura); };

/** Destinos que não são texto do documento (o conteúdo do grupo é descartado). */
const IGNORAR = new Set([
  'fonttbl', 'info', 'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'xmlnstbl', 'themedata',
  'colorschememapping', 'latentstyles', 'datastore', 'filetbl', 'header', 'headerl', 'headerr', 'headerf',
  'footer', 'footerl', 'footerr', 'footerf', 'footnote', 'annotation', 'pn', 'pnseclvl', 'mmathPr',
  'upr', 'ud', 'xe', 'tc', 'bkmkstart', 'bkmkend', 'fldinst', 'objdata', 'objclass',
]);

/** Formatação corrente de um grupo: negrito, itálico, sublinhado, riscado, tamanho, cor, alinhamento, recuos, espaço antes e depois, estilo, nível de estrutura, se está dentro de célula (intbl) e quantos caracteres substitutos seguem um \u (uc). */
interface Estado {
  negrito?: boolean; italico?: boolean; sublinhado?: boolean; riscado?: boolean;
  tamanho?: number; cor?: RGB;
  uc: number;
  alinhamento?: Alinhamento; esquerda?: number; primeira?: number; antes?: number; depois?: number;
  estilo?: number; outline?: number; intbl: boolean;
}
/** Imagem \pict em montagem: tipo (PNG, JPEG ou outro), tamanho em pixels e em metas, escala, o buffer com capacidade (cap) e posição (pos) já preenchidas, e o dígito hexadecimal pendente (nib), pois um byte vem de dois dígitos. */
interface Imagem { tipo?: 'png' | 'jpeg' | 'outro'; w?: number; h?: number; wg?: number; hg?: number; sx?: number; sy?: number; buf: Uint8Array; cap: number; pos: number; nib: number }
/** Um grupo aberto na pilha: a formatação do grupo (est), se ele é ignorado, se é o início, o destino especial (cor, estilos ou imagem), a entrada de estilo em montagem e a imagem em montagem. */
interface Quadro {
  est: Estado;
  ignorar: boolean;
  inicio: boolean;
  destino?: 'cor' | 'estilos' | 'pict';
  entrada?: { num?: number; nome: string };
  imagem?: Imagem;
}

/** Diz se o código é uma letra ASCII (A a Z ou a a z). Usado para ler palavras de controle. */
const letra = (c: number) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
/** Diz se o código é um dígito ASCII (0 a 9). */
const digito = (c: number) => c >= 0x30 && c <= 0x39;
/** Valor de 0 a 15 de um dígito hexadecimal ASCII (0-9, a-f, A-F). Para qualquer outro caractere devolve -1. */
function valorHex(c: number): number {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x61 && c <= 0x66) return c - 0x61 + 10;
  if (c >= 0x41 && c <= 0x46) return c - 0x41 + 10;
  return -1;
}
/** Nível de título pelo nome do estilo: 'Heading 1' a 'Heading 6' (ou 'Título N') dá o número; 'Title' ou 'Título' sem número dá o nível 1; qualquer outro nome não é título (undefined). Números fora de 1 a 6 também não são. */
const nivelPorNome = (nome: string): number | undefined => {
  const m = /^(heading|título|titulo|ttulo)\s*(\d)$/i.exec(nome.trim());
  if (m) { const v = parseInt(m[2], 10); return v >= 1 && v <= 6 ? v : undefined; }
  return /^(title|título|titulo|ttulo)$/i.test(nome.trim()) ? 1 : undefined;
};

/** Formatação de um grupo novo: uc 1 (um caractere substituto por \u, que é o padrão do RTF), sem nenhuma marca e fora de tabela. */
function estadoInicial(): Estado { return { uc: 1, intbl: false }; }

/** Leitor de RTF por estados. Como faz: a pilha de Quadro guarda a formatação de cada grupo { }; o tokenizador percorre os bytes, aplica cada palavra de controle ao estado corrente e manda o texto para os blocos. Tabelas e imagens são montadas aqui; o documento final leva a página quando o RTF informa tamanho. */
class Rtf {
  private readonly ctx: Ctx;
  private pilha: Quadro[] = [{ est: estadoInicial(), ignorar: false, inicio: false }];
  private cores: (RGB | undefined)[] = [];
  private corTmp: (number | undefined)[] = [undefined, undefined, undefined];
  private estilos = new Map<number, string>();
  private blocos: Bloco[] = [];
  private trechosPar: Trecho[] = [];
  private figsPar: Figura[] = [];
  private buf = '';
  private skip = 0;
  private restante = 0;
  private tabela: Tabela | null = null;
  private celulaBlocos: Bloco[] = [];
  private linhaAtual: Celula[] = [];
  private defs: number[] = [];
  private paper: { w?: number; h?: number; ml?: number; mr?: number; mt?: number; mb?: number } = {};

  constructor(ctx: Ctx) { this.ctx = ctx; }

  private topo(): Quadro { return this.pilha[this.pilha.length - 1]; }
  private est(): Estado { return this.topo().est; }

  async correr(b: Uint8Array): Promise<void> {
    const n = b.length;
    let i = 0, desde = 0;
    while (i < n) {
      if (i - desde >= 65536) { desde = i; this.ctx.conferir(); await this.ctx.ceder(); }
      const c = b[i];
      if (c === 0x7b) { i++; this.abrirGrupo(); }
      else if (c === 0x7d) { i++; await this.fecharGrupo(); }
      else if (c === 0x5c) { i = this.controle(b, i + 1); }
      else if (c === 0x0d || c === 0x0a) { i++; }
      else { i++; this.texto(cp1252(c)); }
    }
  }

  /** Controle a partir de `i` (logo depois da barra). Devolve a posição seguinte. */
  private controle(b: Uint8Array, i: number): number {
    const n = b.length;
    if (i >= n) return n;
    const c = b[i];
    if (letra(c)) {
      let j = i;
      while (j < n && letra(b[j])) j++;
      const palavra = String.fromCharCode(...b.subarray(i, Math.min(j, i + 32)));
      let param: number | undefined;
      let k = j, neg = false;
      if (k < n && b[k] === 0x2d) { neg = true; k++; }
      if (k < n && digito(b[k])) {
        let v = 0;
        while (k < n && digito(b[k])) { v = v * 10 + (b[k] - 0x30); k++; }
        param = neg ? -v : v;
        j = k;
      }
      if (j < n && b[j] === 0x20) j++;       // um espaço depois da palavra é só separador
      if (palavra === 'bin') {
        const tam = param ?? 0;
        if (tam < 0 || tam > LIMITES.imagem.bytes || j + tam > n) invalido();
        return j + tam;
      }
      this.restante = n - j;
      this.ctrl(palavra, param);
      return j;
    }
    if (c === 0x27) {                          // \'hh
      const a = i + 1 < n ? valorHex(b[i + 1]) : -1;
      const z = i + 2 < n ? valorHex(b[i + 2]) : -1;
      if (a >= 0 && z >= 0) this.texto(cp1252(a * 16 + z));
      return Math.min(n, i + 3);
    }
    if (c === 0x2a) { this.marcarIgnorado(); return i + 1; }     // \*
    if (c === 0x0a || c === 0x0d) { this.par(); return i + 1; }
    if (c === 0x7e) { this.texto(' '); return i + 1; }        // \~
    if (c === 0x5f) { this.texto('-'); return i + 1; }             // \_
    if (c === 0x2d) return i + 1;                                   // \- traço opcional
    if (c === 0x5c || c === 0x7b || c === 0x7d) { this.texto(String.fromCharCode(c)); return i + 1; }
    return i + 1;
  }

  private marcarIgnorado(): void {
    const f = this.topo();
    if (f.inicio) { f.ignorar = true; f.entrada = undefined; f.inicio = false; }
  }

  private destinoDe(f: Quadro, w: string): void {
    if (IGNORAR.has(w)) f.ignorar = true;
    else if (w === 'colortbl') f.destino = 'cor';
    else if (w === 'stylesheet') f.destino = 'estilos';
    else if (w === 'pict') {
      // \pict dentro de \pict: o interno é ignorado (nada de um buffer por nível)
      if (this.pilha.some(q => q.destino === 'pict')) { f.ignorar = true; return; }
      f.destino = 'pict';
      const cap = Math.min(LIMITES.imagem.bytes, Math.ceil(this.restante / 2) + 1);
      f.imagem = { buf: new Uint8Array(Math.min(cap, 65536)), cap, pos: 0, nib: -1 };
    }
  }

  private ctrl(w: string, p: number | undefined): void {
    this.flushRun();
    const f = this.topo();
    if (f.inicio) { f.inicio = false; this.destinoDe(f, w); }
    if (f.ignorar) return;
    if (f.destino === 'pict') { this.ctrlPict(f, w, p); return; }
    if (f.destino === 'cor') {
      if (w === 'red') this.corTmp[0] = p;
      else if (w === 'green') this.corTmp[1] = p;
      else if (w === 'blue') this.corTmp[2] = p;
      return;
    }
    if (f.destino === 'estilos' && !f.entrada) return;
    if (f.entrada) { if (w === 's') f.entrada.num = p; return; }
    const e = f.est;
    const sim = p !== 0;
    switch (w) {
      case 'par': this.fimParagrafo(false); return;
      case 'line': this.texto('\n'); return;
      case 'tab': this.texto('\t'); return;
      case 'page': this.fimParagrafo(false); this.adicionarBloco({ tipo: 'quebra-pagina' }); return;
      case 'pard': e.alinhamento = undefined; e.esquerda = undefined; e.primeira = undefined; e.antes = undefined; e.depois = undefined; e.estilo = undefined; e.outline = undefined; e.intbl = false; return;
      case 'plain': e.negrito = undefined; e.italico = undefined; e.sublinhado = undefined; e.riscado = undefined; e.tamanho = undefined; e.cor = undefined; return;
      case 'b': e.negrito = p === undefined ? true : sim; return;
      case 'i': e.italico = p === undefined ? true : sim; return;
      case 'ul': e.sublinhado = p === undefined ? true : sim; return;
      case 'ulnone': e.sublinhado = false; return;
      case 'strike': e.riscado = p === undefined ? true : sim; return;
      case 'fs': if (p !== undefined && p > 0 && p < 2000) e.tamanho = p / 2; return;
      case 'cf': e.cor = p !== undefined && p > 0 ? this.cores[p] : undefined; return;
      case 'qc': e.alinhamento = 'centro'; return;
      case 'ql': e.alinhamento = 'esquerda'; return;
      case 'qr': e.alinhamento = 'direita'; return;
      case 'qj': e.alinhamento = 'justificado'; return;
      case 'li': if (p !== undefined) e.esquerda = twipsPt(p); return;
      case 'fi': if (p !== undefined) e.primeira = twipsPt(p); return;
      case 'sb': if (p !== undefined) e.antes = twipsPt(p); return;
      case 'sa': if (p !== undefined) e.depois = twipsPt(p); return;
      case 's': e.estilo = p; return;
      case 'outlinelevel': if (p !== undefined && p >= 0 && p <= 9) e.outline = p; return;
      case 'uc': if (p !== undefined && p >= 0 && p <= 32) e.uc = p; return;
      case 'u': {
        if (p === undefined) return;
        const cp = ((p % 65536) + 65536) % 65536;
        this.texto(String.fromCharCode(cp));
        this.skip = e.uc;       // os caracteres de substituição logo depois não aparecem
        return;
      }
      case 'intbl': e.intbl = true; return;
      case 'trowd': this.defs = []; if (!this.tabela) this.tabela = { tipo: 'tabela', larguras: [], linhas: [] }; return;
      case 'cellx': if (p !== undefined && this.defs.length < 1000) this.defs.push(p); return;
      case 'cell': this.celula(); return;
      case 'row': this.linha(); return;
      case 'paperw': this.paper.w = p; return;
      case 'paperh': this.paper.h = p; return;
      case 'margl': this.paper.ml = p; return;
      case 'margr': this.paper.mr = p; return;
      case 'margt': this.paper.mt = p; return;
      case 'margb': this.paper.mb = p; return;
      default: return;
    }
  }

  private ctrlPict(f: Quadro, w: string, p: number | undefined): void {
    const im = f.imagem;
    if (!im) return;
    switch (w) {
      case 'pngblip': im.tipo = 'png'; return;
      case 'jpegblip': im.tipo = 'jpeg'; return;
      case 'emfblip': case 'wmetafile': case 'dibitmap': case 'wbitmap': im.tipo = 'outro'; return;
      case 'picw': im.w = p; return;
      case 'pich': im.h = p; return;
      case 'picwgoal': im.wg = p; return;
      case 'pichgoal': im.hg = p; return;
      case 'picscalex': im.sx = p; return;
      case 'picscaley': im.sy = p; return;
      default: return;
    }
  }

  /** Texto (ou um caractere já convertido). Dentro de destinos especiais, cada um tem a sua regra. */
  private texto(s: string): void {
    const f = this.topo();
    if (f.inicio) f.inicio = false;
    if (f.destino === 'pict') {
      const im = f.imagem;
      if (!im) return;
      const v = valorHex(s.charCodeAt(0));
      if (v < 0 || s.length !== 1) return;
      if (im.nib < 0) { im.nib = v; return; }
      if (im.pos >= im.buf.length) {
        // cresce por dobra até o teto calculado do tamanho do arquivo
        if (im.buf.length >= im.cap) throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.imagemGrande);
        const maior = new Uint8Array(Math.min(im.cap, im.buf.length * 2));
        maior.set(im.buf);
        im.buf = maior;
      }
      im.buf[im.pos++] = im.nib * 16 + v;
      im.nib = -1;
      return;
    }
    if (f.entrada) { f.entrada.nome += s; return; }
    if (f.destino === 'cor') {
      if (s === ';') {
        const [r, g, b] = this.corTmp;
        this.cores.push(r !== undefined && g !== undefined && b !== undefined && this.cores.length < 4096
          ? [Math.min(255, Math.max(0, r)) / 255, Math.min(255, Math.max(0, g)) / 255, Math.min(255, Math.max(0, b)) / 255] : undefined);
        this.corTmp = [undefined, undefined, undefined];
      }
      return;
    }
    if (f.ignorar) { if (this.skip > 0) this.skip--; return; }
    if (f.destino === 'estilos') return;
    if (this.skip > 0) { this.skip--; return; }
    this.buf += s;
  }

  private abrirGrupo(): void {
    this.flushRun();
    if (this.pilha.length >= LIMITES.profundidade) invalido();
    const pai = this.topo();
    const f: Quadro = {
      est: { ...pai.est },
      ignorar: pai.ignorar,
      inicio: true,
      entrada: pai.destino === 'estilos' && !pai.ignorar ? { nome: '' } : undefined,
    };
    this.pilha.push(f);
  }

  private async fecharGrupo(): Promise<void> {
    this.flushRun();
    if (this.pilha.length <= 1) return;     // chave sobrando: ignora
    const f = this.pilha[this.pilha.length - 1];
    this.pilha.pop();
    if (f.destino === 'pict') await this.fimImagem(f);
    if (f.entrada && f.entrada.num !== undefined && !f.ignorar) {
      const nome = f.entrada.nome.replace(/;\s*$/, '').trim();
      if (nome) this.estilos.set(f.entrada.num, nome);
    }
    if (f.destino === 'cor') this.corTmp = [undefined, undefined, undefined];
  }

  private async fimImagem(f: Quadro): Promise<void> {
    const im = f.imagem;
    if (!im || f.ignorar) return;
    if (im.pos === 0 || im.tipo === undefined || im.tipo === 'outro') {
      this.ctx.aviso('CONTEUDO_NAO_SUPORTADO');
      return;
    }
    let img: ImagemDoc;
    try { img = await this.ctx.imagem(im.buf.slice(0, im.pos)); }
    catch (err) {
      if (ehConvertError(err) && err.codigo === 'NAO_SUPORTADO') { this.ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return; }
      throw err;
    }
    this.imagens.set(img.id, img);
    const sx = (im.sx ?? 100) / 100, sy = (im.sy ?? 100) / 100;
    const largura = (im.wg !== undefined && im.wg > 0 ? twipsPt(im.wg) : im.w !== undefined && im.w > 0 ? im.w * 0.75 : img.largura * 0.75) * sx;
    const altura = (im.hg !== undefined && im.hg > 0 ? twipsPt(im.hg) : im.h !== undefined && im.h > 0 ? im.h * 0.75 : img.altura * 0.75) * sy;
    this.figsPar.push({ tipo: 'imagem', imagem: img.id, largura: Math.max(1, largura), altura: Math.max(1, altura) });
  }

  /** Imagens já decodificadas, por id (vão para o DocModel). */
  readonly imagens = new Map<string, ImagemDoc>();

  private flushRun(): void {
    if (!this.buf) return;
    const e = this.est();
    const t: Trecho = { texto: this.buf };
    if (e.negrito) t.negrito = true;
    if (e.italico) t.italico = true;
    if (e.sublinhado) t.sublinhado = true;
    if (e.riscado) t.riscado = true;
    if (e.tamanho !== undefined) t.tamanho = e.tamanho;
    if (e.cor) t.cor = e.cor;
    this.trechosPar.push(t);
    this.buf = '';
  }

  private par(): void { this.fimParagrafo(false); }

  private adicionarBloco(b: Bloco): void {
    this.fecharTabela();
    this.blocos.push(b);
  }

  private fimParagrafo(naCelula: boolean): void {
    this.flushRun();
    const e = this.est();
    const trechos = this.trechosPar;
    const figs = this.figsPar;
    this.trechosPar = [];
    this.figsPar = [];
    let bloco: Bloco;
    const nivel = e.outline !== undefined ? (e.outline <= 5 ? e.outline + 1 : undefined)
      : e.estilo !== undefined ? nivelPorNome(this.estilos.get(e.estilo) ?? '') : undefined;
    if (nivel !== undefined) {
      const t: Titulo = { tipo: 'titulo', nivel: nivel as Titulo['nivel'], trechos };
      if (e.alinhamento) t.alinhamento = e.alinhamento;
      bloco = t;
    } else {
      const p: Paragrafo = { tipo: 'p', trechos };
      if (e.alinhamento) p.alinhamento = e.alinhamento;
      if (e.esquerda !== undefined || e.primeira !== undefined) p.recuo = { esquerda: e.esquerda, primeira: e.primeira };
      if (e.antes !== undefined) p.antes = e.antes;
      if (e.depois !== undefined) p.depois = e.depois;
      bloco = p;
    }
    const emCelula = (naCelula || e.intbl) && this.tabela !== null;
    const destino = (b: Bloco) => {
      if (emCelula) this.celulaBlocos.push(b);
      else this.adicionarBloco(b);
    };
    destino(bloco);
    for (const fg of figs) destino(fg);
  }

  private celula(): void {
    if (!this.tabela) return;
    if (this.trechosPar.length || this.figsPar.length || this.celulaBlocos.length === 0) this.fimParagrafo(true);
    const blocos = this.celulaBlocos.length ? this.celulaBlocos : [{ tipo: 'p', trechos: [] } as Paragrafo];
    this.celulaBlocos = [];
    this.linhaAtual.push({ blocos });
  }

  private linha(): void {
    if (!this.tabela) return;
    if (this.trechosPar.length || this.celulaBlocos.length) this.celula();
    const t = this.tabela;
    if (this.linhaAtual.length) {
      if (t.linhas.length === 0 && t.larguras.length === 0 && this.defs.length) {
        let ant = 0;
        for (const x of this.defs) { t.larguras.push(twipsPt(Math.max(0, x - ant))); ant = x; }
      }
      t.linhas.push(this.linhaAtual);
    }
    this.linhaAtual = [];
  }

  private fecharTabela(): void {
    if (!this.tabela) return;
    if (this.linhaAtual.length) this.linha();
    const t = this.tabela;
    this.tabela = null;
    this.celulaBlocos = [];
    if (t.linhas.length) this.blocos.push(t);
  }

  documento(): DocModel {
    this.flushRun();
    this.fimParagrafo(false);
    this.fecharTabela();
    // um parágrafo vazio no fim (do último \par) não é conteúdo
    while (this.blocos.length) {
      const ult = this.blocos[this.blocos.length - 1];
      if (ult.tipo === 'p' && ult.trechos.length === 0) this.blocos.pop(); else break;
    }
    const p = this.paper;
    let pagina: Pagina = { ...PAGINA_A4, margem: { ...(PAGINA_A4.margem ?? { cima: 70.87, direita: 70.87, baixo: 70.87, esquerda: 70.87 }) } };
    if (p.w && p.h && p.w > 0 && p.h > 0) {
      const m = (v: number | undefined) => (v !== undefined && v >= 0 && v <= 20000 ? twipsPt(v) : 90);
      pagina = { largura: twipsPt(p.w), altura: twipsPt(p.h), margem: { cima: m(p.mt), direita: m(p.mr), baixo: m(p.mb), esquerda: m(p.ml) } };
    }
    const doc = docVazio('fluxo', pagina);
    doc.conteudo = { forma: 'fluxo', pagina, blocos: this.blocos };
    doc.imagens = this.imagens;
    return doc;
  }
}

/** Leitor de RTF registrado no roteador. Como faz: confere o cabeçalho {\rtf, cria a máquina de estados e devolve o documento de fluxo. */
export const leitor: Leitor = {
  formato: 'rtf',
  reconhece(inicio, nome) {
    const cab = String.fromCharCode(...inicio.subarray(0, 5));
    return cab === '{\\rtf' && /\.rtf$/i.test(nome);
  },
  async ler(bytes, _opcoes, ctx) {
    const cab = String.fromCharCode(...bytes.subarray(0, 5));
    if (cab !== '{\\rtf') invalido();
    const r = new Rtf(ctx);
    await r.correr(bytes);
    const doc = r.documento();
    return doc;
  },
};

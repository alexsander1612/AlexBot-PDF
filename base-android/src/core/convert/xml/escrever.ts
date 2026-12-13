/**
 * Fase C (C01, Bento): escritor XML e escape seguro. Puro: roda no worker e no node.
 *
 *  - `escaparTexto` e `escaparAtributo` tiram antes os caracteres que o XML 1.0 não aceita (um único `\u0000`
 *    faz o Word recusar o arquivo inteiro). Atributos também escapam tab, LF e CR (senão viram espaço).
 *  - `EscritorXml` monta o texto em pedaços: `drenar()` entrega o que já foi montado, para o escritor não guardar
 *    o XML inteiro (ex.: document.xml de 60 MB) de uma vez.
 *  - Nome de elemento ou atributo inválido é bug nosso: INTERNO.
 */
import { ConvertError } from '../erros.ts';
import { LIMITES } from '../limites.ts';
import { PROIBIDOS_XML } from './sax.ts';

const INVALIDOS_GLOBAL = new RegExp(PROIBIDOS_XML.source, 'g');
export const NOME_XML = /^[A-Za-z_][A-Za-z0-9_.\-]*(?::[A-Za-z_][A-Za-z0-9_.\-]*)?$/;

/** Tira do texto o que o XML 1.0 não aceita. */
export function limparXml(s: string): string { return String(s).replace(INVALIDOS_GLOBAL, ''); }

/** Escape para conteúdo de elemento (`& < >`; o `>` também, para `]]>` nunca aparecer). */
export function escaparTexto(s: string): string {
  return limparXml(s).replace(/[&<>]/g, c => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
}

const ESC_ATRIBUTO: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\t': '&#9;', '\n': '&#10;', '\r': '&#13;' };
/** Escape para valor de atributo entre aspas duplas. */
export function escaparAtributo(s: string): string {
  return limparXml(s).replace(/[&<>"\t\n\r]/g, c => ESC_ATRIBUTO[c]);
}

const erroNome = (): never => { throw new ConvertError('INTERNO'); };
const validarNome = (n: string): string => (NOME_XML.test(n) ? n : erroNome());

export type ValorAtributo = string | number | boolean | undefined;

/** Montagem de XML bem formado: a pilha de elementos é conferida a cada passo. */
export class EscritorXml {
  private pilha: string[] = [];
  private partes: string[] = [];
  private tagAberta = false;
  private raizFeita = false;
  private profundidadeMax: number;

  constructor(opcoes: { profundidade?: number } = {}) {
    this.profundidadeMax = opcoes.profundidade ?? LIMITES.profundidade;
  }

  /** Declaração `<?xml ...?>` (só no começo, antes da raiz). */
  declaracao(): this {
    if (this.partes.length || this.raizFeita) erroNome();
    this.partes.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n');
    return this;
  }

  /** Abre um elemento. Atributos `undefined` são omitidos. */
  abrir(nome: string, atributos?: Record<string, ValorAtributo>): this {
    this.fecharInicio();
    validarNome(nome);
    if (this.pilha.length === 0) { if (this.raizFeita) erroNome(); this.raizFeita = true; }
    if (this.pilha.length + 1 > this.profundidadeMax) erroNome();
    let t = '<' + nome;
    if (atributos) {
      for (const k of Object.keys(atributos)) {
        const v = atributos[k];
        if (v === undefined) continue;
        t += ` ${validarNome(k)}="${escaparAtributo(String(v))}"`;
      }
    }
    this.partes.push(t);
    this.pilha.push(nome);
    this.tagAberta = true;
    return this;
  }

  /** Texto do elemento atual (escapado). */
  texto(s: string): this {
    if (this.pilha.length === 0) erroNome();
    this.fecharInicio();
    if (s) this.partes.push(escaparTexto(s));
    return this;
  }

  /** Trecho já escapado pelo chamador (só para conteúdo que o próprio escritor gerou). */
  bruto(s: string): this {
    if (this.pilha.length === 0) erroNome();
    this.fecharInicio();
    this.partes.push(s);
    return this;
  }

  /** Fecha o elemento atual. Se `nome` vier, tem de ser o do topo da pilha. */
  fechar(nome?: string): this {
    if (this.pilha.length === 0) erroNome();
    const n = this.pilha.pop() as string;
    if (nome !== undefined && nome !== n) erroNome();
    if (this.tagAberta) { this.partes.push('/>'); this.tagAberta = false; }
    else this.partes.push(`</${n}>`);
    return this;
  }

  /** Elemento sem conteúdo. */
  vazio(nome: string, atributos?: Record<string, ValorAtributo>): this {
    return this.abrir(nome, atributos).fechar();
  }

  /** Quantos elementos estão abertos. */
  get profundidade(): number { return this.pilha.length; }

  /** Devolve o texto montado até aqui e esvazia o buffer (para escrever em pedaços). */
  drenar(): string {
    this.fecharInicio();
    const s = this.partes.join('');
    this.partes = [];
    return s;
  }

  /** Fim do documento: a pilha tem de estar vazia. */
  resultado(): string {
    if (this.pilha.length !== 0 || !this.raizFeita) erroNome();
    return this.drenar();
  }

  private fecharInicio(): void {
    if (this.tagAberta) { this.partes.push('>'); this.tagAberta = false; }
  }
}

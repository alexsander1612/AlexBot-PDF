/**
 * Fase C (C01, Bento): leitor XML ESTRITO e próprio (sem biblioteca). Puro: roda no worker e no node.
 *
 * Recusa, sempre com INVALIDO e a frase padrão (nunca trecho do documento):
 *  - `<!DOCTYPE`, `<!ENTITY` e qualquer `<!` que não seja comentário ou CDATA (XXE e bilhão de risadas);
 *  - entidades que não sejam as 5 padrão (`&amp; &lt; &gt; &quot; &apos;`) e referências numéricas válidas;
 *  - profundidade acima de LIMITES.profundidade (256), nós e atributos acima dos tetos;
 *  - caracteres proibidos pelo XML 1.0 (controles, U+FFFE/U+FFFF, surrogates soltos);
 *  - tags que não fecham, fecham errado ou se cruzam; mais de uma raiz; texto solto fora da raiz.
 * Texto é preservado como está (espaços inclusos), porque `xml:space` depende disso.
 * Texto e CDATA viram o mesmo `texto` (CDATA não é decodificado; o resto é).
 */
import { ConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES } from '../limites.ts';

export type Atributos = Record<string, string>;
export interface No { nome: string; atributos: Atributos; filhos: (No | string)[] }
export interface Manipulador {
  abrir(nome: string, atributos: Atributos): void;
  fechar(nome: string): void;
  texto(t: string): void;
}
export interface OpcoesXml {
  /** Profundidade máxima (padrão: LIMITES.profundidade). */
  profundidade?: number;
  /** Nós máximos (padrão: LIMITES.xml.nosNaArvore). */
  nos?: number;
  /** Tamanho máximo do texto de entrada, em caracteres (padrão: LIMITES.zip.parteXml). */
  tamanhoMaximo?: number;
}

function invalido(): never { throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura); }

/** Caracteres que o XML 1.0 não aceita, e surrogates sem par. */
export const PROIBIDOS_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const NOME = /^[A-Za-z_À-￿][A-Za-z0-9_.\-·À-￿]*(?::[A-Za-z_À-￿][A-Za-z0-9_.\-·À-￿]*)?$/;
const NOME_SOLTO = /[^\s/>=<"']+/y;
const ESPACO = /[ \t\r\n]/;
const SO_ESPACO = /^[ \t\r\n]*$/;
const LEGAL = (cp: number) => cp === 0x9 || cp === 0xa || cp === 0xd || (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff);
const NOMEADAS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const REF = /&(?:#x([0-9A-Fa-f]{1,8})|#([0-9]{1,8})|(amp|lt|gt|quot|apos));/g;

/** Decodifica as referências. Qualquer `&` que não seja referência válida é INVALIDO. */
function decodificar(t: string): string {
  if (t.indexOf('&') < 0) return t;
  let refs = 0;
  const saida = t.replace(REF, (_m, hex: string | undefined, dec: string | undefined, nome: string | undefined) => {
    refs++;
    if (nome !== undefined) return NOMEADAS[nome];
    const cp = hex !== undefined ? parseInt(hex, 16) : parseInt(dec as string, 10);
    if (!LEGAL(cp)) invalido();
    return String.fromCodePoint(cp);
  });
  if (t.split('&').length - 1 !== refs) invalido();
  return saida;
}

/** Valor de atributo: espaços em branco literais viram espaço (regra do XML); depois as referências. */
const decodificarAtributo = (t: string): string => decodificar(t.replace(/[\t\n\r]/g, ' '));

/**
 * Percorre o XML e avisa o `manipulador` (estilo SAX). Lança INVALIDO em qualquer coisa fora da lista acima.
 */
export function percorrerXml(s: string, m: Manipulador, o: OpcoesXml = {}): void {
  const prof = o.profundidade ?? LIMITES.profundidade;
  const maxNos = o.nos ?? LIMITES.xml.nosNaArvore;
  const maxAtr = LIMITES.xml.atributosPorElemento;
  if (typeof s !== 'string') invalido();
  if (PROIBIDOS_XML.test(s)) invalido();
  const n = s.length;
  let i = s.charCodeAt(0) === 0xfeff ? 1 : 0;
  const pilha: string[] = [];
  let raizVista = false, nos = 0;

  while (i < n) {
    if (s.charCodeAt(i) !== 60 /* < */) {
      const lt = s.indexOf('<', i);
      const fim = lt < 0 ? n : lt;
      const bruto = s.slice(i, fim);
      i = fim;
      if (pilha.length === 0) { if (!SO_ESPACO.test(bruto)) invalido(); continue; }
      if (bruto.indexOf(']]>') >= 0) invalido();
      if (bruto.length) m.texto(decodificar(bruto.replace(/\r\n?/g, '\n')));
      continue;
    }
    if (s.startsWith('<!--', i)) {
      const fim = s.indexOf('-->', i + 4);
      if (fim < 0) invalido();
      i = fim + 3; continue;
    }
    if (s.startsWith('<![CDATA[', i)) {
      const fim = s.indexOf(']]>', i + 9);
      if (fim < 0 || pilha.length === 0) invalido();
      m.texto(s.slice(i + 9, fim).replace(/\r\n?/g, '\n'));
      i = fim + 3; continue;
    }
    if (s.startsWith('<?', i)) {
      const fim = s.indexOf('?>', i + 2);
      if (fim < 0) invalido();
      // a declaração <?xml ...?> só vale no começo do documento
      if (/^<\?xml[ \t\r\n?]/.test(s.slice(i, i + 6)) && i !== (s.charCodeAt(0) === 0xfeff ? 1 : 0)) invalido();
      i = fim + 2; continue;
    }
    if (s.startsWith('<!', i)) invalido();                   // DOCTYPE, ENTITY, ATTLIST... recusados
    if (s.startsWith('</', i)) {
      const fim = s.indexOf('>', i + 2);
      if (fim < 0) invalido();
      const nome = s.slice(i + 2, fim).replace(/[ \t\r\n]+$/, '');
      if (!NOME.test(nome) || pilha.length === 0 || pilha[pilha.length - 1] !== nome) invalido();
      pilha.pop();
      m.fechar(nome);
      i = fim + 1; continue;
    }
    // elemento de abertura
    NOME_SOLTO.lastIndex = i + 1;
    const achou = NOME_SOLTO.exec(s);
    if (!achou || achou.index !== i + 1 || !NOME.test(achou[0])) invalido();
    const nome = achou[0];
    let p = i + 1 + nome.length;
    const atributos: Atributos = Object.create(null);
    let qtd = 0, autoFechado = false;
    for (;;) {
      const inicioEsp = p;
      while (p < n && ESPACO.test(s[p])) p++;
      if (p >= n) invalido();
      if (s[p] === '>') { p++; break; }
      if (s[p] === '/') { if (s[p + 1] !== '>') invalido(); autoFechado = true; p += 2; break; }
      if (p === inicioEsp) invalido();                           // atributo colado no anterior
      NOME_SOLTO.lastIndex = p;
      const a = NOME_SOLTO.exec(s);
      if (!a || a.index !== p || !NOME.test(a[0])) invalido();
      const an = a[0];
      p += an.length;
      while (p < n && ESPACO.test(s[p])) p++;
      if (s[p] !== '=') invalido();
      p++;
      while (p < n && ESPACO.test(s[p])) p++;
      const q = s[p];
      if (q !== '"' && q !== "'") invalido();
      const fimV = s.indexOf(q, p + 1);
      if (fimV < 0) invalido();
      const bruto = s.slice(p + 1, fimV);
      if (bruto.indexOf('<') >= 0) invalido();
      if (an in atributos) invalido();
      atributos[an] = decodificarAtributo(bruto);
      if (++qtd > maxAtr) invalido();
      p = fimV + 1;
    }
    nos++;
    if (nos > maxNos) invalido();
    if (pilha.length === 0) {
      if (raizVista) invalido();                                 // segunda raiz
      raizVista = true;
    }
    if (pilha.length + 1 > prof) invalido();
    m.abrir(nome, atributos);
    if (autoFechado) {
      m.fechar(nome);
    } else {
      pilha.push(nome);
    }
    i = p;
  }
  if (pilha.length !== 0 || !raizVista) invalido();
}

/** Árvore: elementos com atributos e filhos (elementos ou textos). Texto solto entre elementos é preservado. */
export function lerXml(s: string, o: OpcoesXml = {}): No {
  const teto = o.tamanhoMaximo ?? LIMITES.zip.parteXml;
  if (typeof s !== 'string' || s.length > teto) throw new ConvertError('EXPANDE_DEMAIS', 'Este arquivo se expande demais quando aberto e poderia travar o app. Por segurança, ele não foi convertido.');
  const r: { raiz?: No } = {};
  const pilha: No[] = [];
  percorrerXml(s, {
    abrir(nome, atributos) {
      const no: No = { nome, atributos, filhos: [] };
      if (pilha.length) pilha[pilha.length - 1].filhos.push(no); else r.raiz = no;
      pilha.push(no);
    },
    fechar() { pilha.pop(); },
    texto(t) {
      const filhos = pilha[pilha.length - 1].filhos;
      if (typeof filhos[filhos.length - 1] === 'string') filhos[filhos.length - 1] = (filhos[filhos.length - 1] as string) + t;
      else filhos.push(t);
    },
  }, o);
  if (!r.raiz) invalido();
  return r.raiz;
}

/** Nome sem o prefixo (`w:p` → `p`). */
export const nomeLocal = (nome: string): string => { const p = nome.indexOf(':'); return p < 0 ? nome : nome.slice(p + 1); };

/** Filhos que são elementos (opcionalmente só os de um nome, comparado sem o prefixo). */
export function elementos(no: No, nome?: string): No[] {
  const saida: No[] = [];
  for (const f of no.filhos) if (typeof f !== 'string' && (nome === undefined || nomeLocal(f.nome) === nome)) saida.push(f);
  return saida;
}
/** Primeiro filho-elemento com esse nome local, ou undefined. */
export function elemento(no: No, nome: string): No | undefined {
  for (const f of no.filhos) if (typeof f !== 'string' && nomeLocal(f.nome) === nome) return f;
  return undefined;
}
/** Texto de todo o conteúdo, em ordem (sem separadores). */
export function textoDe(no: No): string {
  let t = '';
  for (const f of no.filhos) t += typeof f === 'string' ? f : textoDe(f);
  return t;
}
/** Valor de atributo pelo nome local (ignora o prefixo), ou undefined. */
export function atributo(no: No, nome: string): string | undefined {
  for (const k of Object.keys(no.atributos)) if (nomeLocal(k) === nome) return no.atributos[k];
  return undefined;
}

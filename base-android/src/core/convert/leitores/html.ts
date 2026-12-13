/**
 * Fase C (C12, Nina): leitor de HTML e XHTML → DocModel 'fluxo'. Próprio: SEM DOM, SEM innerHTML, SEM rede.
 *
 * - Tokenizador tolerante (tags, atributos com ou sem aspas, comentários, DOCTYPE, entidades) → árvore, com
 *   fechamento implícito de p, li, dt/dd, tr, td/th e thead/tbody/tfoot. Profundidade acima de 256 é achatada;
 *   número de nós acima de LIMITES.xml.nosNaArvore é INVALIDO.
 * - Lista permitida: títulos h1–h6, p e blocos (div, section, article...), br, hr (sem bloco), listas e tabelas,
 *   b/strong, i/em, u, s/del, sub, sup, code/kbd (mono), a (só link seguro), img (só data: de JPEG ou PNG), pre,
 *   blockquote. Alinhamento vem de `align` ou de `style="text-align"`. Outra marca: some, fica o texto.
 * - DESCARTADOS com o conteúdo: script, style, iframe, object, embed, form, svg, math, template, noscript, head.
 *   Atributos on* são ignorados; de `style` só se leem text-align, font-weight, font-style e text-decoration.
 * - <img> com src externo ou javascript: nunca é buscado: vira o texto alternativo e o aviso RECURSO_EXTERNO_IGNORADO.
 */
import type { Alinhamento, Bloco, Celula, Ctx, DocModel, Figura, ImagemDoc, Leitor, Lista, Tabela, Trecho } from '../contrato.ts';
import { linkSeguro } from '../contrato.ts';
import { ConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES, conferirTamanho } from '../limites.ts';
import { docVazio, PAGINA_A4 } from '../modelo.ts';
import { reconhecer } from '../formatos.ts';
import { decodificarCp1252 } from './comum-word.ts';
import { decodificarEntidades, decodificarTexto, juntarTrechos, limparBordas, RECUO_CITACAO, resolverDeDados } from './comum-web.ts';
import type { ResolverImagem } from './comum-web.ts';

/** Nó da árvore HTML: marca (em minúsculas), atributos e filhos (nós ou textos). */
export interface NoHtml { tag: string; attrs: Map<string, string>; filhos: (NoHtml | string)[] }
/** Marcas de texto herdadas: o trecho sem o texto (negrito, itálico, sublinhado, riscado, sub, sobrescrito, família e link). */
type Estilo = Partial<Omit<Trecho, 'texto'>>;
/** Item de uma lista do modelo. */
type ItemLista = Lista['itens'][number];

/** Marcas sem fechamento (void): não recebem filhos, como br, img, hr e input. */
const VAZIOS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
/** Marcas que somem com todo o conteúdo: scripts, estilos, objetos, formulários, SVG, MathML, modelos e cabeçalho. */
const DESCARTADOS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'svg', 'math', 'template', 'noscript', 'head']);
/** Marcas cujo conteúdo é código, não texto (script e style): são puladas até o fechamento. */
const TEXTO_BRUTO = new Set(['script', 'style']);
/** Marcas cujo conteúdo é texto literal (title e textarea): só as entidades são decodificadas, sem marcação interna. */
const RCDATA = new Set(['title', 'textarea']);
/** Marcas de bloco: abrir e fechar uma delas quebra o parágrafo em montagem. */
const BLOCOS = new Set([
  'address', 'article', 'aside', 'blockquote', 'body', 'caption', 'center', 'dd', 'div', 'dl', 'dt', 'fieldset', 'figcaption',
  'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'html', 'li', 'main', 'nav', 'ol', 'p', 'pre',
  'section', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
]);
/** Abrir um destes fecha um <p> aberto. */
const FECHA_P = new Set(['address', 'article', 'aside', 'blockquote', 'div', 'dl', 'fieldset', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']);
/** Conjunto só com p, usado para fechar um parágrafo aberto. */
const SO_P = new Set(['p']);
/** Células de tabela: td e th. */
const CELULAS = new Set(['td', 'th']);
/** Grupos de linhas de tabela: thead, tbody e tfoot. */
const GRUPOS = new Set(['thead', 'tbody', 'tfoot']);
/** A cada 4096 passos de leitura o leitor confere o cancelamento e cede o processador. */
const CEDER_A_CADA = 4096;
/** Espaços em branco do HTML: espaço, tab, quebra de linha e avanço de página. */
const ESPACO = /[ \t\r\n\f]/;
/** Quantos caracteres olhar à frente para reconhecer uma marca de fechamento (</tag ...>). */
const MAX_TRECHO_FECHAMENTO = 300;
/** Tamanho (caracteres) do título do documento. */
const MAX_TITULO = 300;
/** Bytes lidos do começo do arquivo para achar o encoding declarado e para reconhecer o HTML. */
const MAX_CABECALHO_BYTES = 2048;
const MAX_BYTES_ASCII = 512;
/** Rowspan máximo aceito (o limite do HTML). */
const MAX_LINHAS_MESCLA = 65534;
/** Figura sem tamanho: o tamanho em pixels a 96 dpi vira pontos (72/96 = 0,75). */
const PT_POR_PX = 0.75;

// ───────── tokenizador → árvore ─────────

/** Resultado de ler uma abertura de marca: nome, atributos, posição final e se fechou sozinha (/>). */
interface TagLida { nome: string; attrs: Map<string, string>; fim: number; fechada: boolean }

/** Lê uma abertura de tag a partir do `<` em `i`. `null` se não fecha (o `<` vira texto). */
function lerTag(s: string, i: number): TagLida | null {
  const n = s.length;
  let p = i + 1;
  const ini = p;
  while (p < n && /[A-Za-z0-9:_-]/.test(s[p])) p++;
  const nome = s.slice(ini, p).toLowerCase();
  if (nome === '') return null;
  const attrs = new Map<string, string>();
  let fechada = false;
  for (;;) {
    while (p < n && ESPACO.test(s[p])) p++;
    if (p >= n) return null;
    const c = s[p];
    if (c === '>') { p++; break; }
    if (c === '/') {
      if (s[p + 1] === '>') { fechada = true; p += 2; break; }
      p++;
      continue;
    }
    const a0 = p;
    while (p < n && !ESPACO.test(s[p]) && s[p] !== '/' && s[p] !== '>' && s[p] !== '=') p++;
    if (p === a0) { p++; continue; }
    const an = s.slice(a0, p).toLowerCase();
    while (p < n && ESPACO.test(s[p])) p++;
    let valor = '';
    if (s[p] === '=') {
      p++;
      while (p < n && ESPACO.test(s[p])) p++;
      const q = s[p];
      if (q === '"' || q === "'") {
        const fimV = s.indexOf(q, p + 1);
        if (fimV < 0) return null;
        valor = s.slice(p + 1, fimV);
        p = fimV + 1;
      } else {
        const v0 = p;
        while (p < n && !ESPACO.test(s[p]) && s[p] !== '>') p++;
        valor = s.slice(v0, p);
      }
    }
    if (!attrs.has(an)) attrs.set(an, decodificarEntidades(valor));
  }
  return { nome, attrs, fim: p, fechada };
}

/** Acha `</nome` (sem diferenciar maiúsculas) a partir de `de`. Devolve o índice do `<` ou -1. */
function acharFechamento(s: string, nome: string, de: number): number {
  const lower = s.toLowerCase();
  let k = lower.indexOf('</' + nome, de);
  while (k >= 0) {
    const depois = lower[k + 2 + nome.length];
    if (depois === undefined || depois === '>' || ESPACO.test(depois) || depois === '/') return k;
    k = lower.indexOf('</' + nome, k + 1);
  }
  return -1;
}

/** Fecha os nós abertos do topo da pilha enquanto o nome do topo estiver no conjunto. A raiz nunca sai da pilha. */
function fecharSe(pilha: NoHtml[], nomes: Set<string>): void {
  while (pilha.length > 1 && nomes.has(pilha[pilha.length - 1].tag)) pilha.pop();
}

/** Monta a árvore. Tolerante: nada aqui lança, exceto excesso de nós (INVALIDO). Cede a vez a cada tanto. */
async function arvoreDe(s: string, ctx: Ctx): Promise<NoHtml> {
  const raiz: NoHtml = { tag: '#raiz', attrs: new Map(), filhos: [] };
  const pilha: NoHtml[] = [raiz];
  const ultimoMais = s.lastIndexOf('>');
  let nos = 0;
  const pai = (): NoHtml => pilha[pilha.length - 1];
  const texto = (t: string): void => {
    if (t === '') return;
    const f = pai().filhos;
    if (typeof f[f.length - 1] === 'string') f[f.length - 1] = (f[f.length - 1] as string) + t;
    else f.push(t);
  };
  const no = (tag: string, attrs: Map<string, string>): NoHtml => {
    if (++nos > LIMITES.xml.nosNaArvore) throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura);
    return { tag, attrs, filhos: [] };
  };
  let i = 0;
  let passos = 0;
  while (i < s.length) {
    if (++passos % CEDER_A_CADA === 0) { ctx.conferir(); await ctx.ceder(); }
    const lt = s.indexOf('<', i);
    if (lt < 0) { texto(decodificarEntidades(s.slice(i))); break; }
    if (lt > i) texto(decodificarEntidades(s.slice(i, lt)));
    i = lt;
    if (s.startsWith('<!--', i)) {
      const f = s.indexOf('-->', i + 4);
      i = f < 0 ? s.length : f + 3;
      continue;
    }
    const prox = s[i + 1];
    if (prox === '!' || prox === '?') {
      const f = s.indexOf('>', i + 2);
      i = f < 0 ? s.length : f + 1;
      continue;
    }
    if (prox === '/') {
      const m = /^<\/([A-Za-z][A-Za-z0-9:_-]*)[^>]*>/.exec(s.slice(i, i + MAX_TRECHO_FECHAMENTO));
      if (m) {
        const nome = m[1].toLowerCase();
        for (let k = pilha.length - 1; k >= 1; k--) {
          if (pilha[k].tag === nome) { pilha.length = k; break; }
        }
        i += m[0].length;
        continue;
      }
      texto('<');
      i++;
      continue;
    }
    if (!/[A-Za-z]/.test(prox ?? '') || i > ultimoMais) { texto('<'); i++; continue; }
    const t = lerTag(s, i);
    if (!t) { texto('<'); i++; continue; }
    i = t.fim;
    if (FECHA_P.has(t.nome)) fecharSe(pilha, SO_P);
    if (t.nome === 'li') fecharSe(pilha, new Set(['li']));
    if (t.nome === 'dt' || t.nome === 'dd') fecharSe(pilha, new Set(['dt', 'dd']));
    if (t.nome === 'tr') fecharSe(pilha, new Set([...CELULAS, 'tr']));
    if (CELULAS.has(t.nome)) fecharSe(pilha, CELULAS);
    if (GRUPOS.has(t.nome)) fecharSe(pilha, new Set([...CELULAS, 'tr', ...GRUPOS]));
    if (TEXTO_BRUTO.has(t.nome)) {          // script e style: o conteúdo é descartado até o fechamento
      if (!t.fechada) {
        const f = acharFechamento(s, t.nome, i);
        i = f < 0 ? s.length : (s.indexOf('>', f) + 1 || s.length);
      }
      continue;
    }
    const filho = no(t.nome, t.attrs);
    if (RCDATA.has(t.nome) && !t.fechada) {
      const f = acharFechamento(s, t.nome, i);
      const fimTexto = f < 0 ? s.length : f;
      filho.filhos.push(decodificarEntidades(s.slice(i, fimTexto)));
      pai().filhos.push(filho);
      i = f < 0 ? s.length : (s.indexOf('>', f) + 1 || s.length);
      continue;
    }
    if (VAZIOS.has(t.nome) || t.fechada) {
      pai().filhos.push(filho);
      continue;
    }
    if (pilha.length >= LIMITES.profundidade) {
      continue;     // profundidade excessiva: a marca some, o texto e os filhos ficam no nível de cima
    }
    pai().filhos.push(filho);
    pilha.push(filho);
  }
  return raiz;
}

// ───────── conversão: árvore → blocos ─────────

/** Acumulador da conversão: blocos prontos, trechos do parágrafo em montagem, alinhamento atual e recuo de citação. */
interface Acumulador { out: Bloco[]; acc: Trecho[]; alinhamento?: Alinhamento; recuo: number }
/** Estado da conversão: contexto do worker e resolvedor de imagens. */
interface Estado { ctx: Ctx; resolver: ResolverImagem }

/** Fecha o parágrafo em montagem. Como faz: junta os trechos, tira espaços das pontas e só grava se sobrou algum trecho; aplica alinhamento e recuo. */
function fecharParagrafo(a: Acumulador): void {
  const ts = limparBordas(juntarTrechos(a.acc));
  a.acc = [];
  if (ts.length === 0) return;
  const p: Bloco = { tipo: 'p', trechos: ts };
  if (a.alinhamento !== undefined) p.alinhamento = a.alinhamento;
  if (a.recuo > 0) p.recuo = { esquerda: a.recuo };
  a.out.push(p);
}

/** Alinhamento de HTML e de CSS (left/start, center, right/end, justify) para os valores do modelo. */
const ALINHAMENTOS = new Map<string, Alinhamento>([
  ['left', 'esquerda'], ['start', 'esquerda'], ['center', 'centro'], ['right', 'direita'], ['end', 'direita'], ['justify', 'justificado'],
]);

/** Declarações de `style` que o leitor usa (chave em minúsculas). */
function estiloCss(v: string | undefined): Map<string, string> {
  const r = new Map<string, string>();
  if (!v) return r;
  for (const par of v.split(';')) {
    const k = par.indexOf(':');
    if (k < 0) continue;
    const nome = par.slice(0, k).trim().toLowerCase();
    if (nome === 'text-align' || nome === 'font-weight' || nome === 'font-style' || nome === 'text-decoration' || nome === 'text-decoration-line') {
      r.set(nome, par.slice(k + 1).trim().toLowerCase());
    }
  }
  return r;
}

/** Alinhamento de um elemento. O atributo align tem prioridade; sem ele, vale o text-align do style. */
function alinhamentoDe(f: NoHtml): Alinhamento | undefined {
  const a = f.attrs.get('align');
  if (a !== undefined) return ALINHAMENTOS.get(a.trim().toLowerCase());
  const t = estiloCss(f.attrs.get('style')).get('text-align');
  return t !== undefined ? ALINHAMENTOS.get(t) : undefined;
}

/** Marcas de texto de um elemento: a marca da tag (b, i, u, s, sub, sup, code...) e o que o style pede (font-weight de 600 para cima, font-style, text-decoration). */
function estiloDe(f: NoHtml, est: Estilo): Estilo {
  const r: Estilo = { ...est };
  switch (f.tag) {
    case 'b': case 'strong': r.negrito = true; break;
    case 'i': case 'em': case 'cite': case 'var': r.italico = true; break;
    case 'u': case 'ins': r.sublinhado = true; break;
    case 's': case 'strike': case 'del': r.riscado = true; break;
    case 'sub': r.subscrito = true; break;
    case 'sup': r.sobrescrito = true; break;
    case 'code': case 'kbd': case 'samp': case 'tt': r.familia = 'mono'; break;
    default: break;
  }
  const css = estiloCss(f.attrs.get('style'));
  const peso = css.get('font-weight');
  if (peso !== undefined && (peso === 'bold' || peso === 'bolder' || /^[6-9]00$/.test(peso))) r.negrito = true;
  if (css.get('font-style') === 'italic') r.italico = true;
  const deco = css.get('text-decoration') ?? css.get('text-decoration-line') ?? '';
  if (deco.includes('underline')) r.sublinhado = true;
  if (deco.includes('line-through')) r.riscado = true;
  return r;
}

/** Medida de imagem em pixels (`120`, `120px`) para pontos. `undefined` se não for número simples. */
function pixelsPt(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const m = /^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/i.exec(v);
  return m ? parseFloat(m[1]) * PT_POR_PX : undefined;
}

/** Imagem de um img. Como faz: se o resolvedor aceita (data: JPEG ou PNG), vira figura com width e height (px para pt) ou o tamanho da imagem; sem imagem, fica o texto alternativo. */
async function imagemElemento(f: NoHtml, est: Estilo, a: Acumulador, st: Estado): Promise<void> {
  const src = f.attrs.get('src') ?? '';
  const alt = (f.attrs.get('alt') ?? '').replace(/\s+/g, ' ').trim();
  const img = await st.resolver(src);
  if (!img) {
    if (alt !== '') a.acc.push({ ...est, texto: alt });
    return;
  }
  fecharParagrafo(a);
  const w = pixelsPt(f.attrs.get('width'));
  const h = pixelsPt(f.attrs.get('height'));
  const figura: Figura = {
    tipo: 'imagem',
    imagem: img.id,
    largura: w ?? img.largura * PT_POR_PX,
    altura: h ?? (w !== undefined ? w * img.altura / img.largura : img.altura * PT_POR_PX),
  };
  if (alt !== '') figura.alt = alt;
  a.out.push(figura);
}

/** Texto bruto de um <pre>: sem marcação, `<br>` vira quebra, sem a quebra inicial. */
function textoBruto(f: NoHtml): string {
  let t = '';
  const rec = (n: NoHtml): void => {
    for (const x of n.filhos) {
      if (typeof x === 'string') t += x;
      else if (x.tag === 'br') t += '\n';
      else if (!DESCARTADOS.has(x.tag)) rec(x);
    }
  };
  rec(f);
  return t.startsWith('\n') ? t.slice(1) : t;
}

/** Título do documento: o texto da primeira marca title, limitado a MAX_TITULO caracteres. */
function tituloDoDocumento(no: NoHtml): string | undefined {
  if (no.tag === 'title') {
    const t = textoSimples(no).replace(/\s+/g, ' ').trim();
    return t === '' ? undefined : t.slice(0, MAX_TITULO);
  }
  for (const f of no.filhos) {
    if (typeof f === 'string') continue;
    const r = tituloDoDocumento(f);
    if (r !== undefined) return r;
  }
  return undefined;
}

/** Texto de um nó e de seus filhos, sem marcação. */
function textoSimples(no: NoHtml): string {
  let t = '';
  for (const f of no.filhos) t += typeof f === 'string' ? f : textoSimples(f);
  return t;
}

/** Percorre filhos (texto, marcas e blocos) acumulando trechos e blocos. Núcleo do conversor. */
async function caminhar(nos: (NoHtml | string)[], est: Estilo, a: Acumulador, st: Estado, prof: number): Promise<void> {
  if (prof > LIMITES.profundidade) return;
  for (const f of nos) {
    if (typeof f === 'string') {
      a.acc.push({ ...est, texto: f.replace(/[ \t\r\n\f]+/g, ' ') });
      continue;
    }
    if (DESCARTADOS.has(f.tag) || f.tag === 'title') continue;
    if (BLOCOS.has(f.tag)) {
      fecharParagrafo(a);
      await bloco(f, est, a, st, prof);
      fecharParagrafo(a);
      continue;
    }
    switch (f.tag) {
      case 'br':
        a.acc.push({ ...est, texto: '\n' });
        break;
      case 'img':
        await imagemElemento(f, est, a, st);
        break;
      case 'a': {
        const link = linkSeguro(f.attrs.get('href'));
        await caminhar(f.filhos, link ? { ...est, link } : est, a, st, prof + 1);
        break;
      }
      default:
        await caminhar(f.filhos, estiloDe(f, est), a, st, prof + 1);
    }
  }
}

/** Converte um elemento de bloco. Como faz: h1 a h6 viram título (figuras de dentro saem depois); ul e ol viram lista; table vira tabela; pre vira código; blockquote aumenta o recuo; hr não gera bloco; o resto vira parágrafo. No fim, alinhamento e recuo voltam ao valor anterior. */
async function bloco(f: NoHtml, est: Estilo, a: Acumulador, st: Estado, prof: number): Promise<void> {
  const alinhAnt = a.alinhamento, recuoAnt = a.recuo;
  const al = alinhamentoDe(f);
  if (al !== undefined) a.alinhamento = al;
  try {
    const tag = f.tag;
    if (/^h[1-6]$/.test(tag)) {
      const sub: Acumulador = { out: [], acc: [], recuo: 0 };
      if (a.alinhamento !== undefined) sub.alinhamento = a.alinhamento;
      await caminhar(f.filhos, est, sub, st, prof + 1);
      const trechos = limparBordas(juntarTrechos(sub.acc));
      sub.acc = [];                       // o texto do título não pode sair também como parágrafo
      if (trechos.length > 0) {
        const t: Bloco = { tipo: 'titulo', nivel: Number(tag[1]) as 1 | 2 | 3 | 4 | 5 | 6, trechos };
        if (a.alinhamento !== undefined) t.alinhamento = a.alinhamento;
        a.out.push(t);
      }
      a.out.push(...sub.out);             // só o que não é texto (figuras dentro do título)
    } else if (tag === 'ul' || tag === 'ol') {
      const itens = await itensDe(f, est, st, prof + 1, 0);
      if (itens.length > 0) a.out.push({ tipo: 'lista', ordenada: tag === 'ol', itens });
    } else if (tag === 'table') {
      const t = await tabelaElemento(f, est, st, prof + 1);
      if (t) a.out.push(t);
    } else if (tag === 'pre') {
      const texto = textoBruto(f);
      if (texto !== '') a.out.push({ tipo: 'codigo', texto });
    } else if (tag === 'blockquote') {
      a.recuo = recuoAnt + RECUO_CITACAO;
      await caminhar(f.filhos, est, a, st, prof + 1);
      fecharParagrafo(a);
    } else if (tag === 'hr') {
      // linha horizontal: não há bloco equivalente no modelo
    } else {
      await caminhar(f.filhos, est, a, st, prof + 1);
      fecharParagrafo(a);
    }
  } finally {
    a.alinhamento = alinhAnt;
    a.recuo = recuoAnt;
  }
}

/** Itens de uma lista. Sublistas viram itens com nível + 1, logo depois do item que as contém. */
async function itensDe(lista: NoHtml, est: Estilo, st: Estado, prof: number, nivel: number): Promise<ItemLista[]> {
  const itens: ItemLista[] = [];
  for (const f of lista.filhos) {
    if (typeof f === 'string' || DESCARTADOS.has(f.tag)) continue;
    if (f.tag === 'ul' || f.tag === 'ol') {
      itens.push(...await itensDe(f, est, st, prof + 1, nivel + 1));
      continue;
    }
    const conteudo = f.filhos.filter(c => typeof c === 'string' || (c.tag !== 'ul' && c.tag !== 'ol'));
    const subs = f.filhos.filter((c): c is NoHtml => typeof c !== 'string' && (c.tag === 'ul' || c.tag === 'ol'));
    const acc: Acumulador = { out: [], acc: [], recuo: 0 };
    await caminhar(conteudo, est, acc, st, prof + 1);
    fecharParagrafo(acc);
    itens.push({ nivel, blocos: acc.out });
    for (const s of subs) itens.push(...await itensDe(s, est, st, prof + 1, nivel + 1));
  }
  return itens;
}

/** Lê um atributo inteiro (colspan, rowspan): valor de 1 até o teto; sem número válido, o padrão. */
function inteiroAtributo(v: string | undefined, padrao: number, teto: number): number {
  const n = v === undefined ? NaN : parseInt(v, 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, teto) : padrao;
}

/** Converte uma tabela. Como faz: colhe as linhas (também dentro de thead, tbody e tfoot); linha sem td é cabeçalho; colspan e rowspan viram mesclagens, e a coluna coberta por rowspan é pulada nas linhas seguintes; th vira negrito. */
async function tabelaElemento(t: NoHtml, est: Estilo, st: Estado, prof: number): Promise<Tabela | undefined> {
  // linhas: <tr> diretos ou dentro de thead/tbody/tfoot (linha de thead conta como cabeçalho)
  const linhas: { no: NoHtml; cabecalho: boolean }[] = [];
  const colher = (n: NoHtml, emThead: boolean): void => {
    for (const f of n.filhos) {
      if (typeof f === 'string') continue;
      if (f.tag === 'tr') linhas.push({ no: f, cabecalho: emThead || f.filhos.every(c => typeof c === 'string' || c.tag !== 'td') });
      else if (GRUPOS.has(f.tag)) colher(f, f.tag === 'thead');
    }
  };
  colher(t, false);
  if (linhas.length === 0) return undefined;
  /** Colunas máximas da tabela: acima disso ela é cortada com aviso TABELA_INCERTA. */
  const MAX_COLUNAS = 1000;
  const linhasSaida: Celula[][] = [];
  const cobertas = new Map<number, { cel: Celula; ate: number }>();   // coluna → célula que a cobre até a linha `ate`
  let cabecalho = 0, ainda = true;
  for (let r = 0; r < linhas.length; r++) {
    await st.ctx.ceder();
    const { no: tr } = linhas[r];
    if (linhas[r].cabecalho && ainda) cabecalho++; else ainda = false;
    const linha: Celula[] = [];
    let col = 0;
    for (const c of tr.filhos) {
      if (typeof c === 'string' || !CELULAS.has(c.tag)) continue;
      for (;;) {
        const cv = cobertas.get(col);
        if (!cv || cv.ate < r) break;
        col++;
      }
      const span = inteiroAtributo(c.attrs.get('colspan'), 1, MAX_COLUNAS);
      const rowspan = inteiroAtributo(c.attrs.get('rowspan'), 1, MAX_LINHAS_MESCLA);
      if (col + span > MAX_COLUNAS) { st.ctx.aviso('TABELA_INCERTA'); break; }
      const celEst: Estilo = c.tag === 'th' ? { ...est, negrito: true } : est;
      const sub: Acumulador = { out: [], acc: [], recuo: 0 };
      const al = alinhamentoDe(c);
      if (al !== undefined) sub.alinhamento = al;
      await caminhar(c.filhos, celEst, sub, st, prof + 1);
      fecharParagrafo(sub);
      const cel: Celula = { blocos: sub.out };
      if (span > 1) cel.colunas = span;
      if (rowspan > 1) cel.linhas = rowspan;
      if (al !== undefined) cel.alinhamento = al;
      if (rowspan > 1) for (let k = col; k < col + span; k++) cobertas.set(k, { cel, ate: r + rowspan - 1 });
      linha.push(cel);
      col += span;
    }
    linhasSaida.push(linha);
  }
  const tab: Tabela = { tipo: 'tabela', larguras: [], linhas: linhasSaida };
  if (cabecalho > 0) tab.cabecalho = cabecalho;
  return tab;
}

/** Converte a árvore HTML (texto já decodificado) em blocos. Devolve também o título do documento, se houver. */
export async function htmlParaBlocos(texto: string, ctx: Ctx, resolver: ResolverImagem): Promise<{ blocos: Bloco[]; titulo?: string }> {
  const raiz = await arvoreDe(texto, ctx);
  const titulo = tituloDoDocumento(raiz);
  const st: Estado = { ctx, resolver };
  const a: Acumulador = { out: [], acc: [], recuo: 0 };
  await caminhar(raiz.filhos, {}, a, st, 0);
  fecharParagrafo(a);
  return titulo !== undefined ? { blocos: a.out, titulo } : { blocos: a.out };
}

/** Texto de um arquivo HTML/XHTML: BOM, `encoding=` do XML ou `charset=` do meta; padrão UTF-8 com recuo para Windows-1252. */
export function decodificarMarcado(b: Uint8Array): string {
  const bom = (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) || (b.length >= 2 && ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)));
  if (bom) return decodificarTexto(b);
  let cab = '';
  for (let i = 0; i < Math.min(b.length, MAX_CABECALHO_BYTES); i++) cab += String.fromCharCode(b[i]);
  const m = /(?:encoding|charset)\s*=\s*["']?\s*([A-Za-z0-9._-]+)/i.exec(cab);
  const rotulo = m ? m[1].toLowerCase() : '';
  if (/^(windows-1252|cp1252|iso-8859-1|latin1|us-ascii)$/.test(rotulo)) return decodificarCp1252(b);
  return decodificarTexto(b);
}

/** Texto dos primeiros MAX_BYTES_ASCII bytes, um caractere por byte, para reconhecer o HTML sem decodificar tudo. */
const ascii = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < Math.min(b.length, MAX_BYTES_ASCII); i++) s += String.fromCharCode(b[i]);
  return s;
};

/** Leitor de HTML e XHTML. Como faz: confere o tamanho, decodifica (BOM ou charset), monta a árvore tolerante, converte em blocos e lê o título. Imagem externa não é buscada. */
export const leitor: Leitor = {
  formato: 'html',
  reconhece: (inicio, nome) => reconhecer(inicio, nome) === 'html' || /^\s*<(!doctype html|html)[\s>]/i.test(ascii(inicio)),
  async ler(bytes, _opcoes, ctx): Promise<DocModel> {
    conferirTamanho('html', bytes.length);
    ctx.conferir();
    const texto = decodificarMarcado(bytes);
    const imagens = new Map<string, ImagemDoc>();
    const r = await htmlParaBlocos(texto, ctx, resolverDeDados(ctx, imagens));
    const doc = docVazio('fluxo');
    if (r.titulo !== undefined) doc.meta.titulo = r.titulo;
    doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos: r.blocos };
    doc.imagens = imagens;
    return doc;
  },
};

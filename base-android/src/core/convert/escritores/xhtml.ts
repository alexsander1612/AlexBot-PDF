/**
 * Fase C (C05, Nina): renderização de blocos em XHTML/HTML (usada por html.ts e epub.ts). Puro.
 *
 * Todo texto sai escapado (`escaparTexto`); todo atributo, escapado com `escaparAtributo`. Elementos vazios saem
 * fechados (`<br />`, `<img />`), então o resultado é XML bem formado. Imagens: quem chama decide o `src`
 * (data: no HTML único; arquivo no EPUB). `alt` sempre existe, mesmo vazio.
 */
import type { Ctx } from '../contrato.ts';
import { linkSeguro } from '../contrato.ts';
import type { Alinhamento, Bloco, DocModel, ImagemDoc, Trecho } from '../modelo.ts';
import { ConvertError } from '../erros.ts';
import { escaparAtributo, escaparTexto } from '../xml/escrever.ts';
import { arvoreDeItens, cedo, hexCor, normalizar, papeis, passo } from './comum.ts';
import type { Destino, NoItem } from './comum.ts';

/** Níveis de título existentes em HTML (h1 a h6). */
const NIVEIS_DE_TITULO = 6;
/** Tamanho máximo de fonte aceito, em pt (acima disso o valor é cortado). */
const TAMANHO_MAX_FONTE_PT = 400;
/** Teto de colunas e linhas mescladas (colspan e rowspan), para um valor absurdo não gerar HTML enorme. */
const MAX_MESCLA_HTML = 1000;
/** Profundidade máxima de blocos aninhados (listas dentro de tabelas etc.). Acima disso: INVALIDO. */
const PROFUNDIDADE_MAX_HTML = 256;

/** Alinhamento do modelo para o valor de CSS text-align. */
const ALINHA: Record<Alinhamento, string> = { esquerda: 'left', centro: 'center', direita: 'right', justificado: 'justify' };
/** Família de fonte do modelo para a família genérica de CSS (fonte do sistema, não embutida). */
const FAMILIA: Record<string, string> = { 'sem-serifa': 'sans-serif', serifa: 'serif', mono: 'monospace' };

/** Atributo style de alinhamento do parágrafo ou título (vazio se não há alinhamento). */
function estiloAlinha(a: Alinhamento | undefined): string {
  return a ? ` style="${escaparAtributo(`text-align:${ALINHA[a]}`)}"` : '';
}

/** Trechos → HTML inline (escapados). Link só se `linkSeguro` aceitar. */
export function htmlTrechos(trechos: Trecho[]): string {
  let out = '';
  for (const t of trechos) {
    const texto = normalizar(t.texto);
    if (!texto) continue;
    const estilo: string[] = [];
    if (t.tamanho && Number.isFinite(t.tamanho)) estilo.push(`font-size:${Math.min(TAMANHO_MAX_FONTE_PT, Math.max(1, t.tamanho))}pt`);
    if (t.familia && FAMILIA[t.familia]) estilo.push(`font-family:${FAMILIA[t.familia]}`);
    if (t.cor) estilo.push(`color:${hexCor(t.cor)}`);
    let inner = escaparTexto(texto).replace(/\n/g, '<br />');
    if (estilo.length) inner = `<span style="${escaparAtributo(estilo.join(';'))}">${inner}</span>`;
    if (t.sobrescrito) inner = `<sup>${inner}</sup>`;
    if (t.subscrito) inner = `<sub>${inner}</sub>`;
    if (t.riscado) inner = `<s>${inner}</s>`;
    if (t.sublinhado) inner = `<u>${inner}</u>`;
    if (t.italico) inner = `<em>${inner}</em>`;
    if (t.negrito) inner = `<strong>${inner}</strong>`;
    const url = linkSeguro(t.link);
    if (url) inner = `<a href="${escaparAtributo(url)}">${inner}</a>`;
    out += inner;
  }
  return out;
}

/** Lista em HTML: <ol> ou <ul>, um <li> por item, com os filhos aninhados dentro do próprio item. Cede o processador a cada item. */
async function listaHtml(d: Destino, nos: NoItem[], ordenada: boolean, ctx: Ctx, doc: DocModel, src: (i: ImagemDoc) => string, prof: number): Promise<void> {
  await d.s(ordenada ? '<ol>' : '<ul>');
  let n = 0;
  for (const no of nos) {
    await cedo(ctx, ++n);
    await d.s('<li>');
    await blocosHtml(d, no.blocos, ctx, doc, src, prof + 1, false);
    if (no.filhos.length) await listaHtml(d, no.filhos, ordenada, ctx, doc, src, prof + 1);
    await d.s('</li>');
  }
  await d.s(ordenada ? '</ol>' : '</ul>');
}

/** Tabela em HTML. Como faz: a primeira linha vira cabeçalho (th) quando o modelo marca cabeçalho; mesclas viram colspan e rowspan (com teto); alinhamento e cor de fundo vão no atributo style. */
async function tabelaHtml(d: Destino, t: Extract<Bloco, { tipo: 'tabela' }>, ctx: Ctx, doc: DocModel, src: (i: ImagemDoc) => string, prof: number): Promise<void> {
  await d.s('<table>');
  let r = 0;
  for (const linha of t.linhas) {
    await cedo(ctx, ++r);
    await d.s('<tr>');
    const cab = t.cabecalho === r - 1;
    for (const c of linha) {
      const tag = cab ? 'th' : 'td';
      const attrs: string[] = [];
      if (c.colunas && c.colunas > 1) attrs.push(` colspan="${Math.min(c.colunas, MAX_MESCLA_HTML)}"`);
      if (c.linhas && c.linhas > 1) attrs.push(` rowspan="${Math.min(c.linhas, MAX_MESCLA_HTML)}"`);
      const estilos: string[] = [];
      if (c.alinhamento) estilos.push(`text-align:${ALINHA[c.alinhamento]}`);
      if (c.fundo) estilos.push(`background-color:${hexCor(c.fundo)}`);
      if (estilos.length) attrs.push(` style="${escaparAtributo(estilos.join(';'))}"`);
      await d.s(`<${tag}${attrs.join('')}>`);
      await blocosHtml(d, c.blocos, ctx, doc, src, prof + 1, false);
      await d.s(`</${tag}>`);
    }
    await d.s('</tr>');
  }
  await d.s('</table>');
}

/** Blocos em XHTML. `topo`: se true, avança progresso e confere o cancelamento a cada bloco. */
export async function blocosHtml(d: Destino, blocos: Bloco[], ctx: Ctx, doc: DocModel, src: (i: ImagemDoc) => string, prof: number, topo: boolean): Promise<void> {
  if (prof > PROFUNDIDADE_MAX_HTML) throw new ConvertError('INVALIDO');
  const lista = topo ? papeis(blocos, ctx) : blocos;
  let feito = 0;
  for (const b of lista) {
    if (topo) await passo(ctx, ++feito, lista.length);
    switch (b.tipo) {
      case 'p': {
        const corpo = htmlTrechos(b.trechos);
        if (corpo) await d.s(`<p${estiloAlinha(b.alinhamento)}>${corpo}</p>\n`);
        break;
      }
      case 'titulo': {
        const n = Math.min(NIVEIS_DE_TITULO, Math.max(1, b.nivel));
        await d.s(`<h${n}${estiloAlinha(b.alinhamento)}>${htmlTrechos(b.trechos)}</h${n}>\n`);
        break;
      }
      case 'lista':
        await listaHtml(d, arvoreDeItens(b.itens), b.ordenada, ctx, doc, src, prof);
        await d.s('\n');
        break;
      case 'tabela':
        await tabelaHtml(d, b, ctx, doc, src, prof);
        await d.s('\n');
        break;
      case 'codigo':
        await d.s(`<pre><code>${escaparTexto(normalizar(b.texto))}</code></pre>\n`);
        break;
      case 'imagem': {
        const img = doc.imagens.get(b.imagem);
        if (img) {
          const alt = escaparAtributo(emLinhaAlt(b.alt));
          await d.s(`<p><img src="${escaparAtributo(src(img))}" alt="${alt}" style="max-width:100%;height:auto" /></p>\n`);
        }
        break;
      }
      case 'quebra-pagina':
        await d.s('<div style="break-before:page"></div>\n');
        break;
    }
  }
}

/** Texto alternativo da imagem numa linha só (o atributo alt não aceita quebra de linha). */
function emLinhaAlt(s: string | undefined): string {
  return normalizar(s ?? '').replace(/\s*\n\s*/g, ' ').trim();
}


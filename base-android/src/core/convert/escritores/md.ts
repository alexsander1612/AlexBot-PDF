/**
 * Fase C (C05, Nina): escritor de Markdown (CommonMark com tabelas GFM). Forma: fluxo.
 * Títulos com `#`, listas aninhadas, tabelas GFM (texto puro nas células), código em cerca, imagens como arquivos
 * irmãos `imagem-N.jpg|png` (a Saída não tem subpasta: quem agrupa é o Gravador). Cabeçalho e rodapé saem com aviso.
 * Todo texto é escapado para não virar formatação sem querer.
 */
import type { Ctx, Escritor, OpcoesSaida, Saida, Trecho } from '../contrato.ts';
import { linkSeguro } from '../contrato.ts';
import type { Bloco, DocModel, ImagemDoc, Tabela } from '../modelo.ts';
import { textoDoBloco } from '../adaptar.ts';
import { Gravacao, arvoreDeItens, cedo, emLinha, extensaoImagem, fluxoDe, imagensUsadas, normalizar, papeis, passo, textoCelula } from './comum.ts';
import type { NoItem } from './comum.ts';

/** Caracteres que o Markdown trata como formatação: escapados com barra para aparecerem como texto. */
const ESC = /[\\`*_\[\]<>|~&]/g;
/** Níveis de título do Markdown (# a ######). */
const NIVEIS_DE_TITULO = 6;

/** Escapa a pontuação do Markdown. */
export function escaparMd(s: string): string {
  return s.replace(ESC, c => '\\' + c);
}

/** Protege o começo de uma linha que viraria título, lista, citação ou lista numerada. */
function protegerInicio(s: string): string {
  if (/^[#>+-]/.test(s)) return '\\' + s;
  return s.replace(/^(\d+)([.)])/, '$1\\$2');
}

/** Coloca as marcas (negrito etc.) por fora dos espaços, para o Markdown reconhecer. */
function envolver(s: string, a: string, b: string = a): string {
  const ini = (s.match(/^\s*/) ?? [''])[0];
  const fim = (s.match(/\s*$/) ?? [''])[0];
  const meio = s.slice(ini.length, s.length - fim.length);
  if (!meio) return s;
  return ini + a + meio + b + fim;
}

/** Escapa parênteses e colchetes angulares de um endereço, para o link [texto](url) não quebrar. */
function url(u: string): string {
  return u.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/</g, '%3C').replace(/>/g, '%3E');
}

/** Trechos → Markdown em linha. `inicio`: se o primeiro trecho abre a linha. */
export function mdTrechos(trechos: Trecho[], inicio = true): string {
  let out = '';
  let primeiro = inicio;
  for (const t of trechos) {
    const texto = normalizar(t.texto);
    if (!texto) continue;
    let s = escaparMd(texto).replace(/\n/g, '<br>');
    if (primeiro) s = protegerInicio(s);
    primeiro = false;
    if (t.sobrescrito) s = `<sup>${s}</sup>`;
    if (t.subscrito) s = `<sub>${s}</sub>`;
    if (t.riscado) s = envolver(s, '~~');
    if (t.italico) s = envolver(s, '*');
    if (t.negrito) s = envolver(s, '**');
    const h = linkSeguro(t.link);
    if (h) s = `[${s}](${url(h)})`;
    out += s;
  }
  return out;
}

/** Texto simples de um bloco em Markdown: junta as linhas e escapa a pontuação, para não virar formatação sem querer. */
function mdTexto(s: string): string {
  return escaparMd(emLinha(s));
}

/** Cerca de código: começa com três crases e acrescenta crases até nenhuma aparecer dentro do texto, assim o código não fecha a cerca sozinho. */
function cerca(texto: string): string {
  let f = '```';
  while (texto.includes(f)) f += '`';
  return f;
}

/** Escreve uma lista em Markdown. Como faz: marcador '- ' ou 'número. ' por item; os filhos recebem recuo igual ao tamanho do marcador (exigido pelo Markdown para aninhar). Cede o processador a cada item. */
async function listaMd(g: Gravacao, nos: NoItem[], ordenada: boolean, recuo: string, ctx: Ctx): Promise<void> {
  let k = 0;
  for (const no of nos) {
    await cedo(ctx, ++k);
    const marca = ordenada ? `${k}. ` : '- ';
    const texto = no.blocos.map(b => (b.tipo === 'p' || b.tipo === 'titulo' ? mdTrechos(b.trechos, true) : mdTexto(textoDoBloco(b)))).filter(Boolean).join(' ');
    await g.s(`${recuo}${marca}${texto}\n`);
    if (no.filhos.length) await listaMd(g, no.filhos, ordenada, recuo + ' '.repeat(marca.length), ctx);
  }
}

/** Tabela GFM: a primeira linha é o cabeçalho, seguida da linha de separadores. Linhas mais curtas são completadas com células vazias, para todas terem o mesmo número de colunas. */
function tabelaMd(t: Tabela): string {
  const linhas = t.linhas.map(l => l.map(c => escaparMd(textoCelula(c))));
  const n = linhas.reduce((m, l) => Math.max(m, l.length), 0);
  if (n === 0) return '';
  const pad = (l: string[]) => { const r = l.slice(); while (r.length < n) r.push(''); return `| ${r.join(' | ')} |`; };
  const out: string[] = [];
  out.push(pad(linhas[0]));
  out.push(`|${' --- |'.repeat(n)}`);
  for (const l of linhas.slice(1)) out.push(pad(l));
  return out.join('\n') + '\n\n';
}

/** Escreve os blocos em Markdown. Como faz: título com # (de 1 a 6); código em cerca; imagem como link para o arquivo irmão (só se foi gravado); quebra de página não tem equivalente e sai vazia. */
async function blocosMd(g: Gravacao, blocos: Bloco[], nomes: Map<string, string>, ctx: Ctx): Promise<void> {
  let feito = 0;
  for (const b of blocos) {
    await passo(ctx, ++feito, blocos.length);
    switch (b.tipo) {
      case 'p': {
        const t = mdTrechos(b.trechos, true);
        if (t) await g.s(`${t}\n\n`);
        break;
      }
      case 'titulo': {
        const n = Math.min(NIVEIS_DE_TITULO, Math.max(1, b.nivel));
        const t = mdTrechos(b.trechos, true);
        if (t) await g.s(`${'#'.repeat(n)} ${t}\n\n`);
        break;
      }
      case 'lista':
        await listaMd(g, arvoreDeItens(b.itens), b.ordenada, '', ctx);
        await g.s('\n');
        break;
      case 'tabela':
        await g.s(tabelaMd(b));
        break;
      case 'codigo': {
        const f = cerca(b.texto);
        await g.s(`${f}\n${normalizar(b.texto)}\n${f}\n\n`);
        break;
      }
      case 'imagem': {
        const nome = nomes.get(b.imagem);
        if (nome) await g.s(`![${mdTexto(b.alt ?? '')}](${nome})\n\n`);
        break;
      }
      case 'quebra-pagina':
        break;
    }
  }
}

/** Escritor de Markdown. Como faz: grava antes as imagens, cada uma em seu arquivo (imagem-N), e depois o .md que aponta para elas; tira cabeçalho e rodapé do corpo (papeis). */
export const escritor: Escritor = {
  formato: 'md',
  aceita: ['fluxo'],
  async escrever(doc: DocModel, _opcoes: OpcoesSaida, ctx: Ctx, saida: Saida): Promise<void> {
    const { blocos } = fluxoDe(doc);
    const corpo = papeis(blocos, ctx);
    // Imagens antes do texto: um arquivo aberto de cada vez.
    const nomes = new Map<string, string>();
    const imgs: ImagemDoc[] = imagensUsadas(corpo, doc);
    for (let i = 0; i < imgs.length; i++) {
      const img = imgs[i];
      const nome = `imagem-${i + 1}.${extensaoImagem(img)}`;
      nomes.set(img.id, nome);
      const g = new Gravacao(saida.arquivo(nome, img.mime), ctx);
      await g.bytes(img.bytes);
      await g.fechar();
    }
    const g = new Gravacao(saida.arquivo(`${ctx.nomeBase}.md`, 'text/markdown'), ctx);
    await blocosMd(g, corpo, nomes, ctx);
    await g.fechar();
  },
};

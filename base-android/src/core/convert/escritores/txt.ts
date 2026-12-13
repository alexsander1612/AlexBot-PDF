/**
 * Fase C (C05, Nina): escritor de TXT. Forma: fluxo. UTF-8 com BOM (o Bloco de notas e o Excel leem certo).
 * Títulos e parágrafos em linhas; listas com `-` ou `1.` e recuo de 2 espaços por nível; tabelas com células
 * separadas por tabulação. Imagens e cabeçalho/rodapé não têm lugar em texto puro: saem com aviso.
 * Quebra de página vira o caractere de avanço de página (\f).
 */
import type { Ctx, Escritor, OpcoesSaida, Saida } from '../contrato.ts';
import type { Bloco, DocModel } from '../modelo.ts';
import { textoDoBloco } from '../adaptar.ts';
import { Gravacao, arvoreDeItens, cedo, emLinha, fluxoDe, normalizar, papeis, passo, textoCelula, textoDeTrechos } from './comum.ts';
import type { NoItem } from './comum.ts';

/** Texto de uma sequência de blocos (itens de lista e células): cada bloco vira um trecho de uma linha, vazios saem, e os trechos se juntam com espaço. */
function textoDeBlocos(bs: Bloco[]): string {
  return bs.map(b => emLinha(textoDoBloco(b))).filter(Boolean).join(' ');
}

/** Escreve uma lista em texto. Como faz: cada item vira uma linha com marcador (bolinha, ou número se for ordenada) e o recuo do nível; os filhos vêm logo depois, com 2 espaços a mais. Cede o processador a cada item. */
async function listaTxt(g: Gravacao, nos: NoItem[], ordenada: boolean, recuo: string, ctx: Ctx): Promise<void> {
  let k = 0;
  for (const no of nos) {
    await cedo(ctx, ++k);
    // Texto puro: o marcador do PDF era «•», então sai «•» (fiel ao original). MD mantém «- » (sintaxe do Markdown).
    const marca = ordenada ? `${k}. ` : '• ';
    await g.s(`${recuo}${marca}${textoDeBlocos(no.blocos)}\n`);
    if (no.filhos.length) await listaTxt(g, no.filhos, ordenada, recuo + '  ', ctx);
  }
}

/** Escreve os blocos em texto puro. Como faz: parágrafos e títulos em linha com uma linha em branco; listas por listaTxt; tabelas com células separadas por tabulação; código como texto; imagem vira aviso (texto puro não tem imagem); quebra de página vira o caractere \f. Informa o progresso a cada bloco. */
async function blocosTxt(g: Gravacao, blocos: Bloco[], ctx: Ctx): Promise<void> {
  let feito = 0;
  for (const b of blocos) {
    await passo(ctx, ++feito, blocos.length);
    switch (b.tipo) {
      case 'p': case 'titulo': {
        const t = normalizar(textoDeTrechos(b.trechos)).trim();
        if (t) await g.s(`${t}\n\n`);
        break;
      }
      case 'lista':
        await listaTxt(g, arvoreDeItens(b.itens), b.ordenada, '', ctx);
        await g.s('\n');
        break;
      case 'tabela': {
        let r = 0;
        for (const linha of b.linhas) {
          await cedo(ctx, ++r);
          await g.s(linha.map(c => textoCelula(c)).join('\t') + '\n');
        }
        await g.s('\n');
        break;
      }
      case 'codigo':
        await g.s(`${normalizar(b.texto)}\n\n`);
        break;
      case 'imagem':
        ctx.aviso('CONTEUDO_NAO_SUPORTADO');
        break;
      case 'quebra-pagina':
        await g.s('\f');
        break;
    }
  }
}

/** Escritor de TXT. Como faz: tira o cabeçalho e o rodapé do corpo (papeis), abre o arquivo com BOM UTF-8 e grava os blocos em pedaços. */
export const escritor: Escritor = {
  formato: 'txt',
  aceita: ['fluxo'],
  async escrever(doc: DocModel, _opcoes: OpcoesSaida, ctx: Ctx, saida: Saida): Promise<void> {
    const { blocos } = fluxoDe(doc);
    const corpo = papeis(blocos, ctx);
    const g = new Gravacao(saida.arquivo(`${ctx.nomeBase}.txt`, 'text/plain'), ctx, true);
    await blocosTxt(g, corpo, ctx);
    await g.fechar();
  },
};

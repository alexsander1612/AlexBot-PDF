/**
 * Fase C (C10, Íris): leitores de imagem no WORKER. JPG, PNG, WEBP, GIF e BMP viram um documento FIXO com uma página
 * por imagem (página A4 pela proporção, imagem centralizada dentro da margem; ver imagem/pagina.ts).
 *
 * - JPG e PNG sem orientação especial entram SEM RECODIFICAR (ctx.imagem só tira os metadados).
 * - JPG com orientação EXIF diferente de 1 é girado pelo decodificador (recodifica a 0,95): a matriz EXIF vale.
 * - WEBP, GIF (1º quadro) e BMP são decodificados pelo decodificador injetável (imagem/decodificar.ts).
 * - Imagem acima de 40 MP é reduzida; acima de 100 MP é recusada pelo cabeçalho, antes de decodificar.
 * - HEIC NÃO passa aqui: a ponte nativa roda na janela (leitores/heic.ts, pela FonteDePaginas).
 */
import type { Leitor, OpcoesEntrada, Ctx } from '../contrato.ts';
import type { DocModel, PaginaFixa } from '../modelo.ts';
import { docVazio } from '../modelo.ts';
import { ConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES, conferirPaginas, decisaoImagem } from '../limites.ts';
import { reconhecer } from '../formatos.ts';
import { dimensoesDeImagem, orientacaoExif } from '../imagem/cabecalho.ts';
import { decodificador } from '../imagem/decodificar.ts';
import { paginaFixaDaImagem } from '../imagem/pagina.ts';

/** Formatos de imagem lidos por este módulo. */
export type FormatoImagemLido = 'jpg' | 'png' | 'webp' | 'gif' | 'bmp';
/** Tipo MIME de cada formato, usado ao pedir a decodificação. */
const MIME: Record<FormatoImagemLido, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' };

/** Cria o leitor de um formato de imagem. Como faz: lê as dimensões do cabeçalho e recusa imagem grande demais antes de decodificar; decodifica só quando precisa (orientação EXIF, redução ou formato que não é JPEG/PNG); e põe a imagem numa página fixa. */
export function criarLeitorImagem(formato: FormatoImagemLido): Leitor {
  return {
    formato,
    reconhece: (inicio, nome) => reconhecer(inicio, nome) === formato,
    async ler(bytes: Uint8Array, _opcoes: OpcoesEntrada, ctx: Ctx): Promise<DocModel> {
      ctx.conferir();
      const dim = dimensoesDeImagem(bytes, formato);
      if (!dim) throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura);
      const decisao = decisaoImagem(dim.largura, dim.altura);
      if (decisao === 'recusar') throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.imagemGrande);
      const orientacao = formato === 'jpg' ? orientacaoExif(bytes) : 1;
      let fonte = bytes;
      const precisaDecodificar = orientacao !== 1 || decisao === 'reduzir' || (formato !== 'jpg' && formato !== 'png');
      if (precisaDecodificar) {
        const d = await decodificador()(bytes, MIME[formato], { orientacao, tetoMegapixels: LIMITES.imagem.megapixels });
        fonte = d.bytes;
      }
      ctx.conferir();
      const img = await ctx.imagem(fonte, formato);
      const doc = docVazio('fixo');
      const pagina: PaginaFixa = paginaFixaDaImagem(img.id, img.largura, img.altura);
      if (doc.conteudo.forma !== 'fixo') throw new ConvertError('INTERNO');
      doc.conteudo.paginas.push(pagina);
      doc.imagens.set(img.id, img);
      conferirPaginas(doc.conteudo.paginas.length, 'imagem');
      ctx.paginas(1);
      ctx.progresso(1, 1);
      return doc;
    },
  };
}

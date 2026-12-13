/**
 * Fase C (C10, Íris): fonte de páginas (JANELA) para formatos que viram UMA imagem: SVG (rasterizado pelo <img>) e
 * HEIC (ponte nativa). A janela decodifica e entrega uma página fixa com a imagem; o worker recebe pelo caminho de
 * páginas, igual ao PDF (com a análise fixa). Assim a imagem também pode seguir para o OCR (pdf/OCR, job.ts).
 */
import type { CtxJanela, FonteDePaginas, FormatoEntrada, ImagemDoc, PaginaCrua, PaginaExtraida, PaginasAbertas } from '../contrato.ts';
import { ConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES, decisaoImagem } from '../limites.ts';
import { paginaFixaDaImagem } from './pagina.ts';

export interface ImagemConvertida { bytes: Uint8Array; mime: 'image/jpeg' | 'image/png'; largura: number; altura: number }

async function hashHex(b: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource));
  let s = '';
  for (let i = 0; i < d.length; i++) s += d[i].toString(16).padStart(2, '0');
  return s;
}

export function criarFonteDeImagemUnica(o: { formato: FormatoEntrada; converter(bytes: Uint8Array, ctx: CtxJanela): Promise<ImagemConvertida> }): FonteDePaginas {
  return {
    formato: o.formato,
    async abrir(bytes: Uint8Array, _opcoes, ctx: CtxJanela): Promise<PaginasAbertas> {
      ctx.conferir();
      const c = await o.converter(bytes, ctx);
      ctx.conferir();
      if (!(c.largura > 0 && c.altura > 0) || c.bytes.length === 0) throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura);
      if (c.bytes.length > LIMITES.imagem.bytes || decisaoImagem(c.largura, c.altura) !== 'ok') throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.imagemGrande);
      const id = await hashHex(c.bytes);
      const doc: ImagemDoc = { id, mime: c.mime, bytes: c.bytes, largura: c.largura, altura: c.altura };
      const pagina = paginaFixaDaImagem(id, c.largura, c.altura);
      return {
        paginas: 1,
        async extrair(indice: number, _pedido, ctx2: CtxJanela): Promise<PaginaExtraida> {
          ctx2.conferir();
          if (indice !== 0) throw new ConvertError('INVALIDO');
          const crua: PaginaCrua = {
            indice: 0, largura: pagina.pagina.largura, altura: pagina.pagina.altura,
            itens: [], tracos: [], imagens: pagina.imagens,
          };
          return { crua, imagens: [doc] };
        },
        async fechar() { /* nada aberto */ },
      };
    },
  };
}

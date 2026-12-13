/**
 * Fase C (C10, Íris): escritores de imagem JPG, PNG e WEBP. Forma: FIXA (fluxo não entra: o motor de paginação é
 * outro pacote). Um arquivo por página, numa subpasta do trabalho (pasta: true em formatos.ts), nomes `pagina-001.jpg`.
 * Resolução: opcoes.dpi (padrão 150); qualidade: opcoes.qualidade (JPG e WEBP, padrão 0,9).
 */
import type { Ctx, Escritor, OpcoesSaida, Saida } from '../contrato.ts';
import type { DocModel } from '../modelo.ts';
import { ConvertError } from '../erros.ts';
import { conferirPaginas, LIMITES } from '../limites.ts';
import { cedo, passo } from './comum.ts';
import { rasterizarNoNavegador, type MimeImagemSaida, type RasterizarPagina } from './render.ts';

/** Qualidade padrão de JPG e WEBP (0 a 1), quando o pedido não informa. */
const QUALIDADE_PADRAO = 0.9;

/** Tipo MIME e extensão de cada formato de imagem de saída. */
const SAIDA: Record<'jpg' | 'png' | 'webp', { mime: MimeImagemSaida; ext: string }> = {
  jpg: { mime: 'image/jpeg', ext: 'jpg' },
  png: { mime: 'image/png', ext: 'png' },
  webp: { mime: 'image/webp', ext: 'webp' },
};

/** Cria o escritor de imagem de um formato. Como faz: desenha cada página fixa no dpi pedido (a janela faz o desenho) e grava um arquivo por página, pagina-001, pagina-002... Cede o processador a cada página e informa o progresso. */
export function criarEscritorImagem(formato: 'jpg' | 'png' | 'webp', rasterizar: RasterizarPagina = rasterizarNoNavegador): Escritor {
  const { mime, ext } = SAIDA[formato];
  return {
    formato,
    aceita: ['fixo'],
    async escrever(doc: DocModel, opcoes: OpcoesSaida, ctx: Ctx, saida: Saida): Promise<void> {
      if (doc.conteudo.forma !== 'fixo') throw new ConvertError('INTERNO');
      const paginas = doc.conteudo.paginas;
      conferirPaginas(paginas.length, 'imagem');
      const dpi = opcoes.dpi ?? LIMITES.raster.dpiPadrao;
      const qualidade = opcoes.qualidade ?? QUALIDADE_PADRAO;
      ctx.paginas(paginas.length);
      for (let i = 0; i < paginas.length; i++) {
        await cedo(ctx, i + 1);
        const tela = await rasterizar(paginas[i], doc.imagens, dpi);
        const bytes = await tela.codificar(mime, qualidade);
        ctx.gravando?.();
        const arq = saida.arquivo(`pagina-${String(i + 1).padStart(3, '0')}.${ext}`, mime);
        await arq.escrever(bytes);
        await arq.fechar();
        await passo(ctx, i + 1, paginas.length);
      }
    },
  };
}

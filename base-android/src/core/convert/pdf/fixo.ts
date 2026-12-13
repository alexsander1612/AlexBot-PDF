/**
 * Fase C (C08, Lia): analisador do modo "Aparência idêntica" (forma 'fixo') a partir das páginas cruas do PDF, e o
 * despacho do analisador registrado (RODA NO WORKER, puro).
 *
 *  - 'fluxo': delega à análise de estrutura do Tito (analise/index.ts), com o mapa de imagens das páginas;
 *  - 'fixo': cada linha de texto vira uma caixa na posição original (um quadro por linha, com as quebras originais);
 *    o fundo é a página sem texto (já rasterizada pela janela; sem ele, a página fica só com as caixas e as imagens);
 *    as imagens da página entram na posição e no tamanho originais.
 *
 * Limites: tabelas e figuras vetoriais não são reconstruídas nesta forma (os traços ficam no fundo); cada linha é uma
 * caixa, sem agrupar parágrafos (o Word edita linha a linha).
 */
import type { Analisador, Ctx, ImagemPosta, PaginaCrua } from '../contrato.ts';
import type { Caixa, Conteudo, IdImagem, ImagemDoc, PaginaFixa, Trecho } from '../modelo.ts';
import { PAGINA_A4 } from '../modelo.ts';
import { ConvertError, ehConvertError } from '../erros.ts';
import { conferirPaginas } from '../limites.ts';
import { limparItens, montarLinhas } from '../analise/linhas.ts';
import { trechosDeRuns } from '../analise/paragrafos.ts';
import { analisarPaginas, analisarPlanilha } from '../analise/index.ts';

const positivo = (n: unknown): number | undefined => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : undefined);
const arred = (n: number): number => Math.round(n * 10) / 10;

/** Páginas cruas → páginas fixas, na ordem. Rejeita com ConvertError (PAGINAS_DEMAIS, CANCELADO, INVALIDO). */
export async function paginasFixas(
  paginas: readonly PaginaCrua[], ctx: Ctx, imagens?: ReadonlyMap<IdImagem, ImagemDoc>,
): Promise<PaginaFixa[]> {
  if (!Array.isArray(paginas)) throw new ConvertError('INVALIDO');
  conferirPaginas(paginas.length, 'imagem');
  const saida: PaginaFixa[] = [];
  for (let i = 0; i < paginas.length; i++) {
    ctx.conferir();
    const p = paginas[i];
    const largura = positivo(p?.largura) ?? PAGINA_A4.largura;
    const altura = positivo(p?.altura) ?? PAGINA_A4.altura;
    const linhas = montarLinhas(limparItens(p?.itens), () => ctx.conferir());
    const caixas: Caixa[] = [];
    for (const l of linhas) {
      const trechos: Trecho[] = trechosDeRuns(l.runs);
      if (trechos.length === 0) continue;
      caixas.push({
        x: arred(l.x0), y: arred(l.top), largura: arred(l.x1 - l.x0), altura: arred(l.bottom - l.top),
        linhas: [trechos],
      });
    }
    let fundo: IdImagem | undefined;
    if (p?.fundo !== undefined) {
      if (imagens?.has(p.fundo)) fundo = p.fundo;
      else ctx.aviso('CONTEUDO_NAO_SUPORTADO', i + 1);
    }
    const imagensPostas: ImagemPosta[] = Array.isArray(p?.imagens) ? p.imagens : [];
    const pagina: PaginaFixa = { pagina: { largura, altura }, caixas, imagens: imagensPostas };
    if (fundo !== undefined) pagina.fundo = fundo;
    saida.push(pagina);
    ctx.progresso(i + 1, paginas.length);
    await ctx.ceder();
  }
  return saida;
}

/** Analisador registrado (C08): despacha pela forma pedida. */
export const analisador: Analisador = {
  async analisar(paginas, forma, opcoes, ctx, imagens): Promise<Conteudo> {
    try {
      if (forma === 'fluxo') return (await analisarPaginas(paginas, ctx, { imagens })).conteudo;
      if (forma === 'planilha') return analisarPlanilha(paginas, ctx, { imagens, textoForaDasTabelas: opcoes.textoForaDasTabelas });   // C09 (Tito)
      if (forma === 'fixo') return { forma: 'fixo', paginas: await paginasFixas(paginas, ctx, imagens) };
    } catch (e) {
      throw ehConvertError(e) ? e : new ConvertError('INTERNO');
    }
    throw new ConvertError('NAO_SUPORTADO');
  },
};

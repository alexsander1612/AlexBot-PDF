/**
 * Fase C (C10, Íris): a etapa de OCR do orquestrador (janela). Implementa o `EtapaOcr` do contrato.
 *
 *  - precisa(): 'nunca' → não; 'sempre' → sim; 'auto' → só a página escaneada (ehEscaneada: pouco texto e imagem cobrindo a página).
 *  - reconhecer(): pede a página INTEIRA em 200 dpi (300 se "Mais precisão") à fonte, reconhece pelo motor e troca os
 *    itens de texto da página pelos do OCR (ItemTexto, com confiança). Palavras com confiança abaixo de 50 geram o
 *    aviso OCR_BAIXA_CONFIANCA (uma vez por página). Página escaneada: a imagem da página vira o fundo (ver abaixo).
 * Erros do motor viram ConvertError com o mesmo código (os códigos do OCR são um subconjunto dos do contrato).
 */
import type { CtxJanela, EtapaOcr, OpcoesEntrada, PaginaExtraida, PaginasAbertas } from '../contrato.ts';
import { ConvertError, paraConvertError, type CodigoErro } from '../erros.ts';
import { LIMITES } from '../limites.ts';
import { ehEscaneada } from '../pdf/extrair.ts';
import type { MotorOcr } from './motor.ts';
import { ErroOcr } from './erros.ts';
import { LIMIAR_CONFIANCA, paraItens } from './paraItens.ts';

function traduzir(e: unknown): ConvertError {
  if (e instanceof ErroOcr) return new ConvertError(e.codigo as CodigoErro, e.message);
  return paraConvertError(e);
}

export function criarEtapaOcr(motor: MotorOcr): EtapaOcr {
  return {
    precisa(extraida: PaginaExtraida, opcoes: OpcoesEntrada): boolean {
      const modo = opcoes.ocr ?? 'auto';
      if (modo === 'nunca') return false;
      if (modo === 'sempre') return true;
      return ehEscaneada(extraida.crua);
    },
    async reconhecer(fonte: PaginasAbertas, extraida: PaginaExtraida, opcoes: OpcoesEntrada, ctx: CtxJanela): Promise<PaginaExtraida> {
      const dpi = opcoes.ocrPreciso ? LIMITES.ocr.dpiPreciso : LIMITES.ocr.dpi;
      const indice = extraida.crua.indice;
      const alta = await fonte.extrair(indice, { modo: 'inteira', dpi }, ctx);
      const doc = alta.crua.fundo !== undefined ? alta.imagens.find(i => i.id === alta.crua.fundo) : undefined;
      if (!doc) throw new ConvertError('INTERNO');
      ctx.vivo();
      let pagina;
      try {
        pagina = await motor.reconhecer(new Blob([doc.bytes as BlobPart], { type: doc.mime }), { dpi, sinal: ctx.sinal, progresso: () => ctx.vivo() });
      } catch (e) {
        throw traduzir(e);
      }
      const itens = paraItens(pagina);
      if (itens.some(i => i.confianca < LIMIAR_CONFIANCA)) ctx.aviso('OCR_BAIXA_CONFIANCA', indice);
      // Página escaneada: a imagem da página É o texto que o OCR leu. Como figura ela engoliria o texto na análise,
      // então sai da lista de imagens. Se a extração já trouxe um fundo sem texto (modos sem-texto, saídas fixas), o
      // fundo fica e o texto do OCR vai por cima. Sem fundo (saídas de texto), nada de imagem é mandado ao worker.
      // Página só "forçada" a OCR (ocr: 'sempre' em página digital) mantém as suas imagens.
      if (ehEscaneada(extraida.crua)) {
        const fundo = extraida.crua.fundo;
        return {
          crua: { ...extraida.crua, itens, imagens: [] },
          imagens: fundo !== undefined ? extraida.imagens.filter(i => i.id === fundo) : [],
        };
      }
      return { crua: { ...extraida.crua, itens }, imagens: extraida.imagens };
    },
    async encerrar(): Promise<void> {
      motor.encerrar();
    },
  };
}

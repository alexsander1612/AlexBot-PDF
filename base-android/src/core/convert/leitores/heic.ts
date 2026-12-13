/**
 * Fase C (C10, Íris): HEIC. SÓ A INTERFACE NESTA ONDA. A decodificação é a ponte nativa do Vigia (ImageDecoder na API 28+,
 * BitmapFactory na 26–27), que roda na JANELA (plugin Capacitor). Enquanto a ponte não estiver ligada,
 * `definirPonteHeic` não foi chamado e a conversão diz NAO_SUPORTADO com uma frase clara.
 * Contrato da ponte: `converter(bytes)` devolve JPEG ou PNG já com a orientação aplicada.
 */
import type { FonteDePaginas } from '../contrato.ts';
import { ConvertError } from '../erros.ts';
import { criarFonteDeImagemUnica, type ImagemConvertida } from '../imagem/unica.ts';

/** Contrato da ponte nativa: recebe os bytes HEIC e devolve JPEG ou PNG já girado. */
export interface PonteHeic { converter(bytes: Uint8Array): Promise<ImagemConvertida> }

/** Mensagem mostrada quando a ponte não está ligada (NAO_SUPORTADO). */
const FRASE_SEM_PONTE = 'Fotos HEIC ainda não podem ser convertidas neste PC.';
/** A ponte ligada. Começa vazia: sem ponte, nenhum HEIC é decodificado. */
let ponte: PonteHeic | null = null;

/** Liga (ou desliga, com null) a ponte nativa. Chamado pelo código nativo do Vigia, na janela. */
export function definirPonteHeic(p: PonteHeic | null): void { ponte = p; }

/** Fonte de páginas para HEIC. Como faz: usa a ponte ligada; se não houver, recusa com FRASE_SEM_PONTE. */
export function criarFonteHeic(): FonteDePaginas {
  return criarFonteDeImagemUnica({
    formato: 'heic',
    async converter(bytes) {
      if (!ponte) throw new ConvertError('NAO_SUPORTADO', FRASE_SEM_PONTE);
      return ponte.converter(bytes);
    },
  });
}

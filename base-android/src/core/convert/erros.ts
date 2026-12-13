/**
 * Fase C (C01, Bento): erros da conversão. CONGELADO na onda 0.
 *
 * - Todo erro "nosso" é um ConvertError com `codigo` estável e mensagem em português, pronta para a tela.
 * - NÃO se classifica erro por expressão regular (P8 do plano). Erro desconhecido vira INTERNO com a frase genérica,
 *   SEM o texto original (que pode conter trecho do documento do usuário).
 * - Atravessa o worker como { codigo, mensagem } (ver `serializarErro` / `reviverErro`).
 */

export type CodigoErro =
  | 'CANCELADO' | 'GRANDE_DEMAIS' | 'EXPANDE_DEMAIS' | 'PAGINAS_DEMAIS' | 'PROTEGIDO' | 'SENHA_INCORRETA'
  | 'INVALIDO' | 'NAO_SUPORTADO' | 'SEM_MEMORIA' | 'SEM_RESPOSTA' | 'GRAVACAO' | 'OCUPADO' | 'INTERNO';

/** Frase padrão de cada código. Quem lança pode passar uma frase mais exata (as de limites.ts, por exemplo). */
export const FRASES: Record<CodigoErro, string> = {
  CANCELADO: 'Conversão cancelada. Nada foi gravado.',
  GRANDE_DEMAIS: 'Este arquivo é grande demais para ser convertido neste PC.',
  EXPANDE_DEMAIS: 'Este arquivo se expande demais quando aberto e poderia travar o app. Por segurança, ele não foi convertido.',
  PAGINAS_DEMAIS: 'Este arquivo tem páginas demais para esta conversão. Escolha um intervalo de páginas.',
  PROTEGIDO: 'Este arquivo está protegido por senha e não pode ser convertido.',
  SENHA_INCORRETA: 'A senha está incorreta. Tente de novo.',
  INVALIDO: 'Este arquivo tem uma estrutura inválida ou está danificado.',
  NAO_SUPORTADO: 'Este tipo de conversão ainda não está disponível.',
  SEM_MEMORIA: 'Faltou memória para converter este arquivo. Feche outros apps ou escolha menos páginas.',
  SEM_RESPOSTA: 'A conversão parou de responder e foi encerrada. O arquivo original não foi alterado.',
  GRAVACAO: 'Não foi possível gravar o arquivo convertido. Confira se há espaço livre.',
  OCUPADO: 'Já existe uma conversão em andamento. Espere terminar ou cancele.',
  INTERNO: 'Não foi possível converter este arquivo. O arquivo original não foi alterado.',
};

const CODIGOS = new Set<string>(Object.keys(FRASES));

export class ConvertError extends Error {
  readonly codigo: CodigoErro;
  constructor(codigo: CodigoErro, mensagem?: string) {
    super(mensagem || FRASES[codigo]);
    this.name = 'ConvertError';
    this.codigo = codigo;
  }
}

/** Reconhece pelo formato (name + codigo), e não por `instanceof`: o erro pode ter vindo de outro contexto. */
export function ehConvertError(e: unknown): e is ConvertError {
  const x = e as { name?: unknown; codigo?: unknown; message?: unknown } | null;
  return !!x && typeof x === 'object' && x.name === 'ConvertError' && typeof x.codigo === 'string' && CODIGOS.has(x.codigo) && typeof x.message === 'string';
}

/**
 * Qualquer coisa lançada vira ConvertError. O que não é nosso vira INTERNO (ou SEM_MEMORIA, pelo TIPO do erro:
 * RangeError de alocação), sempre com a frase padrão: o texto original é descartado de propósito.
 */
export function paraConvertError(e: unknown): ConvertError {
  if (e instanceof ConvertError) return e;
  if (ehConvertError(e)) return new ConvertError(e.codigo, e.message);
  if (e instanceof RangeError) return new ConvertError('SEM_MEMORIA');
  const nome = (e as { name?: unknown } | null)?.name;
  if (nome === 'AbortError') return new ConvertError('CANCELADO');
  return new ConvertError('INTERNO');
}

export interface ErroSerial { codigo: CodigoErro; mensagem: string }
export const serializarErro = (e: unknown): ErroSerial => { const c = paraConvertError(e); return { codigo: c.codigo, mensagem: c.message }; };
export function reviverErro(s: unknown): ConvertError {
  const x = s as Partial<ErroSerial> | null;
  if (x && typeof x.codigo === 'string' && CODIGOS.has(x.codigo)) return new ConvertError(x.codigo as CodigoErro, typeof x.mensagem === 'string' ? x.mensagem : undefined);
  return new ConvertError('INTERNO');
}

export const foiCancelado = (e: unknown): boolean => ehConvertError(e) && e.codigo === 'CANCELADO';

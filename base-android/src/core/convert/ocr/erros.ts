/**
 * Erros do OCR (C03, Íris). Os códigos são um subconjunto dos `CodigoErro` do contrato das conversões
 * (plano do Atlas, seção 6.2), para o orquestrador repassar sem tradução. Mensagens em pt-BR, prontas para a tela.
 * Arquivo puro (roda no node): sem "parameter properties", sem DOM.
 */
export type CodigoErroOcr = 'CANCELADO' | 'SEM_RESPOSTA' | 'INVALIDO' | 'SEM_MEMORIA' | 'INTERNO';

export const FRASES_OCR: Record<CodigoErroOcr, string> = {
  CANCELADO: 'O reconhecimento de texto foi cancelado.',
  SEM_RESPOSTA: 'O reconhecimento de texto parou de responder e foi encerrado. O arquivo original não foi alterado.',
  INVALIDO: 'Não foi possível ler a imagem desta página para reconhecer o texto.',
  SEM_MEMORIA: 'Faltou memória para reconhecer o texto desta página. Tente com menos páginas.',
  INTERNO: 'Não foi possível reconhecer o texto. O arquivo original não foi alterado.',
};

export class ErroOcr extends Error {
  codigo: CodigoErroOcr;
  /** Texto técnico (da biblioteca), só para registro interno: nunca vai para a tela. */
  detalhe?: string;
  constructor(codigo: CodigoErroOcr, mensagem?: string, detalhe?: string) {
    super(mensagem ?? FRASES_OCR[codigo]);
    this.name = 'ErroOcr';
    this.codigo = codigo;
    if (detalhe) this.detalhe = detalhe.slice(0, 300);
  }
}

/** Converte qualquer falha (texto da biblioteca, Error, evento) num ErroOcr, sem vazar o texto técnico para a mensagem. */
export function comoErroOcr(falha: unknown, padrao: CodigoErroOcr = 'INTERNO'): ErroOcr {
  if (falha instanceof ErroOcr) return falha;
  const detalhe = falha instanceof Error ? falha.message : typeof falha === 'string' ? falha : String((falha as { message?: unknown } | null)?.message ?? falha);
  const semMemoria = /out of memory|memory access out of bounds|cannot enlarge memory|allocation failed|OOM|RangeError.*(?:buffer|length)/i.test(detalhe);
  return new ErroOcr(semMemoria ? 'SEM_MEMORIA' : padrao, undefined, detalhe);
}

/**
 * Fase C (C01, Bento): progresso da conversão. Puro (roda no node).
 *
 * - 4 etapas fixas: 0 Lendo · 1 Analisando · 2 Montando · 3 Gravando.
 * - `fracao` é do trabalho INTEIRO (fila de arquivos) e nunca diminui; só chega a 1 em `fim()`.
 * - No máximo 10 mensagens por segundo para a interface; troca de etapa, de arquivo e o fim sempre passam.
 */
import type { Etapa, Progresso, Unidade } from './contrato.ts';
import { LIMITES } from './limites.ts';

export const NOMES_DAS_ETAPAS = ['Lendo', 'Analisando', 'Montando', 'Gravando'] as const;

/** Peso de cada etapa dentro de um arquivo (soma 1). Com OCR, quase todo o tempo é da etapa 1. */
export const PESOS = {
  padrao: [0.2, 0.3, 0.4, 0.1],
  ocr: [0.05, 0.75, 0.15, 0.05],
} as const;

const limitar = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

/** Fração 0..1 do trabalho inteiro para uma posição (arquivo base 1, etapa, feito/total). */
export function fracaoGeral(p: { arquivo: number; arquivos: number; etapa: Etapa; feito: number; total: number; ocr?: boolean }): number {
  const pesos = p.ocr ? PESOS.ocr : PESOS.padrao;
  let antes = 0;
  for (let e = 0; e < p.etapa; e++) antes += pesos[e];
  const naEtapa = p.total > 0 ? limitar(p.feito / p.total) : 0;
  const noArquivo = limitar(antes + pesos[p.etapa] * naEtapa);
  const arquivos = Math.max(1, Math.floor(p.arquivos) || 1);
  const arquivo = Math.min(arquivos, Math.max(1, Math.floor(p.arquivo) || 1));
  return limitar((arquivo - 1 + noArquivo) / arquivos);
}

export interface Medidor {
  /** Começa o arquivo `n` (base 1) da fila. */
  arquivo(n: number): void;
  /** Avanço numa etapa. Etapa menor que a atual (no mesmo arquivo) é ignorada: o progresso não volta. */
  avancar(etapa: Etapa, feito: number, total: number, unidade?: Unidade): void;
  /** Liga/desliga "reconhecendo texto" (muda os pesos; a fração continua sem voltar). */
  ocr(ligado: boolean): void;
  /** Última mensagem: fracao = 1. */
  fim(): void;
  readonly atual: Progresso;
}

/**
 * Cria o medidor. `emitir` recebe objetos novos (pode guardar). `agora` é injetável para os testes.
 */
export function criarMedidor(emitir: (p: Progresso) => void, o: { arquivos: number; intervaloMs?: number; agora?: () => number } ): Medidor {
  const agora = o.agora ?? (() => Date.now());
  const intervalo = o.intervaloMs ?? LIMITES.tempo.progressoMs;
  const arquivos = Math.max(1, Math.floor(o.arquivos) || 1);
  const p: Progresso = { arquivo: 1, arquivos, etapa: 0, feito: 0, total: 0, unidade: 'arquivo', fracao: 0, ocr: false };
  let ultimoEnvio = -Infinity;
  let acabou = false;

  const enviar = (forcar: boolean) => {
    const t = agora();
    if (!forcar && t - ultimoEnvio < intervalo) return;   // dentro do intervalo: descarta (o próximo envio leva o valor atual)
    ultimoEnvio = t;
    emitir({ ...p });
  };
  const recalcular = () => {
    // nunca chega a 1 antes do fim; nunca diminui
    const f = Math.min(0.999, fracaoGeral(p));
    if (f > p.fracao) p.fracao = f;
  };

  return {
    get atual() { return { ...p }; },
    arquivo(n) {
      if (acabou) return;
      const novo = Math.min(arquivos, Math.max(1, Math.floor(n) || 1));
      if (novo < p.arquivo) return;
      const mudou = novo !== p.arquivo;
      p.arquivo = novo; p.etapa = 0; p.feito = 0; p.total = 0; p.unidade = 'arquivo'; p.ocr = false;
      recalcular();
      enviar(mudou || ultimoEnvio === -Infinity);
    },
    avancar(etapa, feito, total, unidade) {
      if (acabou || etapa < p.etapa) return;
      const mudouEtapa = etapa !== p.etapa;
      const t = Number.isFinite(total) && total > 0 ? total : 0;
      let f = Number.isFinite(feito) && feito > 0 ? feito : 0;
      if (t > 0 && f > t) f = t;
      if (!mudouEtapa && unidade === undefined && t === p.total && f < p.feito) f = p.feito;   // não volta dentro da etapa
      p.etapa = etapa; p.feito = f; p.total = t;
      if (unidade) p.unidade = unidade;
      if (mudouEtapa && etapa !== 1) p.ocr = false;
      recalcular();
      enviar(mudouEtapa);
    },
    ocr(ligado) {
      if (acabou || p.ocr === ligado) return;
      p.ocr = ligado;
      recalcular();
      enviar(true);
    },
    fim() {
      if (acabou) return;
      acabou = true;
      p.arquivo = arquivos; p.etapa = 3; p.feito = p.total = Math.max(1, p.total); p.fracao = 1; p.ocr = false;
      enviar(true);
    },
  };
}

/** Estimativa para a confirmação do OCR ("pode levar cerca de X minutos"). A medir no PC (C03). */
export function estimarOcr(paginas: number): { segundos: number } {
  return { segundos: Math.max(0, Math.floor(paginas) || 0) * LIMITES.ocr.segundosPorPagina };
}

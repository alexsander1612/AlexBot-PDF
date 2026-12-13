/**
 * Quando a tela "Convertendo" libera a tela de resultado (puro: os temporizadores entram por parâmetro, para o teste no node).
 *
 * Por que existe: o número da tela anda por quadros (requestAnimationFrame). Se os quadros param (janela oculta, sem foco
 * ou com o sistema suspenso), o número nunca chega a 100% e a troca para o resultado nunca acontece, mesmo com a conversão
 * já pronta (defeito de 11/12/2026: as etapas marcadas, o número parado). Por isso há dois caminhos, o primeiro que vier vale:
 * - o número chegou a 100%: espera `pausaMs` (a onda dos 100%) e libera;
 * - não chegou: `segurancaMs` depois de terminar, libera mesmo assim (sem depender dos quadros).
 * Com "reduzir animações", libera na hora. A liberação acontece uma vez só.
 */
/** Entradas do controlador: os tempos (pausa dos 100% e segurança) e as funções de agendamento (injetadas para o teste). */
export interface OpcoesFimDaOnda {
  pausaMs: number;
  segurancaMs: number;
  /** "reduzir animações" ligado: libera já */
  reduz: boolean;
  aoFechar(): void;
  agendar(fn: () => void, ms: number): unknown;
  cancelar(id: unknown): void;
}

/** Interface devolvida: `mostrado(valor)` informa o número atual da tela; `parar()` cancela os temporizadores (ao desmontar). */
export interface FimDaOnda {
  /** Chamado a cada valor mostrado (0 a 1). */
  mostrado(valor: number): void;
  /** Para os temporizadores (ao desmontar). */
  parar(): void;
}

/**
 * Cria o controlador. Como faz: guarda os temporizadores ativos num conjunto para poder cancelá-los; `mostrado` arma o
 * temporizador de pausa quando o número chega a 100%; o temporizador de segurança é armado já no início; o primeiro
 * que disparar chama `liberar`, que roda só uma vez e cancela o restante.
 */
export function criarFimDaOnda(o: OpcoesFimDaOnda): FimDaOnda {
  let feito = false;
  const ativos = new Set<unknown>();
  const parar = () => { for (const id of ativos) o.cancelar(id); ativos.clear(); };
  const liberar = () => {
    if (feito) return;
    feito = true;
    parar();
    o.aoFechar();
  };
  const armar = (ms: number) => { const id = o.agendar(() => { ativos.delete(id); liberar(); }, ms); ativos.add(id); };
  let cemArmado = false;
  if (o.reduz) liberar();
  else armar(o.segurancaMs);
  return {
    mostrado(valor: number) {
      if (feito || cemArmado || o.reduz || valor < 1) return;
      cemArmado = true;
      armar(o.pausaMs);
    },
    parar,
  };
}

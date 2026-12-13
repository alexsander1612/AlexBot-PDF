/**
 * Progresso mostrado (Ritmo, Fase C onda 1).
 *
 * Há dois números. O REAL vem do conversor, aos saltos. O MOSTRADO é o que a tela exibe: persegue o real com uma
 * folga curta (`seguirMs`, 140 ms), para subir macio, mas
 *   - NUNCA passa do real (o número não mente);
 *   - só chega a 100% quando o real chegou;
 *   - se o real recua (a conversão recomeçou), acompanha na hora;
 *   - com "reduzir animações", é o próprio real (o progresso continua informando, na forma mais simples).
 * O laço de quadros só existe enquanto o mostrado ainda não alcançou o real: parado, não gasta nada.
 *
 * Uso (tela Convertendo, onda 3):
 *   const mostrado = useProgressoMostrado(real);                 // 0 a 1
 *   <Cena3D variante="progresso" p={mostrado} />  <span>{porCento(mostrado)}%</span>
 *
 * Sem React:
 *   const seg = criarPerseguidor({ aoPintar: v => { rotulo.textContent = `${porCento(v)}%`; } });
 *   seg.alvo(0.42); … seg.parar();
 */
import { useEffect, useRef, useState } from 'react';
import { reduzirAnimacoes } from './reduzir.ts';
import { MEDIDAS } from './tempos.ts';

export interface OpcoesDeSeguir {
  /** Constante de tempo da perseguição (ms). Padrão 140. */
  seguirMs?: number;
  /** Faltando menos do que isto, encosta no real (para não ficar chegando para sempre). Padrão 0,004. */
  folga?: number;
  /** "Reduzir animações": o mostrado é o real. */
  reduz?: boolean;
}

const fracao = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);

/**
 * Um passo da perseguição (puro). Devolve o novo valor mostrado, sempre entre 0 e o real.
 * @param mostrado valor exibido agora (0 a 1)
 * @param real     andamento verdadeiro (0 a 1)
 * @param dtMs     tempo desde o passo anterior
 */
export function seguirProgresso(mostrado: number, real: number, dtMs: number, o: OpcoesDeSeguir = {}): number {
  const alvo = fracao(real);
  const atual = fracao(mostrado);
  if (atual >= alvo) return alvo;                               // nunca acima do real; se o real recuou, acompanha
  const falta = alvo - atual;
  const folga = o.folga ?? MEDIDAS.progressoFolga;
  if (o.reduz || falta < folga) return alvo;
  const seguirMs = o.seguirMs ?? MEDIDAS.seguirMs;
  if (!(seguirMs > 0)) return alvo;
  if (!(dtMs > 0)) return atual;
  return Math.min(alvo, atual + falta * (1 - Math.exp(-dtMs / seguirMs)));
}

/**
 * Porcentagem inteira para exibir. Arredonda PARA BAIXO: "100" só aparece com o valor em 1 de fato
 * (99,6% mostra 99, não 100).
 */
export function porCento(valor: number): number {
  const v = fracao(valor);
  return v >= 1 ? 100 : Math.min(99, Math.floor(v * 100 + 1e-9));
}

/** Corta o valor em degraus PARA BAIXO (para redesenhar só quando muda algo visível), sem nunca antecipar o 1. */
export function emDegraus(valor: number, degraus: number): number {
  const v = fracao(valor);
  if (v >= 1) return 1;
  if (!(degraus >= 1)) return v;
  return Math.min(Math.floor(v * degraus + 1e-9), degraus - 1) / degraus;
}

export interface OpcoesDoPerseguidor extends Omit<OpcoesDeSeguir, 'reduz'> {
  /** Chamado com o valor mostrado sempre que ele muda (no máximo uma vez por quadro). */
  aoPintar: (mostrado: number) => void;
  /** Valor inicial. Padrão 0. */
  inicio?: number;
  /** Consulta de "reduzir animações", lida a cada passo. Padrão: a do app. */
  reduz?: () => boolean;
  /** Relógio e agendador (trocados nos testes). Padrão: `performance.now` e `requestAnimationFrame`. */
  agora?: () => number;
  agendar?: (fn: () => void) => number;
  desagendar?: (id: number) => void;
}

export interface Perseguidor {
  /** Informa o andamento real (0 a 1). Pode ser chamado a qualquer momento, quantas vezes for. */
  alvo: (real: number) => void;
  /** Valor mostrado agora. */
  valor: () => number;
  /** Há quadro agendado? (falso quando o mostrado já alcançou o real) */
  ativo: () => boolean;
  /** Para o laço. O valor fica onde está; `alvo()` volta a ligar. */
  parar: () => void;
}

export function criarPerseguidor(o: OpcoesDoPerseguidor): Perseguidor {
  const agora = o.agora ?? (() => performance.now());
  const agendar = o.agendar ?? ((fn: () => void) => requestAnimationFrame(fn));
  const desagendar = o.desagendar ?? ((id: number) => cancelAnimationFrame(id));
  const reduz = o.reduz ?? reduzirAnimacoes;
  let mostrado = fracao(o.inicio ?? 0);
  let real = mostrado;
  let ultimo = 0;
  let quadro: number | null = null;

  const pintar = (novo: number): void => {
    if (novo === mostrado) return;
    mostrado = novo;
    o.aoPintar(mostrado);
  };

  const passo = (): void => {
    quadro = null;
    const t = agora();
    const dt = t - ultimo;
    ultimo = t;
    pintar(seguirProgresso(mostrado, real, dt, { seguirMs: o.seguirMs, folga: o.folga, reduz: reduz() }));
    if (mostrado < real) quadro = agendar(passo);
  };

  return {
    alvo(novoReal) {
      real = fracao(novoReal);
      if (real <= mostrado || reduz()) { pintar(real); return; }   // recuo ou modo reduzido: na hora, sem laço
      if (quadro === null) { ultimo = agora(); quadro = agendar(passo); }
    },
    valor: () => mostrado,
    ativo: () => quadro !== null,
    parar() {
      if (quadro !== null) { desagendar(quadro); quadro = null; }
    },
  };
}

export interface OpcoesDoProgressoMostrado extends OpcoesDeSeguir {
  /**
   * Em quantos degraus o valor devolvido é cortado (para baixo). Padrão 1000: o componente é redesenhado no máximo
   * mil vezes de 0 a 100%, e só enquanto o valor muda.
   */
  degraus?: number;
}

/**
 * Hook: recebe o andamento real (0 a 1) e devolve o mostrado. Redesenha o componente só enquanto o valor muda.
 * Reage a "reduzir animações" a cada passo (não precisa remontar).
 */
export function useProgressoMostrado(real: number, o: OpcoesDoProgressoMostrado = {}): number {
  const { seguirMs, folga, reduz, degraus = 1000 } = o;
  const [mostrado, setMostrado] = useState<number>(() => emDegraus(reduz ? real : 0, degraus));
  const seg = useRef<Perseguidor | null>(null);
  /** Valor exato do perseguidor (sem degraus), para ele continuar de onde estava se as opções mudarem. */
  const exato = useRef(mostrado);

  useEffect(() => {
    const p = criarPerseguidor({
      aoPintar: v => { exato.current = v; setMostrado(emDegraus(v, degraus)); },
      inicio: exato.current,
      seguirMs, folga,
      reduz: () => reduz === true || reduzirAnimacoes(),
    });
    seg.current = p;
    return () => { p.parar(); seg.current = null; };
  }, [seguirMs, folga, reduz, degraus]);

  useEffect(() => {
    seg.current?.alvo(real);
  }, [real, seguirMs, folga, reduz, degraus]);

  return mostrado;
}

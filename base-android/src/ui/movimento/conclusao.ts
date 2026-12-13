/**
 * Pulso, onda e assentamento de conclusão (Ritmo, Fase C onda 1).
 *
 * Papel: dar retorno de "etapa concluída" e de "terminou". A informação NUNCA está só no movimento: o texto, a cor
 * do sinal e o número já dizem o mesmo. Por isso, com "reduzir animações", com o app em segundo plano ou sem a Web
 * Animations API, estas funções simplesmente não animam (devolvem lista vazia).
 *
 * Todas são animações curtas, que acabam sozinhas e sem preenchimento permanente: cancelar a qualquer momento deixa
 * o elemento no estado que o CSS define.
 *
 * Uso (tela Convertendo, onda 3; os anéis `.onda` são da cena da Prisma):
 *   const vivas: Animation[] = [];
 *   vivas.push(...pulsar(sinalDaEtapa));                 // o sinal da etapa assenta com mola
 *   vivas.push(...abrirOnda(anelA));                      // anel discreto a cada etapa
 *   // nos 100%:
 *   vivas.push(...abrirOnda(anelA, { forte: true }), ...abrirOnda(anelB, { forte: true, opacidade: 0.6, atrasoMs: tempos().t.rapido }));
 *   vivas.push(...clarao(brilhoDoNucleo));
 *   // ao sair da tela:
 *   cancelarAnimacoes(vivas);
 *
 * Resultado:
 *   useLayoutEffect(() => { const a = assentar(seloRef.current); return () => cancelarAnimacoes(a); }, []);
 */
import { movimentoLiberado, temSomaDeAnimacao } from './reduzir.ts';
import { MEDIDAS, tempos } from './tempos.ts';

/** O sinal de uma etapa concluída assenta com mola (escala .55 → 1), em `--t-pulso`. */
export function pulsar(el: Element | null | undefined): Animation[] {
  if (!el || !movimentoLiberado()) return [];
  const { t, curva } = tempos();
  return [el.animate([{ transform: 'scale(.55)' }, { transform: 'scale(1)' }], { duration: t.pulso, easing: curva.mola })];
}

export interface OpcoesDaOnda {
  /** `true` = onda de conclusão (mais larga, `--t-onda`); padrão = pulso de etapa (`--t-pulso`). */
  forte?: boolean;
  /** Opacidade no pico. Padrão: 0,95 na forte e 0,55 na fraca. */
  opacidade?: number;
  /** Atraso (ms), para um segundo anel sair logo atrás do primeiro. */
  atrasoMs?: number;
}

/**
 * Abre um anel e o apaga. O crescimento SOMA por cima do `transform` que o CSS já dá ao anel (o `translateZ` do
 * plano dele na cena); sem suporte a soma, não anima. Parado, o anel deve ser invisível no CSS (`opacity: 0`).
 */
export function abrirOnda(anel: Element | null | undefined, o: OpcoesDaOnda = {}): Animation[] {
  if (!anel || !movimentoLiberado() || !temSomaDeAnimacao()) return [];
  const { t, curva } = tempos();
  const forte = o.forte === true;
  const ate = forte ? MEDIDAS.ondaForte : MEDIDAS.ondaFraca;
  const pico = Math.max(0, Math.min(1, o.opacidade ?? (forte ? 0.95 : 0.55)));
  const opcoes = { duration: forte ? t.onda : t.pulso, delay: Math.max(0, o.atrasoMs ?? 0), easing: curva.padrao };
  return [
    anel.animate([{ opacity: 0 }, { opacity: pico, offset: 0.2 }, { opacity: 0 }], opcoes),
    anel.animate([{ transform: 'scale(.92)' }, { transform: `scale(${ate})` }], { ...opcoes, composite: 'add' }),
  ];
}

/** Clarão do núcleo na conclusão: o brilho sobe ao máximo e volta ao valor que o CSS manda, em `--t-onda`. */
export function clarao(brilho: Element | null | undefined): Animation[] {
  if (!brilho || !movimentoLiberado()) return [];
  const { t, curva } = tempos();
  return [brilho.animate([{ opacity: 1, offset: 0.3 }], { duration: t.onda, easing: curva.padrao })];
}

export interface OpcoesDeAssentar {
  /** Espera antes de assentar (ms). Padrão: 140, logo depois de a tela chegar. */
  atrasoMs?: number;
}

/**
 * O selo do Resultado chega um pouco maior e de cima e assenta com mola. Soma por cima da posição que o CSS já dá
 * ao elemento; sem suporte a soma, fica parado no lugar.
 */
export function assentar(el: Element | null | undefined, o: OpcoesDeAssentar = {}): Animation[] {
  if (!el || !movimentoLiberado() || !temSomaDeAnimacao()) return [];
  const { t, curva } = tempos();
  const atraso = Math.max(0, o.atrasoMs ?? MEDIDAS.seloAtrasoMs);
  return [
    el.animate([{ transform: 'translateY(-12px) scale(1.22)' }, { transform: 'translateY(0px) scale(1)' }],
      { duration: t.pulso, delay: atraso, easing: curva.mola, composite: 'add', fill: 'backwards' }),
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: t.rapido, delay: atraso, easing: 'linear', fill: 'backwards' }),
  ];
}

/** Cancela e esvazia uma lista de animações (ao sair da tela, ao reiniciar, quando "reduzir animações" é ligado). */
export function cancelarAnimacoes(lista: Animation[]): void {
  for (const a of lista) a.cancel();
  lista.length = 0;
}

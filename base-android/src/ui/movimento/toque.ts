/**
 * Resposta de toque: a lógica PURA (Ritmo, Fase C onda 1). Sem DOM, testada em tests/movimento.test.ts.
 * Quem a usa é o hook `useToque` (useToque.ts), consumido pela `Tecla` da Prisma.
 *
 * Comportamento aprovado no protótipo (JS 7):
 *  - o aperto responde no próprio `pointerdown`;
 *  - com o DEDO, andar mais do que a folga (16 px) cancela o aperto de vez, como o clique do sistema;
 *  - sair da tecla ainda apertando solta a face; com o mouse, voltar para dentro aperta de novo;
 *  - rolar a lista (o navegador manda `pointercancel`) cancela tudo;
 *  - o reflexo dourado aparece enquanto o ponteiro está sobre a tecla.
 * A AÇÃO nunca depende disto: quem age é o `onClick` do botão.
 */
import { MEDIDAS } from './tempos.ts';

/**
 * Estado visual da tecla:
 *  'repouso'   ninguém aperta
 *  'apertada'  afundada (CSS: `--t-aperta` com `--curva`)
 *  'solta'     ainda há um dedo, mas o aperto foi cancelado ou saiu da tecla: a face volta (`--t-solta`, `--curva-tecla`)
 */
export type EstadoDoToque = 'repouso' | 'apertada' | 'solta';

export interface MemoriaDoToque {
  /** Há um ponteiro apertando (entre o baixar e o soltar/cancelar). */
  apertando: boolean;
  /** O ponteiro é dedo ou caneta (não mouse). */
  dedo: boolean;
  /** O dedo andou mais do que a folga: este toque não aperta mais. */
  cancelado: boolean;
  /** O ponteiro está sobre a tecla. */
  dentro: boolean;
  /** Onde o toque começou. */
  x0: number;
  y0: number;
}

export type EventoDeToque =
  | { tipo: 'baixar'; x: number; y: number; dedo: boolean }
  | { tipo: 'mover'; x: number; y: number; dentro: boolean }
  /** o ponteiro saiu da tecla */
  | { tipo: 'sair' }
  /** o ponteiro subiu */
  | { tipo: 'soltar' }
  /** o sistema tomou o gesto (rolagem), a tecla foi desligada ou desmontada */
  | { tipo: 'cancelar' };

export const TOQUE_EM_REPOUSO: Readonly<MemoriaDoToque> = Object.freeze({
  apertando: false, dedo: false, cancelado: false, dentro: false, x0: 0, y0: 0,
});

/** Um passo da máquina. Devolve a MESMA memória quando nada muda (para não redesenhar à toa). */
export function passoDoToque(m: MemoriaDoToque, ev: EventoDeToque, folgaPx: number = MEDIDAS.folgaToquePx): MemoriaDoToque {
  switch (ev.tipo) {
    case 'baixar':
      return { apertando: true, dedo: ev.dedo, cancelado: false, dentro: true, x0: ev.x, y0: ev.y };
    case 'mover': {
      if (!m.apertando) {
        /* sem apertar só existe o mouse passando por cima (o hook não manda movimento de dedo solto): acende o reflexo */
        return m.dentro === ev.dentro ? m : { ...m, dentro: ev.dentro };
      }
      const cancelado = m.cancelado || (m.dedo && Math.abs(ev.x - m.x0) + Math.abs(ev.y - m.y0) > folgaPx);
      if (cancelado === m.cancelado && ev.dentro === m.dentro) return m;
      return { ...m, cancelado, dentro: ev.dentro };
    }
    case 'sair':
      return m.dentro ? { ...m, dentro: false } : m;
    case 'soltar':
      if (!m.apertando) return m;
      /* o dedo foi embora; o mouse continua sobre a tecla (se estava) */
      return { ...m, apertando: false, cancelado: false, dentro: m.dedo ? false : m.dentro, dedo: false };
    case 'cancelar':
      return m.apertando || m.dentro || m.cancelado || m.dedo ? TOQUE_EM_REPOUSO : m;
  }
}

export function estadoDoToque(m: MemoriaDoToque): EstadoDoToque {
  if (!m.apertando) return 'repouso';
  return m.dentro && !m.cancelado ? 'apertada' : 'solta';
}

/** O reflexo dourado sob o ponteiro está aceso? */
export function reflexoDoToque(m: MemoriaDoToque): boolean {
  return m.dentro;
}

/** Posição do ponteiro dentro da caixa e se está dentro dela. */
export function pontoNaCaixa(
  x: number, y: number, caixa: { left: number; top: number; width: number; height: number },
): { x: number; y: number; dentro: boolean } {
  const px = x - caixa.left, py = y - caixa.top;
  return { x: px, y: py, dentro: px >= 0 && py >= 0 && px <= caixa.width && py <= caixa.height };
}

/** Inclinação do cartão (graus) conforme o ponto tocado: o canto apertado afunda. */
export function inclinacaoDoToque(
  px: number, py: number, largura: number, altura: number, maximoGraus: number = MEDIDAS.inclinaCartaoGraus,
): { rx: number; ry: number } {
  if (!(largura > 0) || !(altura > 0)) return { rx: 0, ry: 0 };
  const limitar = (v: number): number => Math.max(-1, Math.min(1, v));
  return {
    ry: limitar((px / largura) * 2 - 1) * maximoGraus,
    rx: limitar(1 - (py / altura) * 2) * maximoGraus,
  };
}

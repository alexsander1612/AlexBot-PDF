/**
 * Entrada escalonada (Ritmo, Fase C onda 1): os primeiros itens à vista chegam um pouco depois um do outro.
 *
 * Papel: guiar o olhar pela ordem de leitura quando a tela chega. É só enfeite da chegada:
 *  - os itens já estão no lugar e já recebem toque desde o início (preenchimento só para trás, durante o atraso);
 *  - se a animação for cancelada, nada fica fora do lugar;
 *  - só entra quem está à vista, no máximo `itemMaximo` (8) itens, com defasagem máxima de `itemTetoMs` (220 ms):
 *    ninguém espera mais do que isso, e lista grande não é animada;
 *  - itens da mesma linha entram quase juntos (um terço do passo por coluna);
 *  - NÃO se usa ao voltar: quem volta reencontra a tela inteira, como a deixou;
 *  - com "reduzir animações", não há entrada: a tela aparece pronta.
 *
 * Uso com o hook (o caso comum):
 *   const voltando = useNavigationType() === 'POP';           // react-router-dom
 *   const lista = useEntradaEscalonada<HTMLDivElement>({ ativa: !voltando });
 *   return <div ref={lista}>{cartoes}</div>;                   // anima os filhos diretos
 *
 * Com seletor (itens que não são filhos diretos):
 *   const tela = useEntradaEscalonada<HTMLElement>({ seletor: '[data-entra]' });
 *
 * Sem React:
 *   const cancelar = animarEntrada(container.children);
 */
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { movimentoLiberado } from './reduzir.ts';
import { MEDIDAS, tempos } from './tempos.ts';

export interface OpcoesDeEscalonamento {
  /** Defasagem entre uma linha e a seguinte (ms). Padrão 26. */
  passoMs?: number;
  /** Defasagem máxima (ms). Padrão 220. */
  tetoMs?: number;
  /** Quantos itens no máximo são animados. Padrão 8. */
  maximo?: number;
  /** Itens cujo topo difere menos do que isto (px) estão na mesma linha. Padrão 4. */
  folgaLinhaPx?: number;
}

/** O que se mede de cada item (compatível com DOMRect). */
export interface CaixaDeItem { top: number; bottom: number; height: number }

/** Atraso de um item pela posição (linha e coluna), já com o teto. */
export function atrasoDeItem(linha: number, coluna: number = 0, o: OpcoesDeEscalonamento = {}): number {
  const passo = o.passoMs ?? MEDIDAS.itemPassoMs;
  const teto = o.tetoMs ?? MEDIDAS.itemTetoMs;
  const bruto = Math.max(0, linha) * passo + (Math.max(0, coluna) * passo) / 3;
  return Math.min(teto, bruto);
}

/**
 * Atraso de cada item, na ordem do documento. `null` = não animar (fora da vista, sem altura ou além do máximo).
 * @param caixas  a caixa de cada item (getBoundingClientRect)
 * @param janela  a parte visível (topo e base, no mesmo sistema de coordenadas)
 */
export function atrasosDeEntrada(
  caixas: readonly CaixaDeItem[], janela: { top: number; bottom: number }, o: OpcoesDeEscalonamento = {},
): (number | null)[] {
  const maximo = o.maximo ?? MEDIDAS.itemMaximo;
  const folga = o.folgaLinhaPx ?? MEDIDAS.itemFolgaLinhaPx;
  let linha = -1, coluna = 0, topoAntes = -Infinity, usados = 0;
  return caixas.map(c => {
    if (usados >= maximo) return null;
    if (!(c.height > 0) || c.top >= janela.bottom || c.bottom <= janela.top) return null;
    if (c.top > topoAntes + folga) { linha++; coluna = 0; topoAntes = c.top; } else coluna++;
    usados++;
    return atrasoDeItem(linha, coluna, o);
  });
}

/** Pose de partida de um item: um pouco abaixo, ao fundo e inclinado. */
export function poseDeItem(): string {
  return `perspective(600px) translate3d(0,${MEDIDAS.itemSobePx}px,${-MEDIDAS.itemFundoPx}px) rotateX(${MEDIDAS.itemGiroGraus}deg)`;
}
const POSE_NO_LUGAR = 'perspective(600px) translate3d(0,0,0) rotateX(0deg)';

export interface OpcoesDeEntrada extends OpcoesDeEscalonamento {
  /** Recorta a "vista" a este elemento (um contêiner com rolagem própria). Padrão: a janela. */
  vista?: Element | null;
}

/**
 * Anima a chegada dos itens. Mede todos primeiro e só depois escreve. Não faz nada com "reduzir animações", com o
 * app em segundo plano ou sem a Web Animations API.
 * @returns a função que cancela o que ainda estiver em curso (os itens ficam no lugar)
 */
export function animarEntrada(itens: Iterable<Element>, o: OpcoesDeEntrada = {}): () => void {
  if (!movimentoLiberado()) return () => {};
  const lista = Array.from(itens);
  if (lista.length === 0) return () => {};
  /* LEITURA */
  const vista = o.vista ? o.vista.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  const atrasos = atrasosDeEntrada(lista.map(e => e.getBoundingClientRect()), vista, o);
  /* ESCRITA */
  const { t, curva } = tempos();
  const vivas: Animation[] = [];
  lista.forEach((e, i) => {
    const atraso = atrasos[i];
    if (atraso === null) return;
    vivas.push(e.animate(
      [{ transform: poseDeItem(), opacity: 0 }, { transform: POSE_NO_LUGAR, opacity: 1 }],
      { duration: t.item, delay: atraso, easing: curva.entra, fill: 'backwards' },
    ));
  });
  return () => { for (const a of vivas) a.cancel(); };
}

export interface OpcoesDoHookDeEntrada extends OpcoesDeEscalonamento {
  /** `false` desliga a entrada (use ao voltar: `useNavigationType() === 'POP'`). Padrão: ligada. */
  ativa?: boolean;
  /** Quais descendentes entram. Padrão: os filhos diretos do contêiner. */
  seletor?: string;
  /** Mudou o valor, a entrada roda de novo (ex.: o conteúdo acabou de carregar). Padrão: só ao montar. */
  quando?: unknown;
}

/**
 * Hook: devolve a `ref` do contêiner cujos itens entram escalonados quando ele é montado.
 * Cancela sozinho ao desmontar ou ao rodar de novo.
 */
export function useEntradaEscalonada<T extends HTMLElement>(o: OpcoesDoHookDeEntrada = {}): RefObject<T> {
  const ref = useRef<T>(null);
  const { ativa = true, seletor, quando, passoMs, tetoMs, maximo, folgaLinhaPx } = o;
  useLayoutEffect(() => {
    const raiz = ref.current;
    if (!ativa || !raiz) return;
    const itens: Iterable<Element> = seletor ? raiz.querySelectorAll(seletor) : raiz.children;
    return animarEntrada(itens, { passoMs, tetoMs, maximo, folgaLinhaPx });
  }, [ativa, seletor, quando, passoMs, tetoMs, maximo, folgaLinhaPx]);
  return ref;
}

/**
 * `useToque`: resposta de toque para a `Tecla` (Ritmo, Fase C onda 1). A lógica está em toque.ts.
 *
 * Papel: dar retorno imediato ao dedo (a face afunda no próprio `pointerdown`) e mostrar o ponto tocado.
 * A ação continua sendo o `onClick` do botão: nada aqui decide se o clique vale.
 *
 * Uso (na Tecla da Prisma):
 *   const { estado, reflexo, eventos } = useToque<HTMLButtonElement>({ desligado: disabled, inclina });
 *   <button className="tecla" data-toque={estado} data-reflexo={reflexo ? '' : undefined} {...eventos} onClick={onClick}>
 *     <span className="face">…</span>
 *   </button>
 *
 * Contrato com o CSS da Tecla (o movimento é TRANSIÇÃO de CSS: se o dedo muda de ideia no meio, ela continua de
 * onde está, sem recomeçar; e a regra de "reduzir animações" do index.css já a desliga):
 *   .face                                { transition: transform var(--t-solta) var(--curva-tecla); }   // volta com mola
 *   .tecla[data-toque="apertada"] .face  { --afunda: 3px; transition-duration: var(--t-aperta); transition-timing-function: var(--curva); }
 *   .tecla[data-toque="solta"] .face     { --afunda: 0px; }       // vence o :active (toque cancelado)
 *   .tecla[data-reflexo] .face::after    { opacity: 1; }          // reflexo dourado em translate(var(--gx), var(--gy))
 * Mantenha também `.tecla:active .face { --afunda: 3px }` para o teclado (Enter/Espaço), que não passa por aqui.
 *
 * O hook escreve direto no elemento, no máximo uma vez por quadro:
 *   --gx, --gy   posição do ponteiro dentro da tecla (px)
 *   --rx, --ry   inclinação (graus), só com `inclina` e sem "reduzir animações"; removidas quando o ponteiro sai
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as EventoDePonteiro } from 'react';
import { reduzirAnimacoes } from './reduzir.ts';
import {
  TOQUE_EM_REPOUSO, estadoDoToque, inclinacaoDoToque, passoDoToque, pontoNaCaixa, reflexoDoToque,
  type EstadoDoToque, type EventoDeToque, type MemoriaDoToque,
} from './toque.ts';

export interface OpcoesDoToque {
  /** Tecla desligada: não responde. */
  desligado?: boolean;
  /** O cartão inclina de leve para o ponto tocado (só nas teclas de destaque; ver seção 5 do plano visual). */
  inclina?: boolean;
}

export interface EventosDeToque<E extends HTMLElement> {
  onPointerDown: (ev: EventoDePonteiro<E>) => void;
  onPointerEnter: (ev: EventoDePonteiro<E>) => void;
  onPointerMove: (ev: EventoDePonteiro<E>) => void;
  onPointerUp: (ev: EventoDePonteiro<E>) => void;
  onPointerCancel: (ev: EventoDePonteiro<E>) => void;
  onPointerLeave: (ev: EventoDePonteiro<E>) => void;
}

export interface RespostaDoToque<E extends HTMLElement> {
  /** Ponha em `data-toque`. */
  estado: EstadoDoToque;
  /** O ponteiro está sobre a tecla: acenda o reflexo. */
  reflexo: boolean;
  /** Espalhe no elemento da tecla. */
  eventos: EventosDeToque<E>;
}

interface Visto { estado: EstadoDoToque; reflexo: boolean }
const VISTO_EM_REPOUSO: Visto = { estado: 'repouso', reflexo: false };

export function useToque<E extends HTMLElement = HTMLElement>(o: OpcoesDoToque = {}): RespostaDoToque<E> {
  const { desligado = false, inclina = false } = o;
  const [visto, setVisto] = useState<Visto>(VISTO_EM_REPOUSO);
  /** Tudo o que os eventos registram; a tela só é escrita em `pintar`, uma vez por quadro. */
  const r = useRef({
    mem: TOQUE_EM_REPOUSO as MemoriaDoToque,
    el: null as HTMLElement | null,
    caixa: null as DOMRect | null,
    /** a página rolou: a caixa precisa ser medida de novo */
    velha: false,
    x: 0, y: 0, quadro: 0,
  });

  const eventos = useMemo<EventosDeToque<E>>(() => {
    const s = r.current;

    const despachar = (ev: EventoDeToque): void => {
      const nova = passoDoToque(s.mem, ev);
      if (nova === s.mem) return;
      s.mem = nova;
      const estado = estadoDoToque(nova), reflexo = reflexoDoToque(nova);
      setVisto(v => (v.estado === estado && v.reflexo === reflexo ? v : { estado, reflexo }));
    };

    const tirarInclinacao = (): void => {
      s.el?.style.removeProperty('--rx');
      s.el?.style.removeProperty('--ry');
    };

    /** ESCRITA: posição do reflexo e inclinação. */
    const pintar = (): void => {
      s.quadro = 0;
      const el = s.el, caixa = s.caixa;
      if (!el || !caixa) return;
      const p = pontoNaCaixa(s.x, s.y, caixa);
      despachar({ tipo: 'mover', x: s.x, y: s.y, dentro: p.dentro });
      if (!p.dentro) { tirarInclinacao(); return; }
      el.style.setProperty('--gx', `${p.x.toFixed(0)}px`);
      el.style.setProperty('--gy', `${p.y.toFixed(0)}px`);
      if (inclina && !reduzirAnimacoes()) {
        const g = inclinacaoDoToque(p.x, p.y, caixa.width, caixa.height);
        el.style.setProperty('--rx', `${g.rx.toFixed(2)}deg`);
        el.style.setProperty('--ry', `${g.ry.toFixed(2)}deg`);
      }
    };

    const encerrar = (ev: EventoDeToque): void => {
      if (s.quadro) { cancelAnimationFrame(s.quadro); s.quadro = 0; }
      despachar(ev);
      if (!s.mem.dentro) tirarInclinacao();
    };

    return {
      onPointerDown(ev) {
        if (desligado || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
        s.el = ev.currentTarget;
        s.caixa = s.el.getBoundingClientRect();           // medida uma vez por toque
        s.velha = false;
        s.x = ev.clientX; s.y = ev.clientY;
        despachar({ tipo: 'baixar', x: s.x, y: s.y, dedo: ev.pointerType !== 'mouse' });
        if (s.quadro) cancelAnimationFrame(s.quadro);
        pintar();                                          // evento único: responde já, sem esperar o próximo quadro
      },
      onPointerEnter(ev) {
        if (desligado || ev.pointerType !== 'mouse') return;
        s.el = ev.currentTarget;
        s.velha = true;
      },
      onPointerMove(ev) {
        if (desligado) return;
        if (!s.mem.apertando) {
          if (ev.pointerType !== 'mouse') return;          // dedo que não começou aqui: nada a mostrar
        } else if (ev.pointerType === 'mouse' && ev.buttons === 0) {
          despachar({ tipo: 'soltar' });                   // o botão foi solto fora da tecla
        }
        s.el = ev.currentTarget;
        if (!s.caixa || s.velha) { s.caixa = s.el.getBoundingClientRect(); s.velha = false; }
        s.x = ev.clientX; s.y = ev.clientY;                // só registra; quem escreve é `pintar`
        if (!s.quadro) s.quadro = requestAnimationFrame(pintar);
      },
      onPointerUp() { encerrar({ tipo: 'soltar' }); },
      onPointerCancel() { encerrar({ tipo: 'cancelar' }); },
      onPointerLeave(ev) {
        /* o dedo fica "preso" à tecla enquanto aperta: quem diz que ele saiu é a medida em `pintar` */
        if (ev.pointerType !== 'mouse' && s.mem.apertando) return;
        encerrar({ tipo: 'sair' });
      },
    };
  }, [desligado, inclina]);

  /* Com o ponteiro sobre a tecla, uma rolagem (de qualquer contêiner) invalida a caixa medida. */
  useEffect(() => {
    if (!visto.reflexo) return;
    const s = r.current;
    const marcar = (): void => { s.velha = true; };
    window.addEventListener('scroll', marcar, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', marcar, { capture: true });
  }, [visto.reflexo]);

  /* Tecla desligada no meio do toque, ou desmontada: volta ao repouso e não deixa quadro agendado. */
  useEffect(() => {
    const s = r.current;
    if (desligado && s.mem !== TOQUE_EM_REPOUSO) {
      s.mem = TOQUE_EM_REPOUSO;
      setVisto(VISTO_EM_REPOUSO);
      s.el?.style.removeProperty('--rx');
      s.el?.style.removeProperty('--ry');
    }
    return () => { if (s.quadro) { cancelAnimationFrame(s.quadro); s.quadro = 0; } };
  }, [desligado]);

  return { estado: visto.estado, reflexo: visto.reflexo, eventos };
}

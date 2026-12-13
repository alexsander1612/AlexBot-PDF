/**
 * Fala do AlexBot: o balão com o texto e o personagem ao lado. É o MESMO componente nas Boas-vindas e em Procurar PDFs.
 *
 * O QUE FAZ: mostra o balão (rótulo "AlexBot" + texto) e o personagem falando, lado a lado, com a ponta do balão
 * apontando para a boca do personagem no PC.
 * COMO FAZ: a marcação é a mesma em todas as telas. No PC, a ponta é posicionada pela regra de pc.css que usa
 * `.bv-fala > div:first-child` (o balão é o primeiro filho). Por isso a classe padrão `bv-fala` e a ordem do JSX
 * (balão, depois o personagem) NÃO podem mudar: mudar isso desalinha a ponta da boca. No celular o visual não muda.
 */
import type { ReactNode } from 'react';
import Apresentador from './Apresentador';

/** Propriedades: o texto da fala, o rótulo do personagem (padrão "AlexBot") e a classe da linha (padrão `bv-fala`). */
export interface FalaAlexBotProps {
  texto: ReactNode;
  rotulo?: string;
  classe?: string;
  /** Nome acessível da região (o leitor de tela anuncia este nome antes da fala). */
  nomeRegiao: string;
}

export default function FalaAlexBot({ texto, rotulo = 'AlexBot', classe = 'bv-fala flex items-end gap-2 pt-4', nomeRegiao }: FalaAlexBotProps) {
  return (
    <section aria-label={nomeRegiao} className={classe}>
      {/* O balão: ponta à direita (losango), alinhado para a boca do personagem no PC pelo pc.css. */}
      <div className="relative min-w-0 flex-1 rounded-[14px] rounded-br-sm border border-border bg-surface-2 px-3 py-3 text-sm leading-snug text-text shadow-card">
        <span className="block pb-0.5 text-xs font-bold uppercase tracking-widest text-ouro-claro" aria-hidden>{rotulo}</span>
        <p>{texto}</p>
        <span aria-hidden className="absolute -right-[7px] bottom-3 h-3 w-3 rotate-45 border-b border-r border-border bg-surface-2" />
      </div>
      <Apresentador estado="falando" />
    </section>
  );
}

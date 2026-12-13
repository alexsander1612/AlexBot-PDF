/** Paleta que abre ao tocar numa área vazia da página: texto, data, marcas, assinatura e rubrica. */
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Type, CalendarDays, Check, X, Circle, Minus, Signature, PenLine } from 'lucide-react';
import type { PaletteItem } from './store';
import { backStack } from '../../../app/backStack';

const ITEMS: { id: PaletteItem; label: string; icon: ReactNode }[] = [
  { id: 'text', label: 'Texto', icon: <Type /> },
  { id: 'date', label: 'Data', icon: <CalendarDays /> },
  { id: 'check', label: 'Certo', icon: <Check /> },
  { id: 'cross', label: 'Xis', icon: <X /> },
  { id: 'dot', label: 'Ponto', icon: <Circle className="fill-current" /> },
  { id: 'line', label: 'Linha', icon: <Minus /> },
  { id: 'signature', label: 'Assinar', icon: <Signature /> },
  { id: 'initials', label: 'Rubrica', icon: <PenLine /> },
];
const COLS = 4, W = COLS * 64 + 8, H = 2 * 64 + 8;

export default function StampPalette({ at, pageSize, onPick, onClose }: {
  at: [number, number]; pageSize: [number, number]; onPick(id: PaletteItem): void; onClose(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true }); }, []);
  // D90: menu dispensável: o voltar do Android fecha (o toque fora da paleta já fecha pela camada da página)
  const closeRef = useRef(onClose); closeRef.current = onClose;
  useEffect(() => backStack.push('dispensavel', () => closeRef.current()), []);
  // perto do toque, sem sair da página: abaixo do ponto se couber, senão acima
  const left = Math.min(Math.max(4, at[0] - W / 2), Math.max(4, pageSize[0] - W - 4));
  const top = at[1] + 16 + H < pageSize[1] ? at[1] + 16 : Math.max(4, at[1] - H - 16);

  const keys = (e: KeyboardEvent) => {
    const btns = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    const move: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLS, ArrowUp: -COLS };
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
    else if (move[e.key] !== undefined && i >= 0) { e.preventDefault(); btns[(i + move[e.key] + btns.length) % btns.length]?.focus(); }
  };

  return (
    <>
      <span className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-bg bg-accent" style={{ left: at[0], top: at[1] }} aria-hidden />
      <div ref={ref} role="menu" aria-label="Adicionar na página" onKeyDown={keys} onClick={e => e.stopPropagation()}
        className="pointer-events-auto absolute z-20 grid grid-cols-4 gap-0 rounded-lg bg-bg p-1 text-text shadow-pop" style={{ left, top, width: W }}>
        {ITEMS.map(it => (
          <button key={it.id} role="menuitem" onClick={() => onPick(it.id)}
            className="flex h-16 w-16 flex-col items-center justify-center gap-1 rounded-md text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent active:bg-surface-2 [&>svg]:h-5 [&>svg]:w-5">
            {it.icon}<span>{it.label}</span>
          </button>
        ))}
      </div>
    </>
  );
}

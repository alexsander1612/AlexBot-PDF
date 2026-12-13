/**
 * Menu de visualização (S06): contínuo × página única, modo noturno e zoom.
 * O host (ViewerHost) passa o estado: vale em todos os modos.
 */
import { useState } from 'react';
import { Eye, Minus, Plus, Moon, Rows3, File, MoveHorizontal } from 'lucide-react';
import clsx from 'clsx';
import { IconButton, Sheet, Switch } from '../../../ui/primitives';
import { modoPC } from '../../../ui/plataforma.ts';
import type { ViewMode } from '../../useViewport';

export interface ViewMenuProps {
  viewMode: ViewMode; onViewMode(m: ViewMode): void;
  night: boolean; onNight(v: boolean): void;
  zoom: number; onZoom(z: number): void;
}

export default function ViewMenu({ viewMode, onViewMode, night, onNight, zoom, onZoom }: ViewMenuProps) {
  const [open, setOpen] = useState(false);
  const modes: { id: ViewMode; label: string; icon: JSX.Element }[] = [
    { id: 'continuous', label: 'Contínuo', icon: <Rows3 className="h-5 w-5" /> },
    { id: 'single', label: 'Página única', icon: <File className="h-5 w-5" /> },
  ];
  return (
    <>
      <IconButton tone="onViewer" label="Visualização" onClick={() => setOpen(true)}><Eye className="h-5 w-5" /></IconButton>
      <Sheet open={open} onClose={() => setOpen(false)} title="Visualização">
        <div className="space-y-4 px-4 pb-2 pt-2">
          <div role="radiogroup" aria-label="Modo de rolagem" className="grid grid-cols-2 gap-1 rounded-lg bg-surface-2 p-1">
            {modes.map(m => (
              <button key={m.id} type="button" role="radio" aria-checked={viewMode === m.id} onClick={() => onViewMode(m.id)}
                className={clsx('flex h-12 items-center justify-center gap-2 rounded-md text-sm font-semibold', viewMode === m.id ? 'bg-bg text-accent shadow-card' : 'text-text-muted')}>
                {m.icon}{m.label}
              </button>
            ))}
          </div>
          <div className="flex min-h-12 items-center gap-4">
            <Moon className="h-5 w-5 text-text-muted" aria-hidden />
            <span className="flex-1"><span className="block text-base">Modo noturno</span><span className="block text-xs text-text-muted">Inverte as cores da página para ler no escuro</span></span>
            <Switch checked={night} onChange={onNight} label="Modo noturno" />
          </div>
          <div className="flex items-center gap-2">
            <span className="flex-1 text-base">Zoom</span>
            <IconButton label="Diminuir zoom" disabled={zoom <= 0.5} onClick={() => onZoom(zoom / 1.25)}><Minus className="h-5 w-5" /></IconButton>
            <span className="w-14 text-center text-sm tabular-nums" aria-live="polite">{Math.round(zoom * 100)}%</span>
            <IconButton label="Aumentar zoom" disabled={zoom >= 5} onClick={() => onZoom(zoom * 1.25)}><Plus className="h-5 w-5" /></IconButton>
            <IconButton label="Ajustar à largura" active={Math.abs(zoom - 1) < 0.01} onClick={() => onZoom(1)}><MoveHorizontal className="h-5 w-5" /></IconButton>
          </div>
          {/* No PC a dica de dois dedos não vale (não há toque): ela some. */}
          {!modoPC() && <p className="text-xs text-text-muted">Dica: use dois dedos para aproximar e toque duas vezes para alternar o zoom.</p>}
        </div>
      </Sheet>
    </>
  );
}

/** Painel do modo Ler: abas Páginas (miniaturas) e Sumário. No celular, escolher um destino fecha o painel. */
import { useState } from 'react';
import { X } from 'lucide-react';
import clsx from 'clsx';
import type { ViewerCtx } from '../../types';
import { IconButton } from '../../../ui/primitives';
import ThumbsPanel from './ThumbsPanel';
import OutlinePanel from './OutlinePanel';

type Tab = 'pages' | 'outline';
let lastTab: Tab = 'pages';   // lembra a aba durante a sessão

export default function NavPanel({ ctx, onClose }: { ctx: ViewerCtx; onClose(): void }) {
  const [tab, setTab] = useState<Tab>(lastTab);
  const pick = (t: Tab) => { lastTab = t; setTab(t); };
  const done = () => { if (window.matchMedia('(max-width: 839px)').matches) onClose(); };
  const tabs: { id: Tab; label: string }[] = [{ id: 'pages', label: 'Páginas' }, { id: 'outline', label: 'Sumário' }];
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center border-b border-border pr-1">
        <div role="tablist" aria-label="Navegação" className="flex flex-1">
          {tabs.map(t => (
            <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} onClick={() => pick(t.id)}
              className={clsx('h-12 flex-1 border-b-2 text-sm font-semibold', tab === t.id ? 'border-accent text-accent' : 'border-transparent text-text-muted')}>{t.label}</button>
          ))}
        </div>
        <IconButton label="Fechar o painel" onClick={onClose}><X className="h-5 w-5" /></IconButton>
      </div>
      <div role="tabpanel" className="flex min-h-0 flex-1 flex-col">
        {tab === 'pages'
          ? <ThumbsPanel ctx={ctx} onPick={i => { ctx.goTo(i); done(); }} />
          : <OutlinePanel ctx={ctx} onDone={done} />}
      </div>
    </div>
  );
}

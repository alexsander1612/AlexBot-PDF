/** Sumário do PDF (S08): árvore de marcadores com destinos já resolvidos; "sem sumário" quando não houver. */
import { useEffect, useState } from 'react';
import { ChevronRight, ListTree, ExternalLink } from 'lucide-react';
import clsx from 'clsx';
import type { ViewerCtx } from '../../types';
import { loadOutline, type OutlineNode } from '../../../core/pdf/outline';
import { EmptyState } from '../../../ui/primitives';
import { askOpenUrl } from './LinkDialog';

function Node({ n, depth, ctx, onDone }: { n: OutlineNode; depth: number; ctx: ViewerCtx; onDone(): void }) {
  const [open, setOpen] = useState(depth === 0 && n.children.length <= 12);
  const go = () => {
    if (n.target) { ctx.goTo(n.target.pageIndex, n.target.at); onDone(); }
    else if (n.url) askOpenUrl(n.url, ctx.toast);
    else ctx.toast('Este item do sumário não aponta para nenhuma página.');
  };
  return (
    <li>
      <div className="flex min-h-12 items-center" style={{ paddingLeft: depth * 16 }}>
        {n.children.length > 0
          ? <button type="button" aria-expanded={open} aria-label={open ? `Recolher ${n.title}` : `Expandir ${n.title}`} onClick={() => setOpen(o => !o)}
              className="flex h-12 w-10 shrink-0 items-center justify-center text-text-muted">
              <ChevronRight className={clsx('h-4 w-4 transition-transform duration-fast', open && 'rotate-90')} />
            </button>
          : <span className="w-10 shrink-0" />}
        <button type="button" onClick={go} className={clsx('flex min-h-12 min-w-0 flex-1 items-center gap-2 py-2 pr-3 text-left text-sm', !n.target && !n.url && 'text-text-muted')}>
          <span className="min-w-0 flex-1 break-words">{n.title}</span>
          {n.target && <span className="shrink-0 text-xs tabular-nums text-text-muted">{n.target.pageIndex + 1}</span>}
          {!n.target && n.url && <ExternalLink className="h-4 w-4 shrink-0 text-text-muted" aria-label="link externo" />}
        </button>
      </div>
      {open && n.children.length > 0 && <ul>{n.children.map((c, i) => <Node key={i} n={c} depth={depth + 1} ctx={ctx} onDone={onDone} />)}</ul>}
    </li>
  );
}

export default function OutlinePanel({ ctx, onDone }: { ctx: ViewerCtx; onDone(): void }) {
  const [items, setItems] = useState<OutlineNode[] | null>(null);
  useEffect(() => {
    let alive = true; setItems(null);
    loadOutline(ctx.pdf).then(r => { if (alive) setItems(r); }, () => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [ctx.pdf]);
  if (!items) return <div className="flex-1 p-4 text-sm text-text-muted" aria-busy="true">Carregando o sumário…</div>;
  if (!items.length) return <EmptyState icon={<ListTree />} title="Sem sumário" text="Este PDF não tem marcadores. Use as miniaturas para navegar." />;
  return <nav aria-label="Sumário" className="min-h-0 flex-1 overflow-auto py-2"><ul>{items.map((n, i) => <Node key={i} n={n} depth={0} ctx={ctx} onDone={onDone} />)}</ul></nav>;
}

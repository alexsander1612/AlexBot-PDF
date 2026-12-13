/**
 * Painel "Comentários" (S10): anotações já salvas no arquivo + as pendentes (ainda não salvas),
 * por página, com ir para a página, editar e apagar. Tudo vira texto puro do React (nunca HTML do PDF).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { X, MessageSquareText, Highlighter, Underline, Strikethrough, StickyNote, Type, PenLine, Shapes, Pencil, Trash2, CornerUpLeft, AlertTriangle } from 'lucide-react';
import type { ViewerCtx } from '../../types';
import type { EditOp, Rect } from '../../../core/edit/ops';
import { Button, EmptyState, IconButton, ProgressBar } from '../../../ui/primitives';
import { loadSaved, markedText, type SavedAnnot } from './saved';
import { useComment, newId } from './store';
import { opBox } from './geom';
import TextDialog from './TextDialog';

const labels: Record<string, string> = {
  Highlight: 'Destaque', Underline: 'Sublinhado', StrikeOut: 'Riscado', Squiggly: 'Sublinhado ondulado', Text: 'Nota', FreeText: 'Texto',
  Ink: 'Desenho', Line: 'Linha', Square: 'Retângulo', Circle: 'Elipse', Polygon: 'Polígono', PolyLine: 'Linha poligonal', Stamp: 'Carimbo', Caret: 'Inserção',
};
const kindToSubtype: Partial<Record<EditOp['kind'], string>> = { highlight: 'Highlight', underline: 'Underline', strike: 'StrikeOut', note: 'Text', freeText: 'FreeText', ink: 'Ink' };
const icons: Record<string, ReactNode> = {
  Highlight: <Highlighter />, Underline: <Underline />, Squiggly: <Underline />, StrikeOut: <Strikethrough />, Text: <StickyNote />, FreeText: <Type />, Ink: <PenLine />,
};

interface Item {
  key: string; pageIndex: number; subtype: string; author: string; text: string; quote: string; date?: Date; rect: Rect | null;
  saved?: SavedAnnot; op?: EditOp; deleting?: EditOp; editing?: EditOp;
}

const fmtDate = (d?: Date) => (d ? d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');

export default function CommentsList({ ctx, onClose }: { ctx: ViewerCtx; onClose(): void }) {
  const total = ctx.pdf.numPages;
  const [saved, setSaved] = useState<SavedAnnot[]>([]);
  const [read, setRead] = useState(0);
  const [error, setError] = useState('');
  const [quotes, setQuotes] = useState<Record<string, string>>({});
  const [edit, setEdit] = useState<Item | null>(null);
  const rememberRects = useComment(s => s.rememberRects);

  /* lê as anotações salvas de todas as páginas, uma de cada vez (não trava o celular) */
  useEffect(() => {
    let alive = true;
    setSaved([]); setRead(0); setError(''); setQuotes({});
    (async () => {
      const all: SavedAnnot[] = [];
      for (let i = 0; i < total && alive; i++) {
        try { all.push(...await loadSaved(ctx.pdf, i)); } catch { if (alive) setError('Algumas páginas não puderam ser lidas.'); }
        if (alive && (i % 10 === 9 || i === total - 1)) { setSaved(all.slice()); setRead(i + 1); }
      }
      if (!alive) return;
      rememberRects(Object.fromEntries(all.map(a => [a.id, a.rect])));
      // trecho marcado (destaques sem comentário), tirado do texto da página
      for (const a of all) {
        if (!alive) return;
        if (!a.quads.length) continue;
        try { const q = await markedText(ctx.pdf, a); if (alive && q) setQuotes(s => ({ ...s, [a.id]: q })); } catch { /* sem texto: fica só o tipo */ }
      }
    })();
    return () => { alive = false; };
  }, [ctx.pdf, total, rememberRects]);

  const items = useMemo(() => {
    const out: Item[] = [];
    const del = new Map<string, EditOp>(), upd = new Map<string, EditOp>();
    for (const o of ctx.ops) { if (o.kind === 'deleteAnnot') del.set(o.annotId, o); if (o.kind === 'setAnnotContents') upd.set(o.annotId, o); }
    for (const a of saved) {
      const e = upd.get(a.id);
      out.push({
        key: a.id, pageIndex: a.pageIndex, subtype: a.subtype, author: a.author, date: a.modified, rect: a.rect,
        text: e && e.kind === 'setAnnotContents' ? e.text : a.contents, quote: quotes[a.id] ?? '',
        saved: a, deleting: del.get(a.id), editing: e,
      });
    }
    for (const o of ctx.ops) {
      const subtype = kindToSubtype[o.kind]; if (!subtype) continue;
      const text = o.kind === 'note' || o.kind === 'freeText' ? o.text : (o.kind === 'highlight' || o.kind === 'underline' || o.kind === 'strike') ? o.contents ?? '' : '';
      const author = 'author' in o && typeof o.author === 'string' ? o.author : ctx.settings.author;
      out.push({ key: o.id, pageIndex: o.pageIndex, subtype, author, text, quote: '', rect: opBox(o), op: o });
    }
    return out.sort((a, b) => a.pageIndex - b.pageIndex || (b.rect?.[3] ?? 0) - (a.rect?.[3] ?? 0));
  }, [saved, ctx.ops, quotes, ctx.settings.author]);

  const go = (it: Item) => {
    ctx.goTo(it.pageIndex, it.rect ? [it.rect[0], it.rect[3]] : undefined);
    if (window.matchMedia('(max-width: 839px)').matches) onClose(); // no celular o painel cobre a página
  };
  const remove = (it: Item) => {
    if (it.op) ctx.remove(it.op.id);
    else if (it.saved) ctx.push({ id: newId(), kind: 'deleteAnnot', pageIndex: it.pageIndex, annotId: it.saved.id });
  };
  const canEdit = (it: Item) => !it.deleting && (it.saved ? true : !!it.op && it.op.kind !== 'ink');
  const saveEdit = (text: string) => {
    const it = edit; setEdit(null); if (!it) return;
    if (it.op) {
      if (it.op.kind === 'note' || it.op.kind === 'freeText') ctx.update(it.op.id, { text } as Partial<EditOp>);
      else ctx.update(it.op.id, { contents: text || undefined } as Partial<EditOp>);
    } else if (it.saved) {
      if (it.editing) ctx.update(it.editing.id, { text } as Partial<EditOp>);
      else ctx.push({ id: newId(), kind: 'setAnnotContents', pageIndex: it.pageIndex, annotId: it.saved.id, text });
    }
  };

  const loading = read < total;
  let lastPage = -1;
  return (
    <section aria-label="Comentários" className="flex min-h-full flex-col">
      <header className="sticky top-0 z-10 flex h-appbar items-center gap-2 border-b border-border bg-bg pl-4 pr-1">
        <MessageSquareText className="h-5 w-5 text-text-muted" aria-hidden />
        <h2 className="flex-1 text-lg">Comentários{items.length ? ` (${items.length})` : ''}</h2>
        <IconButton label="Fechar comentários" onClick={onClose}><X className="h-5 w-5" /></IconButton>
      </header>

      {loading && <div className="px-4 py-3"><ProgressBar value={Math.round((read / total) * 100)} label={`Lendo página ${Math.min(read + 1, total)} de ${total}…`} /></div>}
      {error && <p role="alert" className="mx-4 mt-3 flex items-center gap-2 rounded-md bg-surface px-3 py-2 text-sm text-danger"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />{error}</p>}
      {!loading && !items.length && (
        <EmptyState icon={<MessageSquareText />} title="Nenhum comentário ainda"
          text="Destaque um trecho, deixe uma nota ou desenhe na página. Tudo aparece aqui." />
      )}

      <ul className="pb-6">
        {items.map(it => {
          const header = it.pageIndex !== lastPage ? (lastPage = it.pageIndex, true) : false;
          return (
            <li key={it.key}>
              {header && <h3 className="bg-surface px-4 py-1 text-xs text-text-muted">Página {it.pageIndex + 1}</h3>}
              <div className={clsx('border-b border-border px-4 py-3', it.deleting && 'opacity-60')}>
                <button onClick={() => go(it)} className="flex w-full items-start gap-3 rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  aria-label={`${labels[it.subtype] ?? 'Anotação'} na página ${it.pageIndex + 1}: ir para lá`}>
                  <span className="mt-0.5 text-text-muted [&>svg]:h-5 [&>svg]:w-5" aria-hidden>{icons[it.subtype] ?? <Shapes />}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 text-sm">
                      <span className="font-semibold text-text">{labels[it.subtype] ?? 'Anotação'}</span>
                      {it.author && <span className="text-text-muted">{it.author}</span>}
                      {it.date && <span className="text-xs text-text-muted">{fmtDate(it.date)}</span>}
                      {it.op && <span className="rounded-full bg-accent-soft px-2 text-xs text-accent">não salvo</span>}
                      {it.editing && !it.deleting && <span className="rounded-full bg-accent-soft px-2 text-xs text-accent">editado</span>}
                      {it.deleting && <span className="rounded-full bg-surface-2 px-2 text-xs text-danger">será apagado</span>}
                    </span>
                    {it.quote && <span className="mt-1 line-clamp-2 block border-l-2 border-border pl-2 text-sm italic text-text-muted">“{it.quote}”</span>}
                    {it.text && <span className="mt-1 block whitespace-pre-wrap break-words text-sm text-text">{it.text}</span>}
                  </span>
                </button>
                <div className="mt-1 flex justify-end">
                  {it.deleting
                    ? <Button size="sm" variant="ghost" icon={<CornerUpLeft className="h-4 w-4" />} onClick={() => ctx.remove(it.deleting!.id)}>Manter</Button>
                    : <>
                        {canEdit(it) && <IconButton label="Editar comentário" onClick={() => setEdit(it)}><Pencil className="h-4 w-4" /></IconButton>}
                        <IconButton label="Apagar" onClick={() => remove(it)}><Trash2 className="h-4 w-4" /></IconButton>
                      </>}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <TextDialog open={!!edit} title="Editar comentário" label={edit ? `${labels[edit.subtype] ?? 'Anotação'}, página ${edit.pageIndex + 1}` : ''}
        initial={edit?.text ?? ''} allowEmpty={!!edit && edit.subtype !== 'FreeText'} onCancel={() => setEdit(null)} onConfirm={saveEdit} />
    </section>
  );
}

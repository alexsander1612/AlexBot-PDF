/**
 * Barra do modo Comentar (S09): ferramentas, cor, espessura, desfazer/refazer e Concluir.
 * Também mostra o botão flutuante para marcar o texto selecionado e o diálogo da nota nova.
 */
import { useEffect, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { Highlighter, Underline, Strikethrough, StickyNote, Type, PenLine, Eraser, Undo2, Redo2 } from 'lucide-react';
import type { ViewerCtx } from '../../types';
import type { EditOp, Rect } from '../../../core/edit/ops';
import { selectionRectsToQuads, type PageGeom } from '../../../core/pdf/coords';
import { Button, IconButton } from '../../../ui/primitives';
import { useComment, colorKeys, colorNames, colorRgb, levelNames, textTools, newId, type CommentTool } from './store';
import TextDialog from './TextDialog';
import { textoDePlataforma } from '../../../ui/plataforma.ts';

const tools: { id: CommentTool; label: string; icon: ReactNode; hint: string }[] = [
  { id: 'highlight', label: 'Destacar', icon: <Highlighter />, hint: textoDePlataforma('Segure sobre o texto e arraste para selecionar', 'Arraste sobre o texto para selecionar') },
  { id: 'underline', label: 'Sublinhar', icon: <Underline />, hint: 'Selecione o texto para sublinhar' },
  { id: 'strike', label: 'Riscar', icon: <Strikethrough />, hint: 'Selecione o texto para riscar' },
  { id: 'note', label: 'Nota', icon: <StickyNote />, hint: textoDePlataforma('Toque onde quer deixar a nota', 'Clique onde quer deixar a nota') },
  { id: 'text', label: 'Texto', icon: <Type />, hint: textoDePlataforma('Toque ou arraste para criar a caixa de texto', 'Clique ou arraste para criar a caixa de texto') },
  { id: 'ink', label: 'Caneta', icon: <PenLine />, hint: textoDePlataforma('Desenhe com o dedo ou a caneta', 'Desenhe com o mouse ou uma caneta digital') },
  { id: 'eraser', label: 'Borracha', icon: <Eraser />, hint: textoDePlataforma('Toque numa anotação para apagar', 'Clique numa anotação para apagar') },
];
const verb: Record<string, string> = { highlight: 'Destacar', underline: 'Sublinhar', strike: 'Riscar' };

export default function CommentBar({ ctx }: { ctx: ViewerCtx }) {
  const { tool, color, level, noteDraft, setTool, setColor, setLevel, setNoteDraft, setTextDraft } = useComment();
  const [hasSelection, setHasSelection] = useState(false);
  const isTextTool = textTools.includes(tool);

  /* seleção de texto dentro das páginas (só nas ferramentas de marcação) */
  useEffect(() => {
    if (!isTextTool) { setHasSelection(false); return; }
    const inPages = (node: Node | null) => !!node && ctx.visiblePages().some(i => ctx.page(i)?.el.contains(node));
    const onSel = () => { const s = document.getSelection(); setHasSelection(!!s && !s.isCollapsed && s.toString().trim().length > 0 && inPages(s.anchorNode)); };
    onSel();
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, [ctx, isTextTool]);

  const markSelection = () => {
    const sel = document.getSelection(); if (!sel || sel.isCollapsed || !isTextTool) return;
    const pages: PageGeom[] = [];
    for (const i of ctx.visiblePages()) { const h = ctx.page(i); if (h) pages.push({ index: i, box: h.el.getBoundingClientRect(), viewport: h.viewport }); }
    const rects: DOMRect[] = [];
    for (let r = 0; r < sel.rangeCount; r++) rects.push(...Array.from(sel.getRangeAt(r).getClientRects()));
    const byPage: Map<number, Rect[]> = selectionRectsToQuads(rects, pages);
    const rgb = colorRgb(color);
    const kind = tool as 'highlight' | 'underline' | 'strike';
    const ops: EditOp[] = [...byPage].map(([pageIndex, quads]) => ({ id: newId(), kind, pageIndex, quads, color: rgb, author: ctx.settings.author }));
    if (ops.length) ctx.push(...ops); else ctx.toast('Não deu para marcar esse trecho. Tente selecionar de novo.', 'error');
    sel.removeAllRanges(); setHasSelection(false);
  };

  const finish = () => { setTextDraft(null); setNoteDraft(null); document.getSelection()?.removeAllRanges(); ctx.setMode('read'); };
  const current = tools.find(t => t.id === tool)!;
  const showLevel = tool === 'ink' || tool === 'text';

  return (
    <>
      {isTextTool && hasSelection && (
        <div className="absolute inset-x-0 z-30 flex justify-center" style={{ bottom: 200 }}>
          <Button onMouseDown={e => e.preventDefault()} onClick={markSelection} icon={<span className="[&>svg]:h-4 [&>svg]:w-4">{current.icon}</span>}>{verb[tool]}</Button>
        </div>
      )}

      <div className="border-t border-border bg-bg">
        {/* dica + desfazer/refazer + concluir */}
        <div className="flex items-center gap-1 pl-4 pr-2 pt-1">
          <span className="min-w-0 flex-1 truncate text-sm text-text-muted" aria-live="polite">{current.hint}</span>
          <IconButton label="Desfazer" disabled={!ctx.canUndo} onClick={ctx.undo}><Undo2 className="h-5 w-5" /></IconButton>
          <IconButton label="Refazer" disabled={!ctx.canRedo} onClick={ctx.redo}><Redo2 className="h-5 w-5" /></IconButton>
          <Button size="sm" variant="ghost" onClick={finish}>Concluir</Button>
        </div>

        {/* cor e espessura (a borracha não tem) */}
        {tool !== 'eraser' && (
          <div className="flex flex-wrap items-center gap-x-1 px-2 sm:flex-nowrap">
            <div className="flex shrink-0 items-center" role="radiogroup" aria-label="Cor">
              {colorKeys.map(c => (
                <button key={c} role="radio" aria-checked={color === c} aria-label={colorNames[c]} title={colorNames[c]} onClick={() => setColor(c)}
                  className="flex h-12 w-10 shrink-0 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                  <span className={clsx('h-7 w-7 rounded-full border-2', color === c ? 'border-text' : 'border-border-input')} style={{ background: `var(--annot-${c})` }} />
                </button>
              ))}
            </div>
            {showLevel && (
              <div className="flex w-full shrink-0 items-center border-t border-border sm:ml-1 sm:w-auto sm:border-l sm:border-t-0 sm:pl-1" role="radiogroup" aria-label={tool === 'ink' ? 'Espessura' : 'Tamanho do texto'}>
                {levelNames.map((name, i) => (
                  <button key={name} role="radio" aria-checked={level === i} aria-label={name} title={name} onClick={() => setLevel(i as 0 | 1 | 2)}
                    className={clsx('flex h-12 w-12 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                      level === i && 'bg-accent-soft')}>
                    {tool === 'ink'
                      ? <span className={clsx('rounded-full bg-text', ['h-1 w-6', 'h-1.5 w-6', 'h-2.5 w-6'][i])} />
                      : <span className={clsx('font-semibold text-text', ['text-xs', 'text-base', 'text-xl'][i])} aria-hidden>A</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ferramentas */}
        <div className="flex justify-between overflow-x-auto px-2 pb-[max(env(safe-area-inset-bottom),4px)]" role="radiogroup" aria-label="Ferramenta">
          {tools.map(t => (
            <button key={t.id} role="radio" aria-checked={tool === t.id} aria-label={t.label} title={t.label} onClick={() => setTool(t.id)}
              className={clsx('inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-colors duration-fast [&>svg]:h-5 [&>svg]:w-5',
                'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                tool === t.id ? 'bg-accent-soft text-accent' : 'text-text active:bg-surface-2')}>
              {t.icon}
            </button>
          ))}
        </div>
      </div>

      {/* nota nova: o toque na página abre este diálogo */}
      <TextDialog open={!!noteDraft} title="Nova nota" label="Comentário" confirm="Adicionar"
        onCancel={() => setNoteDraft(null)}
        onConfirm={text => {
          if (noteDraft) ctx.push({ id: newId(), kind: 'note', pageIndex: noteDraft.pageIndex, at: noteDraft.at, text, color: colorRgb(color), author: ctx.settings.author });
          setNoteDraft(null);
        }} />
    </>
  );
}

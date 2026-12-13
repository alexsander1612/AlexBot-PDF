/** Diálogo com campo de várias linhas: texto da nota e edição de comentários. */
import { useEffect, useId, useRef, useState } from 'react';
import { Button, Dialog } from '../../../ui/primitives';

export const MAX_COMMENT = 5000;

export default function TextDialog({ open, title, label, initial = '', confirm = 'Salvar', allowEmpty = false, onCancel, onConfirm }: {
  open: boolean; title: string; label: string; initial?: string; confirm?: string; allowEmpty?: boolean;
  onCancel(): void; onConfirm(text: string): void;
}) {
  const [text, setText] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useEffect(() => { if (open) { setText(initial); requestAnimationFrame(() => ref.current?.focus()); } }, [open, initial]);
  const empty = !text.trim();
  const ok = () => { if (!empty || allowEmpty) onConfirm(text.trim()); };
  // D90: fecha com toque no fundo enquanto vazio; com texto digitado, só pelos botões ou pelo voltar (= Cancelar),
  // para não perder o texto por um toque sem querer
  return (
    <Dialog open={open} onClose={onCancel} title={title} dismiss={empty ? 'dispensavel' : 'critico'}
      actions={<><Button variant="secondary" onClick={onCancel}>Cancelar</Button><Button disabled={empty && !allowEmpty} onClick={ok}>{confirm}</Button></>}>
      <label htmlFor={id} className="mb-1 block text-text">{label}</label>
      <textarea id={id} ref={ref} value={text} maxLength={MAX_COMMENT} rows={5}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) ok(); }}
        className="block w-full resize-y rounded-md border border-border-input bg-bg p-3 text-base text-text outline-none focus:border-2 focus:border-accent focus-visible:outline-none" />
      <div className="mt-1 text-right text-xs" aria-live="polite">{text.length} / {MAX_COMMENT}</div>
    </Dialog>
  );
}

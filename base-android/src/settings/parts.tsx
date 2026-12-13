/** Peças visuais da tela de Configurações (S21). Só tokens do design. Formulário longo: tudo plano, sem relevo (fase-c-visual.md, seção 5). */
import clsx from 'clsx';
import { ReactNode, useId } from 'react';
import { Secao } from '../ui/chrome';

export function Section({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  const hid = useId();
  return (
    <section aria-labelledby={hid} id={id} className="pt-4">
      <Secao id={hid} className="px-4 pb-2">{title}</Secao>
      {/* Sem fundo próprio: as linhas ficam direto sobre o fundo do app. */}
      <div className="divide-y divide-border border-y border-border md:mx-4 md:rounded-lg md:border">{children}</div>
    </section>
  );
}

/** Linha com título, descrição opcional e controle à direita (ou embaixo, se `stack`). */
export function Row({ icon, title, text, control, stack, onClick, danger }: {
  icon?: ReactNode; title: ReactNode; text?: ReactNode; control?: ReactNode; stack?: boolean; onClick?: () => void; danger?: boolean;
}) {
  const body = (
    <>
      {icon && <span className={clsx('mt-0.5 shrink-0 [&>svg]:h-5 [&>svg]:w-5', danger ? 'text-danger' : 'text-text-muted')} aria-hidden>{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className={clsx('block text-base', danger && 'text-danger')}>{title}</span>
        {text && <span className="mt-0.5 block text-sm text-text-muted">{text}</span>}
        {stack && control && <span className="mt-3 block">{control}</span>}
      </span>
      {!stack && control && <span className="shrink-0">{control}</span>}
    </>
  );
  const cls = 'flex min-h-[64px] w-full items-start gap-4 px-4 py-3 text-left';
  return onClick
    ? <button type="button" onClick={onClick} className={clsx(cls, 'items-center active:bg-surface')}>{body}</button>
    : <div className={clsx(cls, !stack && 'items-center')}>{body}</div>;
}

/** Grupo de opções exclusivas em forma de segmentos (radios nativos: setas do teclado funcionam). */
export function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string; icon?: ReactNode }[]; onChange: (v: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="w-full">
      <legend className="sr-only">{label}</legend>
      {/* Caixa afundada; a opção marcada é a face que sobe (borda dourada, relevo baixo). */}
      <div className="flex w-full rounded-md border border-border bg-base-tecla p-1">
        {options.map(o => (
          <label key={o.value} className={clsx('relative flex min-h-[48px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-sm border px-2 text-sm transition-colors duration-fast',
            'has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-[3px] has-[:focus-visible]:outline-foco',
            value === o.value ? 'border-accent bg-g-face font-bold text-ouro-claro shadow-card' : 'border-transparent font-medium text-text-muted')}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="sr-only" />
            {o.icon && <span className="[&>svg]:h-4 [&>svg]:w-4" aria-hidden>{o.icon}</span>}
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

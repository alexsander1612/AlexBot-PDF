import clsx from 'clsx';
import { ButtonHTMLAttributes, ReactNode, forwardRef, useEffect, useRef, useState, InputHTMLAttributes } from 'react';
import { backStack, swipeCloses } from '../app/backStack';
import { Loader2, Star, MoreVertical, FileText, Check, Lock, AlertCircle } from 'lucide-react';
// Visual preto e dourado (Fase C onda 2, fase-c-visual.md 4.2). O material que as classes utilitárias não têm
// (degradê, filete de luz, curso do aperto, estado desligado) fica em ./primitives.css, só com tokens.
import './primitives.css';

/* ---------- Button ---------- */
type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'pro';
type BtnSize = 'sm' | 'md' | 'lg';
const btnVariant: Record<BtnVariant, string> = {
  primary: 'pm-botao--ouro bg-accent text-on-accent',
  secondary: 'pm-botao--face bg-surface-2 text-text',
  ghost: 'pm-botao--texto bg-transparent text-ouro-claro',
  danger: 'pm-botao--perigo bg-danger text-bg',
  pro: 'pm-botao--ouro bg-pro text-on-pro',   // igual ao primary
};
// Alturas 40/48/52 mantidas (as barras do leitor dependem delas).
const btnSize: Record<BtnSize, string> = { sm: 'h-10 px-3 text-sm', md: 'h-12 px-4 text-sm', lg: 'h-[52px] px-6 text-base' };

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: BtnVariant; size?: BtnSize; loading?: boolean; icon?: ReactNode; block?: boolean;
}
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, icon, block, className, children, disabled, ...rest }, ref) {
  return (
    <button ref={ref} disabled={disabled || loading} aria-busy={loading || undefined}
      className={clsx('pm-botao relative inline-flex items-center justify-center gap-2 rounded-md font-bold select-none [&>svg]:shrink-0',
        'before:absolute before:inset-x-0 before:-inset-y-1', // área de toque >= 48px
        btnVariant[variant], btnSize[size], block && 'w-full', className)} {...rest}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : icon}
      <span>{children}</span>
    </button>
  );
});

/* ---------- IconButton ---------- */
export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string; active?: boolean; tone?: 'default' | 'onViewer';
}
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, active, tone = 'default', className, children, ...rest }, ref) {
  return (
    <button ref={ref} aria-label={label} title={label} aria-pressed={active ?? undefined}
      className={clsx('pm-icone inline-flex h-12 w-12 items-center justify-center rounded-full transition-colors duration-fast',
        'disabled:opacity-45',
        tone === 'onViewer' ? 'text-on-viewer' : 'text-text',
        active && 'bg-accent-soft !text-accent', className)} {...rest}>
      {children}
    </button>
  );
});

/* ---------- ProBadge ---------- */
export const ProBadge = () => (
  <span className="pm-selo inline-flex h-5 items-center rounded-full bg-pro px-2 text-xs font-bold leading-none text-on-pro">PRO</span>
);

/* ---------- FileRow ---------- */
export interface FileRowProps {
  name: string; meta: string; favorite?: boolean; selected?: boolean; missing?: boolean;
  thumb?: string; loadingThumb?: boolean; onOpen?: () => void; onMore?: () => void; onLongPress?: () => void;
  /** D54 (opcional, aditiva): estado da miniatura da spec F2 §1. Sem ela, vale o desenho de antes (thumb/loadingThumb). */
  thumbState?: 'carregando' | 'ok' | 'senha' | 'grande' | 'falhou' | 'desligado' | 'nao-encontrado';
}
/** Papel da miniatura na lista (40 x 52) para cada estado da spec F2 §1; só tokens. */
function RowPaper({ state, thumb, selected }: { state: NonNullable<FileRowProps['thumbState']>; thumb?: string; selected?: boolean }) {
  const grey = state === 'carregando' || state === 'senha' || state === 'nao-encontrado';
  return (
    <div role={state === 'senha' ? 'img' : undefined} aria-label={state === 'senha' ? 'Protegido por senha' : undefined} aria-hidden={state === 'senha' ? undefined : true}
      className={clsx('relative flex h-[52px] w-10 shrink-0 items-center justify-center overflow-hidden rounded-paper shadow-paper',
        grey ? 'bg-surface-2' : 'pdf-paper', state === 'carregando' && 'motion-safe:animate-pulse')}>
      {state === 'ok' && thumb && <img src={thumb} alt="" className="h-full w-full object-cover object-top" />}
      {state === 'senha' && <Lock className="h-5 w-5 text-text-muted" aria-hidden />}
      {(state === 'grande' || state === 'falhou' || state === 'desligado' || (state === 'ok' && !thumb)) && <FileText className="pdf-paper-muted h-5 w-5" aria-hidden />}
      {state === 'nao-encontrado' && <FileText className="h-5 w-5 text-text-muted opacity-50" aria-hidden />}
      {selected && <span className="absolute inset-0 flex items-center justify-center bg-accent/80"><Check className="h-5 w-5 text-on-accent" /></span>}
    </div>
  );
}
export function FileRow({ name, meta, favorite, selected, missing, thumb, loadingThumb, onOpen, onMore, onLongPress, thumbState }: FileRowProps) {
  const timer = useRef<number>();
  const longFired = useRef(false);   // depois de um toque longo, o "click" que vem junto não abre o arquivo
  const temFim = !!favorite || !!onMore;   // há estrela ou "mais" depois do botão da linha
  return (
    // Linha PLANA (lista grande: sem base, sem sombra, sem reflexo). O botão vai até a borda esquerda para o toque acender a linha.
    <div className={clsx('pm-linha flex min-h-[80px] items-center gap-3', temFim && 'pr-4', selected && 'bg-accent-soft')}>
      <button className={clsx('flex min-w-0 flex-1 items-center gap-3 self-stretch py-2 pl-4 text-left', !selected && 'active:bg-surface', !temFim && 'pr-4')} onClick={() => { if (!longFired.current) onOpen?.(); longFired.current = false; }}
        onPointerDown={() => { longFired.current = false; timer.current = window.setTimeout(() => { if (onLongPress) { longFired.current = true; onLongPress(); } }, 500); }}
        onPointerUp={() => clearTimeout(timer.current)} onPointerLeave={() => clearTimeout(timer.current)} onPointerCancel={() => clearTimeout(timer.current)}
        onContextMenu={onLongPress ? e => e.preventDefault() : undefined}>
        {/* Miniatura = papel (direção Livro-ata): branca nos dois temas, cantinho de 2 px e sombra de papel */}
        {thumbState ? <RowPaper state={thumbState} thumb={thumb} selected={selected} /> : (
        <div className={clsx('pdf-paper relative flex h-[52px] w-10 shrink-0 items-center justify-center overflow-hidden rounded-paper shadow-paper',
          loadingThumb && 'motion-safe:animate-pulse')}>
          {thumb ? <img src={thumb} alt="" className="h-full w-full object-cover" /> : !loadingThumb && <FileText className="pdf-paper-muted h-5 w-5" aria-hidden />}
          {selected && <span className="absolute inset-0 flex items-center justify-center bg-accent/80"><Check className="h-5 w-5 text-on-accent" /></span>}
        </div>)}
        <div className="min-w-0">
          <div className={clsx('line-clamp-2 font-sans text-base font-semibold leading-5 [overflow-wrap:anywhere]', missing && 'text-text-muted line-through')}>{name}</div>
          <div className="mt-0.5 truncate text-sm text-text-muted">{missing ? 'Arquivo não encontrado' : meta}</div>
        </div>
      </button>
      {favorite && <Star className="h-4 w-4 shrink-0 fill-accent text-accent" aria-label="Favorito" />}
      {onMore && <IconButton label={`Mais opções para ${name}`} onClick={onMore}><MoreVertical className="h-5 w-5" /></IconButton>}
    </div>
  );
}

/* ---------- Switch (interruptor; movido de settings/parts na D88, mesma API) ---------- */
/** Interruptor acessível (role=switch). */
export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className="relative inline-flex h-12 w-14 items-center justify-center disabled:opacity-45">
      <span className={clsx('h-7 w-12 rounded-full transition-colors duration-fast', checked ? 'bg-accent' : 'bg-surface-2 ring-1 ring-inset ring-border-input')} aria-hidden />
      {/* pino: anda 24 px por transform (não por left) e leva o relevo baixo (sombra card) */}
      <span className={clsx('pm-pino absolute left-[6px] top-1/2 h-5 w-5 -translate-y-1/2 rounded-full shadow-card',
        checked ? 'translate-x-6 bg-on-accent' : 'bg-text-muted')} aria-hidden />
    </button>
  );
}

/* ---------- TextField ---------- */
export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> { label?: string; error?: string; leading?: ReactNode }
export function TextField({ label, error, leading, className, id, ...rest }: TextFieldProps) {
  const fid = id ?? `f-${label ?? rest.placeholder}`.replace(/\s+/g, '-');
  return (
    <label htmlFor={fid} className={clsx('block', className)}>
      {label && <span className="mb-1 block text-sm font-medium">{label}</span>}
      <span className={clsx('pm-campo flex h-12 items-center gap-2 rounded-md border bg-bg px-3 focus-within:border-2',
        error ? 'border-danger focus-within:border-danger' : 'border-border-input focus-within:border-accent')}>
        {leading}
        <input id={fid} aria-invalid={!!error || undefined} className="h-full min-w-0 flex-1 bg-transparent font-sans text-base text-text outline-none placeholder:text-text-muted focus-visible:outline-none" {...rest} />
      </span>
      {error && <span role="alert" className="mt-1 block text-sm text-danger">{error}</span>}
    </label>
  );
}

/* ---------- EmptyState ---------- */
export function EmptyState({ icon, title, text, action }: { icon: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-8 py-12 text-center">
      <div className="pm-medalha-apagada mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-surface-2 text-text-muted [&>svg]:h-10 [&>svg]:w-10" aria-hidden>{icon}</div>
      <h2 className="font-sans text-lg">{title}</h2>
      {text && <p className="mt-1 max-w-sm text-sm text-text-muted">{text}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

/* ---------- ProgressBar ---------- */
export function ProgressBar({ value, label }: { value?: number; label: string }) {
  return (
    <div>
      <div className="mb-1 text-sm text-text-muted">{label}</div>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}
        className="pm-trilho h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
        <div className={clsx('h-full rounded-full bg-accent', value === undefined && 'w-1/3 motion-safe:animate-[indet_1.2s_ease-in-out_infinite]')}
          style={value !== undefined ? { width: `${value}%` } : undefined} />
      </div>
    </div>
  );
}

/* ---------- Toast ---------- */
export function Toast({ text, tone = 'info', action, onAction }: { text: string; tone?: 'info' | 'success' | 'error'; action?: string; onAction?: () => void }) {
  return (
    <div role="status" className={clsx('flex min-h-12 items-center gap-3 rounded-md border bg-surface-3 px-4 py-2 text-sm text-text shadow-pop',
      tone === 'error' ? 'border-danger' : 'border-accent')}>
      {/* erro: a borda muda de cor E entra o ícone (o estado não fica só na cor) */}
      {tone === 'error' && <AlertCircle className="h-5 w-5 shrink-0 text-danger" aria-hidden />}
      <span className="flex-1">{text}</span>
      {action && <button onClick={onAction} className="relative h-10 shrink-0 font-bold text-ouro-claro before:absolute before:inset-x-0 before:-inset-y-1">{action}</button>}
    </div>
  );
}

/* ---------- Sheet (folha inferior) e Dialog: usam <dialog> nativo (foco preso + Esc) ---------- */
/**
 * D90 (padrão Android/Material): 'dispensavel' fecha com voltar do Android, Esc, toque no fundo e (folha) deslizar
 * para baixo; 'critico' (D13: salvar alterações, senha, apagar) só fecha pelos botões. Padrões: Sheet dispensável,
 * Dialog crítico (mesmo comportamento de antes para quem não passa `dismiss`).
 */
export type DismissMode = 'dispensavel' | 'critico';
function useDialog(open: boolean, onClose: () => void, mode: DismissMode) {
  const ref = useRef<HTMLDialogElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  // pilha do voltar (src/app/backStack.ts): o voltar do Android fecha a de cima se for dispensável
  useEffect(() => {
    if (!open) return;
    return backStack.push(mode, () => { if (openRef.current) closeRef.current(); });
  }, [open, mode]);
  // O evento "close" do <dialog> também dispara quando o PRÓPRIO app fecha (open → false). Só repassa ao onClose quando quem
  // fechou foi o usuário (Esc, voltar, toque fora) — ou seja, quando o app ainda considerava o diálogo aberto. (Achado C1 do Otto.)
  const handleClose = () => { if (openRef.current) onClose(); };
  // crítico: Esc não fecha (o navegador manda "cancel" antes de fechar)
  const onCancel = (e: React.SyntheticEvent) => { if (mode === 'critico') e.preventDefault(); };
  return { ref, handleClose, onCancel };
}
export function Sheet({ open, onClose, title, children, dismiss = 'dispensavel' }: { open: boolean; onClose: () => void; title: string; children: ReactNode; dismiss?: DismissMode }) {
  const { ref, handleClose, onCancel } = useDialog(open, onClose, dismiss);
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const [dy, setDy] = useState(0);
  const canSwipe = dismiss === 'dispensavel';
  const down = (e: React.PointerEvent) => { if (!canSwipe) return; drag.current = { y: e.clientY, dy: 0 }; (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); };
  const move = (e: React.PointerEvent) => { if (!drag.current) return; const v = Math.max(0, e.clientY - drag.current.y); drag.current.dy = v; setDy(v); };
  const up = () => {
    const g = drag.current; drag.current = null;
    if (g && swipeCloses(g.dy, ref.current?.offsetHeight ?? 400)) handleClose();
    setDy(0);
  };
  return (
    <dialog ref={ref} onClose={handleClose} onCancel={onCancel} onClick={e => canSwipe && e.target === ref.current && handleClose()} aria-label={title}
      style={dy ? { transform: `translateY(${dy}px)` } : undefined}
      className="pm-folha m-0 mt-auto w-full max-w-none rounded-t-xl border-t border-linha-luz bg-surface-3 p-0 text-text shadow-pop backdrop:bg-viewer-bg/60 md:m-auto md:max-w-[640px] md:rounded-xl">
      <div onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} className={clsx(canSwipe && 'touch-none cursor-grab')}>
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-border-input" aria-hidden />
        <h2 className="line-clamp-2 px-4 pb-1 pt-3 font-sans text-lg [overflow-wrap:anywhere]">{title}</h2>
      </div>
      <div className="pb-[max(env(safe-area-inset-bottom),12px)]">{children}</div>
    </dialog>
  );
}
export function SheetItem({ icon, children, pro, danger, onClick }: { icon: ReactNode; children: ReactNode; pro?: boolean; danger?: boolean; onClick?: () => void }) {
  return (
    <button onClick={onClick} className={clsx('flex h-14 w-full items-center gap-4 px-4 text-left text-base active:bg-surface-2', danger && 'text-danger')}>
      <span className={clsx('[&>svg]:h-5 [&>svg]:w-5', !danger && 'text-text-muted')} aria-hidden>{icon}</span>
      <span className="flex-1">{children}</span>
      {pro && <ProBadge />}
    </button>
  );
}
export function Dialog({ open, onClose, title, children, actions, dismiss = 'critico' }: { open: boolean; onClose: () => void; title: string; children: ReactNode; actions: ReactNode; dismiss?: DismissMode }) {
  const { ref, handleClose, onCancel } = useDialog(open, onClose, dismiss);
  return (
    <dialog ref={ref} onClose={handleClose} onCancel={onCancel} aria-label={title}
      onClick={e => { if (dismiss !== 'dispensavel' || e.target !== ref.current) return; const r = ref.current.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) handleClose(); }}
      className="w-[calc(100%-32px)] max-w-md rounded-xl border border-border border-t-linha-luz bg-surface-3 p-6 text-text shadow-pop backdrop:bg-viewer-bg/60">
      <h2 className="font-sans text-xl [overflow-wrap:anywhere]">{title}</h2>
      <div className="mt-2 text-sm text-text-muted">{children}</div>
      <div className="mt-6 flex flex-wrap justify-end gap-2">{actions}</div>
    </dialog>
  );
}

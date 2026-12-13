/**
 * Toast global (G84/DB-4): avisos que sobrevivem à troca de tela (ex.: o "Salvar e sair" do visualizador).
 * Uso em qualquer lugar do app:  showToast({ text: 'Salvo.', tone: 'success' })
 * O <GlobalToast /> é montado uma vez no main.tsx, dentro do HashRouter e fora das rotas.
 * Fila, tempos e posição estão em toastQueue.ts (lógica pura, testada em tests/settings-luna.test.ts).
 *
 * Acessibilidade (M-4 do Otto): duas regiões vivas sempre montadas e sem aninhamento — `role="status"` (educada) para
 * informação/sucesso e `role="alert"` para erro, cada aviso entra uma vez só. Com um <dialog> modal aberto, o resto da
 * página fica inerte e atrás da camada superior: o aviso espera o diálogo fechar (a fila pausa e o tempo não corre).
 * O cartão é desenhado aqui (mesmo visual do Toast de ui/primitives, só tokens) para não aninhar o role="status" dele.
 */
import { useEffect, useSyncExternalStore, type CSSProperties } from 'react';
import { useLocation } from 'react-router-dom';
import clsx from 'clsx';
import { createToastQueue, normalizeToastBottom, toastBottomFor, type ToastInput, type ToastItem } from './toastQueue';
export type { ToastInput, ToastTone } from './toastQueue';
export { TOAST_BOTTOM_PX, TOAST_BOTTOM_BARE_PX, TOAST_MS, toastBottomFor } from './toastQueue';

const queue = createToastQueue();

/* distância do rodapé pedida por uma tela (D69: o leitor põe o toast acima das barras e da TtsBar) */
let bottomOverride: number | null = null;
const bottomListeners = new Set<() => void>();
/**
 * Põe o toast a `px` do rodapé (mais a área segura), em qualquer largura de tela; `null` volta ao padrão da rota.
 * Quem chamar deve devolver `null` ao sair da tela (ex.: no cleanup do useEffect).
 */
export function setToastBottom(px: number | null): void {
  const v = normalizeToastBottom(px);
  if (v === bottomOverride) return;
  bottomOverride = v;
  for (const l of [...bottomListeners]) l();
}
const subscribeBottom = (fn: () => void) => { bottomListeners.add(fn); return () => { bottomListeners.delete(fn); }; };
const getBottom = () => bottomOverride;

/** Mostra um aviso curto. Devolve o id (para `dismissToast`). */
export function showToast(t: ToastInput): number { return queue.show(t); }
/** Fecha o aviso da tela (ou o de id indicado, se ainda estiver na fila). */
export function dismissToast(id?: number): void { queue.dismiss(id); }
/** Tira o aviso da tela e esvazia a fila (D6: uma ação nova não convive com o erro da anterior). */
export function clearToasts(): void { queue.clear(); }

/** Há um <dialog> modal aberto? (Sheet e Dialog de ui/primitives usam showModal) */
function modalOpen(): boolean {
  for (const d of Array.from(document.querySelectorAll('dialog[open]'))) {
    try { if (d.matches(':modal')) return true; } catch { return true; }   // WebView sem :modal: trata como modal
  }
  return false;
}

/** Pausa a fila enquanto houver diálogo modal aberto. */
function useModalPause() {
  useEffect(() => {
    const sync = () => (modalOpen() ? queue.pause() : queue.resume());
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    return () => { mo.disconnect(); queue.resume(); };
  }, []);
}

function Card({ t }: { t: ToastItem }) {
  const err = t.tone === 'error';
  return (
    <div className={clsx('pointer-events-auto flex min-h-12 w-full max-w-[560px] items-center gap-3 rounded-md py-1 pl-4 pr-1 text-sm shadow-pop',
      err ? 'bg-danger text-bg' : 'bg-text text-bg')}>
      <span className="flex-1 py-2">{t.text}</span>
      {t.action && (
        <button type="button" onClick={() => { const fn = t.onAction; queue.dismiss(t.id); fn?.(); }}
          className={clsx('h-12 min-w-12 shrink-0 rounded-md px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-bg',
            err ? 'text-bg underline' : 'text-accent-soft')}>
          {t.action}
        </button>
      )}
    </div>
  );
}

export function GlobalToast() {
  const cur = useSyncExternalStore(queue.subscribe, queue.visible, queue.visible);
  const { pathname } = useLocation();
  const override = useSyncExternalStore(subscribeBottom, getBottom, getBottom);
  useModalPause();
  const style = { '--toast-b': `${override ?? toastBottomFor(pathname)}px` } as CSSProperties;
  const region = 'flex w-full justify-center';
  return (
    <div style={style}
      className={clsx('pointer-events-none fixed inset-x-4 z-50 flex flex-col items-center bottom-[calc(var(--toast-b)+env(safe-area-inset-bottom))]',
        override === null && 'md:bottom-[calc(16px+env(safe-area-inset-bottom))]')}>
      <div role="status" aria-atomic="true" className={region}>{cur && cur.tone !== 'error' && <Card key={cur.id} t={cur} />}</div>
      <div role="alert" aria-atomic="true" className={region}>{cur && cur.tone === 'error' && <Card key={cur.id} t={cur} />}</div>
    </div>
  );
}

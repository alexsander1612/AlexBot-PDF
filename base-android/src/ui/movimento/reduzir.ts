/**
 * "Reduzir animações": a fonte ÚNICA da verdade (Ritmo, Fase C onda 1).
 *
 * Regra (combinada com a Luna no canal em 12-07 17:51):
 *   reduzir = html[data-reduzir-animacoes="1"]  OU  (prefers-reduced-motion: reduce)
 *   NO PC (Electron, html[data-plataforma="pc"]) vale só o primeiro: a preferência do Windows é ignorada (decisão do Ale).
 * O atributo é posto pela Luna (src/core/settings.ts, `applyReduzirAnimacoes`) quando o usuário liga o interruptor de
 * Ajustes; ausente, vale só a preferência do Android. A regra de CSS de `index.css` desliga `transition` e `animation`,
 * mas NÃO alcança o que é criado por JavaScript (`element.animate`, laços de quadros): tudo isso consulta este arquivo.
 *
 * Três formas de consumir:
 *   reduzirAnimacoes()            síncrona; leia na hora de animar (nunca guarde o valor)
 *   assinarReduzir(fn)            avisa quando muda (sistema ou ajuste do app); devolve a função que cancela
 *   useReduzirAnimacoes()         hook React, ao vivo
 *
 * Exemplo:
 *   const reduz = useReduzirAnimacoes();
 *   return <div className={reduz ? 'cena parada' : 'cena'} />;
 *
 *   if (movimentoLiberado()) el.animate(quadros, opcoes);   // fora do React
 *
 * Este arquivo não importa `src/core/settings.ts` de propósito (ele puxa o banco); `tests/movimento.test.ts` confere
 * que o nome do atributo é o mesmo nos dois lugares.
 */
import { useSyncExternalStore } from 'react';
import { modoPC } from '../plataforma.ts';

/** Atributo do `<html>` que liga "reduzir animações" pelo app. Vale só o valor "1". */
export const ATRIBUTO_REDUZIR = 'data-reduzir-animacoes';
/** Consulta de mídia da preferência do sistema. */
export const CONSULTA_REDUZIR = '(prefers-reduced-motion: reduce)';

/** Regra pura: o valor do atributo do app e a preferência do sistema. */
export function deveReduzir(atributo: string | null | undefined, sistemaReduz: boolean): boolean {
  return sistemaReduz || atributo === '1';
}

/** O mínimo de uma MediaQueryList que usamos (permite trocar por uma de mentira nos testes). */
export interface ConsultaDeMidia {
  readonly matches: boolean;
  addEventListener?: (tipo: 'change', fn: () => void) => void;
  removeEventListener?: (tipo: 'change', fn: () => void) => void;
  /** WebView antigo: só tem a forma antiga. */
  addListener?: (fn: () => void) => void;
  removeListener?: (fn: () => void) => void;
}

/** De onde a fonte lê. No app é o navegador; nos testes, objetos simples. */
export interface AmbienteReduzir {
  /** Valor atual do atributo no `<html>` (null se ausente). */
  lerAtributo: () => string | null;
  /** Preferência do sistema; null se o ambiente não tem `matchMedia`. */
  consulta: ConsultaDeMidia | null;
  /** Começa a observar o atributo; devolve a função que para. */
  observarAtributo: (aoMudar: () => void) => () => void;
}

export interface FonteReduzir {
  /** Valor de agora, lido direto do ambiente (não depende de haver assinantes). */
  ler: () => boolean;
  /** Avisa a cada mudança de valor (só quando muda de fato). Devolve a função que cancela. */
  assinar: (fn: (reduz: boolean) => void) => () => void;
  /** Quantos assinantes há (os observadores do ambiente só existem enquanto houver algum). */
  assinantes: () => number;
}

export function criarFonteReduzir(amb: AmbienteReduzir): FonteReduzir {
  const ouvintes = new Set<{ fn: (reduz: boolean) => void }>();
  let ultimo = false;
  let desligar: (() => void) | null = null;

  const ler = (): boolean => deveReduzir(amb.lerAtributo(), !!amb.consulta?.matches);

  const conferir = (): void => {
    const v = ler();
    if (v === ultimo) return;
    ultimo = v;
    for (const o of [...ouvintes]) { if (ouvintes.has(o)) o.fn(v); }
  };

  const ligar = (): void => {
    ultimo = ler();
    const c = amb.consulta;
    if (c?.addEventListener) c.addEventListener('change', conferir);
    else c?.addListener?.(conferir);
    const pararAtributo = amb.observarAtributo(conferir);
    desligar = () => {
      if (c?.removeEventListener) c.removeEventListener('change', conferir);
      else c?.removeListener?.(conferir);
      pararAtributo();
    };
  };

  return {
    ler,
    assinar(fn) {
      const o = { fn };
      if (ouvintes.size === 0) ligar();
      ouvintes.add(o);
      return () => {
        if (!ouvintes.delete(o)) return;
        if (ouvintes.size === 0 && desligar) { desligar(); desligar = null; }
      };
    },
    assinantes: () => ouvintes.size,
  };
}

function ambienteDoNavegador(): AmbienteReduzir {
  const raiz = typeof document !== 'undefined' ? document.documentElement : null;
  // No PC (Electron) a preferência do Windows NÃO conta: animações ligadas por padrão, decisão do Ale (11/12/2026).
  // Só o interruptor "Reduzir animações" do app para o movimento. No Android a regra continua a mesma de antes.
  const consulta: ConsultaDeMidia | null = modoPC() ? null :
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(CONSULTA_REDUZIR) : null;
  return {
    lerAtributo: () => (raiz ? raiz.getAttribute(ATRIBUTO_REDUZIR) : null),
    consulta,
    observarAtributo(aoMudar) {
      if (!raiz || typeof MutationObserver !== 'function') return () => {};
      const mo = new MutationObserver(aoMudar);
      mo.observe(raiz, { attributes: true, attributeFilter: [ATRIBUTO_REDUZIR] });
      return () => mo.disconnect();
    },
  };
}

let fonte: FonteReduzir | null = null;
function fonteDoApp(): FonteReduzir {
  if (!fonte) fonte = criarFonteReduzir(ambienteDoNavegador());
  return fonte;
}

/** Deve reduzir animações AGORA? Síncrona e barata: chame na hora de animar. */
export function reduzirAnimacoes(): boolean {
  return fonteDoApp().ler();
}

/** Avisa quando "reduzir animações" muda (sistema ou ajuste do app). Devolve a função que cancela a assinatura. */
export function assinarReduzir(fn: (reduz: boolean) => void): () => void {
  return fonteDoApp().assinar(fn);
}

const assinarParaHook = (aoMudar: () => void): (() => void) => assinarReduzir(() => aoMudar());
const semMovimentoNoServidor = (): boolean => false;

/** Hook: `true` quando se deve reduzir animações; o componente é redesenhado quando a preferência muda. */
export function useReduzirAnimacoes(): boolean {
  return useSyncExternalStore(assinarParaHook, reduzirAnimacoes, semMovimentoNoServidor);
}

/** O ambiente tem a Web Animations API (`element.animate`)? */
export function temAnimacaoPorScript(): boolean {
  return typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';
}

/** O ambiente soma animações por cima do `transform` do CSS (`composite: 'add'`)? Sem isso, o enfeite fica parado. */
export function temSomaDeAnimacao(): boolean {
  return temAnimacaoPorScript() && typeof KeyframeEffect === 'function' && 'composite' in KeyframeEffect.prototype;
}

/**
 * Dá para animar com movimento agora? Falso com "reduzir animações", com o app em segundo plano ou sem a API.
 * Para o esmaecer curto do modo reduzido, confira `temAnimacaoPorScript()` e `document.hidden` em separado.
 */
export function movimentoLiberado(): boolean {
  if (!temAnimacaoPorScript() || reduzirAnimacoes()) return false;
  return typeof document === 'undefined' || !document.hidden;
}

/**
 * Modo PC (janela do Electron) x celular (Android). Fonte única da pergunta "estou no PC?".
 *
 * Duas coisas separadas (regra da Íris, 11/12/2026):
 *   - LAYOUT depende da LARGURA (breakpoints do CSS). Janela estreita continua com cara de celular.
 *   - COMPORTAMENTO e TEXTO dependem da PLATAFORMA (este arquivo). Não se decide animação nem texto pela largura.
 *
 * O Electron se anuncia no user agent ("Electron/x.y.z"); o WebView do Android traz "Android" e não traz "Electron/".
 * `ehElectron` é pura (recebe o texto), para o teste rodar no node. `modoPC()` lê o navegador.
 * `aplicarModoPC()` põe `data-plataforma="pc"` no <html>, que o CSS usa (chamado no início de src/main.tsx).
 */

/** Atributo do <html> que marca o modo PC. Vale só o valor "pc". */
export const ATRIBUTO_PLATAFORMA = 'data-plataforma';
export const PLATAFORMA_PC = 'pc';

/** Verdadeiro se o user agent é o do Electron e não o de um WebView Android. */
export function ehElectron(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  return /\bElectron\//.test(userAgent) && !/\bAndroid\b/.test(userAgent);
}

/** O app roda como programa de PC (Electron) agora? */
export function modoPC(): boolean {
  return typeof navigator !== 'undefined' && ehElectron(navigator.userAgent);
}

/**
 * Texto por plataforma: no PC (Electron) vale o texto de PC; em qualquer outro lugar (Android, navegador de teste)
 * vale o texto de sempre. Assim o celular não muda de texto quando um texto ganha versão de PC.
 */
export function textoDePlataforma<T>(paraAndroid: T, paraPC: T): T {
  return modoPC() ? paraPC : paraAndroid;
}

/** Põe o marcador do modo PC no <html> (só no PC). Devolve se marcou. */
export function aplicarModoPC(raiz: HTMLElement | null = typeof document !== 'undefined' ? document.documentElement : null): boolean {
  if (!raiz || !modoPC()) return false;
  raiz.setAttribute(ATRIBUTO_PLATAFORMA, PLATAFORMA_PC);
  // Nome da janela no PC (o index.html continua "PDF", que é o do Android).
  if (typeof document !== 'undefined') document.title = 'PDF PC';
  return true;
}

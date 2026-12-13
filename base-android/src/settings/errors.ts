/**
 * O-10/M-8 (Otto): mensagem de erro para o usuário, sempre em pt-BR (D41).
 * Só repassa o texto do nativo quando o erro traz um código conhecido do nosso plugin (as mensagens dele são escritas
 * em pt-BR). Qualquer outra coisa — inglês do Capacitor ("plugin is not implemented", "Native call failed"), erro do
 * WebView, exceção do JS — vira o texto padrão em pt-BR.
 */
export const KNOWN_NATIVE_CODES: ReadonlySet<string> = new Set([
  'COUNT_FAILED', 'CLEAR_FAILED', 'WIPE_FAILED', 'DELETE_FAILED', 'NO_SCREEN', 'BUSY', 'NO_ACCESS', 'PATH_DENIED', 'NO_SESSION', 'NOT_ALLOWED',
]);

export function userErrorText(e: unknown, fallback: string): string {
  const err = e as { code?: unknown; message?: unknown } | null;
  const code = typeof err?.code === 'string' ? err.code : '';
  const msg = typeof err?.message === 'string' ? err.message.trim() : '';
  return KNOWN_NATIVE_CODES.has(code) && msg ? msg : fallback;
}

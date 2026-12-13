/**
 * Regras da senha de proteção. Puro (sem pdf-lib): usado pela tela e por core/edit/handlers/security.ts.
 * Devolve a mensagem de erro em português, ou null se a senha servir.
 */

/** Mínimo de caracteres pedido na tela (G45, D53): 6, como a maioria dos apps de PDF mais bem avaliados (D45). */
export const MIN_PASSWORD = 6;

/**
 * Regra técnica, aplicada também no núcleo (protectImpl): ASCII imprimível, de 4 a 127 caracteres. É a garantia de
 * que a senha abre em qualquer leitor; a política da tela (passwordProblem) é mais exigente.
 */
export function passwordTechProblem(pw: string): string | null {
  if (!pw || pw.length < 4) return 'A senha precisa ter pelo menos 4 caracteres.';
  if (pw.length > 127) return 'A senha pode ter no máximo 127 caracteres.';
  // Acentos e emojis viram bytes diferentes em cada leitor de PDF (o pdf.js usa Latin-1, o Acrobat usa UTF-8):
  // só ASCII garante que a senha abre em qualquer leitor.
  if (!/^[\x20-\x7e]+$/.test(pw)) return 'Use só letras sem acento, números, espaço e símbolos comuns: assim a senha funciona em qualquer leitor de PDF.';
  return null;
}

/** Regra da tela (G45): a técnica + mínimo de 6 caracteres + não pode ser só espaços. */
export function passwordProblem(pw: string): string | null {
  if (!pw || pw.length < MIN_PASSWORD) return `A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.`;
  if (!pw.trim()) return 'A senha não pode ter só espaços.';
  return passwordTechProblem(pw);
}

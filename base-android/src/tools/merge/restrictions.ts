/**
 * G90: um PDF "só dono" abre sem senha, mas pode ter restrições do autor (não imprimir, não copiar...). O PDF
 * juntado é um arquivo novo, sem cifra, então essas restrições não vão junto: a tela avisa antes de juntar.
 * Puro (testado em tests/tools.test.ts).
 */

/** Todas as permissões do pdf.js (PermissionFlag): imprimir, alterar, copiar, anotar, formulários, acessibilidade, montar, imprimir em alta. */
const ALL = [0x04, 0x08, 0x10, 0x20, 0x100, 0x200, 0x400, 0x800];

/** true se o resultado de pdf.getPermissions() indica alguma restrição (null = sem cifra ou sem /P = nenhuma). */
export function hasRestrictions(perms: readonly number[] | null | undefined): boolean {
  if (!perms) return false;
  return ALL.some(f => !perms.includes(f));
}

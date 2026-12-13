/**
 * Códigos de aviso da gravação de edições (apply.ts devolve a lista; a interface traduz para texto).
 * Arquivo sem dependências, para a thread da interface importar sem trazer o pdf-lib.
 * Quem usa: handlers/annot.ts (registra), apply.ts (junta), viewer/useDocument.ts (mostra o aviso).
 */

/** Uma caixa de texto livre caiu na Helvetica porque a fonte embutida falhou; caracteres foram trocados. */
export const AVISO_FONTE_TROCADA = 'FONTE_TROCADA' as const;

export type AvisoEdicao = typeof AVISO_FONTE_TROCADA;

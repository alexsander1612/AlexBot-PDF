/**
 * Textos do PDF PC (Electron) que aparecem em mais de uma tela. Quem usa: DocNav.tsx (leitor), HomePage.tsx (Início)
 * e FilesPage.tsx (Arquivos). Mudar um texto aqui muda em todas as telas. O Android usa os textos dele, não estes.
 */

/** Nome da ação que salva uma cópia do documento aberto (no PC, é o "Salvar como"). */
export const ROTULO_SALVAR_COPIA = 'Salvar uma cópia';

/** Aviso quando o leitor não consegue salvar a cópia (o motivo técnico vai junto, depois dois pontos). */
export const FALHA_SALVAR_COPIA_LEITOR = 'Não foi possível salvar uma cópia';

/** Aviso quando a lista não consegue salvar a cópia de um arquivo. */
export const FALHA_SALVAR_COPIA_LISTA = 'Não deu para salvar uma cópia deste arquivo.';

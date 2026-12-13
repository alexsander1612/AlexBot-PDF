/**
 * Ponto de encaixe do AlexBot na tela Início do PC (slot). Guarda o elemento da coluna da Início e avisa quem estiver
 * ouvindo quando ele aparece ou some.
 *
 * Para que serve: o AlexBot (ApresentadorGlobal) fica fora das rotas, em main.tsx. No PC, na Início, ele precisa ser
 * desenhado DENTRO de uma coluna da própria página (para não cobrir os botões). A página é carregada de forma preguiçosa
 * (lazy), então a coluna pode aparecer depois do AlexBot; este módulo cuida dessa ordem: quem monta a coluna registra o
 * elemento, e o AlexBot é avisado para se encaixar.
 * Quem chama: HomePage (registra e desregistra a coluna) e ApresentadorGlobal (lê e escuta).
 * Sem estado de React aqui: só um elemento e uma lista de ouvintes.
 */

/** Elemento atual da coluna (ou null quando a Início não está montada). */
let atual: HTMLElement | null = null;
/** Quem quer saber quando a coluna muda. */
const ouvintes = new Set<() => void>();

/**
 * Registra (ou tira, com null) a coluna da Início.
 * O QUE FAZ: troca o elemento guardado e avisa os ouvintes, só se mudou.
 * COMO FAZ: compara com o elemento atual; se for diferente, guarda o novo e chama cada ouvinte.
 */
export function registrarSlotInicio(elemento: HTMLElement | null): void {
  if (atual === elemento) return;
  atual = elemento;
  ouvintes.forEach((avisar) => avisar());
}

/** Devolve a coluna da Início agora (ou null). */
export function slotInicio(): HTMLElement | null {
  return atual;
}

/**
 * Escuta as mudanças da coluna. Devolve a função que para de escutar (para usar no cleanup do useEffect).
 * COMO FAZ: guarda o ouvinte num Set; a função devolvida o remove.
 */
export function ouvirSlotInicio(avisar: () => void): () => void {
  ouvintes.add(avisar);
  return () => {
    ouvintes.delete(avisar);
  };
}

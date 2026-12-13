/**
 * Regra única para buscar fontes que vêm com o app (pasta `fonts/`). Dono: Lia (achado A9, 12/12/2026).
 *
 * Por que existe: no Electron do PDF PC a página roda em `file:`. A regra antiga aceitava só http, https e
 * capacitor, então a fonte de texto fora do WinAnsi não entrava: a anotação caía em Helvetica sem aviso.
 *
 * Como faz: http, https e capacitor continuam aceitos, como antes. `file:` só é aceito para um arquivo de fonte
 * empacotado, cujo nome esteja na lista de quem chama, dentro da pasta `fonts/`, sem host, busca ou fragmento.
 * Qualquer outro arquivo local, endereço de rede ou nome fora da lista continua recusado.
 */

/**
 * Nomes dos quatro arquivos da Carlito empacotados em `fonts/` (regular, negrito, itálico, negrito-itálico).
 * Fica aqui, sem imports, para o registro do worker não puxar o pdf-lib só para ler esta lista (isso quebrava
 * a ordem do gancho de interop do @pdf-lib/upng nos testes de imagem; ver RELATORIOS, seção A9 de 12/12/2026).
 */
export const FONTES_CARLITO: readonly string[] = ['Carlito-Regular.ttf', 'Carlito-Bold.ttf', 'Carlito-Italic.ttf', 'Carlito-BoldItalic.ttf'];

/** Esquemas que o app já aceitava para buscar fontes (web e Android). */
const PROTOCOLOS_DE_REDE: readonly string[] = ['https:', 'http:', 'capacitor:'];

/**
 * Diz se a URL pode ser usada para buscar a fonte `nome`.
 * `empacotadas` é a lista fixa de nomes de fonte que o chamador pode pedir (nunca vem de fora).
 */
export function urlDeFonteAceita(url: URL, nome: string, empacotadas: readonly string[]): boolean {
  if (PROTOCOLOS_DE_REDE.includes(url.protocol)) return true;
  if (url.protocol !== 'file:') return false;
  // file: sem host (nada de \\servidor), sem busca e sem fragmento: só o caminho local da pasta do app.
  if (url.host !== '' || url.search !== '' || url.hash !== '') return false;
  // O nome tem de estar na lista fixa; assim não há como pedir outro arquivo da pasta (nem por "..").
  if (!empacotadas.includes(nome)) return false;
  try {
    // O caminho tem de terminar em /fonts/<nome>, a pasta do próprio app (o caminho da base vem da página).
    return decodeURIComponent(url.pathname).endsWith(`/fonts/${nome}`);
  } catch {
    return false; // sequência % inválida: recusa
  }
}

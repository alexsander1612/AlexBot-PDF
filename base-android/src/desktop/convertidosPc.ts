/**
 * PC (Electron): liga "Abrir" e "Mostrar na pasta" do arquivo convertido aos arquivos que o principal salvou.
 * O gravador do PC entrega o arquivo por download; a tela recebe `download:<nome sugerido>` como caminho. Quando o
 * download termina, o principal avisa só o id e o nome sugerido. Aqui o nome vira o id (o mais recente vence).
 * O caminho real nunca passa pela tela: o principal guarda o id e confere antes de abrir ou mostrar.
 */
import { configurarPonteConversao, type ArquivoParaPonte, type ResultadoAbrir, type ResultadoMostrar } from '../tools/convert/ponte.ts';
import { ponteDesktop } from './ponte.ts';

const PREFIXO_DOWNLOAD = 'download:';

/** Nome sugerido -> id do arquivo salvo (só downloads concluídos). */
const idPorNome = new Map<string, string>();

/**
 * Escuta os downloads do principal (aoSalvar) e guarda o id dos concluídos pelo nome sugerido.
 * Devolve a função que para de escutar. Fora do PC, não faz nada e devolve uma função vazia.
 */
export function acompanharSalvosPc(): () => void {
  const ponte = ponteDesktop();
  if (!ponte) return () => {};
  return ponte.aoSalvar(({ id, nome, estado }) => {
    // Cancelado ou com erro não apaga um id bom de um download anterior com o mesmo nome.
    if (estado === 'completed' && id) idPorNome.set(nome, id);
  });
}

/**
 * Id do arquivo salvo para o caminho que a tela usa no PC ('download:<nome>'), ou null se não foi salvo.
 * Faz: tira o prefixo e procura o nome sugerido no mapa. Caminho sem o prefixo nunca vira id.
 */
export function idDoSalvoPc(caminho: string): string | null {
  if (!caminho.startsWith(PREFIXO_DOWNLOAD)) return null;
  return idPorNome.get(caminho.slice(PREFIXO_DOWNLOAD.length)) ?? null;
}

/** Só para testes: esquece os downloads guardados. */
export function esquecerSalvosPc(): void { idPorNome.clear(); }

/**
 * Troca Abrir e Mostrar na pasta da conversão pelos do Windows. Sem ponte (Android, navegador), não muda nada.
 * Faz: a tela da conversão chama abrirConvertido e mostrarNaPasta com o caminho 'download:<nome>'; aqui vira id
 * e vai para o principal. Chamar depois do configurarPonteConversao padrão: só troca essas duas ações.
 * Sem id (o download não terminou ou foi cancelado), devolve 'nao-salvo', e a tela avisa. Erro do principal vira
 * 'falhou' com um aviso no console (sem caminho).
 */
export function ligarConvertidosPc(): void {
  const ponte = ponteDesktop();
  if (!ponte) return;
  configurarPonteConversao({
    abrirConvertido: async (a: ArquivoParaPonte): Promise<ResultadoAbrir> => {
      const id = idDoSalvoPc(a.caminho);
      if (!id) return 'nao-salvo';
      try { return (await ponte.abrir(id)).ok ? 'aberto' : 'falhou'; } catch (erro) { avisarFalha('abrir', erro); return 'falhou'; }
    },
    mostrarNaPasta: async (a: ArquivoParaPonte): Promise<ResultadoMostrar> => {
      const id = idDoSalvoPc(a.caminho);
      if (!id) return 'nao-salvo';
      try { return (await ponte.mostrarNaPasta(id)).ok ? 'ok' : 'falhou'; } catch (erro) { avisarFalha('mostrar na pasta', erro); return 'falhou'; }
    },
  });
}

/** Registra no console a falha de uma ação do arquivo salvo. Só o motivo entra no aviso: nunca o caminho. */
function avisarFalha(acao: string, erro: unknown): void {
  console.warn(`[pdfpc] não deu para ${acao} o arquivo salvo:`, (erro as Error)?.message ?? 'erro desconhecido');
}

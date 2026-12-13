/**
 * Fase C (C14, Luna): ponte das telas do conversor com o nativo (Abrir, Compartilhar, tela acesa). As telas NÃO
 * chamam o Android direto: usam esta ponte, que a janela troca na inicialização (C11 e coordenador) e que os testes
 * trocam por uma falsa. Enquanto não houver nativo, o padrão responde "falhou" e não faz nada (sem rede, sem atalho).
 */
// Resultados de Abrir e Mostrar na pasta. 'nao-salvo' (PC) quer dizer que o arquivo ainda não foi salvo pelo principal.
export type ResultadoAbrir = 'aberto' | 'sem-aplicativo' | 'falhou' | 'nao-salvo';
export type ResultadoMostrar = 'ok' | 'falhou' | 'nao-salvo';
export type ResultadoCompartilhar = 'ok' | 'cancelado' | 'falhou';

export interface ArquivoParaPonte { caminho: string; nome: string; mime: string }

export interface PonteConversao {
  /** Abre o arquivo gerado em outro app (FileProvider no Android). */
  abrirConvertido(arquivo: ArquivoParaPonte): Promise<ResultadoAbrir>;
  /** No PC: mostra o arquivo salvo na pasta (Explorer). 'nao-salvo' se o salvamento não terminou ou foi cancelado. */
  mostrarNaPasta(arquivo: ArquivoParaPonte): Promise<ResultadoMostrar>;
  /** Folha de compartilhar do Android com um ou mais arquivos gerados. */
  compartilharConvertidos(arquivos: ArquivoParaPonte[]): Promise<ResultadoCompartilhar>;
  /** Mantém a tela ligada durante a conversão (bandeira da janela, sem permissão). */
  telaAcesa(ligada: boolean): void | Promise<void>;
}

const PADRAO: PonteConversao = {
  abrirConvertido: async () => 'falhou',
  mostrarNaPasta: async () => 'falhou',
  compartilharConvertidos: async () => 'falhou',
  telaAcesa: () => undefined,
};

let atual: PonteConversao = PADRAO;

/** A janela (ou um teste) informa a ponte real. Sem chamada, valem os padrões acima. */
export function configurarPonteConversao(p: Partial<PonteConversao>): void {
  atual = { ...PADRAO, ...atual, ...p };
}

export function ponteConversao(): PonteConversao { return atual; }

/**
 * Converte o erro de abrir em resultado. O app de nenhuma instalação abre o tipo: NO_APP vem do nativo com o código
 * cru (e.code). Qualquer outra falha é 'falhou'. Puro (testado em tests/convert-telas.test.ts).
 */
export function resultadoDeAbrir(e: unknown): ResultadoAbrir {
  const x = e as { code?: unknown; codigo?: unknown } | null;
  return x && (x.code === 'NO_APP' || x.codigo === 'NO_APP') ? 'sem-aplicativo' : 'falhou';
}

/** Só para testes: volta aos padrões. Função de módulo, não chega à página (não é exposta em window): só os testes a chamam. */
export function resetarPonteConversao(): void { atual = PADRAO; }

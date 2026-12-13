/**
 * Procurar PDFs (PC): a lógica pura da tela. Sem React, sem a ponte: busca, ordenação, agrupamento, cálculo de linhas
 * visíveis e formatação. Assim o teste de Node cobre o que a tela mostra, e o componente só desenha.
 * Usado por: ProcurarPage.tsx e tests/pc-procurar.test.ts.
 */
import type { ApiPdfPc, ItemEscaneado } from '../../desktop/ponte';

/**
 * As funções da ponte que a tela usa. A ponte real (window.pdfpc) e o simulador de teste têm esta mesma assinatura,
 * então a tela não sabe qual é qual. Faz: é só um recorte de ApiPdfPc (o tipo não cria nada em tempo de execução).
 */
export type PonteEscaneio = Pick<ApiPdfPc, 'escanearPdfs' | 'aoProgressoEscaneamento' | 'cancelarEscaneamento' | 'lerArquivo' | 'abrir' | 'mostrarNaPasta'>;

/** Critérios de ordenação que o usuário escolhe. */
export type Criterio = 'nome' | 'data' | 'tamanho' | 'pasta';

/** Uma linha da lista: cabeçalho de pasta (quando agrupado) ou um arquivo. */
export type Linha =
  | { tipo: 'cab'; chave: string; pasta: string; qtd: number }
  | { tipo: 'item'; chave: string; item: ItemEscaneado };

/** Altura fixa de cada tipo de linha em px. A lista virtual calcula o topo de cada linha com estes valores. */
export const ALTURA_CABECALHO = 40;
export const ALTURA_ITEM = 56;
/** Quantas linhas extras ficam montadas acima e abaixo da área visível (evita piscar ao rolar). */
export const FOLGA_LINHAS = 8;
/** Limite de PDFs da varredura (o principal entrega até 50.000; a lista é virtual e aguenta esse total). */
export const LIMITE_LISTA = 50000;

/** Texto que o AlexBot mostra na tela (tom do projeto). A Vera revisa depois. */
export const TEXTO_BALAO = 'Vou procurar os arquivos .pdf nas suas pastas e em todas as unidades fixas do PC, deixando de fora as pastas do Windows e de programas. Eu só leio o nome, o tamanho e a data. Não abro nem envio nada.';

/**
 * Normaliza para comparar: tira acento e põe em minúsculas ("Relatório" casa com "relatorio").
 * Faz: decompõe os acentos (NFD) e apaga as marcas combinantes; depois põe em minúsculas.
 */
export function normalizarTexto(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * Filtra pelo nome do arquivo (sem acento e sem diferenciar maiúsculas).
 * Faz: se a busca estiver vazia, devolve a lista inteira; senão, mantém os itens cujo nome contém a busca.
 */
export function filtrarItens(itens: readonly ItemEscaneado[], busca: string): ItemEscaneado[] {
  const termo = normalizarTexto(busca.trim());
  if (!termo) return itens.slice();
  return itens.filter((i) => normalizarTexto(i.nome).includes(termo));
}

/**
 * Ordena uma cópia da lista pelo critério escolhido.
 * Faz: compara com a ordem do português (números em sequência, "2" antes de "10"); em data e tamanho o maior vem primeiro;
 * em todos os casos empata pelo nome, para a ordem ser sempre a mesma.
 */
export function ordenarItens(itens: readonly ItemEscaneado[], criterio: Criterio): ItemEscaneado[] {
  const porNome = (a: ItemEscaneado, b: ItemEscaneado) => a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true, sensitivity: 'base' });
  const copia = itens.slice();
  switch (criterio) {
    case 'data': return copia.sort((a, b) => b.modificadoMs - a.modificadoMs || porNome(a, b));
    case 'tamanho': return copia.sort((a, b) => b.bytes - a.bytes || porNome(a, b));
    case 'pasta': return copia.sort((a, b) => a.pasta.localeCompare(b.pasta, 'pt-BR', { numeric: true, sensitivity: 'base' }) || porNome(a, b));
    default: return copia.sort(porNome);
  }
}

/**
 * Monta as linhas da lista (já na ordem recebida).
 * Faz: sem agrupar, uma linha por arquivo. Agrupando, cada pasta ganha um cabeçalho com a quantidade antes dos seus arquivos;
 * os arquivos de uma pasta ficam juntos porque a lista já vem ordenada por pasta.
 */
export function montarLinhas(itens: readonly ItemEscaneado[], agrupar: boolean): Linha[] {
  const linhas: Linha[] = [];
  if (!agrupar) {
    for (const item of itens) linhas.push({ tipo: 'item', chave: `i:${item.id}`, item });
    return linhas;
  }
  // Conta quantos arquivos tem cada pasta, para o cabeçalho.
  const qtdPorPasta = new Map<string, number>();
  for (const item of itens) qtdPorPasta.set(item.pasta, (qtdPorPasta.get(item.pasta) ?? 0) + 1);
  let pastaAtual: string | null = null;
  for (const item of itens) {
    if (item.pasta !== pastaAtual) {
      pastaAtual = item.pasta;
      linhas.push({ tipo: 'cab', chave: `c:${item.pasta}`, pasta: item.pasta, qtd: qtdPorPasta.get(item.pasta) ?? 0 });
    }
    linhas.push({ tipo: 'item', chave: `i:${item.id}`, item });
  }
  return linhas;
}

/**
 * Posição (topo) de cada linha, para a lista virtual. Faz: soma as alturas (cabeçalho ou item) e devolve um vetor
 * com o topo de cada linha e o fim da última, que tem um a mais. Com 50.000 linhas é um vetor de números, sem DOM.
 */
export function posicoesDasLinhas(linhas: readonly Linha[]): number[] {
  const topos = new Array<number>(linhas.length + 1);
  let y = 0;
  for (let i = 0; i < linhas.length; i++) {
    topos[i] = y;
    y += linhas[i].tipo === 'cab' ? ALTURA_CABECALHO : ALTURA_ITEM;
  }
  topos[linhas.length] = y;
  return topos;
}

/**
 * Quais linhas montar agora. Faz: acha, por busca binária, a primeira linha que aparece na área visível e a última,
 * e amplia um pouco os dois lados (FOLGA_LINHAS). Assim só ficam no DOM umas poucas dezenas de linhas, mesmo com 50.000.
 */
export function janelaVisivel(topos: readonly number[], rolagem: number, alturaVisivel: number): { inicio: number; fim: number } {
  const total = topos.length - 1;
  if (total <= 0) return { inicio: 0, fim: 0 };
  const achar = (y: number): number => {
    // Primeira linha cujo fim é maior que y (busca binária sobre o vetor de topos).
    let lo = 0;
    let hi = total - 1;
    while (lo < hi) {
      const meio = (lo + hi) >> 1;
      if (topos[meio + 1] > y) hi = meio; else lo = meio + 1;
    }
    return lo;
  };
  const primeira = achar(Math.max(0, rolagem));
  const ultima = achar(Math.max(0, rolagem) + Math.max(0, alturaVisivel));
  return {
    inicio: Math.max(0, primeira - FOLGA_LINHAS),
    fim: Math.min(total, ultima + 1 + FOLGA_LINHAS),
  };
}

/**
 * Nome da pasta ou do local encurtado para caber na tela. Faz: se passar do limite, mostra o começo e o fim com "…" no meio.
 * O contrato já manda só o NOME da pasta, então isso só encurta o nome; nunca inventa caminho.
 */
export function truncarLocal(texto: string, limite = 48): string {
  if (texto.length <= limite) return texto;
  const metade = Math.floor((limite - 1) / 2);
  return `${texto.slice(0, metade)}…${texto.slice(texto.length - metade)}`;
}

/**
 * Tamanho em texto pt-BR (B, KB, MB, GB). Faz: escolhe a unidade pelo tamanho e usa uma casa decimal, com vírgula.
 */
export function formatarBytes(bytes: number): string {
  const unidades = ['B', 'KB', 'MB', 'GB'];
  let valor = Math.max(0, bytes);
  let i = 0;
  while (valor >= 1024 && i < unidades.length - 1) { valor /= 1024; i++; }
  const texto = i === 0 ? String(Math.round(valor)) : valor.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  return `${texto} ${unidades[i]}`;
}

/**
 * Data de modificação em pt-BR, curta (dia/mês/ano hora:minuto). Faz: formata o milissegundos da lista; sem data válida, traço.
 */
export function formatarData(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  return new Date(ms).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

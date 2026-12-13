/**
 * Fase C (C01, Bento): CONTRATO do documento neutro (DocModel). CONGELADO na onda 0.
 * Todo leitor produz um DocModel; todo escritor consome um. Mudança aqui só com aviso no canal.
 *
 * Só tipos (nada roda): pode ser importado com `import type` de qualquer lugar (janela, worker, node).
 * Unidades: pontos (1/72 pol.). Em `fixo`, a origem é o canto superior ESQUERDO da página, y cresce para baixo.
 *
 * Três formas (plano do Atlas, seção 1.1):
 *   fluxo    : texto corrido (títulos, parágrafos, listas, tabelas, imagens)
 *   fixo     : páginas com caixas em posição exata e fundo opcional
 *   planilha : abas com células tipadas
 */

export type RGB = [number, number, number];            // 0..1
export type Familia = 'sem-serifa' | 'serifa' | 'mono';
/** Identificador da imagem = hash do conteúdo (sem duplicatas no modelo). */
export type IdImagem = string;

export interface Trecho {
  texto: string;
  negrito?: boolean; italico?: boolean; sublinhado?: boolean; riscado?: boolean;
  sobrescrito?: boolean; subscrito?: boolean;
  /** Pontos. */
  tamanho?: number;
  familia?: Familia;
  /** Nome original da fonte: só informativo. */
  fonte?: string;
  cor?: RGB;
  /** Já validado pelo leitor (use `linkSeguro` de contrato.ts): só http, https ou mailto. */
  link?: string;
}
export type Alinhamento = 'esquerda' | 'centro' | 'direita' | 'justificado';
export type Papel = 'cabecalho' | 'rodape' | 'legenda';

export interface Paragrafo { tipo: 'p'; trechos: Trecho[]; alinhamento?: Alinhamento; recuo?: { esquerda?: number; primeira?: number }; antes?: number; depois?: number; papel?: Papel }
export interface Titulo    { tipo: 'titulo'; nivel: 1 | 2 | 3 | 4 | 5 | 6; trechos: Trecho[]; alinhamento?: Alinhamento }
export interface Lista     { tipo: 'lista'; ordenada: boolean; itens: { nivel: number; blocos: Bloco[] }[] }
export interface Celula    { blocos: Bloco[]; colunas?: number; linhas?: number; alinhamento?: Alinhamento; fundo?: RGB }
export interface Tabela    { tipo: 'tabela'; larguras: number[]; linhas: Celula[][]; cabecalho?: number }
export interface Figura    { tipo: 'imagem'; imagem: IdImagem; largura: number; altura: number; alt?: string }
export interface Quebra    { tipo: 'quebra-pagina' }
export interface Codigo    { tipo: 'codigo'; texto: string }
export type Bloco = Paragrafo | Titulo | Lista | Tabela | Figura | Quebra | Codigo;

export interface Pagina { largura: number; altura: number; margem?: { cima: number; direita: number; baixo: number; esquerda: number } }
export interface Caixa  { x: number; y: number; largura: number; altura: number; linhas: Trecho[][]; rotacao?: 0 | 90 | 180 | 270 }
export interface ImagemPosta { imagem: IdImagem; x: number; y: number; largura: number; altura: number }
export interface PaginaFixa { pagina: Pagina; fundo?: IdImagem; caixas: Caixa[]; imagens: ImagemPosta[] }

/** `data`: número de série de planilha (dias desde 1899-12-30), como o Excel guarda. */
export type Valor = { t: 'texto'; v: string } | { t: 'numero'; v: number; formato?: string } | { t: 'data'; v: number; formato?: string } | { t: 'logico'; v: boolean } | null;
export interface Aba { nome: string; linhas: Valor[][]; larguras?: number[]; mesclas?: { l: number; c: number; linhas: number; colunas: number }[] }

export interface Meta { titulo?: string; idioma?: string }
export type Conteudo =
  | { forma: 'fluxo'; pagina: Pagina; blocos: Bloco[] }
  | { forma: 'fixo'; paginas: PaginaFixa[] }
  | { forma: 'planilha'; abas: Aba[] };
export type Forma = Conteudo['forma'];

/** Imagem guardada no modelo: SEMPRE comprimida (JPEG ou PNG), nunca pixels crus. Criada por `Ctx.imagem`. */
export interface ImagemDoc { id: IdImagem; mime: 'image/jpeg' | 'image/png'; bytes: Uint8Array; largura: number; altura: number }

export type CodigoAviso = 'TABELA_INCERTA' | 'OCR_BAIXA_CONFIANCA' | 'FONTE_TROCADA' | 'IMAGEM_REDUZIDA' | 'RECURSO_EXTERNO_IGNORADO'
  | 'CONTEUDO_NAO_SUPORTADO' | 'DPI_REDUZIDO' | 'SLIDE_SIMPLIFICADO' | 'RESTRICAO_DO_AUTOR'
  | 'NOME_AJUSTADO' | 'TABELA_VAZIA_IGNORADA' | 'COLUNA_AMBIGUA';
/** As frases dos avisos ficam nas telas (src/tools/convert/avisos.ts); aqui só o código e a contagem. */
export interface Aviso { codigo: CodigoAviso; quantidade: number; pagina?: number }

export interface DocModel { meta: Meta; conteudo: Conteudo; imagens: Map<IdImagem, ImagemDoc>; avisos: Aviso[] }

/** Página A4 com 2,5 cm de margem: padrão do plano (seção 4.1) para quem não tem página de origem. */
export const PAGINA_A4: Pagina = { largura: 595.28, altura: 841.89, margem: { cima: 70.87, direita: 70.87, baixo: 70.87, esquerda: 70.87 } };

/** Modelo vazio na forma pedida (ponto de partida dos leitores). */
export function docVazio(forma: Forma, pagina: Pagina = PAGINA_A4): DocModel {
  const conteudo: Conteudo = forma === 'fluxo' ? { forma, pagina, blocos: [] } : forma === 'fixo' ? { forma, paginas: [] } : { forma, abas: [] };
  return { meta: {}, conteudo, imagens: new Map(), avisos: [] };
}

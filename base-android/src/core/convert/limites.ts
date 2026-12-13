/**
 * Fase C (C01, Bento): TODOS os tetos da conversão num só lugar (plano do Atlas, seção 1.4; aprovados na Q8).
 * Os testes importam daqui. Ajuste só com decisão do coordenador (os números serão revistos após medir no PC).
 */
import { ConvertError } from './erros.ts';

const MB = 1024 * 1024;

export const LIMITES = {
  pdf: { bytes: 300 * MB, avisoBytes: 100 * MB },
  /** DOCX, ODT, PPTX, ODP, XLSX, ODS, EPUB. */
  zip: {
    bytes: 100 * MB,              // arquivo comprimido
    expandido: 512 * MB,          // soma de tudo expandido (igual ao BOMB_LIMIT de edit/handlers/bomb.ts)
    parteXml: 64 * MB,            // cada parte XML expandida
    entradas: 5000,
    razao: 200,                   // expandido : comprimido, por entrada
    razaoPiso: 1 * MB,            // a razão só conta para entradas que expandem para mais que isto
    nome: 1024,                   // bytes do nome de uma entrada
  },
  binarioAntigo: { bytes: 50 * MB },   // DOC, XLS
  texto: { bytes: 20 * MB },           // TXT, MD, CSV, RTF, HTML
  svg: { bytes: 5 * MB, lado: 4096 },
  imagem: {
    bytes: 50 * MB,               // por arquivo
    megapixels: 40,               // acima disto é reduzida
    megapixelsRecusa: 100,        // acima disto é recusada
    porTrabalho: 200,
    somaNoModelo: 300 * MB,       // imagens guardadas no modelo, somadas
  },
  paginas: {
    texto: 2000,                  // modos de texto
    imagem: 300,                  // modos com imagem da página
    ocr: 100,                     // páginas com OCR por trabalho
    ocrConfirmar: 20,             // acima disto a tela pede confirmação
  },
  raster: { dpis: [72, 150, 300] as const, dpiPadrao: 150 as const, megapixelsPorPagina: 16 },
  ocr: { dpi: 200, dpiPreciso: 300, confiancaMinima: 50, segundosPorPagina: 12 },
  planilha: { celulas: 1_000_000, abas: 50, paginasPdf: 2000 },
  /** XML, grupos RTF, listas aninhadas. */
  profundidade: 256,
  xml: { nosNaArvore: 1_000_000, atributosPorElemento: 1024 },
  tempo: {
    semSinalMs: 120_000,          // vigia: tanto tempo sem nenhuma mensagem encerra o trabalho
    cancelarMs: 2_000,            // depois de pedir o cancelamento, espera isto e mata o worker
    progressoMs: 100,             // no máximo 10 mensagens de progresso por segundo para a interface
    cederMs: 50,                  // o worker cede a vez (para receber o cancelamento) no máximo a cada tanto
    linhasPorConferencia: 2000,   // tabelas: conferir o cancelamento a cada tantas linhas
  },
  /** Pedaço de gravação: múltiplo de 3 (vira base64 sem preenchimento no meio), igual a core/files. */
  pedacoGravacao: 3 * MB,
} as const;
export type Limites = typeof LIMITES;

const mb = (n: number) => `${Math.round(n / MB)} MB`;
const mil = (n: number) => n.toLocaleString('pt-BR').replace(/\./g, ' ');

/** Frases dos tetos (pt-BR), iguais às do plano. */
export const FRASES_LIMITE = {
  pdfGrande: `Este PDF passa de ${mb(LIMITES.pdf.bytes)} e não pode ser convertido neste PC.`,
  arquivoGrande: (teto: number) => `Este arquivo passa de ${mb(teto)} e não pode ser convertido neste PC.`,
  expande: 'Este arquivo se expande demais quando aberto e poderia travar o app. Por segurança, ele não foi convertido.',
  imagemGrande: 'Esta imagem é grande demais para ser processada aqui.',
  imagensDemais: `Esta conversão tem mais de ${LIMITES.imagem.porTrabalho} imagens. Converta em partes.`,
  paginasDemais: (teto: number) => `Este PDF tem mais de ${mil(teto)} páginas. Escolha um intervalo de páginas.`,
  ocrDemais: `A leitura de imagens aceita até ${LIMITES.paginas.ocr} páginas por vez. Escolha um intervalo de páginas.`,
  planilhaGrande: 'Esta planilha é grande demais para ser convertida neste PC.',
  planilhaPdf: 'Esta planilha é grande demais para virar PDF. Escolha menos abas.',
  estrutura: 'Este arquivo tem uma estrutura inválida.',
} as const;

/** Teto de bytes do arquivo de ENTRADA, por formato (id de formatos.ts). */
export function tetoDeBytes(formato: string): number {
  switch (formato) {
    case 'pdf': return LIMITES.pdf.bytes;
    case 'docx': case 'odt': case 'pptx': case 'odp': case 'xlsx': case 'ods': case 'epub': return LIMITES.zip.bytes;
    case 'doc': case 'xls': return LIMITES.binarioAntigo.bytes;
    case 'txt': case 'md': case 'csv': case 'rtf': case 'html': return LIMITES.texto.bytes;
    case 'svg': return LIMITES.svg.bytes;
    default: return LIMITES.imagem.bytes;   // jpg png webp gif bmp tiff heic
  }
}

/** Lança GRANDE_DEMAIS (com a frase do formato) se o arquivo de entrada passa do teto. */
export function conferirTamanho(formato: string, bytes: number): void {
  const teto = tetoDeBytes(formato);
  if (bytes <= teto) return;
  const ehImagem = teto === LIMITES.imagem.bytes && formato !== 'pdf';
  throw new ConvertError('GRANDE_DEMAIS', formato === 'pdf' ? FRASES_LIMITE.pdfGrande : ehImagem || formato === 'svg' ? FRASES_LIMITE.imagemGrande : FRASES_LIMITE.arquivoGrande(teto));
}

/** Lança PAGINAS_DEMAIS se passar do teto do modo (`imagem` = modos com imagem da página). */
export function conferirPaginas(paginas: number, modo: 'texto' | 'imagem'): void {
  const teto = LIMITES.paginas[modo];
  if (paginas > teto) throw new ConvertError('PAGINAS_DEMAIS', FRASES_LIMITE.paginasDemais(teto));
}

/**
 * Resolução efetiva de uma página: o dpi pedido, reduzido se a página passar de 16 MP.
 * Devolve também se reduziu (para o aviso DPI_REDUZIDO).
 */
export function dpiQueCabe(larguraPt: number, alturaPt: number, pedido: number = LIMITES.raster.dpiPadrao): { dpi: number; reduzido: boolean } {
  const pixels = (larguraPt / 72 * pedido) * (alturaPt / 72 * pedido);
  const teto = LIMITES.raster.megapixelsPorPagina * 1_000_000;
  if (!(pixels > teto)) return { dpi: pedido, reduzido: false };
  return { dpi: Math.max(1, Math.floor(pedido * Math.sqrt(teto / pixels))), reduzido: true };
}

/** O que fazer com uma imagem de entrada, pelas dimensões lidas do cabeçalho (antes de decodificar). */
export function decisaoImagem(largura: number, altura: number): 'ok' | 'reduzir' | 'recusar' {
  const mp = (largura * altura) / 1_000_000;
  if (!(largura > 0 && altura > 0) || mp > LIMITES.imagem.megapixelsRecusa) return 'recusar';
  return mp > LIMITES.imagem.megapixels ? 'reduzir' : 'ok';
}

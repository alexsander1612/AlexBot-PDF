/**
 * Decide se uma página precisa de OCR (C03, Íris; plano do Atlas 3.7). Puro: roda no node.
 * Regra: a página é "escaneada" quando tem menos de 20 caracteres de texto E uma imagem ocupa pelo menos 25% da
 * página E essa imagem é 80% ou mais da caixa que envolve as imagens da página (margem e textos curtos não contam).
 * Antes a conta era só sobre a área da página: uma página com uma foto e margens brancas (o caso do PDF gerado pelo
 * próprio app) ficava em 48% e não entrava no OCR, embora a tela já dissesse "parece escaneado".
 * O usuário pode forçar ('sempre') ou desligar ('nunca') em `OpcoesEntrada.ocr`.
 */
export const MIN_CARACTERES_COM_TEXTO = 20;
/** Fração da caixa das imagens que a maior imagem precisa cobrir (a "área" da regra é a das imagens, não a da folha). */
export const MIN_COBERTURA_DA_IMAGEM = 0.8;
/** Tamanho mínimo da imagem em relação à página: figura pequena (logo, selo) não manda a página para o OCR. */
export const MIN_COBERTURA_DA_PAGINA = 0.25;

export interface CaixaPagina { x: number; y: number; largura: number; altura: number }
export interface PaginaParaDetectar {
  largura: number; altura: number;
  itens: readonly { texto: string }[];
  imagens: readonly CaixaPagina[];
}

/** Caracteres visíveis (sem espaços) somados dos itens de texto. */
export function contarCaracteres(itens: readonly { texto: string }[]): number {
  let n = 0;
  for (const i of itens) n += (typeof i?.texto === 'string' ? i.texto : '').replace(/\s+/g, '').length;
  return n;
}

/** Recorte de uma caixa à página. Null se não sobra área. */
function recortar(c: CaixaPagina, largura: number, altura: number): { x0: number; y0: number; x1: number; y1: number } | null {
  const x0 = Math.max(0, c.x), y0 = Math.max(0, c.y);
  const x1 = Math.min(largura, c.x + c.largura), y1 = Math.min(altura, c.y + c.altura);
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

/** Maior fração da página coberta por UMA imagem (recortada na página). 0 a 1. */
export function coberturaDaMaiorImagem(p: PaginaParaDetectar): number {
  const area = p.largura * p.altura;
  if (!(area > 0)) return 0;
  let maior = 0;
  for (const im of p.imagens) {
    const r = recortar(im, p.largura, p.altura);
    if (r) maior = Math.max(maior, ((r.x1 - r.x0) * (r.y1 - r.y0)) / area);
  }
  return Math.min(1, maior);
}

/**
 * Fração da área das IMAGENS que a maior imagem ocupa. A caixa é a que envolve todas as imagens da página (margem
 * branca e textos, inclusive número de página no rodapé, não entram na conta). 0 a 1.
 */
export function coberturaDoConteudo(p: PaginaParaDetectar): number {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const im of p.imagens) {
    const r = recortar(im, p.largura, p.altura);
    if (!r) continue;
    x0 = Math.min(x0, r.x0); y0 = Math.min(y0, r.y0); x1 = Math.max(x1, r.x1); y1 = Math.max(y1, r.y1);
  }
  if (!(x1 > x0 && y1 > y0)) return 0;
  const caixa = (x1 - x0) * (y1 - y0);
  let maior = 0;
  for (const im of p.imagens) {
    const r = recortar(im, p.largura, p.altura);
    if (r) maior = Math.max(maior, ((r.x1 - r.x0) * (r.y1 - r.y0)) / caixa);
  }
  return Math.min(1, maior);
}

export function precisaDeOcr(p: PaginaParaDetectar, modo: 'auto' | 'sempre' | 'nunca' = 'auto'): boolean {
  if (modo === 'nunca') return false;
  if (modo === 'sempre') return true;
  return contarCaracteres(p.itens) < MIN_CARACTERES_COM_TEXTO
    && coberturaDaMaiorImagem(p) >= MIN_COBERTURA_DA_PAGINA
    && coberturaDoConteudo(p) >= MIN_COBERTURA_DA_IMAGEM;
}

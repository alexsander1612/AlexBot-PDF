/**
 * Fase C (correção 3, Bento): JUNTAR PDFs (WORKER). Recebe os PDFs já convertidos, em ordem, e devolve um PDF só
 * (@cantoo/pdf-lib). Confere os tetos ANTES de copiar páginas, cede a vez a cada parte e checa o cancelamento.
 * Usado pelo núcleo do worker quando o 'iniciar' traz `partes` (nucleo.ts).
 */
import { PDFDocument } from '@cantoo/pdf-lib';
import { ConvertError } from '../erros.ts';
import { FRASES_JUNTAR, TETO_JUNTAR_BYTES, TETO_JUNTAR_PAGINAS } from './juntar-tetos.ts';

export interface CtxJuntar {
  conferir(): void;
  ceder(): Promise<void>;
  progresso(feito: number, total: number): void;
}
export interface OpcoesJuntar { tetoBytes?: number; tetoPaginas?: number }

export async function juntarPdfs(
  partes: readonly Uint8Array[], ctx: CtxJuntar, o: OpcoesJuntar = {},
): Promise<{ bytes: Uint8Array; paginas: number }> {
  const tetoBytes = o.tetoBytes ?? TETO_JUNTAR_BYTES;
  const tetoPaginas = o.tetoPaginas ?? TETO_JUNTAR_PAGINAS;
  let total = 0;
  for (const p of partes) total += p.length;
  if (total > tetoBytes) throw new ConvertError('GRANDE_DEMAIS', FRASES_JUNTAR.bytes);
  const saida = await PDFDocument.create({ updateMetadata: false });
  let paginas = 0;
  for (let i = 0; i < partes.length; i++) {
    ctx.conferir();
    let origem: PDFDocument;
    try {
      origem = await PDFDocument.load(partes[i], { updateMetadata: false });
    } catch {
      // a frase é nossa: o texto da biblioteca nunca sai (erros.ts)
      throw new ConvertError('INVALIDO', FRASES_JUNTAR.invalido);
    }
    paginas += origem.getPageCount();
    if (paginas > tetoPaginas) throw new ConvertError('PAGINAS_DEMAIS', FRASES_JUNTAR.paginas);
    const copiadas = await saida.copyPages(origem, origem.getPageIndices());
    for (const pagina of copiadas) saida.addPage(pagina);
    ctx.progresso(i + 1, partes.length);
    await ctx.ceder();
  }
  ctx.conferir();
  const bytes = await saida.save();
  return { bytes, paginas };
}

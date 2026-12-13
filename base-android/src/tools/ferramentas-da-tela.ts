// Aba Ferramentas (Prisma, paridade com o protótipo aprovado, fase-c-visual 6.7): separa as conversões, que
// viram as duas teclas de destaque, das outras ferramentas, que formam a grade. Pura (sem React), para o teste.
// Os códigos 01 a 06 seguem a ordem do protótipo e são só decoração (aria-hidden na tela).

/** Ids das duas rotas de conversão (src/tools/convert/rotas.ts), na ordem em que aparecem no destaque. */
export const IDS_DE_CONVERSAO: readonly string[] = ['converter', 'para-pdf'];

/** Código decorativo de cada ferramenta da grade, na ordem do protótipo (Organizar, Juntar, Dividir, Imagens, Comprimir, Proteger). */
export const CODIGO_DA_FERRAMENTA: Readonly<Record<string, string>> = {
  organize: '01', merge: '02', split: '03', images: '04', compress: '05', protect: '06',
};

export function codigoDaFerramenta(id: string): string {
  return CODIGO_DA_FERRAMENTA[id] ?? '';
}

/** Separa a lista de ferramentas pelo id, mantendo a ordem que já vem do registro. */
export function separarFerramentas<T extends { id: string }>(lista: readonly T[]): { conversao: T[]; outras: T[] } {
  return {
    conversao: lista.filter(t => IDS_DE_CONVERSAO.includes(t.id)),
    outras: lista.filter(t => !IDS_DE_CONVERSAO.includes(t.id)),
  };
}

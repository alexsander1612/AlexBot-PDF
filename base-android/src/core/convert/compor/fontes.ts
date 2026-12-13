/**
 * Fase C (C07, Bento): fontes do motor de composição (WORKER). Puro: roda no worker e no node.
 *
 *  - Texto que cabe em WinAnsi e não pede Calibri → as 12 fontes padrão do PDF (Helvetica, Times, Courier, com
 *    negrito e itálico). Não embute nada.
 *  - Calibri (ou Carlito) → Carlito (OFL), embutida com SUBSET (só os glifos usados entram).
 *  - Texto fora do WinAnsi (que não é Calibri) → também Carlito (cobre latim estendido, grego, cirílico, vietnamita).
 *    Se a Carlito não puder ser carregada, cai na padrão e troca o que não cabe por '?' (aviso FONTE_TROCADA).
 *
 * As fontes vêm de `ctx.fonte` (o app lê `fonts/`; o teste lê o disco). Nada de rede aqui.
 */
import { StandardFonts } from '@cantoo/pdf-lib';
import type { PDFDocument, PDFFont } from '@cantoo/pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { isWinAnsi, winAnsiSafe } from '../../pdf/winansi.ts';
import { FONTES_CARLITO } from '../../fontes-app.ts';
import type { Ctx, Familia } from '../contrato.ts';
import { foiCancelado } from '../erros.ts';

export interface EstiloTexto { familia: Familia; negrito: boolean; italico: boolean; calibri: boolean }

export interface Fontes {
  /** Fonte escolhida e o texto que sai com ela (já sem o que a fonte não desenha). */
  escolher(texto: string, estilo: EstiloTexto): Promise<{ font: PDFFont; texto: string }>;
  /** Largura em pontos (com cache por fonte, tamanho e texto). */
  medir(font: PDFFont, tamanho: number, texto: string): number;
}

const PADRAO: Record<Familia, [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
  'sem-serifa': [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  serifa: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  mono: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
};
/** Nomes dos quatro arquivos da Carlito empacotados em `fonts/` (lista única em fontes-app.ts, sem pdf-lib). */
const CARLITO = FONTES_CARLITO;
const indice = (negrito: boolean, italico: boolean) => (negrito ? 1 : 0) + (italico ? 2 : 0);

/** Nome do documento original que pede a Carlito (Calibri e seu equivalente métrico). */
export const PEDE_CARLITO = /calibri|carlito/i;

/**
 * Folga na medida das fontes padrão (não embutidas): cada visualizador substitui Helvetica/Times/Courier por uma
 * fonte própria, e as larguras dela diferem um pouco (medido: até 0,5 %). A quebra usa 1,2 % a mais, para que a
 * linha caiba na margem em qualquer um deles. As fontes embutidas (Carlito) medem exato.
 */
export const FOLGA_PADRAO = 1.012;

export function criarFontes(doc: PDFDocument, ctx: Ctx): Fontes {
  const padrao = new Map<string, Promise<PDFFont>>();
  const padroes = new WeakSet<PDFFont>();
  const embutidas = new Map<number, Promise<PDFFont | null>>();
  let avisado = false;
  let carlitoFalhou = false;
  const medidas = new WeakMap<PDFFont, Map<string, number>>();

  const padraoPara = (estilo: EstiloTexto): Promise<PDFFont> => {
    const chave = `${estilo.familia}|${indice(estilo.negrito, estilo.italico)}`;
    let p = padrao.get(chave);
    if (!p) {
      p = doc.embedFont(PADRAO[estilo.familia][indice(estilo.negrito, estilo.italico)]).then(f => { padroes.add(f); return f; });
      padrao.set(chave, p);
    }
    return p;
  };

  const carlito = async (negrito: boolean, italico: boolean): Promise<PDFFont | null> => {
    if (carlitoFalhou) return null;
    const i = indice(negrito, italico);
    let p = embutidas.get(i);
    if (!p) {
      p = (async () => {
        try {
          const bytes = await ctx.fonte(CARLITO[i]);
          doc.registerFontkit(fontkit);
          return await doc.embedFont(bytes, { subset: true });
        } catch (e) {
          if (foiCancelado(e)) throw e;
          carlitoFalhou = true;
          if (!avisado) { avisado = true; ctx.aviso('FONTE_TROCADA'); }
          return null;
        }
      })();
      embutidas.set(i, p);
    }
    return p;
  };

  return {
    async escolher(texto, estilo) {
      const fora = !isWinAnsi(texto);
      if (estilo.calibri || fora) {
        const f = await carlito(estilo.negrito, estilo.italico);
        if (f) return { font: f, texto };
      }
      if (fora) {
        if (!avisado) { avisado = true; ctx.aviso('FONTE_TROCADA'); }
        return { font: await padraoPara(estilo), texto: winAnsiSafe(texto, '?') };
      }
      return { font: await padraoPara(estilo), texto };
    },
    medir(font, tamanho, texto) {
      let m = medidas.get(font);
      if (!m) { m = new Map(); medidas.set(font, m); }
      const chave = `${tamanho}\u0000${texto}`;
      let v = m.get(chave);
      if (v === undefined) {
        if (m.size > 50_000) m.clear();
        v = font.widthOfTextAtSize(texto, tamanho);
        if (padroes.has(font)) v *= FOLGA_PADRAO;
        m.set(chave, v);
      }
      return v;
    },
  };
}

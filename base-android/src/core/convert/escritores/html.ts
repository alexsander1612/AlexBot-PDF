/**
 * Fase C (C05, Nina): escritor de HTML. Forma: fluxo. Um arquivo só, UTF-8, CSS mínimo embutido, imagens em
 * `data:` (o arquivo abre sozinho, sem pasta). Todo texto e todo atributo saem escapados. O HTML é também XML bem
 * formado depois de tirar o DOCTYPE (elementos vazios fechados com ` />`), o que permite conferir com o leitor XML.
 */
import type { Ctx, Escritor, OpcoesSaida, Saida } from '../contrato.ts';
import type { DocModel, ImagemDoc } from '../modelo.ts';
import { escaparAtributo, escaparTexto } from '../xml/escrever.ts';
import { base64, Gravacao, fluxoDe, papeis, tituloDoc } from './comum.ts';
import { blocosHtml } from './xhtml.ts';

const CSS = 'body{font-family:sans-serif;line-height:1.5;max-width:42em;margin:2em auto;padding:0 1em;color:#111}'
  + 'table{border-collapse:collapse}td,th{border:1px solid #888;padding:.3em .5em;vertical-align:top}'
  + 'pre{background:#f4f4f4;padding:.6em;overflow:auto;white-space:pre-wrap}'
  + 'img{max-width:100%;height:auto}.quebra{break-before:page}';

/** Idioma só com letras, hífen e algarismos (BCP 47 simples). Qualquer outra coisa vira pt-BR. */
export function idiomaSeguro(s: string | undefined): string {
  return s && /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(s) ? s : 'pt-BR';
}

export const escritor: Escritor = {
  formato: 'html',
  aceita: ['fluxo'],
  async escrever(doc: DocModel, _opcoes: OpcoesSaida, ctx: Ctx, saida: Saida): Promise<void> {
    const { blocos } = fluxoDe(doc);
    const titulo = tituloDoc(doc, ctx);
    const idioma = idiomaSeguro(doc.meta.idioma);
    const g = new Gravacao(saida.arquivo(`${ctx.nomeBase}.html`, 'text/html'), ctx);
    await g.s('<!DOCTYPE html>\n'
      + `<html lang="${escaparAtributo(idioma)}">\n<head>\n<meta charset="utf-8" />\n`
      + `<title>${escaparTexto(titulo)}</title>\n<style>${CSS}</style>\n</head>\n<body>\n`);
    const src = (img: ImagemDoc): string => `data:${img.mime};base64,${base64(img.bytes)}`;
    await blocosHtml(g, papeis(blocos, ctx), ctx, doc, src, 0, true);
    await g.s('</body>\n</html>\n');
    await g.fechar();
  },
};

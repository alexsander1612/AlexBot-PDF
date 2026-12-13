/**
 * Fase C (C07, Bento): ESCRITOR 'pdf' (WORKER). fluxo → PDF e fixo → PDF, sobre @cantoo/pdf-lib + fontkit.
 * Registrado em registro.ts. Planilha não é aceita: o adaptador a transforma em fluxo antes (uma aba = um título
 * + uma tabela). Grava em blocos de 256 KB pelo `saida` (contrapressão do núcleo). Sinaliza a etapa 'Gravando'
 * logo antes de montar os bytes finais (o `pdf.save()` é a parte que demora).
 */
import { PDFDocument } from '@cantoo/pdf-lib';
import type { Ctx, DocModel, Escritor, OpcoesSaida, Saida } from '../contrato.ts';
import { ConvertError } from '../erros.ts';
import { criarFontes } from './fontes.ts';
import { comporFixo } from './fixo.ts';
import { comporFluxo } from './fluxo.ts';
import type { Motor } from './desenho.ts';
import { limparTexto } from './itens.ts';

const TAM_BLOCO = 256 * 1024;

export const escritor: Escritor = {
  formato: 'pdf',
  aceita: ['fluxo', 'fixo'],
  async escrever(doc: DocModel, _opcoes: OpcoesSaida, ctx: Ctx, saida: Saida): Promise<void> {
    const conteudo = doc.conteudo;
    const pdf = await PDFDocument.create({ updateMetadata: false });
    if (doc.meta.titulo) pdf.setTitle(limparTexto(doc.meta.titulo).slice(0, 300));
    const motor: Motor = { pdf, ctx, fontes: criarFontes(pdf, ctx), doc, imgs: new Map() };
    let paginas: number;
    if (conteudo.forma === 'fluxo') paginas = await comporFluxo(motor, conteudo.pagina, conteudo.blocos);
    else if (conteudo.forma === 'fixo') paginas = await comporFixo(motor, conteudo.paginas);
    else throw new ConvertError('INTERNO');
    ctx.paginas(paginas);
    ctx.gravando?.();
    const bytes = await pdf.save();
    const arq = saida.arquivo(`${ctx.nomeBase}.pdf`, 'application/pdf');
    for (let i = 0; i < bytes.length; i += TAM_BLOCO) {
      ctx.conferir();
      await arq.escrever(bytes.subarray(i, Math.min(bytes.length, i + TAM_BLOCO)));
    }
    await arq.fechar();
  },
};

/**
 * Fase C (C12, Nina): leitor de EPUB → DocModel 'fluxo'. Próprio. RODA NO WORKER.
 *
 * Cadeia: ZIP com a guarda (zip/guarda.ts, expansão contada) → META-INF/container.xml → OPF (pacote) → capítulos na
 * ORDEM DO SPINE → leitor HTML (html.ts). Imagens internas (JPEG e PNG) entram no modelo; as demais viram aviso.
 *
 * - Com META-INF/encryption.xml (DRM ou cifragem) recusa com PROTEGIDO, antes de ler qualquer capítulo.
 * - Caminho com `..`, absoluto ou com esquema no container ou no manifesto: INVALIDO (o livro inteiro).
 * - Imagem de capítulo que sai da raiz do pacote (`../../x.png`) não é lida: aviso RECURSO_EXTERNO_IGNORADO.
 * - Nada é buscado fora do arquivo. Scripts e marcas perigosas são tratados pelo leitor HTML.
 * - Título e idioma vêm de dc:title e dc:language do OPF. Capítulos são separados por quebra de página.
 */
import type { Bloco, Ctx, DocModel, ImagemDoc, Leitor, OpcoesEntrada } from '../contrato.ts';
import type { ResolverImagem } from './comum-web.ts';
import { ConvertError, ehConvertError } from '../erros.ts';
import { conferirTamanho, LIMITES } from '../limites.ts';
import { docVazio, PAGINA_A4 } from '../modelo.ts';
import { reconhecer } from '../formatos.ts';
import { abrirZip, resolverNoPacote } from '../zip/ler.ts';
import type { ArquivoZip } from '../zip/ler.ts';
import { atributo, elemento, elementos, lerXml, textoDe } from '../xml/sax.ts';
import type { No } from '../xml/sax.ts';
import { caminhoSeguro, decodificarTexto, ehJpegOuPng, imagemDeDados } from './comum-web.ts';
import { decodificarMarcado, htmlParaBlocos } from './html.ts';

/** Tipos de arquivo do manifesto que são capítulos de texto. Os demais (CSS, fontes) são ignorados. */
const TIPOS_CAPITULO = new Set(['application/xhtml+xml', 'text/html']);
/** Lança INVALIDO: o EPUB não tem a estrutura esperada (container, manifesto ou spine). */
function invalido(): never { throw new ConvertError('INVALIDO'); }

/** Lê um XML do pacote: confere o tamanho máximo da parte, cede o processador entre as leituras e decodifica o texto (UTF-8 ou Windows-1252). */
function xmlDe(zip: ArquivoZip, caminho: string, ctx: Ctx): No {
  const bytes = zip.ler(caminho, { maximo: LIMITES.zip.parteXml, conferir: () => ctx.conferir() });
  return lerXml(decodificarTexto(bytes));
}

/** Imagem de um capítulo: só dentro do pacote; o que não puder ser lido vira aviso, sem quebrar o livro. */
function resolverCapitulo(zip: ArquivoZip, capitulo: string, ctx: Ctx, imagens: Map<string, ImagemDoc>): ResolverImagem {
  return async (src: string): Promise<ImagemDoc | undefined> => {
    const s = src.trim();
    if (s.startsWith('data:')) return imagemDeDados(s, ctx, imagens);
    if (s === '') return undefined;
    let caminho: string;
    try { caminho = resolverNoPacote(capitulo, s); }
    catch { ctx.aviso('RECURSO_EXTERNO_IGNORADO'); return undefined; }
    if (!zip.tem(caminho)) { ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return undefined; }
    let bytes: Uint8Array;
    try { bytes = zip.ler(caminho, { maximo: LIMITES.imagem.bytes, conferir: () => ctx.conferir() }); }
    catch (err) {
      if (ehConvertError(err) && err.codigo !== 'CANCELADO' && err.codigo !== 'SEM_MEMORIA') { ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return undefined; }
      throw err;
    }
    if (!ehJpegOuPng(bytes)) { ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return undefined; }
    let img: ImagemDoc;
    try { img = await ctx.imagem(bytes); }
    catch (err) {
      if (ehConvertError(err) && (err.codigo === 'NAO_SUPORTADO' || err.codigo === 'INVALIDO')) { ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return undefined; }
      throw err;
    }
    imagens.set(img.id, img);
    return img;
  };
}

/** Leitor de EPUB. Como faz: recusa o livro protegido (encryption.xml), acha o pacote pelo container, segue a ordem da spine pelo manifesto e converte cada capítulo com o leitor de HTML, na ordem do livro. */
export const leitor: Leitor = {
  formato: 'epub',
  reconhece: (inicio, nome) => reconhecer(inicio, nome) === 'epub',
  async ler(bytes: Uint8Array, _opcoes: OpcoesEntrada, ctx: Ctx): Promise<DocModel> {
    conferirTamanho('epub', bytes.length);
    ctx.conferir();
    const zip = abrirZip(bytes);
    if (zip.tem('META-INF/encryption.xml')) throw new ConvertError('PROTEGIDO');
    if (!zip.tem('META-INF/container.xml')) invalido();

    // container → pacote (OPF)
    const container = xmlDe(zip, 'META-INF/container.xml', ctx);
    const raizes = elemento(container, 'rootfiles');
    if (!raizes) invalido();
    const pacotes = elementos(raizes, 'rootfile');
    const rf = pacotes.find(x => atributo(x, 'media-type') === 'application/oebps-package+xml') ?? pacotes[0];
    if (!rf) invalido();
    const fullPath = atributo(rf, 'full-path') ?? '';
    const opfPath = caminhoSeguro(fullPath);                   // relativo à raiz; '..', absoluto ou esquema: INVALIDO
    if (!zip.tem(opfPath)) invalido();
    const opf = xmlDe(zip, opfPath, ctx);

    // metadados
    const metadados = elemento(opf, 'metadata');
    const tituloNo = metadados ? elemento(metadados, 'title') : undefined;
    const idiomaNo = metadados ? elemento(metadados, 'language') : undefined;
    const titulo = tituloNo ? textoDe(tituloNo).replace(/\s+/g, ' ').trim() : '';
    const idioma = idiomaNo ? textoDe(idiomaNo).trim() : '';

    // manifesto: id → caminho dentro do pacote e tipo
    const manifesto = elemento(opf, 'manifest');
    if (!manifesto) invalido();
    const itens = new Map<string, { caminho: string; tipo: string }>();
    for (const it of elementos(manifesto, 'item')) {
      const id = atributo(it, 'id');
      const href = atributo(it, 'href');
      if (id === undefined || href === undefined) continue;
      caminhoSeguro(href);                                     // manifesto com '..' recusa o livro inteiro
      itens.set(id, { caminho: resolverNoPacote(opfPath, href), tipo: atributo(it, 'media-type') ?? '' });
    }

    // spine: a ordem de leitura
    const spine = elemento(opf, 'spine');
    if (!spine) invalido();
    const capitulos: string[] = [];
    for (const r of elementos(spine, 'itemref')) {
      const idref = atributo(r, 'idref');
      const it = idref !== undefined ? itens.get(idref) : undefined;
      if (!it || !TIPOS_CAPITULO.has(it.tipo)) { ctx.aviso('CONTEUDO_NAO_SUPORTADO'); continue; }
      capitulos.push(it.caminho);
    }

    // capítulos
    const imagens = new Map<string, ImagemDoc>();
    const blocos: Bloco[] = [];
    for (let k = 0; k < capitulos.length; k++) {
      ctx.conferir();
      await ctx.ceder();
      ctx.progresso(k, capitulos.length);
      const caminho = capitulos[k];
      if (!zip.tem(caminho)) { ctx.aviso('CONTEUDO_NAO_SUPORTADO'); continue; }
      const conteudo = zip.ler(caminho, { maximo: LIMITES.zip.parteXml, conferir: () => ctx.conferir() });
      const r = await htmlParaBlocos(decodificarMarcado(conteudo), ctx, resolverCapitulo(zip, caminho, ctx, imagens));
      if (blocos.length > 0 && r.blocos.length > 0) blocos.push({ tipo: 'quebra-pagina' });
      blocos.push(...r.blocos);
    }

    const doc = docVazio('fluxo');
    if (titulo !== '') doc.meta.titulo = titulo.slice(0, 300);
    if (idioma !== '') doc.meta.idioma = idioma.slice(0, 35);
    doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos };
    doc.imagens = imagens;
    return doc;
  },
};

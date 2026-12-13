/**
 * Fase C (C05, Nina): escritor de EPUB 3. Forma: fluxo. Um XHTML por título de nível 1 (o texto antes do primeiro
 * título vai num capítulo próprio); `nav.xhtml` com o sumário (`epub:type="toc"`); OPF com manifesto e espinha;
 * imagens em `OEBPS/imagens/`. `mimetype` é a primeira entrada, sem compressão. Os XHTML não têm DOCTYPE: o
 * leitor XML da casa recusa DOCTYPE, e o EPUB 3 não exige.
 */
import type { Ctx, Escritor, OpcoesSaida, Saida } from '../contrato.ts';
import type { Bloco, DocModel, ImagemDoc } from '../modelo.ts';
import { EscritorZip } from '../zip/escrever.ts';
import { escaparAtributo, escaparTexto } from '../xml/escrever.ts';
import { Acumulador, extensaoImagem, fluxoDe, imagensUsadas, papeis, textoDeTrechos, tituloDoc, emLinha } from './comum.ts';
import { blocosHtml } from './xhtml.ts';
import { idiomaSeguro } from './html.ts';

/** Codificador UTF-8: transforma os textos XHTML e OPF em bytes para o ZIP do EPUB. */
const codificador = new TextEncoder();

/** Capítulo do EPUB: o título (do nível 1) e os blocos que vão nele. */
interface Capitulo { titulo: string; blocos: Bloco[] }

/** Divide os blocos de topo em capítulos, um por título de nível 1. */
export function capitulosDe(blocos: Bloco[]): Capitulo[] {
  const caps: Capitulo[] = [];
  let atual: Capitulo = { titulo: '', blocos: [] };
  for (const b of blocos) {
    if (b.tipo === 'titulo' && b.nivel === 1) {
      if (atual.blocos.length) caps.push(atual);
      atual = { titulo: emLinha(textoDeTrechos(b.trechos)), blocos: [b] };
    } else {
      atual.blocos.push(b);
    }
  }
  if (atual.blocos.length || caps.length === 0) caps.push(atual);
  return caps;
}

/** Identificador único do livro no formato urn:uuid, feito de 16 bytes aleatórios (crypto.getRandomValues) em hexadecimal, gerado a cada exportação. */
function uuid(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  let s = '';
  for (const v of b) s += v.toString(16).padStart(2, '0');
  return `urn:uuid:${s}`;
}

/** Escritor de EPUB 3. Como faz: divide o corpo em capítulos, gera o sumário (nav), o OPF (manifesto e espinha) e o container; grava tudo num ZIP com mimetype primeiro e sem compactação; as imagens vão em OEBPS/imagens com armazenamento sem compressão. */
export const escritor: Escritor = {
  formato: 'epub',
  aceita: ['fluxo'],
  async escrever(doc: DocModel, _opcoes: OpcoesSaida, ctx: Ctx, saida: Saida): Promise<void> {
    const { blocos } = fluxoDe(doc);
    const corpo = papeis(blocos, ctx);
    const titulo = tituloDoc(doc, ctx);
    const idioma = idiomaSeguro(doc.meta.idioma);
    const imgs = imagensUsadas(corpo, doc);
    const caminhos = new Map<string, string>();
    imgs.forEach((img, i) => caminhos.set(img.id, `imagens/imagem-${i + 1}.${extensaoImagem(img)}`));
    const src = (img: ImagemDoc): string => caminhos.get(img.id) ?? '';

    const caps = capitulosDe(corpo);
    const xhtmlCaps: { nome: string; titulo: string; texto: string }[] = [];
    for (let i = 0; i < caps.length; i++) {
      const acc = new Acumulador();
      await blocosHtml(acc, caps[i].blocos, ctx, doc, src, 0, true);
      const tituloCap = caps[i].titulo || titulo;
      const nome = `capitulo-${i + 1}.xhtml`;
      xhtmlCaps.push({
        nome,
        titulo: tituloCap,
        texto: `<?xml version="1.0" encoding="utf-8"?>\n`
          + `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escaparAtributo(idioma)}" lang="${escaparAtributo(idioma)}">\n`
          + `<head>\n<meta charset="utf-8" />\n<title>${escaparTexto(tituloCap)}</title>\n</head>\n<body>\n`
          + `${acc.texto()}</body>\n</html>\n`,
      });
    }

    const nav = `<?xml version="1.0" encoding="utf-8"?>\n`
      + `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escaparAtributo(idioma)}" lang="${escaparAtributo(idioma)}">\n`
      + `<head>\n<meta charset="utf-8" />\n<title>Sumário</title>\n</head>\n<body>\n`
      + `<nav epub:type="toc" id="toc">\n<h1>Sumário</h1>\n<ol>\n`
      + xhtmlCaps.map(c => `<li><a href="${escaparAtributo(c.nome)}">${escaparTexto(c.titulo)}</a></li>\n`).join('')
      + `</ol>\n</nav>\n</body>\n</html>\n`;

    const agora = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const manifesto = xhtmlCaps.map((c, i) => `<item id="cap-${i + 1}" href="${escaparAtributo(c.nome)}" media-type="application/xhtml+xml" />\n`).join('')
      + imgs.map((img, i) => `<item id="img-${i + 1}" href="${escaparAtributo(caminhos.get(img.id) ?? '')}" media-type="${img.mime}" />\n`).join('');
    const espinha = xhtmlCaps.map((_, i) => `<itemref idref="cap-${i + 1}" />\n`).join('');
    const opf = `<?xml version="1.0" encoding="utf-8"?>\n`
      + `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id-livro" xml:lang="${escaparAtributo(idioma)}">\n`
      + `<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n`
      + `<dc:identifier id="id-livro">${escaparTexto(uuid())}</dc:identifier>\n`
      + `<dc:title>${escaparTexto(titulo)}</dc:title>\n`
      + `<dc:language>${escaparTexto(idioma)}</dc:language>\n`
      + `<meta property="dcterms:modified">${agora}</meta>\n`
      + `</metadata>\n<manifest>\n`
      + `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />\n`
      + manifesto
      + `</manifest>\n<spine>\n${espinha}</spine>\n</package>\n`;
    const container = `<?xml version="1.0" encoding="UTF-8"?>\n`
      + `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n`
      + `<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" /></rootfiles>\n</container>\n`;

    const zip = await EscritorZip.criar(saida.arquivo(`${ctx.nomeBase}.epub`, 'application/epub+zip'), {
      mimetype: 'application/epub+zip',
      conferir: () => ctx.conferir(),
    });
    await zip.adicionar('META-INF/container.xml', codificador.encode(container));
    await zip.adicionar('OEBPS/content.opf', codificador.encode(opf));
    await zip.adicionar('OEBPS/nav.xhtml', codificador.encode(nav));
    for (const c of xhtmlCaps) await zip.adicionar(`OEBPS/${c.nome}`, codificador.encode(c.texto));
    for (const img of imgs) await zip.adicionar(`OEBPS/${caminhos.get(img.id) ?? ''}`, img.bytes, { armazenar: true });
    await zip.fechar();
  },
};

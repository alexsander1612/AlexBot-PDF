/**
 * Fase C (C13, Flora): leitor de PPTX (OOXML do PowerPoint 2007 em diante) → DocModel de forma 'fixo'.
 *
 * Lê ppt/presentation.xml (tamanho do slide e ordem: sldIdLst), cada slide, o layout e o mestre (herança de
 * posição, fundo, cor de tema e mapa de cores), ppt/theme e as relações de imagem. Notas são ignoradas.
 *
 * Segurança: o XML passa pelo leitor próprio (recusa DOCTYPE/ENTITY, profundidade 256); relações externas
 * (URL) são ignoradas; caminho que sai do pacote vira aviso; imagens só entram pelo ctx.imagem; arquivo
 * cifrado é recusado como PROTEGIDO; macros (vbaProject) nunca são lidas.
 *
 * Simplificações assumidas (o aviso SLIDE_SIMPLIFICADO vale para o documento todo): formas, gráficos, tabelas,
 * SmartArt e conectores viram aviso CONTEUDO_NAO_SUPORTADO; hiperlinks viram só o texto; alinhamento de
 * parágrafo, âncora do texto e recorte de imagem (srcRect) não são lidos; fundo com imagem só do próprio slide.
 */
import type { Caixa, Ctx, Leitor, Pagina, PaginaFixa, RGB, Trecho, ImagemPosta, IdImagem } from '../contrato.ts';
import { foiCancelado } from '../erros.ts';
import { abrirZip, resolverNoPacote } from '../zip/ler.ts';
import type { ArquivoZip } from '../zip/ler.ts';
import { atributo, elemento, elementos, lerXml, nomeLocal, textoDe } from '../xml/sax.ts';
import type { No } from '../xml/sax.ts';
import { buscar, corHex, emuPt, ligadoOoxml, numeroOu } from './comum-word.ts';
import {
  SLIDE_PADRAO, caixaDe, conferirQuantidade, fundoCor, imagemDeRel, imagemPosta, invalido, montarDoc, novoAcervo,
  recusarOle, rotacaoDe, temTexto, textoUtf8, trecho,
} from './comum-slide.ts';
import type { Acervo, Props, Rel, Retangulo, Rotacao } from './comum-slide.ts';

/** Transformação de grupo (unidades EMU): x' = dx + sx·x. */
interface Transf { dx: number; dy: number; sx: number; sy: number }
/** Transformação neutra: nenhum deslocamento e escala 1 (ponto de partida do slide). */
const IDENTIDADE: Transf = { dx: 0, dy: 0, sx: 1, sy: 1 };
/** Unidades do OOXML: rotação em 60 000 por grau; tamanho de fonte (sz) em centésimos de ponto; escala de fonte em milésimos de por cento (100 000 = 100%). */
const UNIDADES_ROTACAO = 60000;
const CENTESIMOS_POR_PONTO = 100;
const ESCALA_FONTE_CHEIA = 100000;
/** Menor escala de fonte aceita (10%), quando o slide encolhe o texto. */
const MIN_FATOR_FONTE = 0.1;
/** Margens internas padrão da caixa de texto, em EMU: 0,1 pol. nas laterais e 0,05 pol. em cima e embaixo. */
const INSET_PADRAO_LATERAL_EMU = 91440;
const INSET_PADRAO_VERTICAL_EMU = 45720;
/** Menor lado de caixa aceito (pt), para a caixa não sumir quando as margens a comem. */
const MIN_CAIXA_PT = 1;

/** Cor de esquema (dk1, accent1, bg1...) já resolvida pelo mapa do mestre. */
type Cor = (nome: string) => RGB | undefined;

/** Parte XML do pacote: caminho, árvore lida e relações (id para alvo). */
interface Parte { caminho: string; xml: No; rels: Map<string, Rel> }
/** O que um slide herda: o layout, o mestre e a função que resolve cor de esquema. */
interface Herdado { layout?: Parte; mestre?: Parte; cor: Cor }
/** Estado de uma leitura: pacote, contexto, acervo de imagens, partes já lidas (cache; null = ausente) e cores por mestre. */
interface Est { zip: ArquivoZip; ctx: Ctx; a: Acervo; partes: Map<string, Parte | null>; cores: Map<string, Cor> }
/** Caixas de texto e imagens colhidas de um slide. */
interface Saida { caixas: Caixa[]; imagens: ImagemPosta[] }

/** Mapa padrão do Office: bg1 → lt1, tx1 → dk1 etc. O mestre pode trocar (tema escuro). */
const MAPA_PADRAO: [string, string][] = [
  ['bg1', 'lt1'], ['tx1', 'dk1'], ['bg2', 'lt2'], ['tx2', 'dk2'],
  ['accent1', 'accent1'], ['accent2', 'accent2'], ['accent3', 'accent3'], ['accent4', 'accent4'],
  ['accent5', 'accent5'], ['accent6', 'accent6'], ['hlink', 'hlink'], ['folHlink', 'folHlink'],
];

/** Lê as relações de uma parte, no arquivo _rels ao lado dela. Sem arquivo, o mapa sai vazio. */
function relsDe(e: Est, caminho: string): Map<string, Rel> {
  const i = caminho.lastIndexOf('/');
  const caminhoRels = `${caminho.slice(0, i + 1)}_rels/${caminho.slice(i + 1)}.rels`;
  const mapa = new Map<string, Rel>();
  if (!e.zip.tem(caminhoRels)) return mapa;
  const raiz = lerXml(textoUtf8(e.zip.ler(caminhoRels, { conferir: e.ctx.conferir })));
  for (const r of elementos(raiz, 'Relationship')) {
    const id = atributo(r, 'Id'), alvo = atributo(r, 'Target');
    if (id !== undefined && alvo !== undefined) {
      mapa.set(id, { alvo, tipo: atributo(r, 'Type') ?? '', externo: atributo(r, 'TargetMode') === 'External' });
    }
  }
  return mapa;
}

/** Lê uma parte XML do pacote (com cache). Parte ausente → undefined; o resto do leitor segue sem ela. */
function parte(e: Est, caminho: string): Parte | undefined {
  if (e.partes.has(caminho)) return e.partes.get(caminho) ?? undefined;
  if (!e.zip.tem(caminho)) { e.partes.set(caminho, null); return undefined; }
  const xml = lerXml(textoUtf8(e.zip.ler(caminho, { conferir: e.ctx.conferir })));
  const p: Parte = { caminho, xml, rels: relsDe(e, caminho) };
  e.partes.set(caminho, p);
  return p;
}

/** Caminho de um alvo relativo à parte. Externo ou fora do pacote: undefined (vira aviso onde for usado). */
function caminhoDe(base: string, rel: Rel | undefined): string | undefined {
  if (!rel || rel.externo) return undefined;
  try { return resolverNoPacote(base, rel.alvo); } catch { return undefined; }
}

/** Primeira relação cujo tipo termina em /fim (por exemplo slideLayout, slideMaster ou theme). */
function relDoTipo(p: Parte, fim: string): Rel | undefined {
  for (const r of p.rels.values()) if (r.tipo.endsWith(`/${fim}`)) return r;
  return undefined;
}

/** Id da relação de um sldId (o atributo r:id; o `id` numérico não conta). */
function ridDe(no: No): string | undefined {
  const k = Object.keys(no.atributos).find(c => c !== 'id' && nomeLocal(c) === 'id');
  return k !== undefined ? no.atributos[k] : undefined;
}

/** Tamanho do slide (sldSz, em EMU, convertido para pontos). Sem tamanho válido, vale o 16:9 padrão. */
function tamanhoDoSlide(pres: No): Pagina {
  const s = elemento(pres, 'sldSz');
  const cx = numeroOu(s ? atributo(s, 'cx') : undefined, 0), cy = numeroOu(s ? atributo(s, 'cy') : undefined, 0);
  return cx > 0 && cy > 0 ? { largura: emuPt(cx), altura: emuPt(cy) } : SLIDE_PADRAO;
}

/** Título do docProps/core.xml. Erro que não seja cancelamento vira ausência de título (metadado opcional). */
function tituloDoCore(e: Est): string | undefined {
  if (!e.zip.tem('docProps/core.xml')) return undefined;
  try {
    const raiz = lerXml(textoUtf8(e.zip.ler('docProps/core.xml', { conferir: e.ctx.conferir })));
    const t = elemento(raiz, 'title');
    const s = t ? textoDe(t).trim() : '';
    return s || undefined;
  } catch (err) {
    if (foiCancelado(err)) throw err;
    return undefined;       // metadado opcional: nunca impede a conversão
  }
}

/** Cor de um elemento de preenchimento (srgbClr direto ou schemeClr). */
function corDePreench(no: No, cor: Cor): RGB | undefined {
  const s = elemento(no, 'srgbClr');
  if (s) return corHex(atributo(s, 'val'));
  const c = elemento(no, 'schemeClr');
  if (c) { const v = atributo(c, 'val'); return v !== undefined ? cor(v) : undefined; }
  return undefined;
}

/** Resolve nomes de cor de esquema: mapa do mestre (bg1 → lt1…) e depois as cores do tema. Cache por mestre. */
function corDoMestre(e: Est, mestre: Parte | undefined): Cor {
  const chave = mestre?.caminho ?? '';
  const pronta = e.cores.get(chave);
  if (pronta) return pronta;
  const cores = new Map<string, RGB>();
  const temaRel = mestre ? relDoTipo(mestre, 'theme') : undefined;
  const caminhoTema = mestre ? caminhoDe(mestre.caminho, temaRel) : undefined;
  const tema = caminhoTema ? parte(e, caminhoTema) : undefined;
  const esquema = tema ? buscar(tema.xml, 'clrScheme') : undefined;
  if (esquema) {
    for (const f of elementos(esquema)) {
      const sRgb = elemento(f, 'srgbClr'), sys = elemento(f, 'sysClr');
      const v = sRgb ? corHex(atributo(sRgb, 'val')) : sys ? corHex(atributo(sys, 'lastClr')) : undefined;
      if (v) cores.set(nomeLocal(f.nome), v);
    }
  }
  const mapa = new Map<string, string>(MAPA_PADRAO);
  const cm = mestre ? buscar(mestre.xml, 'clrMap') : undefined;
  if (cm) for (const k of Object.keys(cm.atributos)) mapa.set(nomeLocal(k), cm.atributos[k]);
  const cor: Cor = nome => cores.get(mapa.get(nome) ?? nome);
  e.cores.set(chave, cor);
  return cor;
}

/** Fundo de um slide, layout ou mestre. Como faz: cor sólida, a primeira cor de um gradiente, ou a imagem da relação embed; sem fundo, undefined. */
async function fundoDe(e: Est, p: Parte, cSld: No | undefined, cor: Cor): Promise<IdImagem | undefined> {
  const bg = cSld ? elemento(cSld, 'bg') : undefined;
  const bgPr = bg ? elemento(bg, 'bgPr') : undefined;
  if (!bgPr) return undefined;
  const solido = elemento(bgPr, 'solidFill');
  if (solido) { const c = corDePreench(solido, cor); return c ? fundoCor(e.a, c) : undefined; }
  const grad = elemento(bgPr, 'gradFill');
  if (grad) { const gs = buscar(grad, 'gs'); const c = gs ? corDePreench(gs, cor) : undefined; return c ? fundoCor(e.a, c) : undefined; }
  const blipFill = elemento(bgPr, 'blipFill');
  const blip = blipFill ? buscar(blipFill, 'blip') : undefined;
  const rid = blip ? atributo(blip, 'embed') : undefined;
  if (rid === undefined) return undefined;
  const img = await imagemDeRel(e.a, e.zip, p.caminho, p.rels.get(rid));
  return img?.id;
}

/** Transformação de um grupo (grpSpPr/xfrm): filhos em coordenadas do grupo viram coordenadas do slide. */
function transfDeGrupo(pai: Transf, xf: No): Transf {
  const off = elemento(xf, 'off'), ext = elemento(xf, 'ext'), cho = elemento(xf, 'chOff'), che = elemento(xf, 'chExt');
  if (!off || !ext || !cho || !che) return pai;
  const ox = numeroOu(atributo(off, 'x'), 0), oy = numeroOu(atributo(off, 'y'), 0);
  const ex = numeroOu(atributo(ext, 'cx'), 0), ey = numeroOu(atributo(ext, 'cy'), 0);
  const cx = numeroOu(atributo(cho, 'x'), 0), cy = numeroOu(atributo(cho, 'y'), 0);
  const chx = numeroOu(atributo(che, 'cx'), 0), chy = numeroOu(atributo(che, 'cy'), 0);
  const sx = chx > 0 ? ex / chx : 1, sy = chy > 0 ? ey / chy : 1;
  return { dx: pai.dx + pai.sx * (ox - cx * sx), dy: pai.dy + pai.sy * (oy - cy * sy), sx: pai.sx * sx, sy: pai.sy * sy };
}

/** Retângulo em pontos, já com a transformação do grupo. Sem posição ou tamanho zero: undefined. */
function retanguloDe(xf: No | undefined, t: Transf): Retangulo | undefined {
  if (!xf) return undefined;
  const off = elemento(xf, 'off'), ext = elemento(xf, 'ext');
  if (!off || !ext) return undefined;
  const x = numeroOu(atributo(off, 'x'), NaN), y = numeroOu(atributo(off, 'y'), NaN);
  const w = numeroOu(atributo(ext, 'cx'), NaN), h = numeroOu(atributo(ext, 'cy'), NaN);
  if (!(w > 0) || !(h > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  return { x: emuPt(t.dx + t.sx * x), y: emuPt(t.dy + t.sy * y), largura: emuPt(t.sx * w), altura: emuPt(t.sy * h) };
}

/** Rotação da caixa: rot (em 60 000 por grau) vira graus e cai para 0, 90, 180 ou 270. */
const rotacaoDoXfrm = (xf: No | undefined): Rotacao => rotacaoDe(numeroOu(xf ? atributo(xf, 'rot') : undefined, 0) / UNIDADES_ROTACAO);

/** Espaço reservado (ph) do slide: o do layout ou o do mestre que tem o mesmo idx ou o mesmo tipo. */
function phDe(sp: No): No | undefined {
  const nv = elemento(sp, 'nvSpPr');
  const pr = nv ? elemento(nv, 'nvPr') : undefined;
  return pr ? elemento(pr, 'ph') : undefined;
}
/** Tipo do espaço reservado: ctrTitle vira title; subTitle e obj viram body; os demais ficam como estão. */
function tipoPh(ph: No): string {
  const t = atributo(ph, 'type') ?? 'obj';
  return t === 'ctrTitle' ? 'title' : t === 'subTitle' || t === 'obj' ? 'body' : t;
}
/** Acha, numa árvore de layout ou mestre, o espaço reservado equivalente: primeiro pelo idx, depois pelo tipo. */
function acharPh(raiz: No, ph: No): No | undefined {
  const arvore = buscar(raiz, 'spTree');
  if (!arvore) return undefined;
  const candidatos = elementos(arvore, 'sp').filter(s => phDe(s) !== undefined);
  const idx = atributo(ph, 'idx');
  if (idx !== undefined) {
    const porIdx = candidatos.find(s => atributo(phDe(s) as No, 'idx') === idx);
    if (porIdx) return porIdx;
  }
  const tipo = tipoPh(ph);
  return candidatos.find(s => tipoPh(phDe(s) as No) === tipo);
}
/** Posição herdada de um espaço reservado: primeiro do layout, depois do mestre. */
function herdarPosicao(ph: No, h: Herdado, t: Transf): Retangulo | undefined {
  for (const nivel of [h.layout, h.mestre]) {
    if (!nivel) continue;
    const alvo = acharPh(nivel.xml, ph);
    const spPr = alvo ? elemento(alvo, 'spPr') : undefined;
    const r = retanguloDe(spPr ? elemento(spPr, 'xfrm') : undefined, t);
    if (r) return r;
  }
  return undefined;
}

/** Propriedades de texto de um rPr. Como faz: tamanho em centésimos de ponto vezes a escala de fonte; negrito, itálico, sublinhado, riscado, cor e fonte (fonte de tema, que começa com +, não entra). */
function propsDe(rp: No | undefined, cor: Cor, fator: number): Props {
  const p: Props = {};
  if (!rp) return p;
  const sz = numeroOu(atributo(rp, 'sz'), NaN);
  if (sz > 0) p.tamanho = (sz / CENTESIMOS_POR_PONTO) * fator;
  const b = atributo(rp, 'b'); if (b !== undefined) p.negrito = ligadoOoxml(b, true);
  const i = atributo(rp, 'i'); if (i !== undefined) p.italico = ligadoOoxml(i, true);
  const u = atributo(rp, 'u'); if (u !== undefined) p.sublinhado = u !== 'none';
  const st = atributo(rp, 'strike'); if (st !== undefined) p.riscado = st !== 'noStrike';
  const preench = elemento(rp, 'solidFill');
  if (preench) { const c = corDePreench(preench, cor); if (c) p.cor = c; }
  const lat = elemento(rp, 'latin');
  const face = lat ? atributo(lat, 'typeface') : undefined;
  if (face && !face.startsWith('+')) p.fonte = face;   // "+mn-lt" é referência ao tema: não guardamos
  return p;
}

/** Parágrafos → linhas (cada <a:br/> começa linha nova; parágrafo vazio vira linha de um trecho vazio). */
function linhasDoTexto(tx: No, cor: Cor, fator: number): Trecho[][] {
  const linhas: Trecho[][] = [];
  for (const par of elementos(tx, 'p')) {
    let atual: Trecho[] = [];
    for (const f of elementos(par)) {
      const nome = nomeLocal(f.nome);
      if (nome === 'r' || nome === 'fld') {
        const t = elemento(f, 't');
        const texto = t ? textoDe(t) : '';
        if (texto.length) atual.push(trecho(texto, propsDe(elemento(f, 'rPr'), cor, fator)));
      } else if (nome === 'br') {
        linhas.push(atual.length ? atual : [trecho('', {})]);
        atual = [];
      }
    }
    linhas.push(atual.length ? atual : [trecho('', {})]);
  }
  return linhas;
}

/** Caixa de texto ou forma. Como faz: sem texto útil, nada sai (espaço reservado vazio é ignorado); forma comum gera aviso CONTEUDO_NAO_SUPORTADO; a posição vem do próprio slide ou da herança, com as margens internas descontadas; a rotação entra na caixa. */
async function lerSp(e: Est, sp: No, t: Transf, h: Herdado, saida: Saida): Promise<void> {
  const nv = elemento(sp, 'nvSpPr');
  const cnv = nv ? elemento(nv, 'cNvSpPr') : undefined;
  const ph = phDe(sp);
  const txBox = cnv !== undefined && (atributo(cnv, 'txBox') === '1' || atributo(cnv, 'txBox') === 'true');
  const spPr = elemento(sp, 'spPr');
  const xf = spPr ? elemento(spPr, 'xfrm') : undefined;
  const geometria = spPr !== undefined && (elemento(spPr, 'prstGeom') !== undefined || elemento(spPr, 'custGeom') !== undefined);
  const tx = elemento(sp, 'txBody');
  const bp = tx ? elemento(tx, 'bodyPr') : undefined;
  const na = bp ? elemento(bp, 'normAutofit') : undefined;
  const fator = na ? Math.min(1, Math.max(MIN_FATOR_FONTE, numeroOu(atributo(na, 'fontScale'), ESCALA_FONTE_CHEIA) / ESCALA_FONTE_CHEIA)) : 1;
  const linhas = tx ? linhasDoTexto(tx, h.cor, fator) : [];
  const comTexto = temTexto(linhas);

  if (ph && !comTexto) return;                                        // espaço reservado vazio: nada a mostrar
  if (geometria && !ph && !txBox) e.ctx.aviso('CONTEUDO_NAO_SUPORTADO'); // forma: a geometria e o preenchimento não saem
  if (!comTexto) return;

  const r0 = retanguloDe(xf, t) ?? (ph ? herdarPosicao(ph, h, t) : undefined);
  if (!r0) { e.ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return; }
  const esq = emuPt(numeroOu(bp ? atributo(bp, 'lIns') : undefined, INSET_PADRAO_LATERAL_EMU));
  const dir = emuPt(numeroOu(bp ? atributo(bp, 'rIns') : undefined, INSET_PADRAO_LATERAL_EMU));
  const cima = emuPt(numeroOu(bp ? atributo(bp, 'tIns') : undefined, INSET_PADRAO_VERTICAL_EMU));
  const baixo = emuPt(numeroOu(bp ? atributo(bp, 'bIns') : undefined, INSET_PADRAO_VERTICAL_EMU));
  const r: Retangulo = {
    x: r0.x + esq, y: r0.y + cima,
    largura: Math.max(MIN_CAIXA_PT, r0.largura - esq - dir), altura: Math.max(MIN_CAIXA_PT, r0.altura - cima - baixo),
  };
  saida.caixas.push(caixaDe(r, linhas, rotacaoDoXfrm(xf)));
}

/** Imagem do slide: posição (com a transformação do grupo) e a imagem da relação embed. Sem imagem ou posição, aviso. */
async function lerPic(e: Est, pic: No, t: Transf, p: Parte, saida: Saida): Promise<void> {
  const spPr = elemento(pic, 'spPr');
  const r = retanguloDe(spPr ? elemento(spPr, 'xfrm') : undefined, t);
  const blip = buscar(pic, 'blip');
  const rid = blip ? atributo(blip, 'embed') : undefined;
  if (!r || rid === undefined) { e.ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return; }
  const img = await imagemDeRel(e.a, e.zip, p.caminho, p.rels.get(rid));
  if (img) saida.imagens.push(imagemPosta(img, r));
}

/** Percorre a árvore do slide. Como faz: caixa e imagem são lidas; grupo entra com a sua transformação; gráfico, tabela, conector, SmartArt e OLE viram aviso; o resto é ignorado. */
async function percorrer(e: Est, no: No, t: Transf, p: Parte, h: Herdado, saida: Saida): Promise<void> {
  for (const f of elementos(no)) {
    e.ctx.conferir();
    switch (nomeLocal(f.nome)) {
      case 'sp': await lerSp(e, f, t, h, saida); break;
      case 'pic': await lerPic(e, f, t, p, saida); break;
      case 'grpSp': {
        const pr = elemento(f, 'grpSpPr');
        const xf = pr ? elemento(pr, 'xfrm') : undefined;
        await percorrer(e, f, xf ? transfDeGrupo(t, xf) : t, p, h, saida);
        break;
      }
      case 'graphicFrame': case 'cxnSp': case 'contentPart': case 'AlternateContent':
        e.ctx.aviso('CONTEUDO_NAO_SUPORTADO');      // gráfico, tabela, SmartArt, conector, OLE: fora da V1
        break;
      default: break;                              // nvGrpSpPr, grpSpPr, extLst: nada a desenhar
    }
  }
}

/** Lê um slide. Como faz: resolve o layout e o mestre; o fundo vem do slide, senão do layout, senão do mestre; percorre as formas; devolve uma página fixa do tamanho do slide. */
async function lerSlide(e: Est, caminho: string, pagina: Pagina): Promise<PaginaFixa> {
  const sl = parte(e, caminho);
  if (!sl) invalido();
  const caminhoLayout = caminhoDe(sl.caminho, relDoTipo(sl, 'slideLayout'));
  const layout = caminhoLayout ? parte(e, caminhoLayout) : undefined;
  const caminhoMestre = layout ? caminhoDe(layout.caminho, relDoTipo(layout, 'slideMaster')) : undefined;
  const mestre = caminhoMestre ? parte(e, caminhoMestre) : undefined;
  const cor = corDoMestre(e, mestre);
  const h: Herdado = { layout, mestre, cor };

  const cSld = elemento(sl.xml, 'cSld');
  const fundo = (await fundoDe(e, sl, cSld, cor))
    ?? (layout ? await fundoDe(e, layout, elemento(layout.xml, 'cSld'), cor) : undefined)
    ?? (mestre ? await fundoDe(e, mestre, elemento(mestre.xml, 'cSld'), cor) : undefined);

  const saida: Saida = { caixas: [], imagens: [] };
  const arvore = cSld ? elemento(cSld, 'spTree') : undefined;
  if (arvore) await percorrer(e, arvore, IDENTIDADE, sl, h, saida);

  const pag: PaginaFixa = { pagina: { largura: pagina.largura, altura: pagina.altura }, caixas: saida.caixas, imagens: saida.imagens };
  if (fundo !== undefined) pag.fundo = fundo;
  return pag;
}

/** Leitor de PPTX. Como faz: recusa OLE (PROTEGIDO ou INVALIDO), abre o ZIP, lê a lista de slides na ordem do sldIdLst, lê cada slide e monta o documento fixo com o aviso SLIDE_SIMPLIFICADO. */
export const leitor: Leitor = {
  formato: 'pptx',
  reconhece(inicio, nome) {
    return inicio.length >= 4 && inicio[0] === 0x50 && inicio[1] === 0x4b && /\.(pptx|pptm)$/i.test(nome);
  },
  async ler(bytes, _opcoes, ctx) {
    recusarOle(bytes);
    const zip = abrirZip(bytes);
    if (!zip.tem('ppt/presentation.xml')) invalido();
    const e: Est = { zip, ctx, a: novoAcervo(ctx), partes: new Map(), cores: new Map() };
    const pres = parte(e, 'ppt/presentation.xml');
    if (!pres) invalido();
    const pagina = tamanhoDoSlide(pres.xml);

    const lista = elemento(pres.xml, 'sldIdLst');
    const rids = lista ? elementos(lista, 'sldId').map(ridDe).filter((x): x is string => x !== undefined) : [];
    if (rids.length === 0) invalido();
    conferirQuantidade(rids.length);

    const paginas: PaginaFixa[] = [];
    for (const rid of rids) {
      const caminho = caminhoDe(pres.caminho, pres.rels.get(rid));
      if (!caminho || !zip.tem(caminho)) { ctx.aviso('CONTEUDO_NAO_SUPORTADO'); continue; }
      paginas.push(await lerSlide(e, caminho, pagina));
      ctx.progresso(paginas.length, rids.length);
      ctx.conferir();
      await ctx.ceder();
    }
    if (paginas.length === 0) invalido();
    ctx.aviso('SLIDE_SIMPLIFICADO');
    return montarDoc(paginas, e.a, pagina, tituloDoCore(e));
  },
};

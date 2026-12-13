/**
 * Fase C (C04, Tito): análise de estrutura do modo "Texto editável" (plano seção 3.2). CÓDIGO PURO: roda no worker
 * e no node. PÁGINAS CRUAS → DocModel na forma 'fluxo'.
 *
 * Ordem por página: tabelas com bordas → linhas (sobra) → tabelas sem bordas → figuras (vetoriais e imagens da
 * página) → ordem de leitura (colunas e faixas) → parágrafos, títulos e listas por sequência. Cabeçalho e rodapé
 * repetidos são marcados em todas as páginas antes de montar os blocos.
 *
 * Avisos: cada um vai para `ctx.aviso` (contagem do orquestrador) e para `doc.avisos` (resumo). Quem junta os dois
 * precisa escolher um só (pedido ao Bento no relatório).
 */
import { ConvertError } from '../erros.ts';
import { LIMITES, conferirPaginas } from '../limites.ts';
import { PAGINA_A4 } from '../modelo.ts';
import type { Bloco, CodigoAviso, Conteudo, Celula, DocModel, IdImagem, ImagemDoc, Pagina, Tabela, Figura } from '../modelo.ts';
import type { Analisador, Ctx, ImagemPosta, PaginaCrua, Traco } from '../contrato.ts';
import { anotar, blocosDeTexto, trechosDeRuns } from './paragrafos.ts';
import type { Anotada } from './paragrafos.ts';
import { detectarVaos, ordenarLeitura } from './colunas.ts';
import type { Vao } from './colunas.ts';
import { figurasVetoriais } from './figuras.ts';
import { marcarRepetidos } from './repeticoes.ts';
import { paraSentidoDeLeitura } from './rotacao.ts';
import { detectarSemBordas, gradesComBordas } from './tabelas.ts';
import type { Grade, TabelaSemBordas } from './tabelas.ts';
import { niveisDeTitulo, tamanhoDoCorpo } from './titulos.ts';
import { limparItens, montarLinhas } from './linhas.ts';
import type { Elem, ElemBloco, Item, Linha } from './linhas.ts';
import { abaDeTabela, abaDeTexto } from './planilha.ts';
import { nomeDeAba, textoDoBloco } from '../adaptar.ts';
import type { Aba } from '../modelo.ts';

/** Etiqueta da estrutura do PDF (struct tree), já com a caixa na página. Formato proposto ao C02 (ver relatório). */
export interface EtiquetaCrua { tipo: string; x: number; y: number; largura: number; altura: number }

/** Caixa em pontos: canto superior esquerdo (x, y), largura e altura. Usada para pedir o recorte de uma figura à janela. */
export interface Retangulo { x: number; y: number; largura: number; altura: number }

/**
 * Opções da análise: as imagens já decodificadas da página e o gancho `recortar` que pede à janela o recorte de uma figura.
 * Sem o gancho, a figura vira aviso e não é recortada.
 */
export interface OpcoesAnalise {
  /** Imagens da página já decodificadas, por id (vêm do pacote de páginas). Sem elas, as imagens da página viram aviso. */
  imagens?: ReadonlyMap<IdImagem, ImagemDoc>;
  /** Recorta uma região da página rasterizada pela janela. Sem resposta (undefined), a figura vira aviso. */
  recortar?: (indice: number, caixa: Retangulo) => Promise<ImagemDoc | undefined>;
}

/** Acima disto, as etiquetas da página são ignoradas (a busca é linear). */
const MAX_ETIQUETAS = 5000;
/** Tipo de etiqueta mais longo aceito (H1, P, L, Figure... são curtos; mais que isso não é etiqueta do PDF). */
const TAMANHO_MAX_TIPO_ETIQUETA = 20;
/** Arredondamento para 1 casa decimal (0,1 pt), o que a tela e os escritores mostram. */
const FATOR_DECIMAL = 10;
/** Margem nunca passa de metade da página (ver paginaDoDocumento). */
const FRACAO_MARGEM_MAXIMA = 0.5;

/** Resultado da análise de uma página: tamanho, linhas de texto (sem as que viraram tabela) e as sequências na ordem de leitura. */
interface PaginaAnalisada {
  largura: number;
  altura: number;
  /** Linhas de texto (sem as que viraram tabela). */
  linhas: Linha[];
  /** Sequências na ordem de leitura. */
  trechos: Elem[][];
}

/**
 * Página crua → DocModel 'fluxo'. Rejeita com ConvertError (PAGINAS_DEMAIS, CANCELADO, INVALIDO).
 * Quem chama: o analisador deste arquivo (forma 'fluxo', por `analisar`) e pdf/fixo.ts. Como faz: analisa cada página
 * (tabelas, linhas, figuras, ordem de leitura), mede o tamanho do corpo do texto, marca cabeçalho e rodapé repetidos,
 * une tabelas que atravessam páginas e, por fim, monta os blocos de cada trecho de leitura.
 */
export async function analisarPaginas(paginas: readonly PaginaCrua[], ctx: Ctx, opcoes: OpcoesAnalise = {}): Promise<DocModel> {
  if (!Array.isArray(paginas)) throw new ConvertError('INVALIDO');
  conferirPaginas(paginas.length, 'texto');
  const avisos = new Map<CodigoAviso, number>();
  const avisar = (codigo: CodigoAviso, pagina?: number): void => {
    avisos.set(codigo, (avisos.get(codigo) ?? 0) + 1);
    ctx.aviso(codigo, pagina);
  };
  const imagens = new Map<IdImagem, ImagemDoc>();
  const extremos = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const pulso = (): void => ctx.conferir();

  const feitas: PaginaAnalisada[] = [];
  for (let i = 0; i < paginas.length; i++) {
    ctx.conferir();
    const pa = await analisarPagina(paginas[i], i, { ctx, opcoes, imagens, avisar, pulso, extremos });
    feitas.push(pa);
    ctx.progresso(i + 1, paginas.length);
    await ctx.ceder();
  }

  const todas: Linha[] = [];
  for (const f of feitas) for (const l of f.linhas) todas.push(l);
  const corpo = tamanhoDoCorpo(todas);
  marcarRepetidos(feitas.map(f => ({ altura: f.altura, linhas: f.linhas })));
  // Tabela que atravessa páginas vira UMA no fluxo, para todos os escritores (DOCX, ODT, HTML, TXT, MD...).
  const retirados = unirTabelasNoFluxo(feitas, avisar);

  const blocos: Bloco[] = [];
  let processadas = 0;
  for (const f of feitas) {
    for (const trecho of f.trechos) {
      const sem = retirados.size > 0 ? trecho.filter(e => !retirados.has(e)) : trecho;
      for (const b of blocosDoTrecho(sem, corpo)) blocos.push(b);
      processadas += trecho.length;
      if (processadas >= LIMITES.tempo.linhasPorConferencia) {
        processadas = 0;
        ctx.conferir();
        await ctx.ceder();
      }
    }
  }

  return {
    meta: {},
    conteudo: { forma: 'fluxo', pagina: paginaDoDocumento(feitas, extremos), blocos },
    imagens,
    avisos: [...avisos].map(([codigo, quantidade]) => ({ codigo, quantidade })),
  };
}

/** Opções da planilha: as da análise mais a escolha de manter o texto que fica fora das tabelas (sem isso, só as tabelas vão para a planilha). */
export interface OpcoesPlanilhaPdf extends OpcoesAnalise { textoForaDasTabelas?: boolean }

/** Frase do erro quando o PDF não dá nada para a planilha (sem tabela com texto e sem texto solto). */
const FRASE_SEM_TABELA = 'Não encontrei tabela neste PDF para converter em planilha.';

/** Média de palavras por item acima da qual o texto é corrido (colunas de prosa); abaixo, é célula de tabela. */
const MEDIA_PALAVRAS_TEXTO = 2.5;

/**
 * Um vão só corta a página em colunas quando o texto é corrido. Com células curtas (1 ou 2 palavras por item, como
 * numa tabela sem bordas), o espaço entre colunas é da tabela: não corta, e a tabela é reconhecida depois. Antes,
 * uma tabela de 5 linhas ou mais virava texto solto, uma célula por linha.
 */
function vaosDeTexto(vaos: Vao[], itens: readonly Item[]): Vao[] {
  if (vaos.length === 0 || itens.length === 0) return vaos;
  let palavras = 0;
  for (const it of itens) palavras += it.texto.split(' ').filter(p => p.length > 0).length;
  return palavras / itens.length <= MEDIA_PALAVRAS_TEXTO ? [] : vaos;
}

/** Tabela de uma página, com a posição dela na página (para ver se ela atravessa para a próxima). */
interface TabelaPagina { t: Tabela; pagIni: number; pagFim: number; top: number; bottom: number; altura: number; elem?: ElemBloco }

/** Tabelas e textos de uma página, para juntar tabelas que atravessam páginas (planilha e fluxo usam o mesmo critério). */
interface PaginaJunta { tabelas: TabelaPagina[]; texto: Linha[] }

/**
 * Coleta, página a página, as tabelas (com a posição delas) e os textos (sem rodapé e sem cabeçalho repetido, que
 * só entra na página 1: o título do documento não se perde).
 */
function coletarPorPagina(feitas: readonly PaginaAnalisada[]): PaginaJunta[] {
  const porPagina: PaginaJunta[] = [];
  for (let i = 0; i < feitas.length; i++) {
    const tabelas: TabelaPagina[] = [];
    const texto: Linha[] = [];
    for (const trecho of feitas[i].trechos) {
      for (const e of trecho) {
        if (e.tipo === 'bloco') {
          if (e.bloco.tipo === 'tabela') tabelas.push({ t: e.bloco, pagIni: i, pagFim: i, top: e.top, bottom: e.bottom, altura: feitas[i].altura, elem: e });
        }
        else if (e.papel !== 'rodape' && (e.papel !== 'cabecalho' || i === 0)) texto.push(e);
      }
    }
    porPagina.push({ tabelas, texto });
  }
  return porPagina;
}

/**
 * Tabela que atravessa páginas: a última tabela de uma página, quando chega perto do pé, e a primeira da página
 * seguinte, quando começa perto do topo, viram UMA tabela se as colunas batem. Se as posições batem e as colunas
 * não, não junta e avisa TABELA_INCERTA (o que for incerto vai avisado, não escondido). Altera `porPagina` no lugar:
 * a tabela da página de cima passa a ter as linhas das duas, e a da página seguinte sai da lista.
 */
function unirTabelas(porPagina: PaginaJunta[], avisar: (codigo: CodigoAviso, pagina?: number) => void): void {
  let anterior: TabelaPagina | null = null;
  for (let i = 0; i < porPagina.length; i++) {
    const tabs = porPagina[i].tabelas;
    if (tabs.length > 0 && anterior && anterior.pagFim === i - 1 && !haTextoAbaixo(porPagina[i - 1].texto, anterior.bottom) && tabs[0].top <= FRACAO_TOPO * tabs[0].altura) {
      if (compativeis(anterior.t, tabs[0].t)) { juntar(anterior, tabs[0]); tabs[0] = anterior; }
      else avisar('TABELA_INCERTA', i + 1);
    }
    anterior = tabs.length > 0 ? tabs[tabs.length - 1] : null;
  }
}

/**
 * Fluxo (DOCX, ODT, HTML, TXT, MD...): junta as tabelas que atravessam páginas no próprio fluxo. A tabela da página de
 * cima recebe as linhas (o elemento dela passa a ter o bloco unido) e a da página seguinte é retirada do fluxo.
 * Devolve o conjunto de elementos retirados.
 */
function unirTabelasNoFluxo(feitas: readonly PaginaAnalisada[], avisar: (codigo: CodigoAviso, pagina?: number) => void): Set<Elem> {
  const porPagina = coletarPorPagina(feitas);
  const originais = porPagina.flatMap(pg => pg.tabelas.map(tp => tp.elem!));
  unirTabelas(porPagina, avisar);
  const presentes = new Set<Elem>();
  for (const pg of porPagina) for (const tp of pg.tabelas) {
    presentes.add(tp.elem!);
    if (tp.elem!.bloco !== tp.t) tp.elem!.bloco = tp.t;
  }
  const retirados = new Set<Elem>();
  for (const e of originais) if (!presentes.has(e)) retirados.add(e);
  return retirados;
}

/** Tabela que começa nesta fração inicial da página (ou mais acima) pode ser continuação da página anterior. */
const FRACAO_TOPO = 0.3;

/** Há texto da página (fora cabeçalho e rodapé) abaixo de `y`? Se há, a tabela de cima não continua na página seguinte. */
function haTextoAbaixo(texto: readonly Linha[], y: number): boolean {
  return texto.some(l => l.top >= y - 1);
}

/** Duas partes de tabela podem ser uma só: mesma quantidade de colunas, larguras batendo e sem mescla de linhas. */
function compativeis(a: Tabela, b: Tabela): boolean {
  if (a.larguras.length === 0 || a.larguras.length !== b.larguras.length) return false;
  // A última coluna não entra na conta: sem bordas, a largura dela vem do texto mais comprido de cada página.
  const cols = a.larguras.slice(0, -1);
  const total = cols.reduce((s, v) => s + v, 0) || 1;
  const tol = Math.max(3, 0.02 * total);
  if (!cols.every((v, j) => Math.abs(v - b.larguras[j]) <= tol)) return false;
  const semMesclaVertical = (t: Tabela): boolean => t.linhas.every(l => l.every(c => (c.linhas ?? 1) <= 1));
  return semMesclaVertical(a) && semMesclaVertical(b);
}

/** Texto de uma linha da tabela, para ver se é o mesmo cabeçalho. */
function assinatura(linha: Celula[] | undefined): string {
  return (linha ?? []).map(c => c.blocos.map(b => textoDoBloco(b)).join(' ')).join('|');
}

/** Junta a parte `x` (página seguinte) na tabela `p`. Cabeçalho repetido na continuação sai. */
function juntar(p: TabelaPagina, x: TabelaPagina): void {
  const repetido = x.t.linhas.length > 1 && assinatura(x.t.linhas[0]) === assinatura(p.t.linhas[0]);
  const linhas = repetido ? x.t.linhas.slice(1) : x.t.linhas;
  p.t = { ...p.t, linhas: [...p.t.linhas, ...linhas] };
  p.pagFim = x.pagFim;
  p.bottom = x.bottom;
  p.altura = x.altura;
}

/** A aba tem ao menos uma célula com texto ou número (uma tabela de borda vazia não tem). */
function temTexto(aba: Aba): boolean {
  return aba.linhas.some(l => l.some(v => v !== null && !(v.t === 'texto' && v.v === '')));
}

/**
 * Páginas cruas → DocModel 'planilha' (C09, plano 3.4). Cada tabela detectada vira uma aba ("Pág. N – Tabela K");
 * o texto solto de uma página vira uma aba ("Pág. N – Texto") quando `textoForaDasTabelas` não é false.
 * Cabeçalho e rodapé repetidos saem. Limites: `ctx.limites.planilha` (50 abas, 1 milhão de células); o que passar
 * disso não entra e vira aviso CONTEUDO_NAO_SUPORTADO (uma contagem por tabela ou página deixada de fora).
 */
export async function analisarPlanilha(paginas: readonly PaginaCrua[], ctx: Ctx, opcoes: OpcoesPlanilhaPdf = {}): Promise<Conteudo> {
  if (!Array.isArray(paginas)) throw new ConvertError('INVALIDO');
  conferirPaginas(paginas.length, 'texto');
  const avisos = new Map<CodigoAviso, number>();
  const avisar = (codigo: CodigoAviso, pagina?: number): void => {
    avisos.set(codigo, (avisos.get(codigo) ?? 0) + 1);
    ctx.aviso(codigo, pagina);
  };
  const imagens = new Map<IdImagem, ImagemDoc>();
  const extremos = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const pulso = (): void => ctx.conferir();

  const feitas: PaginaAnalisada[] = [];
  for (let i = 0; i < paginas.length; i++) {
    ctx.conferir();
    feitas.push(await analisarPagina(paginas[i], i, { ctx, opcoes: { imagens: opcoes.imagens }, imagens, avisar, pulso, extremos }));
    ctx.progresso(i + 1, paginas.length);
    await ctx.ceder();
  }
  marcarRepetidos(feitas.map(f => ({ altura: f.altura, linhas: f.linhas })));

  const abas: Aba[] = [];
  const usados = new Set<string>();
  const limites = ctx.limites.planilha;
  let celulas = 0, deixadas = 0;
  const incluir = (aba: Aba): void => {
    const colunas = aba.linhas.reduce((m, l) => Math.max(m, l.length), 0);
    const tamanho = aba.linhas.length * colunas;
    if (abas.length >= limites.abas || celulas + tamanho > limites.celulas) { deixadas++; return; }
    celulas += tamanho;
    abas.push(aba);
  };
  let candidatas = 0;                                // tabelas com texto e textos de página que pedem uma aba

  // 1. Tabelas e textos de cada página, na ordem da página (o cabeçalho que se repete entra só na página 1).
  const porPagina = coletarPorPagina(feitas);
  await ctx.ceder();

  // 2. Tabela que atravessa páginas vira UMA tabela (critério comum ao fluxo: unirTabelas).
  unirTabelas(porPagina, avisar);

  // 3. Saída: cada tabela sai uma vez (na página em que começa); os textos de página viram uma aba por página.
  const saidas = new Set<TabelaPagina>();
  for (let i = 0; i < porPagina.length; i++) {
    ctx.conferir();
    porPagina[i].tabelas.forEach((tp, k) => {
      if (saidas.has(tp)) return;
      saidas.add(tp);
      const rotulo = tp.pagIni === tp.pagFim
        ? `Pág. ${tp.pagIni + 1} – Tabela ${k + 1}`
        : `Pág. ${tp.pagIni + 1} a ${tp.pagFim + 1} – Tabela ${k + 1}`;
      const aba = abaDeTabela(tp.t, nomeDeAba(rotulo, usados));
      if (!temTexto(aba)) { avisar('TABELA_VAZIA_IGNORADA', tp.pagIni + 1); return; }   // retângulo sem texto (só borda ou caixa): não é tabela
      candidatas++;
      incluir(aba);
    });
    if (opcoes.textoForaDasTabelas !== false && porPagina[i].texto.length > 0) {
      candidatas++;
      incluir(abaDeTexto(porPagina[i].texto, nomeDeAba(`Pág. ${i + 1} – Texto`, usados)));
    }
    await ctx.ceder();
  }
  for (let k = 0; k < deixadas; k++) avisar('CONTEUDO_NAO_SUPORTADO');
  if (candidatas === 0) throw new ConvertError('NAO_SUPORTADO', FRASE_SEM_TABELA);   // nada para pôr numa planilha: sem arquivo vazio
  if (abas.length === 0) abas.push({ nome: nomeDeAba('Planilha', usados), linhas: [] });
  return { forma: 'planilha', abas };
}

/**
 * Entrada do analisador do contrato. 'fluxo' e 'planilha' (C09). 'fixo' é do pdf/fixo.ts (C08).
 * As imagens que chegam com as páginas entram na análise de fluxo (figuras das páginas).
 */
export const analisador: Analisador = {
  async analisar(paginas, forma, opcoes, ctx, imagens) {
    if (forma === 'fluxo') return (await analisarPaginas(paginas, ctx, { imagens })).conteudo as Conteudo;
    if (forma === 'planilha') return analisarPlanilha(paginas, ctx, { imagens, textoForaDasTabelas: opcoes.textoForaDasTabelas });
    throw new ConvertError('NAO_SUPORTADO');
  },
};

/** Dados que todas as páginas compartilham: contexto de execução, opções, imagens, o registro de avisos, o pulso de cancelamento e os extremos do texto (para a margem). */
interface ContextoPagina {
  ctx: Ctx;
  opcoes: OpcoesAnalise;
  imagens: Map<IdImagem, ImagemDoc>;
  avisar: (codigo: CodigoAviso, pagina?: number) => void;
  pulso: () => void;
  extremos: { minX: number; minY: number; maxX: number; maxY: number };
}

/**
 * Analisa uma página na ordem: tabelas com bordas, linhas de texto, tabelas sem bordas, figuras, ordem de leitura.
 * Devolve a página pronta para a montagem final; quem chama junta as páginas e monta os blocos.
 */
async function analisarPagina(pCru: PaginaCrua | undefined, indice: number, c: ContextoPagina): Promise<PaginaAnalisada> {
  // Página girada 90 ou 270 graus: a análise trabalha no sentido de leitura (analise/rotacao.ts). Só a análise.
  const p = pCru ? paraSentidoDeLeitura(pCru) : undefined;
  const largura = positivo(p?.largura) ?? PAGINA_A4.largura;
  const altura = positivo(p?.altura) ?? PAGINA_A4.altura;
  const itens = limparItens(p?.itens);
  const tracos = limparTracos(p?.tracos);
  const imagensPosta = limparImagens(p?.imagens);
  const etiquetas = limparEtiquetas(p?.etiquetas);

  // 1. Tabelas com bordas: os itens dentro da grade saem do fluxo.
  const { grades, usados } = gradesComBordas(tracos, itens, c.pulso);
  const wrappers: ElemBloco[] = grades.map(g => envolver(g, tabelaDeGrade(g, itens, c.pulso)));
  const restantes = itens.filter((_, k) => !usados.has(k));

  // 2. Linhas do que sobrou; tabelas sem bordas saem das linhas.
  const vaos = vaosDeTexto(detectarVaos(restantes), restantes);
  const linhasTodas = montarLinhas(restantes, c.pulso, vaos);
  atribuirEtiquetas(linhasTodas, etiquetas);
  const corpoPagina = tamanhoDoCorpo(linhasTodas);
  const { tabelas, restantes: linhas } = detectarSemBordas(linhasTodas, corpoPagina);
  for (const t of tabelas) {
    if (t.incerta) c.avisar('TABELA_INCERTA', indice + 1);   // só com sinal real de incerteza (regra do Ale: aviso falso tira a confiança)
    wrappers.push(envolverLinhas(t));
  }

  // 3. Figuras: vetoriais (pelo recorte da janela) e imagens da página (pelo mapa de imagens).
  const excluidas = grades.map(g => ({ x0: g.x0, x1: g.x1, top: g.top, bottom: g.bottom }));
  for (const f of figurasVetoriais(tracos, itens, excluidas, c.pulso)) {
    const caixa = { x: f.x0, y: f.top, largura: f.x1 - f.x0, altura: f.bottom - f.top };
    const doc = c.opcoes.recortar ? await c.opcoes.recortar(indice, caixa) : undefined;
    if (!doc) { c.avisar('CONTEUDO_NAO_SUPORTADO', indice + 1); continue; }
    c.imagens.set(doc.id, doc);
    wrappers.push(envolverFigura(f, doc.id, caixa.largura, caixa.altura));
  }
  for (const im of imagensPosta) {
    if (!c.opcoes.imagens?.has(im.imagem)) { c.avisar('CONTEUDO_NAO_SUPORTADO', indice + 1); continue; }
    const doc = c.opcoes.imagens.get(im.imagem)!;
    c.imagens.set(doc.id, doc);
    wrappers.push(envolverFigura({ x0: im.x, x1: im.x + im.largura, top: im.y, bottom: im.y + im.altura }, doc.id, im.largura, im.altura));
  }

  // 4. Ordem de leitura e extremos (para a margem do documento).
  const elementos: Elem[] = [...linhas, ...wrappers];
  for (const e of elementos) {
    if (e.x0 < c.extremos.minX) c.extremos.minX = e.x0;
    if (e.x1 > c.extremos.maxX) c.extremos.maxX = e.x1;
    if (e.top < c.extremos.minY) c.extremos.minY = e.top;
    if (e.bottom > c.extremos.maxY) c.extremos.maxY = e.bottom;
  }
  const trechos = ordenarLeitura(elementos);
  return { largura, altura, linhas, trechos };
}

/** Blocos de uma sequência: linhas viram parágrafos/títulos/listas; tabelas e figuras entram como estão. */
function blocosDoTrecho(trecho: readonly Elem[], corpo: number): Bloco[] {
  const linhas: Linha[] = [];
  for (const e of trecho) if (e.tipo === 'linha') linhas.push(e);
  const niveis = niveisDeTitulo(linhas, corpo);
  const saida: Bloco[] = [];
  let acc: Anotada[] = [];
  let k = 0;
  const descarregar = (): void => {
    if (acc.length === 0) return;
    for (const b of blocosDeTexto(acc)) saida.push(b);
    acc = [];
  };
  for (const e of trecho) {
    if (e.tipo === 'bloco') { descarregar(); saida.push(e.bloco); continue; }
    acc.push(anotar(e, niveis[k]));
    k++;
  }
  descarregar();
  return saida;
}

/** Tabela com bordas: cada célula recebe o texto dos itens que estão dentro dela. */
function tabelaDeGrade(g: Grade, itens: readonly Item[], pulso: () => void): Tabela {
  const larguras: number[] = [];
  for (let j = 0; j + 1 < g.xs.length; j++) larguras.push(arredondar(g.xs[j + 1] - g.xs[j]));
  const linhas: Celula[][] = Array.from({ length: g.ys.length - 1 }, () => []);
  const ordenadas = g.celulas.slice().sort((p, q) => p.r - q.r || p.c - q.c);
  let cabecalho = ordenadas.some(cel => cel.r === 0);
  for (const cel of ordenadas) {
    const ls = montarLinhas(cel.itens.map(k => itens[k]), pulso);
    const celula: Celula = { blocos: blocosDeTexto(ls.map(l => anotar(l, 0))) };
    if (cel.colunas > 1) celula.colunas = cel.colunas;
    if (cel.linhas > 1) celula.linhas = cel.linhas;
    linhas[cel.r].push(celula);
    if (cel.r === 0 && !(ls.length > 0 && ls.every(l => l.negrito))) cabecalho = false;
  }
  const tabela: Tabela = { tipo: 'tabela', larguras, linhas };
  if (cabecalho && linhas[0]?.length) tabela.cabecalho = 1;
  return tabela;
}

/** Tabela sem bordas: cada parte da linha vira uma célula, sem mesclagem. */
function tabelaSemBordas(t: TabelaSemBordas): Tabela {
  const xs = t.linhas[0].partes.map(p => p.x0);
  let fim = -Infinity;
  for (const l of t.linhas) if (l.x1 > fim) fim = l.x1;
  const larguras = xs.map((x, j) => arredondar((j + 1 < xs.length ? xs[j + 1] : fim) - x));
  const linhas: Celula[][] = t.linhas.map(l => l.partes.map(p => ({
    blocos: [{ tipo: 'p' as const, trechos: trechosDeRuns(p.runs) }],
  })));
  return { tipo: 'tabela', larguras, linhas };
}

/** Grade com bordas vira bloco de tabela (caixa da grade, a tabela em si fica dentro). */
function envolver(g: Grade, tabela: Tabela): ElemBloco {
  return { tipo: 'bloco', x0: g.x0, x1: g.x1, top: g.top, bottom: g.bottom, bloco: tabela };
}

/** Tabela sem bordas vira bloco: a caixa é a união das linhas (do primeiro topo ao último pé). */
function envolverLinhas(t: TabelaSemBordas): ElemBloco {
  let x0 = Infinity, x1 = -Infinity;
  for (const l of t.linhas) { if (l.x0 < x0) x0 = l.x0; if (l.x1 > x1) x1 = l.x1; }
  const primeira = t.linhas[0], ultima = t.linhas[t.linhas.length - 1];
  return { tipo: 'bloco', x0, x1, top: primeira.top, bottom: ultima.bottom, bloco: tabelaSemBordas(t) };
}

/** Figura (imagem da página) vira bloco com a caixa e o tamanho arredondado (0,1 pt). */
function envolverFigura(caixa: { x0: number; x1: number; top: number; bottom: number }, imagem: IdImagem, largura: number, altura: number): ElemBloco {
  const figura: Figura = { tipo: 'imagem', imagem, largura: arredondar(largura), altura: arredondar(altura) };
  return { tipo: 'bloco', x0: caixa.x0, x1: caixa.x1, top: caixa.top, bottom: caixa.bottom, bloco: figura };
}

/**
 * Põe a etiqueta da estrutura do PDF (H1, P, L...) em cada linha cujo centro cai dentro da caixa da etiqueta.
 * A primeira etiqueta que contém o centro vence. Serve para títulos e listas vindos da estrutura do documento.
 */
function atribuirEtiquetas(linhas: Linha[], etiquetas: EtiquetaCrua[]): void {
  if (etiquetas.length === 0) return;
  for (const l of linhas) {
    const cx = (l.x0 + l.x1) / 2, cy = (l.top + l.bottom) / 2;
    for (const e of etiquetas) {
      if (cx >= e.x && cx <= e.x + e.largura && cy >= e.y && cy <= e.y + e.altura) {
        l.etiqueta = e.tipo.toUpperCase();
        break;
      }
    }
  }
}

/**
 * Margens do documento: a distância de cada lado até o texto mais externo (extremos das páginas). Limita cada margem
 * a metade da página, para um texto solto perto da borda não virar margem absurda. Sem página, usa A4.
 */
function paginaDoDocumento(feitas: readonly PaginaAnalisada[], ex: { minX: number; minY: number; maxX: number; maxY: number }): Pagina {
  const primeira = feitas[0];
  const largura = primeira ? primeira.largura : PAGINA_A4.largura;
  const altura = primeira ? primeira.altura : PAGINA_A4.altura;
  if (!Number.isFinite(ex.minX) || !Number.isFinite(ex.maxX)) return { largura, altura, margem: PAGINA_A4.margem };
  const limita = (v: number, max: number): number => Math.min(max * FRACAO_MARGEM_MAXIMA, Math.max(0, v));
  return {
    largura, altura,
    margem: {
      cima: arredondar(limita(ex.minY, altura)),
      direita: arredondar(limita(largura - ex.maxX, largura)),
      baixo: arredondar(limita(altura - ex.maxY, altura)),
      esquerda: arredondar(limita(ex.minX, largura)),
    },
  };
}

/**
 * Valida os traços que chegam do PDF (dado de fora, não confiável): só passam pontos com coordenadas finitas. O que não
 * estiver completo é descartado em silêncio, para um traço ruim não derrubar a página inteira.
 */
function limparTracos(v: unknown): Traco[] {
  if (!Array.isArray(v)) return [];
  const saida: Traco[] = [];
  for (const t of v as Partial<Traco>[]) {
    if (!t || typeof t !== 'object') continue;
    if ([t.x1, t.y1, t.x2, t.y2].every(n => typeof n === 'number' && Number.isFinite(n))) {
      saida.push({ x1: t.x1!, y1: t.y1!, x2: t.x2!, y2: t.y2! });
    }
  }
  return saida;
}

/**
 * Valida as imagens posicionadas da página: nome (id) como texto, posição finita e largura e altura positivas e finitas.
 * Imagem inválida é descartada (não vira aviso), igual aos traços.
 */
function limparImagens(v: unknown): ImagemPosta[] {
  if (!Array.isArray(v)) return [];
  const saida: ImagemPosta[] = [];
  for (const i of v as Partial<ImagemPosta>[]) {
    if (!i || typeof i !== 'object' || typeof i.imagem !== 'string') continue;
    if ([i.x, i.y].every(n => typeof n === 'number' && Number.isFinite(n))
      && typeof i.largura === 'number' && i.largura > 0 && Number.isFinite(i.largura)
      && typeof i.altura === 'number' && i.altura > 0 && Number.isFinite(i.altura)) {
      saida.push({ imagem: i.imagem, x: i.x!, y: i.y!, largura: i.largura, altura: i.altura });
    }
  }
  return saida;
}

/**
 * Valida as etiquetas da estrutura do PDF: tipo como texto de até TAMANHO_MAX_TIPO_ETIQUETA caracteres e caixa finita.
 * Mais de MAX_ETIQUETAS etiquetas: ignora todas (a busca é linear, então um PDF enorme não pode travar a análise).
 */
function limparEtiquetas(v: unknown): EtiquetaCrua[] {
  if (!Array.isArray(v) || v.length > MAX_ETIQUETAS) return [];
  const saida: EtiquetaCrua[] = [];
  for (const e of v as Partial<EtiquetaCrua>[]) {
    if (!e || typeof e !== 'object' || typeof e.tipo !== 'string' || e.tipo.length > TAMANHO_MAX_TIPO_ETIQUETA) continue;
    if ([e.x, e.y, e.largura, e.altura].every(n => typeof n === 'number' && Number.isFinite(n))) {
      saida.push({ tipo: e.tipo.trim(), x: e.x!, y: e.y!, largura: e.largura!, altura: e.altura! });
    }
  }
  return saida;
}

/** Número finito e maior que zero, ou undefined (para largura e altura que não podem ser zero). */
function positivo(n: unknown): number | undefined {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Arredonda para 0,1 pt (uma casa decimal), a precisão usada nas caixas e nas margens dos escritores. */
function arredondar(n: number): number {
  return Math.round(n * FATOR_DECIMAL) / FATOR_DECIMAL;
}


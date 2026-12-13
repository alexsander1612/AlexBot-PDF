/**
 * Fase C (C01, Bento): adaptadores entre as formas do DocModel. Puros (rodam no node).
 *
 *   planilha → fluxo   : uma aba = um título + uma tabela
 *   fluxo → planilha   : cada tabela vira uma aba; sem tabela, uma linha por parágrafo
 *   fixo → fluxo       : caixas em ordem de leitura (de cima para baixo, da esquerda para a direita)
 *   fixo → planilha    : passa pelo fluxo
 * Não existe adaptador PARA `fixo`: paginar é trabalho do motor de composição (compor/, C07).
 *
 * Os adaptadores não copiam as imagens (o mapa `imagens` é o mesmo objeto) nem alteram o modelo de entrada.
 */
import type { Aba, Bloco, Celula, Conteudo, DocModel, Forma, Pagina, Trecho, Valor } from './modelo.ts';
import { PAGINA_A4 } from './modelo.ts';
import { ConvertError } from './erros.ts';
import { LIMITES } from './limites.ts';
import { formatarNumero } from './analise/formatar.ts';

/** Dias entre 1899-12-30 (origem das datas de planilha) e 1970-01-01 (origem do relógio Unix). */
const DIAS_ATE_UNIX = 25569;
/** Milissegundos de um dia (24 h × 60 min × 60 s × 1000 ms). */
const MS_POR_DIA = 86_400_000;
/** Tamanho máximo de nome de aba (limite do Excel). */
const TAMANHO_MAX_NOME_ABA = 31;
/** Faixa (pt) em que duas coordenadas Y contam como a mesma faixa na ordem de leitura de um fixo. */
const FAIXA_DE_LEITURA_PT = 3;
/** Máximo de células que uma mescla pode cobrir ao virar planilha (mais que isso é ignorado, por segurança). */
const MAX_CELULAS_DE_MESCLA = 10_000;

/** Concatena o texto de uma lista de trechos, sem separador. */
export const textoDosTrechos = (t: Trecho[]): string => t.map(x => x.texto).join('');

/** Texto puro de um bloco (tabelas: células separadas por tabulação, linhas por quebra). */
export function textoDoBloco(b: Bloco, nivel = 0): string {
  if (nivel > LIMITES.profundidade) throw new ConvertError('INVALIDO');
  switch (b.tipo) {
    case 'p': case 'titulo': return textoDosTrechos(b.trechos);
    case 'codigo': return b.texto;
    case 'lista': return b.itens.map(i => i.blocos.map(x => textoDoBloco(x, nivel + 1)).join('\n')).join('\n');
    case 'tabela': return b.linhas.map(l => l.map(c => textoDaCelula(c, nivel + 1)).join('\t')).join('\n');
    case 'imagem': return b.alt ?? '';
    case 'quebra-pagina': return '';
  }
}
/** Texto de uma célula: os blocos dela, sem as partes vazias, separados por espaço. */
const textoDaCelula = (c: Celula, nivel = 0): string => c.blocos.map(b => textoDoBloco(b, nivel)).filter(Boolean).join(' ');

/** Número de série de planilha (dias desde 1899-12-30) → dd/mm/aaaa [hh:mm]. */
export function dataDeSerie(v: number): string {
  if (!Number.isFinite(v)) return '';
  const ms = Math.round((v - DIAS_ATE_UNIX) * MS_POR_DIA);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  const dia = `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  return d.getUTCHours() || d.getUTCMinutes() ? `${dia} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}` : dia;
}
/** Valor de célula → texto para leitura (pt-BR: vírgula decimal). */
export function textoDoValor(v: Valor): string {
  if (v === null) return '';
  switch (v.t) {
    case 'texto': return v.v;
    // Número com o formato da planilha (%, moeda, casas, milhar): saída fiel ao exibido (regra do Ale; ver CORRECOES.md).
    case 'numero': return formatarNumero(v.v, v.formato, { locale: 'pt', milhar: true }) ?? (Number.isFinite(v.v) ? String(v.v).replace('.', ',') : '');
    case 'data': return dataDeSerie(v.v);
    case 'logico': return v.v ? 'VERDADEIRO' : 'FALSO';
  }
}

/** Nome de aba aceito por todas as planilhas: até 31 caracteres, sem [ ] : * ? / \ e sem repetir. */
export function nomeDeAba(nome: string, usados: Set<string>): string {
  const limpo = nome.replace(/[[\]:*?/\\\u0000-\u001f]/g, ' ').replace(/^'+|'+$/g, '').replace(/\s+/g, ' ').trim().slice(0, TAMANHO_MAX_NOME_ABA) || 'Planilha';
  let final = limpo;
  for (let n = 2; usados.has(final.toLowerCase()); n++) { const suf = ` (${n})`; final = limpo.slice(0, TAMANHO_MAX_NOME_ABA - suf.length) + suf; }
  usados.add(final.toLowerCase());
  return final;
}

/**
 * Planilha → fluxo. Como faz: cada aba vira um título (o nome da aba) e uma tabela com as células já em texto. Células
 * cobertas por mescla somem e a âncora recebe colunas e linhas. Números e datas são alinhados à direita. As larguras
 * da tabela vêm das larguras da aba (se houver) ou iguais, somando a área útil da página.
 */
export function planilhaParaFluxo(doc: DocModel, pagina: Pagina = PAGINA_A4): DocModel {
  if (doc.conteudo.forma !== 'planilha') throw new ConvertError('INTERNO');
  const util = pagina.largura - (pagina.margem ? pagina.margem.esquerda + pagina.margem.direita : 0);
  const blocos: Bloco[] = [];
  for (const aba of doc.conteudo.abas) {
    blocos.push({ tipo: 'titulo', nivel: 1, trechos: [{ texto: aba.nome }] });
    const colunas = aba.linhas.reduce((m, l) => Math.max(m, l.length), 0);
    if (colunas === 0) continue;
    // células cobertas por uma mescla somem; a âncora leva colunas/linhas
    const coberta = new Set<string>(); const ancora = new Map<string, { linhas: number; colunas: number }>();
    for (const m of aba.mesclas ?? []) {
      if (!(m.linhas >= 1 && m.colunas >= 1) || m.linhas * m.colunas > LIMITES.planilha.celulas) continue;
      ancora.set(`${m.l},${m.c}`, { linhas: m.linhas, colunas: m.colunas });
      for (let l = m.l; l < m.l + m.linhas; l++) for (let c = m.c; c < m.c + m.colunas; c++) if (l !== m.l || c !== m.c) coberta.add(`${l},${c}`);
    }
    const linhas: Celula[][] = aba.linhas.map((linha, l) => {
      const cels: Celula[] = [];
      for (let c = 0; c < colunas; c++) {
        if (coberta.has(`${l},${c}`)) continue;
        const v = linha[c] ?? null;
        const cel: Celula = { blocos: v === null ? [] : [{ tipo: 'p', trechos: [{ texto: textoDoValor(v) }] }] };
        if (v && (v.t === 'numero' || v.t === 'data')) cel.alinhamento = 'direita';
        const a = ancora.get(`${l},${c}`);
        if (a) { if (a.colunas > 1) cel.colunas = a.colunas; if (a.linhas > 1) cel.linhas = a.linhas; }
        cels.push(cel);
      }
      return cels;
    });
    const dadas = aba.larguras && aba.larguras.length >= colunas && aba.larguras.slice(0, colunas).every(x => x > 0) ? aba.larguras.slice(0, colunas) : null;
    const soma = dadas ? dadas.reduce((s, x) => s + x, 0) : colunas;
    const larguras = Array.from({ length: colunas }, (_, c) => util * (dadas ? dadas[c] : 1) / soma);
    blocos.push({ tipo: 'tabela', larguras, linhas });
  }
  return { meta: doc.meta, conteudo: { forma: 'fluxo', pagina, blocos }, imagens: doc.imagens, avisos: doc.avisos };
}

/**
 * Tabela → aba. Como faz: cada célula ocupa a próxima coluna livre da linha (pulando as cobertas por mescla); o texto
 * vazio vira célula nula. Mescla com mais de 1 linha ou coluna vai para `mesclas`, até MAX_CELULAS_DE_MESCLA células.
 */
function tabelaParaAba(t: Extract<Bloco, { tipo: 'tabela' }>, nome: string): Aba {
  const linhas: Valor[][] = []; const mesclas: NonNullable<Aba['mesclas']> = [];
  const ocupada = new Set<string>();
  t.linhas.forEach((linha, l) => {
    const saida: Valor[] = linhas[l] ?? (linhas[l] = []);
    let c = 0;
    for (const cel of linha) {
      while (ocupada.has(`${l},${c}`)) c++;
      const texto = textoDaCelula(cel);
      saida[c] = texto === '' ? null : { t: 'texto', v: texto };
      const nc = Math.max(1, Math.floor(cel.colunas ?? 1)), nl = Math.max(1, Math.floor(cel.linhas ?? 1));
      if ((nc > 1 || nl > 1) && nc * nl <= MAX_CELULAS_DE_MESCLA) {
        mesclas.push({ l, c, linhas: nl, colunas: nc });
        for (let y = l; y < l + nl; y++) for (let x = c; x < c + nc; x++) if (y !== l || x !== c) ocupada.add(`${y},${x}`);
      }
      c += nc;
    }
    for (let i = 0; i < saida.length; i++) if (saida[i] === undefined) saida[i] = null;
  });
  const aba: Aba = { nome, linhas };
  if (t.larguras.length) aba.larguras = t.larguras.slice();
  if (mesclas.length) aba.mesclas = mesclas;
  return aba;
}

/**
 * Fluxo → planilha. Como faz: se há tabelas (também dentro de listas), cada uma vira uma aba, até o limite de abas
 * da planilha. Sem tabela, todo o texto vira uma aba de uma coluna, uma linha por linha de texto (imagens e quebras
 * de página não entram). Profundidade excessiva de listas aborta com INVALIDO.
 */
export function fluxoParaPlanilha(doc: DocModel): DocModel {
  if (doc.conteudo.forma !== 'fluxo') throw new ConvertError('INTERNO');
  const usados = new Set<string>(); const abas: Aba[] = [];
  const tabelas: Extract<Bloco, { tipo: 'tabela' }>[] = [];
  const achar = (blocos: Bloco[], nivel: number) => {
    if (nivel > LIMITES.profundidade) throw new ConvertError('INVALIDO');
    for (const b of blocos) {
      if (b.tipo === 'tabela') tabelas.push(b);
      else if (b.tipo === 'lista') for (const i of b.itens) achar(i.blocos, nivel + 1);
    }
  };
  achar(doc.conteudo.blocos, 0);
  if (tabelas.length > 0) {
    tabelas.slice(0, LIMITES.planilha.abas).forEach((t, i) => abas.push(tabelaParaAba(t, nomeDeAba(`Tabela ${i + 1}`, usados))));
  } else {
    const linhas: Valor[][] = [];
    const porLinha = (blocos: Bloco[], nivel: number) => {
      if (nivel > LIMITES.profundidade) throw new ConvertError('INVALIDO');
      for (const b of blocos) {
        if (b.tipo === 'lista') { for (const i of b.itens) porLinha(i.blocos, nivel + 1); continue; }
        if (b.tipo === 'quebra-pagina' || b.tipo === 'imagem') continue;
        for (const t of textoDoBloco(b).split('\n')) if (t.trim() !== '') linhas.push([{ t: 'texto', v: t }]);
      }
    };
    porLinha(doc.conteudo.blocos, 0);
    abas.push({ nome: nomeDeAba(doc.meta.titulo || 'Texto', usados), linhas });
  }
  return { meta: doc.meta, conteudo: { forma: 'planilha', abas }, imagens: doc.imagens, avisos: doc.avisos };
}

/**
 * Páginas com caixas em posição exata → fluxo. Como faz: em cada página, junta as linhas de cada caixa (com espaço
 * entre elas), põe as imagens na lista e ordena por posição: de cima para baixo e, dentro de uma faixa de
 * FAIXA_DE_LEITURA_PT, da esquerda para a direita. Página sem nada e com fundo vira a imagem de fundo. Entre páginas
 * entra uma quebra de página.
 */
export function fixoParaFluxo(doc: DocModel): DocModel {
  if (doc.conteudo.forma !== 'fixo') throw new ConvertError('INTERNO');
  const paginas = doc.conteudo.paginas;
  const pagina: Pagina = paginas[0] ? { ...paginas[0].pagina, margem: paginas[0].pagina.margem ?? PAGINA_A4.margem } : PAGINA_A4;
  const blocos: Bloco[] = [];
  paginas.forEach((pg, n) => {
    if (n > 0) blocos.push({ tipo: 'quebra-pagina' });
    type Item = { y: number; x: number; bloco: Bloco };
    const itens: Item[] = [];
    for (const cx of pg.caixas) {
      const trechos: Trecho[] = [];
      cx.linhas.forEach((linha, i) => {
        if (i > 0 && trechos.length && !/\s$/.test(trechos[trechos.length - 1].texto)) trechos.push({ texto: ' ' });
        for (const t of linha) trechos.push({ ...t });
      });
      if (textoDosTrechos(trechos).trim() !== '') itens.push({ y: cx.y, x: cx.x, bloco: { tipo: 'p', trechos } });
    }
    for (const im of pg.imagens) itens.push({ y: im.y, x: im.x, bloco: { tipo: 'imagem', imagem: im.imagem, largura: im.largura, altura: im.altura } });
    // ordem de leitura: de cima para baixo; na mesma faixa (FAIXA_DE_LEITURA_PT), da esquerda para a direita
    itens.sort((a, b) => (Math.abs(a.y - b.y) > FAIXA_DE_LEITURA_PT ? a.y - b.y : a.x - b.x));
    if (itens.length === 0 && pg.fundo) blocos.push({ tipo: 'imagem', imagem: pg.fundo, largura: pg.pagina.largura, altura: pg.pagina.altura });
    for (const i of itens) blocos.push(i.bloco);
  });
  return { meta: doc.meta, conteudo: { forma: 'fluxo', pagina, blocos }, imagens: doc.imagens, avisos: doc.avisos };
}

/** Caminhos de adaptação: de → para. */
const CAMINHOS: Record<Forma, Partial<Record<Forma, (d: DocModel) => DocModel>>> = {
  planilha: { fluxo: d => planilhaParaFluxo(d) },
  fluxo: { planilha: fluxoParaPlanilha },
  fixo: { fluxo: fixoParaFluxo, planilha: d => fluxoParaPlanilha(fixoParaFluxo(d)) },
};

/** Dá para entregar um modelo na forma `de` a um escritor que aceita `aceita`? */
export function podeAdaptar(de: Forma, aceita: readonly Forma[]): boolean {
  return aceita.includes(de) || aceita.some(a => !!CAMINHOS[de][a]);
}

/**
 * Devolve o modelo numa forma que o escritor aceita (a primeira possível, na ordem de preferência dele).
 * Se já está numa forma aceita, devolve o próprio modelo. Sem caminho: NAO_SUPORTADO.
 */
export function adaptar(doc: DocModel, aceita: readonly Forma[]): DocModel {
  const de: Conteudo['forma'] = doc.conteudo.forma;
  if (aceita.includes(de)) return doc;
  for (const a of aceita) { const f = CAMINHOS[de][a]; if (f) return f(doc); }
  throw new ConvertError('NAO_SUPORTADO');
}

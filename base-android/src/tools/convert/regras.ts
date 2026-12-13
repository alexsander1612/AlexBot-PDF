/**
 * Fase C (C14, Luna): regras PURAS das telas do conversor. Sem React e sem DOM: roda no node (tests/convert-telas.test.ts).
 * Decide o que a tela oferece (grupos de formatos, modos do Word, intervalo de páginas, OCR com confirmação),
 * monta os pedidos para `converter` e formata números, progresso e contagens em pt-BR.
 */
import { ENTRADAS, SAIDAS, formatosDeSaida, planoDoPdf, reconhecer } from '../../core/convert/formatos.ts';
import { LIMITES } from '../../core/convert/limites.ts';
import { TETO_JUNTAR_BYTES } from '../../core/convert/compor/juntar-tetos.ts';
import { NOMES_DAS_ETAPAS } from '../../core/convert/progresso.ts';
import type { FormatoEntrada, FormatoSaida, OpcoesEntrada, OpcoesSaida, Pedido, Progresso } from '../../core/convert/contrato.ts';

const MB = 1024 * 1024;

/* ---------- Word: duas opções ---------- */
/** Só DOCX, ODT e RTF têm tela de opções (D119). Os demais convertem direto. */
export const FORMATOS_WORD: readonly FormatoSaida[] = ['docx', 'odt', 'rtf'];
export const temTelaDeOpcoes = (f: FormatoSaida): boolean => FORMATOS_WORD.includes(f);

export type ModoWord = 'editavel' | 'identico';
export const MODOS_WORD: readonly { id: ModoWord; nome: string; descricao: string }[] = [
  { id: 'editavel', nome: 'Texto editável', descricao: 'O texto vira parágrafos fáceis de mudar. A posição das coisas pode mudar um pouco.' },
  { id: 'identico', nome: 'Aparência idêntica', descricao: 'A página fica igual à do PDF. Bom para conferir e imprimir. Editar dá mais trabalho.' },
];
export const MODO_PADRAO: ModoWord = 'editavel';

/* ---------- grupos de formatos (listas e grade) ---------- */
export interface GrupoFormatos<F extends string> { titulo: string; formatos: F[] }

/** Saídas de PDF, nos grupos do protótipo. Todo formato de saída (menos o próprio PDF) está em um grupo: ver o teste. */
export const GRUPOS_DE_SAIDA: readonly GrupoFormatos<FormatoSaida>[] = [
  { titulo: 'Documento', formatos: ['docx', 'odt', 'rtf', 'txt'] },
  { titulo: 'Planilha', formatos: ['xlsx', 'xls', 'ods', 'csv'] },
  { titulo: 'Apresentação', formatos: ['pptx', 'odp'] },
  { titulo: 'Imagem', formatos: ['jpg', 'png', 'webp', 'tiff'] },
  { titulo: 'Web e leitura', formatos: ['html', 'epub', 'md'] },
];

/** Entradas aceitas para PDF, nos grupos da seção "Formatos aceitos". PDF não entra (é o outro sentido). */
export const GRUPOS_DE_ENTRADA: readonly GrupoFormatos<FormatoEntrada>[] = [
  { titulo: 'Documento', formatos: ['docx', 'doc', 'odt', 'rtf', 'txt', 'md'] },
  { titulo: 'Planilha', formatos: ['xlsx', 'xls', 'ods', 'csv'] },
  { titulo: 'Apresentação', formatos: ['pptx', 'odp'] },
  { titulo: 'Imagem', formatos: ['jpg', 'png', 'webp', 'gif', 'bmp', 'tiff', 'heic', 'svg'] },
  { titulo: 'Web e leitura', formatos: ['html', 'epub'] },
];

/** Só os grupos com formatos disponíveis; o que não estiver num grupo vai para "Outros" (não some da tela). */
export function agruparSaidas(disponiveis: readonly FormatoSaida[]): GrupoFormatos<FormatoSaida>[] {
  const ok = new Set<FormatoSaida>(disponiveis);
  const noGrupo = new Set<FormatoSaida>();
  const grupos = GRUPOS_DE_SAIDA.map(g => {
    g.formatos.forEach(f => noGrupo.add(f));
    return { titulo: g.titulo, formatos: g.formatos.filter(f => ok.has(f)) };
  }).filter(g => g.formatos.length > 0);
  const sobra = disponiveis.filter(f => !noGrupo.has(f));
  if (sobra.length) grupos.push({ titulo: 'Outros', formatos: sobra });
  return grupos;
}

/** Formatos de SAÍDA para uma entrada: os que o motor oferece, sem o formato igual ao de entrada (JPG não lista JPG). */
export function saidasDe(entrada: FormatoEntrada): FormatoSaida[] { return formatosDeSaida(entrada).filter(f => f !== entrada); }

/** Formatos de SAÍDA de um PDF (a tela de PDF para outro formato). PDF nunca vira PDF. */
export function saidasDoPdf(): FormatoSaida[] { return saidasDe('pdf'); }

/** Nome curto para rótulos: "Word (DOCX)" → "Word". */
export function nomeCurto(f: FormatoSaida): string { return SAIDAS[f].rotulo.replace(/\s*\(.*\)\s*$/, ''); }

/** Texto para a tecla de formato (leitor de tela): "Converter em DOCX, Word". */
export function rotuloDaTecla(f: FormatoSaida): string { return `Converter em ${f.toUpperCase()}, ${nomeCurto(f)}`; }

/** Seletor do sistema: extensões e tipos MIME de toda entrada aceita, exceto PDF. Nunca abre a câmera. */
export function aceitaDoSeletor(): string {
  const partes = new Set<string>();
  for (const f of Object.keys(ENTRADAS) as FormatoEntrada[]) {
    if (f === 'pdf') continue;
    for (const e of ENTRADAS[f].extensoes) partes.add(`.${e}`);
    for (const m of ENTRADAS[f].mimes) partes.add(m);
  }
  return [...partes].join(',');
}

/* ---------- arquivos de entrada: teto e triagem ---------- */
/** Teto de tamanho por família (limites.ts): o que passar disto nem é lido. */
export function tetoDoArquivo(f: FormatoEntrada): number {
  if (f === 'pdf') return LIMITES.pdf.bytes;
  if (f === 'svg') return LIMITES.svg.bytes;
  const fam = ENTRADAS[f].familia;
  if (fam === 'zip') return LIMITES.zip.bytes;
  if (fam === 'ole') return LIMITES.binarioAntigo.bytes;
  if (fam === 'texto') return LIMITES.texto.bytes;
  return LIMITES.imagem.bytes;
}

export type Triagem = { ok: true; formato: FormatoEntrada } | { ok: false; motivo: 'formato' | 'tamanho' };

/** Triagem de um arquivo escolhido: `inicio` são os primeiros bytes (até 4 096). Formato que não converte é recusado. */
export function triarArquivo(tamanho: number, inicio: Uint8Array, nome: string): Triagem {
  const formato = reconhecer(inicio, nome);
  if (!formato || formato === 'pdf' || !ENTRADAS[formato]) return { ok: false, motivo: 'formato' };
  if (tamanho > tetoDoArquivo(formato)) return { ok: false, motivo: 'tamanho' };
  return { ok: true, formato };
}

/* ---------- páginas ---------- */
export type Intervalo = { ok: true; paginas: number[] | undefined } | { ok: false; erro: string };

/**
 * Intervalo digitado ("1-3, 5, 8-"), base 1 como o usuário vê. Vazio = todas (devolve `undefined`).
 * Saída: índices base 0, sem repetição, em ordem crescente.
 */
export function paginasDoIntervalo(texto: string, total: number): Intervalo {
  if (!texto.trim()) return { ok: true, paginas: undefined };
  const marcadas = new Set<number>();
  const tokens = texto.split(/[,;]/).map(t => t.trim()).filter(Boolean);
  for (const raw of tokens) {
    const t = raw.replace(/[–—]/g, '-').replace(/\s+/g, '');
    const m = /^(\d+)?(-)?(\d+)?$/.exec(t);
    if (!m || (!m[1] && !m[3])) return { ok: false, erro: `"${raw}" não é um intervalo válido. Use números e hífen, como 1-3 ou 8-.` };
    const a = m[1] ? Number(m[1]) : 1;
    const b = m[2] ? (m[3] ? Number(m[3]) : total) : a;
    if (a < 1 || b < 1) return { ok: false, erro: 'As páginas começam em 1.' };
    const maior = Math.max(a, b);
    if (maior > total) return { ok: false, erro: `A página ${maior} não existe: o PDF tem ${total} ${total === 1 ? 'página' : 'páginas'}.` };
    if (a > b) return { ok: false, erro: `Intervalo invertido em "${raw}": use ${b}-${a}.` };
    for (let p = a; p <= b; p++) marcadas.add(p - 1);
  }
  return { ok: true, paginas: [...marcadas].sort((x, y) => x - y) };
}

/** Quantas páginas vão ser convertidas (intervalo válido ou o PDF todo). */
export const paginasEscolhidas = (paginas: number[] | undefined, total: number): number => paginas ? paginas.length : total;

/* ---------- OCR ---------- */
export const OCR_CONFIRMA_ACIMA = LIMITES.paginas.ocrConfirmar;
export const OCR_MAXIMO = LIMITES.paginas.ocr;

/** O OCR roda na saída? Só quando a saída tem texto (fluxo, planilha) ou modo sem-texto (job.ts, linha 154). JPG/PNG/WEBP/TIFF são página inteira: não rodam. */
export function ocrRodaEm(para: FormatoSaida, modoWord?: ModoWord): boolean {
  const plano = planoDoPdf(para, modoWord ? { modoWord } : {});
  return plano.forma !== 'fixo' || plano.modo === 'sem-texto';
}

/** 'livre' segue direto; 'confirmar' pede o OK (acima de 20 páginas); 'bloqueado' passa do máximo por trabalho. */
export function situacaoOcr(paginas: number, ligado: boolean): 'livre' | 'confirmar' | 'bloqueado' {
  if (!ligado) return 'livre';
  if (paginas > OCR_MAXIMO) return 'bloqueado';
  if (paginas > OCR_CONFIRMA_ACIMA) return 'confirmar';
  return 'livre';
}

/** PDF escaneado = nenhuma das páginas amostradas tem texto. Recebe a contagem de itens de texto por página amostrada. */
export function pareceEscaneado(contagensDeTexto: readonly number[]): boolean {
  return contagensDeTexto.length > 0 && contagensDeTexto.every(n => n === 0);
}
/** Quais páginas amostrar (as três primeiras, sem passar do total). */
export function paginasDeAmostra(total: number): number[] {
  return Array.from({ length: Math.min(3, Math.max(0, total)) }, (_, i) => i);
}

/* ---------- pedidos ---------- */
export interface EntradaPdf { nome: string; bytes: Uint8Array; senha?: string }

/** Pedido de PDF → formato. `ocr` ligado = 'auto' (o motor lê só as páginas sem texto); desligado = 'nunca'. */
export function pedidoDePdf(o: { entrada: EntradaPdf; para: FormatoSaida; paginas?: number[]; ocr: boolean; modoWord?: ModoWord }): Pedido {
  const entrada: OpcoesEntrada = { ocr: o.ocr ? 'auto' : 'nunca' };
  if (o.paginas) entrada.paginas = o.paginas;
  if (o.entrada.senha) entrada.senha = o.entrada.senha;
  const saida: OpcoesSaida = {};
  if (temTelaDeOpcoes(o.para)) saida.modoWord = o.modoWord ?? MODO_PADRAO;
  return { entradas: [{ nome: o.entrada.nome, bytes: o.entrada.bytes }], para: o.para, entrada, saida };
}

/** Pedido de vários arquivos → PDF. `juntar` só vale com dois ou mais arquivos e saída PDF. */
export function pedidoDeArquivos(o: { arquivos: { nome: string; bytes: Uint8Array }[]; para: FormatoSaida; juntar: boolean }): Pedido {
  const juntar = o.juntar && o.arquivos.length > 1 && o.para === 'pdf';
  return {
    entradas: o.arquivos.map(a => ({ nome: a.nome, bytes: a.bytes })),
    para: o.para,
    ...(juntar ? { juntar: true } : {}),
  };
}

/** Rodapé da tela "Outro formato em PDF". */
export function rotuloConverter(n: number, juntar: boolean): string {
  if (n === 0) return 'Escolha os arquivos';
  if (juntar && n > 1) return `Juntar ${n} arquivos em um PDF`;
  return n === 1 ? 'Converter 1 arquivo em PDF' : `Converter ${n} arquivos em PDF`;
}

/* ---------- cancelamento e compartilhamento ---------- */
/**
 * O cancelamento pode deixar PDF já gravado: o núcleo só apaga o que não é PDF (P-1 do Vigia). Conta os arquivos que
 * o núcleo realmente gravou (`aoConcluir`), não o progresso: a etapa "Gravando" não diz se o arquivo chegou ao fim.
 */
export function pdfsPodemFicar(para: FormatoSaida | undefined, gravados: number): boolean {
  return para === 'pdf' && gravados > 0;
}

/** Move o item `i` da lista uma posição (delta -1 para cima, +1 para baixo). Fora dos limites, devolve a mesma lista. */
export function moverItem<T>(lista: readonly T[], i: number, delta: -1 | 1): T[] {
  const j = i + delta;
  if (i < 0 || i >= lista.length || j < 0 || j >= lista.length) return [...lista];
  const copia = [...lista];
  [copia[i], copia[j]] = [copia[j], copia[i]];
  return copia;
}

/** O Android envia um arquivo por vez pela ponte (um seletor por arquivo): compartilhar só com 1 arquivo. */
export const podeCompartilhar = (quantidade: number): boolean => quantidade === 1;

/** Pasta em comum dos caminhos gravados ("/a/b" para "/a/b/x.pdf" e "/a/b/c/y.pdf"). Vazio se não há caminho. */
export function pastaComum(caminhos: readonly string[]): string {
  if (caminhos.length === 0) return '';
  let comum = caminhos[0].split('/').slice(0, -1);
  for (const c of caminhos.slice(1)) {
    const pasta = c.split('/').slice(0, -1);
    let i = 0;
    while (i < comum.length && i < pasta.length && comum[i] === pasta[i]) i++;
    comum = comum.slice(0, i);
  }
  return comum.join('/') || '/';
}

/* ---------- números e progresso ---------- */
/** Tamanho em pt-BR: "240 kB" ou "1,8 MB". */
export function tamanhoLegivel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 kB';
  if (bytes < MB) return `${Math.round(bytes / 1024)} kB`;
  return `${(bytes / MB).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
}

/** Porcentagem inteira de 0 a 100 (valor inválido vale 0). */
export function porcento(fracao: number): number {
  if (!Number.isFinite(fracao)) return 0;
  return Math.min(100, Math.max(0, Math.round(fracao * 100)));
}

export type EstadoEtapa = 'feita' | 'agora' | 'pendente';
/** As quatro etapas com o estado de cada uma. `fim` = tudo feito. */
export function estadoDasEtapas(etapa: number, fim = false): { nome: string; estado: EstadoEtapa }[] {
  return NOMES_DAS_ETAPAS.map((nome, i) => ({
    nome,
    estado: fim || i < etapa ? 'feita' : i === etapa ? 'agora' : 'pendente',
  }));
}

/** Linha sob a porcentagem: "3 de 12 páginas · arquivo 2 de 3". Com OCR, começa por "Reconhecendo o texto". */
export function legendaDoProgresso(p: Progresso): string {
  const partes: string[] = [];
  if (p.unidade === 'pagina' && p.total > 0) {
    const texto = `${p.feito} de ${p.total} ${p.total === 1 ? 'página' : 'páginas'}`;
    partes.push(p.ocr ? `Reconhecendo o texto: ${texto}` : texto);
  }
  if (p.arquivos > 1) partes.push(`arquivo ${p.arquivo} de ${p.arquivos}`);
  return partes.join(' · ');
}

/** Nome da etapa para a leitura de tela: "Etapa 2 de 4: Analisando". */
export function anuncioDaEtapa(etapa: number): string {
  const i = Math.min(Math.max(0, etapa), NOMES_DAS_ETAPAS.length - 1);
  return `Etapa ${i + 1} de ${NOMES_DAS_ETAPAS.length}: ${NOMES_DAS_ETAPAS[i]}`;
}

/** "12 páginas convertidas em Word", "3 arquivos convertidos em PDF" ou "Arquivo convertido em PDF". */
export function resumoDoResultado(paginas: number, arquivos: number, destino: string): string {
  if (arquivos > 1) return `${arquivos} arquivos convertidos em ${destino}`;
  if (paginas > 0) return `${paginas} ${plural(paginas, 'página convertida', 'páginas convertidas')} em ${destino}`;
  return `Arquivo convertido em ${destino}`;
}

/** Resultado do Juntar: um arquivo só, com a conta dos arquivos de entrada ("3 arquivos juntados em um PDF"). */
export function resumoDoJuntado(arquivos: number): string {
  return `${arquivos} ${plural(arquivos, 'arquivo juntado', 'arquivos juntados')} em um PDF`;
}

/** Soma dos bytes dos arquivos passa do teto do Juntar: a tela avisa antes e não deixa começar. */
export function excedeTetoJuntar(bytesTotal: number): boolean {
  return bytesTotal > TETO_JUNTAR_BYTES;
}

/** Texto de plural simples: plural(1, 'arquivo', 'arquivos') = 'arquivo'. */
export const plural = (n: number, um: string, varios: string): string => (n === 1 ? um : varios);

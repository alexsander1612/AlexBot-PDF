/**
 * Ponte entre a tela e o Windows (PDF PC). Lê window.pdfpc, que o preload.js do Electron expõe.
 * Sem a ponte (Android, navegador de teste), nada aqui muda: a tela segue pelo caminho web.
 * Nada aqui faz rede. O arquivo é lido pelo processo principal (main.js), por id.
 *
 * Como os seletores funcionam sem mexer no core: o clique em qualquer <input type=file> (pickFiles do core,
 * tela de conversão, imagens, assinatura) passa por instalarSeletorDaJanela. Em vez da janela do navegador,
 * abre a janela "Abrir" do Windows; os arquivos escolhidos entram no input como se o navegador tivesse escolhido.
 */

/** Por que o principal recusou um arquivo. `motivo` é código fixo (formato, tamanho, link...). */
export interface Recusa {
  readonly motivo: string;
  readonly limiteMb?: number;
}

/** Arquivo escolhido ou recebido por "Abrir com". `id` é opaco: não é caminho. `recusa` vem preenchido quando foi recusado. */
export interface ArquivoAberto {
  readonly id: string;
  readonly nome: string;
  readonly tamanho: number;
  readonly recusa?: Recusa;
}

/** Resposta de "Escolher arquivos" (janela Abrir). Nome próprio para não confundir com o ResultadoAbrir da conversão. */
export interface ResultadoAbrirArquivos {
  readonly arquivos: ArquivoAberto[];
  /** Quantos caminhos escolhidos foram recusados pelo principal (formato, tamanho, link...). */
  readonly recusados: number;
  readonly recusas?: readonly ({ readonly nome: string } & Recusa)[];
}

export interface ApiPdfPc {
  versao(): Promise<string>;
  abrirArquivos(): Promise<ResultadoAbrirArquivos>;
  arquivosIniciais(): Promise<ArquivoAberto[]>;
  lerArquivo(id: string): Promise<Uint8Array>;
  /** Chama `chamar` (sem dados) quando chegam arquivos por "Abrir com". Devolve a função que cancela. */
  aoAbrirCom(chamar: () => void): () => void;
  /** Mostra o arquivo salvo pelo app no Explorer (com o id que o principal entregou). */
  mostrarNaPasta(id: string): Promise<{ ok: boolean }>;
  /** Abre o arquivo salvo pelo app com o programa padrão (o principal confere a extensão). */
  abrir(id: string): Promise<{ ok: boolean }>;
  /** Chama a função recebida quando um download termina (ou é cancelado). Devolve a função que cancela. */
  aoSalvar(chamar: (salvo: SalvoPdfPc) => void): () => void;
  escanearPdfs(): Promise<ResultadoEscaneamento>;
  aoProgressoEscaneamento(chamar: (progresso: ProgressoEscaneamento) => void): () => void;
  cancelarEscaneamento(): void;
}

/** Um PDF achado pelo escaneamento. `id` é opaco (o mesmo registro do "Abrir com"); `pasta` é só o nome da pasta, não o caminho. */
export interface ItemEscaneado { id: string; nome: string; pasta: string; bytes: number; modificadoMs: number }

/** Resultado do escaneamento: ok com a lista, ou ok falso com o motivo (ex.: "em-andamento"). */
export type ResultadoEscaneamento =
  | { ok: true; itens: ItemEscaneado[]; total: number; interrompido: boolean; limiteAtingido: boolean }
  | { ok: false; motivo: string };

/** Andamento do escaneamento: pastas percorridas, PDFs achados e o nome da pasta atual (não o caminho). */
export interface ProgressoEscaneamento { pastasVistas: number; pdfsAchados: number; local: string }

/** Aviso do principal sobre um download: id vazio se não foi concluído; nome é o nome sugerido, não o caminho. */
export interface SalvoPdfPc { id: string; nome: string; estado: string }

/** Erro de quem chama a ponte quando ela não existe: a tela deve seguir pelo caminho web. */
export class SemPonteError extends Error {
  constructor() {
    super('sem-ponte');
    this.name = 'SemPonteError';
  }
}

/** Nomes das funções que window.pdfpc precisa ter. Falta uma: a ponte é tratada como ausente (caminho web). */
const METODOS: readonly (keyof ApiPdfPc)[] = ['versao', 'abrirArquivos', 'arquivosIniciais', 'lerArquivo', 'aoAbrirCom', 'mostrarNaPasta', 'abrir', 'aoSalvar', 'escanearPdfs', 'aoProgressoEscaneamento', 'cancelarEscaneamento'];

/**
 * A ponte do Windows, se existir e tiver as oito funções. Senão, null.
 * Faz: lê window.pdfpc como objeto parcial e confere cada função; o cast para ApiPdfPc só depois dessa conferência.
 */
export function ponteDesktop(): ApiPdfPc | null {
  const janela = (globalThis as { window?: { pdfpc?: Partial<Record<keyof ApiPdfPc, unknown>> } }).window;
  const ponte = janela?.pdfpc;
  if (!ponte) return null;
  return METODOS.every((m) => typeof ponte[m] === 'function') ? (ponte as ApiPdfPc) : null;
}

/** true se o app roda dentro do PDF PC (Electron com a ponte). É a checagem que as telas usam para trocar o caminho. */
export function ehPdfPcDesktop(): boolean {
  return ponteDesktop() !== null;
}

/** Substituto sem Windows: versão 'web', nada pendente, abrir recusado (a tela usa o seletor do navegador). */
export const PONTE_WEB: ApiPdfPc = {
  versao: async () => 'web',
  abrirArquivos: async () => { throw new SemPonteError(); },
  arquivosIniciais: async () => [],
  lerArquivo: async () => { throw new SemPonteError(); },
  aoAbrirCom: () => () => {},
  mostrarNaPasta: async () => { throw new SemPonteError(); },
  abrir: async () => { throw new SemPonteError(); },
  aoSalvar: () => () => {},
  // Fora do PC não há escaneamento: a resposta é o motivo, e a tela mostra que a função não existe neste sistema.
  escanearPdfs: async () => ({ ok: false, motivo: 'sem-ponte' }),
  aoProgressoEscaneamento: () => () => {},
  cancelarEscaneamento: () => {},
};

/** Use esta função na tela: devolve a ponte do Windows ou o substituto web. */
export function ponteOuWeb(): ApiPdfPc {
  return ponteDesktop() ?? PONTE_WEB;
}

/* ---------- arquivos e seletor ---------- */

// Tipo MIME de cada extensão aceita pelo app. O Windows não envia o tipo do arquivo, então ele é deduzido daqui.
// Os nomes das extensões seguem main.js (FAMILIA_POR_EXTENSAO). Nenhum teste confere esta tabela de MIME contra o core.
const MIME_POR_EXTENSAO: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  docm: 'application/vnd.ms-word.document.macroEnabled.12',
  doc: 'application/msword',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  xls: 'application/vnd.ms-excel',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pptm: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  epub: 'application/epub+zip',
  rtf: 'application/rtf',
  txt: 'text/plain',
  text: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  htm: 'text/html',
  html: 'text/html',
  xhtml: 'application/xhtml+xml',
  svg: 'image/svg+xml',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  heic: 'image/heic',
  heif: 'image/heif',
};

/** Extensão em minúsculas, sem o ponto ("Relatório.PDF" vira "pdf"). Nome sem ponto vira ''. */
function extensaoDe(nome: string): string {
  const i = nome.lastIndexOf('.');
  return i >= 0 ? nome.slice(i + 1).toLowerCase() : '';
}

/** Tipo MIME pela extensão (o que o Windows não entrega). Desconhecido: application/octet-stream. */
export function mimeDe(nome: string): string {
  return MIME_POR_EXTENSAO[extensaoDe(nome)] ?? 'application/octet-stream';
}

/** O arquivo casa com o `accept` do input? Aceita ".ext", "tipo/*" e "tipo/subtipo" (como o navegador). Vazio = qualquer um. */
export function casaComAccept(nome: string, accept: string | null | undefined): boolean {
  if (!accept || accept.trim() === '') return true;
  const ext = `.${extensaoDe(nome)}`;
  const mime = mimeDe(nome);
  // Cada item do accept é um de três formatos: ".ext" (confere a extensão), "tipo/*" (confere o começo do MIME,
  // "image/" por exemplo; o slice tira só o "*") ou "tipo/subtipo" (confere o MIME inteiro).
  return accept.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean).some((t) => {
    if (t.startsWith('.')) return t === ext;
    if (t.endsWith('/*')) return mime.startsWith(t.slice(0, -1));
    return t === mime;
  });
}

/** Lista de arquivos (FileList de verdade) para um input. DataTransfer existe no navegador e no Electron. */
export function listaDeArquivos(arquivos: File[]): FileList {
  const transferencia = new DataTransfer();
  for (const f of arquivos) transferencia.items.add(f);
  return transferencia.files;
}

/** Entrega arquivos a um input e avisa a tela (input e change), como o navegador faria depois de escolher. */
export function entregarArquivos(
  input: { files: FileList | null; dispatchEvent(evento: Event): boolean },
  arquivos: File[],
  criarLista: (arquivos: File[]) => FileList = listaDeArquivos,
): void {
  input.files = criarLista(arquivos);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Fila do próximo clique num input de arquivo (usada pelo "Abrir com"). Consumida uma vez. */
let proximoSeletor: File[] | null = null;

/** Os arquivos que o próximo input de arquivo vai receber, no lugar da janela do Windows. */
export function prepararProximoSeletor(arquivos: File[]): void {
  proximoSeletor = arquivos;
}

/** Texto do aviso de recusa, por arquivo. Motivo desconhecido cai no texto genérico. */
export function textoDaRecusa(nome: string, motivo: string, limiteMb?: number): string {
  switch (motivo) {
    case 'formato': return `Arquivo ${nome} não aceito: formato não suportado`;
    case 'tamanho': return limiteMb ? `Arquivo ${nome} não aceito: grande demais (limite ${limiteMb} MB)` : `Arquivo ${nome} não aceito: grande demais`;
    case 'quantidade': return `Arquivo ${nome} não aceito: escolha menos arquivos de cada vez`;
    case 'accept': return `Arquivo ${nome} não aceito: este campo não recebe esse tipo de arquivo`;
    case 'vazio': return `Arquivo ${nome} não aceito: está vazio`;
    case 'nao-existe': return `Arquivo ${nome} não encontrado. Ele pode ter sido movido ou apagado.`;
    case 'link':
    case 'caminho-nao-canonico': return `Arquivo ${nome} não aceito: atalho ou link não é permitido`;
    case 'nao-arquivo': return `Arquivo ${nome} não aceito: não é um arquivo`;
    case 'nome-reservado':
    case 'nome-invalido':
    case 'caminho-invalido':
    case 'fluxo-alternativo': return `Arquivo ${nome} não aceito: nome ou caminho não permitido`;
    case 'mudou-desde-a-escolha': return `Arquivo ${nome} mudou desde a escolha. Escolha de novo.`;
    default: return `Arquivo ${nome} não pôde ser aberto.`;
  }
}

let avisoDeRecusa: ((texto: string) => void) | null = null;

/** A tela liga o aviso (toast do app) uma vez. Sem ligação, a recusa vai para o console. */
export function ligarAvisoDeRecusa(aviso: (texto: string) => void): void {
  avisoDeRecusa = aviso;
}

/** Mostra um aviso ao usuário (toast). Sem ligação, vai para o console. */
export function avisarTexto(texto: string): void {
  if (avisoDeRecusa) avisoDeRecusa(texto);
  else console.warn('[pdfpc]', texto);
}

/** Mostra a recusa de um arquivo ao usuário: nunca em silêncio. */
export function avisarRecusa(nome: string, motivo: string, limiteMb?: number): void {
  avisarTexto(textoDaRecusa(nome, motivo, limiteMb));
}

/** Motivo de um erro vindo do principal ("Error: nao-encontrado" vira "nao-encontrado"). */
function motivoDoErro(erro: unknown): string {
  const texto = String((erro as Error)?.message ?? erro ?? '');
  const partes = texto.split(': ');
  return (partes[partes.length - 1] ?? '').trim() || 'nao-lido';
}

/** Separa o que casa com o `accept` do input. O que não casa é avisado (nunca some). */
function separarPorAccept(arquivos: File[], accept: string | null | undefined): File[] {
  const casados: File[] = [];
  for (const f of arquivos) {
    if (casaComAccept(f.name, accept)) casados.push(f);
    else avisarRecusa(f.name, 'accept');
  }
  return casados;
}

/** Lê os bytes pelo id e monta File. Recusado (aceito ou não) é avisado ao usuário e fica de fora. */
export async function arquivosDaPonte(ponte: ApiPdfPc, lista: readonly ArquivoAberto[]): Promise<File[]> {
  const arquivos: File[] = [];
  for (const a of lista) {
    if (a.recusa) { avisarRecusa(a.nome, a.recusa.motivo, a.recusa.limiteMb); continue; }
    try {
      const bytes = await ponte.lerArquivo(a.id);
      arquivos.push(new File([bytes], a.nome, { type: mimeDe(a.nome) }));
    } catch (erro) {
      avisarRecusa(a.nome, motivoDoErro(erro));
    }
  }
  return arquivos;
}

// Já instalado? Impede duas camadas de "clique interceptado" (uma sobre a outra).
let seletorInstalado = false;

/**
 * Faz todo clique em <input type=file> abrir a janela do Windows (ou usar a fila de "Abrir com").
 * Idempotente. `proto` é injetável para teste; no app é HTMLInputElement.prototype.
 */
export function instalarSeletorDaJanela(
  ponte: ApiPdfPc,
  proto: { click: () => void } = HTMLInputElement.prototype,
  criarLista: (arquivos: File[]) => FileList = listaDeArquivos,
): boolean {
  if (seletorInstalado) return false;
  const original = proto.click;
  proto.click = function (this: unknown) {
    const alvo = this as { type?: string; accept?: string; files: FileList | null; dispatchEvent(e: Event): boolean };
    if (alvo.type !== 'file') { original.call(this); return; }
    if (proximoSeletor) {
      const arquivos = proximoSeletor;
      proximoSeletor = null;
      const casados = separarPorAccept(arquivos, alvo.accept);
      if (casados.length === 0) alvo.dispatchEvent(new Event('cancel'));
      else entregarArquivos(alvo, casados, criarLista);
      return;
    }
    void escolherPelaJanela(alvo, ponte, criarLista);
  };
  seletorInstalado = true;
  return true;
}

/**
 * Abre a janela do Windows para um input e entrega o escolhido. Faz: pede a escolha ao principal, avisa as recusas,
 * lê os aceitos pelo id e filtra pelo accept. Se nada sobra, dispara "cancel" (a tela trata como cancelamento).
 * Qualquer falha vira um aviso e também "cancel", para a tela não ficar esperando.
 */
async function escolherPelaJanela(
  alvo: { accept?: string; files: FileList | null; dispatchEvent(e: Event): boolean },
  ponte: ApiPdfPc,
  criarLista: (arquivos: File[]) => FileList,
): Promise<void> {
  try {
    const escolha = await ponte.abrirArquivos();
    for (const r of escolha.recusas ?? []) avisarRecusa(r.nome, r.motivo, r.limiteMb);
    const arquivos = await arquivosDaPonte(ponte, escolha.arquivos);
    const casados = separarPorAccept(arquivos, alvo.accept);
    if (casados.length === 0) alvo.dispatchEvent(new Event('cancel'));
    else entregarArquivos(alvo, casados, criarLista);
  } catch (erro) {
    avisarTexto('Não deu para abrir a janela de escolha. Tente de novo.');
    console.warn('[pdfpc] escolha de arquivo não concluída:', motivoDoErro(erro));
    alvo.dispatchEvent(new Event('cancel'));
  }
}

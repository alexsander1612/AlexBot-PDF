/**
 * Fase C (C01, Bento): tabela de formatos (id, extensões, MIME, assinatura, formas) e o reconhecimento da entrada.
 * Puro: roda na janela, no worker e no node.
 *
 * O formato de ENTRADA é decidido pelos bytes (assinatura) e, dentro de uma mesma família (ZIP, OLE, texto), pela
 * extensão. A extensão de SAÍDA vem sempre desta tabela, nunca do arquivo de entrada.
 */
import type { FormatoEntrada, FormatoSaida, ModoPagina, OpcoesSaida } from './contrato.ts';
import type { Forma } from './modelo.ts';
import { ESCRITORES } from './registro.ts';

export interface InfoEntrada { rotulo: string; extensoes: string[]; mimes: string[]; familia: 'pdf' | 'zip' | 'ole' | 'texto' | 'imagem'; forma: Forma | 'varia' }
export interface InfoSaida { rotulo: string; extensao: string; mime: string; aceita: Forma[]; /** Vários arquivos numa subpasta do trabalho. */ pasta?: boolean; /** Usa a imagem da página (teto de 300 páginas). */ comImagem?: boolean }

const OOXML = 'application/vnd.openxmlformats-officedocument.';
const ODF = 'application/vnd.oasis.opendocument.';

export const ENTRADAS: Record<FormatoEntrada, InfoEntrada> = {
  pdf:  { rotulo: 'PDF', extensoes: ['pdf'], mimes: ['application/pdf'], familia: 'pdf', forma: 'varia' },
  docx: { rotulo: 'Word (DOCX)', extensoes: ['docx', 'docm'], mimes: [OOXML + 'wordprocessingml.document'], familia: 'zip', forma: 'fluxo' },
  doc:  { rotulo: 'Word antigo (DOC)', extensoes: ['doc'], mimes: ['application/msword'], familia: 'ole', forma: 'fluxo' },
  odt:  { rotulo: 'Texto OpenDocument (ODT)', extensoes: ['odt'], mimes: [ODF + 'text'], familia: 'zip', forma: 'fluxo' },
  rtf:  { rotulo: 'RTF', extensoes: ['rtf'], mimes: ['application/rtf', 'text/rtf'], familia: 'texto', forma: 'fluxo' },
  txt:  { rotulo: 'Texto (TXT)', extensoes: ['txt', 'text'], mimes: ['text/plain'], familia: 'texto', forma: 'fluxo' },
  md:   { rotulo: 'Markdown', extensoes: ['md', 'markdown'], mimes: ['text/markdown'], familia: 'texto', forma: 'fluxo' },
  xlsx: { rotulo: 'Excel (XLSX)', extensoes: ['xlsx', 'xlsm'], mimes: [OOXML + 'spreadsheetml.sheet'], familia: 'zip', forma: 'planilha' },
  xls:  { rotulo: 'Excel antigo (XLS)', extensoes: ['xls'], mimes: ['application/vnd.ms-excel'], familia: 'ole', forma: 'planilha' },
  ods:  { rotulo: 'Planilha OpenDocument (ODS)', extensoes: ['ods'], mimes: [ODF + 'spreadsheet'], familia: 'zip', forma: 'planilha' },
  csv:  { rotulo: 'CSV', extensoes: ['csv'], mimes: ['text/csv'], familia: 'texto', forma: 'planilha' },
  pptx: { rotulo: 'PowerPoint (PPTX)', extensoes: ['pptx', 'pptm'], mimes: [OOXML + 'presentationml.presentation'], familia: 'zip', forma: 'fixo' },
  odp:  { rotulo: 'Apresentação OpenDocument (ODP)', extensoes: ['odp'], mimes: [ODF + 'presentation'], familia: 'zip', forma: 'fixo' },
  jpg:  { rotulo: 'JPG', extensoes: ['jpg', 'jpeg'], mimes: ['image/jpeg'], familia: 'imagem', forma: 'fixo' },
  png:  { rotulo: 'PNG', extensoes: ['png'], mimes: ['image/png'], familia: 'imagem', forma: 'fixo' },
  webp: { rotulo: 'WEBP', extensoes: ['webp'], mimes: ['image/webp'], familia: 'imagem', forma: 'fixo' },
  gif:  { rotulo: 'GIF', extensoes: ['gif'], mimes: ['image/gif'], familia: 'imagem', forma: 'fixo' },
  bmp:  { rotulo: 'BMP', extensoes: ['bmp'], mimes: ['image/bmp'], familia: 'imagem', forma: 'fixo' },
  tiff: { rotulo: 'TIFF', extensoes: ['tif', 'tiff'], mimes: ['image/tiff'], familia: 'imagem', forma: 'fixo' },
  heic: { rotulo: 'HEIC', extensoes: ['heic', 'heif'], mimes: ['image/heic', 'image/heif'], familia: 'imagem', forma: 'fixo' },
  svg:  { rotulo: 'SVG', extensoes: ['svg'], mimes: ['image/svg+xml'], familia: 'texto', forma: 'fixo' },
  html: { rotulo: 'HTML', extensoes: ['html', 'htm', 'xhtml'], mimes: ['text/html'], familia: 'texto', forma: 'fluxo' },
  epub: { rotulo: 'EPUB', extensoes: ['epub'], mimes: ['application/epub+zip'], familia: 'zip', forma: 'fluxo' },
};

export const SAIDAS: Record<FormatoSaida, InfoSaida> = {
  pdf:  { rotulo: 'PDF', extensao: 'pdf', mime: 'application/pdf', aceita: ['fluxo', 'fixo'] },
  docx: { rotulo: 'Word (DOCX)', extensao: 'docx', mime: OOXML + 'wordprocessingml.document', aceita: ['fluxo', 'fixo'] },
  odt:  { rotulo: 'Texto OpenDocument (ODT)', extensao: 'odt', mime: ODF + 'text', aceita: ['fluxo'] },
  rtf:  { rotulo: 'RTF', extensao: 'rtf', mime: 'application/rtf', aceita: ['fluxo'] },
  txt:  { rotulo: 'Texto (TXT)', extensao: 'txt', mime: 'text/plain', aceita: ['fluxo'] },
  xlsx: { rotulo: 'Excel (XLSX)', extensao: 'xlsx', mime: OOXML + 'spreadsheetml.sheet', aceita: ['planilha'] },
  xls:  { rotulo: 'Excel antigo (XLS)', extensao: 'xls', mime: 'application/vnd.ms-excel', aceita: ['planilha'] },
  ods:  { rotulo: 'Planilha OpenDocument (ODS)', extensao: 'ods', mime: ODF + 'spreadsheet', aceita: ['planilha'] },
  csv:  { rotulo: 'CSV', extensao: 'csv', mime: 'text/csv', aceita: ['planilha'], pasta: true },
  pptx: { rotulo: 'PowerPoint (PPTX)', extensao: 'pptx', mime: OOXML + 'presentationml.presentation', aceita: ['fixo'], comImagem: true },
  odp:  { rotulo: 'Apresentação OpenDocument (ODP)', extensao: 'odp', mime: ODF + 'presentation', aceita: ['fixo'], comImagem: true },
  jpg:  { rotulo: 'JPG', extensao: 'jpg', mime: 'image/jpeg', aceita: ['fixo'], pasta: true, comImagem: true },
  png:  { rotulo: 'PNG', extensao: 'png', mime: 'image/png', aceita: ['fixo'], pasta: true, comImagem: true },
  webp: { rotulo: 'WEBP', extensao: 'webp', mime: 'image/webp', aceita: ['fixo'], pasta: true, comImagem: true },
  tiff: { rotulo: 'TIFF', extensao: 'tiff', mime: 'image/tiff', aceita: ['fixo'], comImagem: true },
  html: { rotulo: 'HTML', extensao: 'html', mime: 'text/html', aceita: ['fluxo'] },
  epub: { rotulo: 'EPUB', extensao: 'epub', mime: 'application/epub+zip', aceita: ['fluxo'] },
  md:   { rotulo: 'Markdown', extensao: 'md', mime: 'text/markdown', aceita: ['fluxo'], pasta: true },
};

export const FORMATOS_ENTRADA = Object.keys(ENTRADAS) as FormatoEntrada[];
export const FORMATOS_SAIDA = Object.keys(SAIDAS) as FormatoSaida[];

/** Extensão em minúsculas, sem o ponto ('' se não houver). */
export function extensaoDe(nome: string): string {
  const base = nome.slice(Math.max(nome.lastIndexOf('/'), nome.lastIndexOf('\\')) + 1);
  const p = base.lastIndexOf('.');
  return p <= 0 ? '' : base.slice(p + 1).toLowerCase();
}
/** Nome sem pasta e sem a última extensão (base do nome de saída). O nativo ainda limpa o nome. */
export function nomeBaseDe(nome: string): string {
  const base = nome.slice(Math.max(nome.lastIndexOf('/'), nome.lastIndexOf('\\')) + 1);
  const p = base.lastIndexOf('.');
  const semExt = (p <= 0 ? base : base.slice(0, p)).replace(/[\u0000-\u001f\u007f/\\:*?"<>|‪-‮⁦-⁩]/g, '_').replace(/\.{2,}/g, '.').trim();
  return semExt.slice(0, 100) || 'Documento';
}

function porExtensao(ext: string, familia?: InfoEntrada['familia']): FormatoEntrada | null {
  if (!ext) return null;
  for (const f of FORMATOS_ENTRADA) if ((!familia || ENTRADAS[f].familia === familia) && ENTRADAS[f].extensoes.includes(ext)) return f;
  return null;
}
const comeca = (b: Uint8Array, sig: number[], em = 0) => b.length >= em + sig.length && sig.every((v, i) => b[em + i] === v);
const ascii = (b: Uint8Array, de: number, ate: number) => { let s = ''; for (let i = de; i < Math.min(ate, b.length); i++) s += String.fromCharCode(b[i]); return s; };

const MIME_NO_ZIP: Record<string, FormatoEntrada> = {
  [ODF + 'text']: 'odt', [ODF + 'spreadsheet']: 'ods', [ODF + 'presentation']: 'odp', 'application/epub+zip': 'epub',
};
const MARCAS_HEIC = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);

/**
 * Formato de entrada pelos primeiros bytes (até 4 096) e pelo nome. `null` = não reconhecido / não suportado.
 * A assinatura manda; a extensão só desempata dentro da família (ZIP, OLE, texto).
 */
export function reconhecer(inicio: Uint8Array, nome: string): FormatoEntrada | null {
  const ext = extensaoDe(nome);
  const b = inicio;
  if (b.length === 0) return null;
  if (ascii(b, 0, 1024).includes('%PDF-')) return 'pdf';
  if (comeca(b, [0x50, 0x4b, 0x03, 0x04])) {
    // ODF e EPUB trazem o tipo na primeira entrada ("mimetype", sem compressão): vale mais que a extensão
    if (ascii(b, 30, 38) === 'mimetype') {
      const tipo = ascii(b, 38, 38 + 80);
      for (const m of Object.keys(MIME_NO_ZIP)) if (tipo.startsWith(m) && !/[a-z-]/.test(tipo.charAt(m.length))) return MIME_NO_ZIP[m];
    }
    return porExtensao(ext, 'zip');
  }
  if (comeca(b, [0x50, 0x4b, 0x05, 0x06]) || comeca(b, [0x50, 0x4b, 0x07, 0x08])) return null;   // ZIP vazio ou partido
  if (comeca(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return porExtensao(ext, 'ole');
  if (comeca(b, [0xff, 0xd8, 0xff])) return 'jpg';
  if (comeca(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a') return 'gif';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'webp';
  if (comeca(b, [0x49, 0x49, 0x2a, 0x00]) || comeca(b, [0x4d, 0x4d, 0x00, 0x2a])) return 'tiff';
  if (ascii(b, 4, 8) === 'ftyp') {
    if (MARCAS_HEIC.has(ascii(b, 8, 12))) return 'heic';
    return null;                                                   // outro contêiner ISO (vídeo, AVIF...): fora
  }
  if (comeca(b, [0x42, 0x4d]) && ext === 'bmp') return 'bmp';
  if (ascii(b, 0, 5) === '{\\rtf') return 'rtf';
  // daqui em diante só texto: binário com extensão de texto é recusado
  const utf16 = comeca(b, [0xff, 0xfe]) || comeca(b, [0xfe, 0xff]);
  if (!utf16) for (let i = 0; i < Math.min(b.length, 4096); i++) if (b[i] === 0) return null;
  const f = porExtensao(ext, 'texto');
  if (f === 'rtf') return null;                                    // .rtf sem a assinatura não é RTF
  if (f === 'svg') return /<svg[\s>]/i.test(utf16 ? ascii(b.filter(v => v !== 0), 0, 4096) : ascii(b, 0, 4096)) ? 'svg' : null;
  return f;
}

/**
 * Saídas possíveis para uma entrada, DERIVADAS dos escritores registrados (registro.ts) e da forma do modelo:
 *  - PDF → todo escritor registrado, exceto o próprio PDF;
 *  - outro formato X → 'pdf' (se registrado) mais os escritores registrados cuja `aceita` (SAIDAS) contém a forma
 *    que o leitor de X produz (ENTRADAS[X].forma). Entrada desconhecida → [].
 * Puro e síncrono: lê só as chaves do registro, não carrega módulo nenhum.
 */
export function formatosDeSaida(entrada: FormatoEntrada): FormatoSaida[] {
  const registrados = Object.keys(ESCRITORES) as FormatoSaida[];
  if (entrada === 'pdf') return registrados.filter(f => f !== 'pdf');
  const info = ENTRADAS[entrada];
  if (!info) return [];
  const forma = info.forma;
  const compativeis = registrados.filter(f => f !== 'pdf' && forma !== 'varia' && SAIDAS[f]?.aceita.includes(forma));
  return registrados.includes('pdf') ? ['pdf', ...compativeis] : compativeis;
}

export interface PlanoDoPdf { forma: Forma; modo: ModoPagina; /** Conta no teto de 300 páginas. */ comImagem: boolean }
/** Para um PDF de entrada: em que forma o modelo será montado e o que a janela tira de cada página. */
export function planoDoPdf(para: FormatoSaida, opcoes: OpcoesSaida = {}): PlanoDoPdf {
  switch (para) {
    case 'jpg': case 'png': case 'webp': case 'tiff': return { forma: 'fixo', modo: 'inteira', comImagem: true };
    case 'pptx': case 'odp': return { forma: 'fixo', modo: 'sem-texto', comImagem: true };
    case 'docx': return opcoes.modoWord === 'identico' ? { forma: 'fixo', modo: 'sem-texto', comImagem: true } : { forma: 'fluxo', modo: 'texto', comImagem: false };
    case 'xlsx': case 'xls': case 'ods': case 'csv': return { forma: 'planilha', modo: 'texto', comImagem: false };
    default: return { forma: 'fluxo', modo: 'texto', comImagem: false };
  }
}

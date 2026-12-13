/**
 * Fase C (C11, Vigia, §5.3): ponte TIPADA entre a conversão e o nativo Android. Sem permissão nova.
 *  - `gravador()` implementa o Gravador de core/convert/contrato.ts: os arquivos convertidos vão para
 *    Documents/PDF/Convertidos[/grupo] (saveConverted); PDF de saída segue o caminho de sempre (saveNew) e
 *    passa por `registrarPdf`, para entrar na lista do app. Escreve em pedaços de 3 MB (múltiplo de 3).
 *  - `decodificarHeic()` manda a foto HEIC ao nativo e lê o JPEG em pedaços (cacheDir, apagado ao fim).
 *  - `compartilhar()` e `abrir()` levam o convertido a outro app por cópia do nativo (só leitura).
 *  - `telaAcesa()` mantém a tela ligada durante a conversão (bandeira da janela, sem WAKE_LOCK).
 * No navegador/dev, `aparelhoWeb()`: o resultado vai por download e HEIC/abrir não estão disponíveis.
 * Sem import de ../db nem de ./index: o módulo carrega no node (tests/convert-nativo.test.ts), com ponte falsa.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { ArquivoGerado, Gravador, GravacaoAberta } from '../convert/contrato.ts';
import { ConvertError, ehConvertError } from '../convert/erros.ts';
import { SAIDAS, extensaoDe, nomeBaseDe } from '../convert/formatos.ts';

/** Bytes de cada appendWrite: múltiplo de 3, para o base64 de um pedaço encaixar no seguinte sem padding. */
export const TAMANHO_PEDACO = 3 * 1024 * 1024;
/** Teto de conferência do JPEG devolvido pelo nativo (o nativo já limita a 40 MP; isto é defesa a mais). */
export const LIMITE_JPEG = 100 * 1024 * 1024;
const MIME_PDF = 'application/pdf';

/** Metadados do arquivo depois do commit (formato do nativo). */
export interface InfoGravado { path: string; name: string; folder: string; size: number; mtime: number }

/** Chamadas do nativo que a conversão usa. Os nomes e formas são os dos métodos de PdfLocator, Convert e OpenWith. */
export interface PonteConversao {
  saveConverted(o: { name: string; ext: string; group?: string }): Promise<{ token: string; path: string; name: string; folder: string }>;
  saveNew(o: { name: string }): Promise<{ token: string; path: string; name: string; folder: string }>;
  appendWrite(o: { token: string; data: string }): Promise<void>;
  commitWrite(o: { token: string }): Promise<InfoGravado>;
  abortWrite(o: { token: string }): Promise<void>;
  discardConverted(o: { path: string }): Promise<void>;
  decodeImageBegin(): Promise<{ token: string }>;
  decodeImageAppend(o: { token: string; data: string }): Promise<void>;
  decodeImageCommit(o: { token: string }): Promise<{ path: string; width: number; height: number; size: number }>;
  decodeImageRead(o: { path: string; offset: number }): Promise<{ data: string; eof: boolean }>;
  decodeImageDiscard(o: { path: string }): Promise<void>;
  openConverted(o: { path: string }): Promise<void>;
  shareConverted(o: { path: string; title: string; mime: string }): Promise<void>;
  keepScreenOn(o: { on: boolean }): Promise<void>;
}

export interface OpcoesGravador {
  /** Chamado depois de cada PDF gravado (a lista registra a linha). Falha aqui não desfaz a gravação. */
  registrarPdf?(info: InfoGravado): Promise<void> | void;
}

/** Tudo o que a conversão pede do PC. */
export interface Aparelho {
  gravador(o?: OpcoesGravador): Gravador;
  decodificarHeic(bytes: Uint8Array): Promise<Uint8Array>;
  abrir(caminho: string): Promise<void>;
  compartilhar(caminho: string, nome: string, mime: string): Promise<void>;
  telaAcesa(on: boolean): Promise<void>;
}

/* ---------- tabela de saída (espelha SAIDAS de formatos.ts) ---------- */

const EXT_DO_MIME = new Map<string, string>();
for (const s of Object.values(SAIDAS)) EXT_DO_MIME.set(s.mime, s.extensao);

/** Extensão de saída para um MIME da tabela de saídas (inclui 'pdf'), ou null. */
export function extensaoDoMime(mime: string): string | null {
  return EXT_DO_MIME.get(mime) ?? null;
}

/* ---------- erros ---------- */

/** Frase do descarte que não conseguiu apagar algum arquivo gerado (o núcleo mostra a própria frase de cancelamento). */
export const FRASE_DESCARTE_FALHOU = 'Não foi possível apagar todos os arquivos já gerados. Eles podem continuar na pasta Convertidos.';

/** Frase do nativo para "não há app que abra este tipo" (ConvertPlugin.FRASE_SEM_APP: as duas pontas usam o mesmo texto). */
export const FRASE_SEM_APP = 'Nenhum app disponível para abrir este arquivo.';

/** Erro vindo do nativo (Capacitor: {code, message}) vira ConvertError. A frase do nativo é nossa (pt-BR). */
export function erroDoNativo(e: unknown): ConvertError {
  if (ehConvertError(e)) return e;
  const x = e as { code?: unknown; message?: unknown } | null;
  const codigo = typeof x?.code === 'string' ? x.code : '';
  const frase = typeof x?.message === 'string' && x.message ? x.message : undefined;
  switch (codigo) {
    case 'UNSUPPORTED': return new ConvertError('NAO_SUPORTADO', frase);
    // sem app para abrir: código NAO_SUPORTADO com a frase exata (ehSemAplicativo reconhece)
    case 'NO_APP': return new ConvertError('NAO_SUPORTADO', FRASE_SEM_APP);
    // memória esgotada na foto: a frase padrão de SEM_MEMORIA (erros.ts)
    case 'NO_MEMORY': return new ConvertError('SEM_MEMORIA');
    case 'TOO_BIG': case 'TOO_LARGE': return new ConvertError('GRANDE_DEMAIS', frase);
    case 'NOT_HEIC': case 'DECODE_FAILED': case 'READ_FAILED': return new ConvertError('INVALIDO', frase);
    case 'NO_SESSION': case 'INVALID': return new ConvertError('INTERNO', frase);
    // falha ao abrir (não é espaço em disco): INTERNO com a frase do nativo, em vez de GRAVACAO
    case 'OPEN_FAILED': return new ConvertError('INTERNO', frase);
    default: return new ConvertError('GRAVACAO', frase);
  }
}

/**
 * true se a falha de abrir foi "não há app que abra este tipo" (o caso de 'sem-aplicativo' da tela Resultado).
 * Confere o código e a frase exata, nunca por expressão regular (P8). Qualquer outra falha, inclusive a do navegador, dá false.
 */
export function ehSemAplicativo(e: unknown): boolean {
  return ehConvertError(e) && e.codigo === 'NAO_SUPORTADO' && e.message === FRASE_SEM_APP;
}

/* ---------- nome para exibir (N-3) ---------- */

/**
 * Tira do nome que vem do disco os controles e invisíveis que disfarçam o texto na tela: C0 e C1, marcas bidi
 * (LRM, RLM, ALM, embeddings, overrides, isolates), zero-width (U+200B a U+200D, U+2060 a U+2064), BOM e
 * separadores de linha/parágrafo. Mesma lista de FileGuard.ehControleOuInvisivel (Java). Não mexe no caminho.
 */
export function nomeParaExibir(nome: string): string {
  let out = '';
  for (const ch of nome) {
    const c = ch.codePointAt(0) ?? 0;
    const invisivel = c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x061c
      || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2028 && c <= 0x2029)
      || (c >= 0x2060 && c <= 0x206f) || c === 0xfeff;
    if (!invisivel) out += ch;
  }
  return out;
}

/* ---------- base64 e bytes ---------- */

function paraBase64(bytes: Uint8Array): string {
  let s = '';
  const passo = 0x8000;
  for (let i = 0; i < bytes.length; i += passo) s += String.fromCharCode.apply(null, bytes.subarray(i, i + passo) as unknown as number[]);
  return btoa(s);
}

function deBase64(texto: string): Uint8Array {
  const s = atob(texto);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Tira `n` bytes do início da fila de pedaços (sem juntar tudo na memória). */
function tirar(fila: Uint8Array[], n: number): Uint8Array {
  const out = new Uint8Array(n);
  let off = 0;
  while (off < n) {
    const p = fila[0];
    const pega = Math.min(p.length, n - off);
    out.set(p.subarray(0, pega), off);
    off += pega;
    if (pega === p.length) fila.shift();
    else fila[0] = p.subarray(pega);
  }
  return out;
}

/** Nome base e extensão do arquivo de saída, a partir do nome que o escritor pediu e do MIME. */
function nomeDeSaida(nome: string, ext: string): string {
  return extensaoDe(nome) === ext ? nomeBaseDe(nome) : nomeBaseDe(`${nome}.${ext}`);
}

/* ---------- gravador (nativo) ---------- */

/** Gravador do PC: uma gravação nativa por arquivo de saída (abrir -> escrever* -> concluir | abortar). */
export function criarGravador(p: PonteConversao, o: OpcoesGravador = {}): Gravador {
  return {
    async abrir(pedido): Promise<GravacaoAberta> {
      const ext = extensaoDoMime(pedido.mime);
      if (!ext) throw new ConvertError('NAO_SUPORTADO');
      const base = nomeDeSaida(pedido.nome, ext);
      const pdf = pedido.mime === MIME_PDF;
      let token: string;
      try {
        token = pdf
          ? (await p.saveNew({ name: base })).token
          : (await p.saveConverted(pedido.grupo ? { name: base, ext, group: pedido.grupo } : { name: base, ext })).token;
      } catch (e) {
        throw erroDoNativo(e);
      }
      return gravacao(p, token, pedido.mime, pdf ? o.registrarPdf : undefined);
    },
    async descartar(arquivos: ArquivoGerado[]): Promise<void> {
      // Tenta apagar todos; quem falhar não some em silêncio: o descarte rejeita (GRAVACAO) para o núcleo não dizer "descartado".
      const nao: string[] = [];
      for (const a of arquivos) {
        // PDF de saída já entrou na lista do app: não é apagado aqui (ver relatório do Vigia).
        if (a.mime === MIME_PDF) continue;
        try {
          await p.discardConverted({ path: a.caminho });
        } catch {
          nao.push(a.nome);
        }
      }
      if (nao.length) throw new ConvertError('GRAVACAO', FRASE_DESCARTE_FALHOU);
    },
  };
}

function gravacao(p: PonteConversao, token: string, mime: string, registrar?: (info: InfoGravado) => Promise<void> | void): GravacaoAberta {
  const fila: Uint8Array[] = [];
  let pendente = 0;
  let encerrada = false;

  const enviar = async (bytes: Uint8Array): Promise<void> => {
    try {
      await p.appendWrite({ token, data: paraBase64(bytes) });
    } catch (e) {
      throw erroDoNativo(e);
    }
  };
  const esvaziar = async (tudo: boolean): Promise<void> => {
    while (pendente >= TAMANHO_PEDACO || (tudo && pendente > 0)) {
      const n = Math.min(TAMANHO_PEDACO, pendente);
      const bloco = tirar(fila, n);
      pendente -= n;
      await enviar(bloco);
    }
  };

  return {
    async escrever(pedaco: Uint8Array): Promise<void> {
      if (encerrada) throw new ConvertError('INTERNO');
      if (pedaco.length === 0) return;
      fila.push(pedaco.slice());
      pendente += pedaco.length;
      await esvaziar(false);
    },
    async concluir(): Promise<ArquivoGerado> {
      if (encerrada) throw new ConvertError('INTERNO');
      encerrada = true;
      let info: InfoGravado;
      try {
        await esvaziar(true);
        info = await p.commitWrite({ token });
      } catch (e) {
        await p.abortWrite({ token }).catch(() => undefined);
        throw erroDoNativo(e);
      }
      // o arquivo já está salvo: se o registro da lista falhar, a varredura seguinte o encontra
      if (registrar) { try { await registrar(info); } catch { /* não desfaz a gravação */ } }
      return { caminho: info.path, nome: nomeParaExibir(info.name), tamanho: info.size, mime };
    },
    async abortar(): Promise<void> {
      if (encerrada) return;
      encerrada = true;
      fila.length = 0;
      await p.abortWrite({ token }).catch(() => undefined);
    },
  };
}

/* ---------- HEIC -> JPEG ---------- */

/** Foto HEIC inteira vai ao nativo em pedaços; o JPEG volta em pedaços e o temporário é apagado ao fim. */
export async function decodificarHeicNativo(p: PonteConversao, bytes: Uint8Array): Promise<Uint8Array> {
  let token: string;
  try {
    token = (await p.decodeImageBegin()).token;
  } catch (e) {
    throw erroDoNativo(e);
  }
  let caminho: string | null = null;
  try {
    for (let off = 0; off < bytes.length; off += TAMANHO_PEDACO) {
      const fim = Math.min(off + TAMANHO_PEDACO, bytes.length);
      await p.decodeImageAppend({ token, data: paraBase64(bytes.subarray(off, fim)) });
    }
    const info = await p.decodeImageCommit({ token });
    caminho = info.path;
    if (!(info.size > 0) || info.size > LIMITE_JPEG) throw new ConvertError('GRANDE_DEMAIS');
    const out = new Uint8Array(info.size);
    let off = 0;
    while (off < info.size) {
      const r = await p.decodeImageRead({ path: info.path, offset: off });
      const b = deBase64(r.data);
      if (b.length === 0 || off + b.length > info.size) throw new ConvertError('INTERNO');
      out.set(b, off);
      off += b.length;
      if (r.eof) break;
    }
    if (off !== info.size) throw new ConvertError('INTERNO');
    return out;
  } catch (e) {
    throw erroDoNativo(e);
  } finally {
    if (caminho) await p.decodeImageDiscard({ path: caminho }).catch(() => undefined);
  }
}

/* ---------- aparelho nativo ---------- */

export function aparelhoNativo(p: PonteConversao): Aparelho {
  return {
    gravador: o => criarGravador(p, o),
    decodificarHeic: bytes => decodificarHeicNativo(p, bytes),
    async abrir(caminho) {
      try { await p.openConverted({ path: caminho }); } catch (e) { throw erroDoNativo(e); }
    },
    async compartilhar(caminho, nome, mime) {
      try { await p.shareConverted({ path: caminho, title: nome, mime }); } catch (e) { throw erroDoNativo(e); }
    },
    async telaAcesa(on) {
      await p.keepScreenOn({ on }).catch(() => undefined);
    },
  };
}

/* ---------- navegador / dev ---------- */

export interface OpcoesAparelhoWeb {
  /** Entrega o arquivo ao usuário (padrão: link de download). Injetável para o teste no node. */
  baixar?(blob: Blob, nome: string): void;
}

function baixarNoNavegador(blob: Blob, nome: string): void {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: nome });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Navegador: o resultado sai por download; HEIC, abrir e compartilhar pelo app não existem fora do Android. */
export function aparelhoWeb(o: OpcoesAparelhoWeb = {}): Aparelho {
  const baixar = o.baixar ?? baixarNoNavegador;
  return {
    gravador: () => ({
      async abrir(pedido): Promise<GravacaoAberta> {
        const ext = extensaoDoMime(pedido.mime);
        if (!ext) throw new ConvertError('NAO_SUPORTADO');
        const nome = `${nomeDeSaida(pedido.nome, ext)}.${ext}`;
        const partes: Uint8Array[] = [];
        let encerrada = false;
        return {
          async escrever(pedaco: Uint8Array) {
            if (encerrada) throw new ConvertError('INTERNO');
            partes.push(pedaco.slice());
          },
          async concluir(): Promise<ArquivoGerado> {
            if (encerrada) throw new ConvertError('INTERNO');
            encerrada = true;
            const blob = new Blob(partes as BlobPart[], { type: pedido.mime });
            baixar(blob, nome);
            return { caminho: `download:${nome}`, nome: nomeParaExibir(nome), tamanho: blob.size, mime: pedido.mime };
          },
          async abortar() {
            encerrada = true;
            partes.length = 0;
          },
        };
      },
    }),
    async decodificarHeic() {
      throw new ConvertError('NAO_SUPORTADO', 'Fotos HEIC só podem ser convertidas no app Android.');
    },
    async abrir() {
      throw new ConvertError('NAO_SUPORTADO', 'Abrir o arquivo convertido só está disponível no app Android.');
    },
    async compartilhar() {
      throw new ConvertError('NAO_SUPORTADO', 'Compartilhar o arquivo convertido só está disponível no app Android.');
    },
    async telaAcesa() { /* navegador: nada a fazer */ },
  };
}

/* ---------- ponte real (Android) ---------- */

interface PluginPdfLocator {
  saveConverted(o: { name: string; ext: string; group?: string }): Promise<{ token: string; path: string; name: string; folder: string }>;
  saveNew(o: { name: string }): Promise<{ token: string; path: string; name: string; folder: string }>;
  appendWrite(o: { token: string; data: string }): Promise<void>;
  commitWrite(o: { token: string }): Promise<InfoGravado>;
  abortWrite(o: { token: string }): Promise<void>;
  discardConverted(o: { path: string }): Promise<void>;
}
interface PluginConvert {
  decodeImageBegin(): Promise<{ token: string }>;
  decodeImageAppend(o: { token: string; data: string }): Promise<void>;
  decodeImageCommit(o: { token: string }): Promise<{ path: string; width: number; height: number; size: number }>;
  decodeImageRead(o: { path: string; offset: number }): Promise<{ data: string; eof: boolean }>;
  decodeImageDiscard(o: { path: string }): Promise<void>;
  openConverted(o: { path: string }): Promise<void>;
  keepScreenOn(o: { on: boolean }): Promise<void>;
}
interface PluginOpenWith {
  share(o: { path: string; title: string; mime: string }): Promise<void>;
}

/** Proxy de um plugin já registrado (evita registrar duas vezes o PdfLocator, que o files/index já registra). */
function plugin<T>(nome: string): T {
  const ja = (Capacitor as unknown as { Plugins?: Record<string, unknown> }).Plugins?.[nome];
  return (ja ?? registerPlugin<T>(nome)) as T;
}

let ponteReal: PonteConversao | null = null;

/** Ponte com os plugins do Android. Só chamar no PC (registra os plugins na primeira vez). */
export function pontePadrao(): PonteConversao {
  if (ponteReal) return ponteReal;
  const L = plugin<PluginPdfLocator>('PdfLocator');
  const C = plugin<PluginConvert>('Convert');
  const O = plugin<PluginOpenWith>('OpenWith');
  ponteReal = {
    saveConverted: o => L.saveConverted(o),
    saveNew: o => L.saveNew(o),
    appendWrite: o => L.appendWrite(o),
    commitWrite: o => L.commitWrite(o),
    abortWrite: o => L.abortWrite(o),
    discardConverted: o => L.discardConverted(o),
    decodeImageBegin: () => C.decodeImageBegin(),
    decodeImageAppend: o => C.decodeImageAppend(o),
    decodeImageCommit: o => C.decodeImageCommit(o),
    decodeImageRead: o => C.decodeImageRead(o),
    decodeImageDiscard: o => C.decodeImageDiscard(o),
    openConverted: o => C.openConverted(o),
    shareConverted: o => O.share(o),
    keepScreenOn: o => C.keepScreenOn(o),
  };
  return ponteReal;
}

/** O aparelho desta execução: nativo no Android, navegador nos demais. Não registra plugin fora do Android. */
export function aparelho(): Aparelho {
  return Capacitor.getPlatform() === 'android' ? aparelhoNativo(pontePadrao()) : aparelhoWeb();
}
